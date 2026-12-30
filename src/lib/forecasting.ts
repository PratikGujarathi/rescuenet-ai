import type { TFunction } from 'i18next';
import type { EmergencyRequest } from './requestService';
import {
  CATEGORY_SUGGESTED_RESOURCE_TYPES,
  haversineMeters,
  RESOURCE_TYPES,
  type ReliefResource,
  type ResourceType,
} from './resourceService';
import type { ReliefShelter } from './shelterService';
import { estimateResourceNeed } from './shortage';
import type { ImdRainLevel } from './alertsService';

export const FORECAST_AREA_RADIUS_METERS = 2000; // ~2 km areas
export const FORECAST_LOOKBACK_MS = 6 * 60 * 60 * 1000; // 6 hours
export const FORECAST_RECENT_WINDOW_MS = 2 * 60 * 60 * 1000; // Last 2 hours weighted higher
export const FORECAST_MIN_REQUESTS = 3;

export type ForecastDemandType = ResourceType | 'shelter_places';
export type ForecastTrend = 'rising' | 'steady' | 'falling';
export type ForecastRiskLevel = 'shortage_3h' | 'shortage_6h' | 'watch' | 'ok';

export const ALL_FORECAST_DEMAND_TYPES: readonly ForecastDemandType[] = [
  ...RESOURCE_TYPES,
  'shelter_places',
];

export interface ForecastItemRow {
  key: string;
  areaId: string;
  areaName: string;
  city: string;
  stateName: string;
  demandType: ForecastDemandType;
  trend: ForecastTrend;
  currentNeed: number;
  recentUnits: number;
  earlierUnits: number;
  weightedHourlyRate: number;
  predicted3h: number;
  predicted6h: number;
  available: number;
  gap3h: number;
  gap6h: number;
  /** Approximate hours until available stock runs out at projected hourly rate; 0 = already short */
  runOutHours: number | null;
  riskLevel: ForecastRiskLevel;
}

export interface ForecastAreaGroup {
  id: string;
  areaName: string;
  city: string;
  stateName: string;
  centerLat: number;
  centerLng: number;
  requestCount: number;
  recentRequestCount: number;
  earlierRequestCount: number;
  openPeopleCount: number;
  hasEnoughData: boolean;
  overallTrend: ForecastTrend;
  items: ForecastItemRow[];
}

export interface ForecastSummary {
  areas: ForecastAreaGroup[];
  warnings: ForecastItemRow[];
  cities: string[];
  eligibleRequestCount: number;
  excludedDuplicateCount: number;
}

function normalizeGeoKey(stateName: string, city: string): string {
  return `${stateName.trim().toLowerCase()}||${city.trim().toLowerCase()}`;
}

function getRequestTimeMs(req: EmergencyRequest): number {
  return req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? 0;
}

function pickMostCommonLandmark(requests: EmergencyRequest[], fallbackCity: string): string {
  const counts = new Map<string, { display: string; count: number }>();
  for (const req of requests) {
    const raw = (req.landmark ?? '').trim();
    if (!raw || raw.length < 2) {
      continue;
    }
    const key = raw.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { display: raw, count: 1 });
    }
  }
  let best: { display: string; count: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  return best ? best.display : fallbackCity;
}

function computeDemandUnitsForRequest(
  demandType: ForecastDemandType,
  peopleCount: number
): number {
  if (demandType === 'shelter_places') {
    return Math.max(0, Math.ceil(peopleCount));
  }
  return estimateResourceNeed(demandType, 1, peopleCount);
}

function detectTrend(recentUnits: number, earlierUnits: number): ForecastTrend {
  // Recent window = 2h, earlier window = 4h
  const recentRate = recentUnits / 2;
  const earlierRate = earlierUnits / 4;
  if (earlierRate <= 0 && recentRate > 0) {
    return 'rising';
  }
  if (earlierRate > 0 && recentRate > earlierRate * 1.25) {
    return 'rising';
  }
  if (earlierRate > 0 && recentRate < earlierRate * 0.75) {
    return 'falling';
  }
  return 'steady';
}

function getTrendMultiplier(trend: ForecastTrend): number {
  if (trend === 'rising') {
    return 1.15;
  }
  if (trend === 'falling') {
    return 0.85;
  }
  return 1.0;
}

function getDemandTypesForRequest(req: EmergencyRequest): ForecastDemandType[] {
  if (!req.category) {
    return [];
  }
  const base = [...CATEGORY_SUGGESTED_RESOURCE_TYPES[req.category]] as ForecastDemandType[];
  if (req.category === 'shelter') {
    base.push('shelter_places');
  }
  return base;
}

interface RawAreaCluster {
  id: string;
  anchorLat: number;
  anchorLng: number;
  stateName: string;
  city: string;
  geoKey: string;
  requests: EmergencyRequest[];
}

export function calculateDemandForecast(
  requests: EmergencyRequest[],
  resources: ReliefResource[],
  shelters: ReliefShelter[],
  duplicateIds: Set<string>,
  nowMs: number
): ForecastSummary {
  const windowStart = nowMs - FORECAST_LOOKBACK_MS;

  // Build available supply map per (state, city) -> demandType -> available count
  const supplyByCity = new Map<string, Map<ForecastDemandType, number>>();
  const getCitySupply = (geoKey: string, demandType: ForecastDemandType): number => {
    return supplyByCity.get(geoKey)?.get(demandType) ?? 0;
  };
  const addCitySupply = (geoKey: string, demandType: ForecastDemandType, amount: number) => {
    if (amount <= 0) {
      return;
    }
    let inner = supplyByCity.get(geoKey);
    if (!inner) {
      inner = new Map<ForecastDemandType, number>();
      supplyByCity.set(geoKey, inner);
    }
    inner.set(demandType, (inner.get(demandType) ?? 0) + amount);
  };

  for (const res of resources) {
    if (!res.active) {
      continue;
    }
    const avail = Number.isFinite(res.available) ? Math.max(0, res.available) : 0;
    addCitySupply(normalizeGeoKey(res.stateName, res.city), res.type, avail);
  }

  for (const shelter of shelters) {
    if (!shelter.active) {
      continue;
    }
    const cap = Number.isFinite(shelter.capacity) ? Math.max(0, shelter.capacity) : 0;
    const occ = Number.isFinite(shelter.occupied) ? Math.max(0, shelter.occupied) : 0;
    const freePlaces = Math.max(0, cap - occ);
    addCitySupply(normalizeGeoKey(shelter.stateName, shelter.city), 'shelter_places', freePlaces);
  }

  // Filter eligible requests in last 6h, excluding cancelled and flagged duplicates
  const eligible: EmergencyRequest[] = [];
  let excludedDuplicateCount = 0;
  const citySet = new Set<string>();

  for (const req of requests) {
    if (req.status === 'cancelled') {
      continue;
    }
    const createdMs = getRequestTimeMs(req);
    if (!createdMs || createdMs < windowStart || createdMs > nowMs + 60_000) {
      continue;
    }
    if (duplicateIds.has(req.id)) {
      excludedDuplicateCount += 1;
      continue;
    }
    if (!Number.isFinite(req.lat) || !Number.isFinite(req.lng)) {
      continue;
    }
    eligible.push(req);
    if (req.city.trim()) {
      citySet.add(req.city.trim());
    }
  }

  // Group requests into ~2 km areas within the same city/state
  const clusters: RawAreaCluster[] = [];
  for (const req of eligible) {
    const cleanState = req.stateName.trim() || 'Unknown';
    const cleanCity = req.city.trim() || 'Unknown';
    const geoKey = normalizeGeoKey(cleanState, cleanCity);

    let matched: RawAreaCluster | null = null;
    for (const cluster of clusters) {
      if (cluster.geoKey !== geoKey) {
        continue;
      }
      const dist = haversineMeters(cluster.anchorLat, cluster.anchorLng, req.lat, req.lng);
      if (dist <= FORECAST_AREA_RADIUS_METERS) {
        matched = cluster;
        break;
      }
    }

    if (matched) {
      matched.requests.push(req);
    } else {
      clusters.push({
        id: req.id,
        anchorLat: req.lat,
        anchorLng: req.lng,
        stateName: cleanState,
        city: cleanCity,
        geoKey,
        requests: [req],
      });
    }
  }

  const areas: ForecastAreaGroup[] = [];
  const warnings: ForecastItemRow[] = [];

  for (const cluster of clusters) {
    const areaName = pickMostCommonLandmark(cluster.requests, cluster.city);
    const requestCount = cluster.requests.length;
    const hasEnoughData = requestCount >= FORECAST_MIN_REQUESTS;

    let sumLat = 0;
    let sumLng = 0;
    let recentRequestCount = 0;
    let earlierRequestCount = 0;
    let openPeopleCount = 0;

    // Accumulators per demandType
    const recentUnitsByType = new Map<ForecastDemandType, number>();
    const earlierUnitsByType = new Map<ForecastDemandType, number>();
    const pendingRequestsByType = new Map<ForecastDemandType, number>();
    const pendingPeopleByType = new Map<ForecastDemandType, number>();

    for (const req of cluster.requests) {
      sumLat += req.lat;
      sumLng += req.lng;
      const ageMs = Math.max(0, nowMs - getRequestTimeMs(req));
      const isRecent = ageMs <= FORECAST_RECENT_WINDOW_MS;
      if (isRecent) {
        recentRequestCount += 1;
      } else {
        earlierRequestCount += 1;
      }

      const people = Number.isFinite(req.peopleCount) ? Math.max(0, req.peopleCount) : 0;
      if (req.status === 'pending') {
        openPeopleCount += people;
      }

      const demandTypes = getDemandTypesForRequest(req);
      for (const dt of demandTypes) {
        const units = computeDemandUnitsForRequest(dt, people);
        if (isRecent) {
          recentUnitsByType.set(dt, (recentUnitsByType.get(dt) ?? 0) + units);
        } else {
          earlierUnitsByType.set(dt, (earlierUnitsByType.get(dt) ?? 0) + units);
        }
        if (req.status === 'pending') {
          pendingRequestsByType.set(dt, (pendingRequestsByType.get(dt) ?? 0) + 1);
          pendingPeopleByType.set(dt, (pendingPeopleByType.get(dt) ?? 0) + people);
        }
      }
    }

    const overallTrend = detectTrend(recentRequestCount, earlierRequestCount);
    const centerLat = sumLat / requestCount;
    const centerLng = sumLng / requestCount;

    const items: ForecastItemRow[] = [];

    if (hasEnoughData) {
      for (const demandType of ALL_FORECAST_DEMAND_TYPES) {
        const recentUnits = recentUnitsByType.get(demandType) ?? 0;
        const earlierUnits = earlierUnitsByType.get(demandType) ?? 0;
        const openReqs = pendingRequestsByType.get(demandType) ?? 0;
        const openPeople = pendingPeopleByType.get(demandType) ?? 0;

        if (recentUnits === 0 && earlierUnits === 0 && openReqs === 0) {
          continue;
        }

        const currentNeed =
          demandType === 'shelter_places'
            ? Math.max(0, Math.ceil(openPeople))
            : estimateResourceNeed(demandType, openReqs, openPeople);

        // Give last 2 hours 2x weight per hour vs earlier 4 hours:
        // weightedRate = (2 * recentUnits + 1 * earlierUnits) / (2 * 2 + 1 * 4)
        const baseWeightedHourlyRate = (2 * recentUnits + earlierUnits) / 8;
        const trend = detectTrend(recentUnits, earlierUnits);
        const adjustedHourlyRate = baseWeightedHourlyRate * getTrendMultiplier(trend);

        const additional3h = Math.ceil(adjustedHourlyRate * 3);
        const additional6h = Math.ceil(adjustedHourlyRate * 6);
        const predicted3h = currentNeed + additional3h;
        const predicted6h = currentNeed + additional6h;

        const available = getCitySupply(cluster.geoKey, demandType);
        const gap3h = Math.max(0, predicted3h - available);
        const gap6h = Math.max(0, predicted6h - available);

        let runOutHours: number | null = null;
        if (currentNeed >= available && (currentNeed > 0 || available === 0)) {
          runOutHours = 0;
        } else if (adjustedHourlyRate > 0) {
          const remainingBuffer = Math.max(0, available - currentNeed);
          const hoursLeft = remainingBuffer / adjustedHourlyRate;
          if (hoursLeft <= 24) {
            runOutHours = Number(Math.max(0.5, hoursLeft).toFixed(1));
          }
        }

        let riskLevel: ForecastRiskLevel = 'ok';
        if (gap3h > 0) {
          riskLevel = 'shortage_3h';
        } else if (gap6h > 0) {
          riskLevel = 'shortage_6h';
        } else if (runOutHours !== null && runOutHours <= 12) {
          riskLevel = 'watch';
        }

        const row: ForecastItemRow = {
          key: `${cluster.id}::${demandType}`,
          areaId: cluster.id,
          areaName,
          city: cluster.city,
          stateName: cluster.stateName,
          demandType,
          trend,
          currentNeed,
          recentUnits,
          earlierUnits,
          weightedHourlyRate: Number(adjustedHourlyRate.toFixed(2)),
          predicted3h,
          predicted6h,
          available,
          gap3h,
          gap6h,
          runOutHours,
          riskLevel,
        };
        items.push(row);

        if (gap3h > 0 || gap6h > 0) {
          warnings.push(row);
        }
      }

      const RISK_RANK: Record<ForecastRiskLevel, number> = {
        shortage_3h: 0,
        shortage_6h: 1,
        watch: 2,
        ok: 3,
      };
      items.sort((a, b) => {
        const riskDiff = RISK_RANK[a.riskLevel] - RISK_RANK[b.riskLevel];
        if (riskDiff !== 0) {
          return riskDiff;
        }
        if (b.gap3h !== a.gap3h) {
          return b.gap3h - a.gap3h;
        }
        if (b.gap6h !== a.gap6h) {
          return b.gap6h - a.gap6h;
        }
        return b.predicted6h - a.predicted6h;
      });
    }

    areas.push({
      id: cluster.id,
      areaName,
      city: cluster.city,
      stateName: cluster.stateName,
      centerLat,
      centerLng,
      requestCount,
      recentRequestCount,
      earlierRequestCount,
      openPeopleCount,
      hasEnoughData,
      overallTrend,
      items,
    });
  }

  areas.sort((a, b) => {
    if (a.hasEnoughData !== b.hasEnoughData) {
      return a.hasEnoughData ? -1 : 1;
    }
    const aGap = a.items.reduce((acc, r) => acc + r.gap3h, 0);
    const bGap = b.items.reduce((acc, r) => acc + r.gap3h, 0);
    if (bGap !== aGap) {
      return bGap - aGap;
    }
    return b.requestCount - a.requestCount;
  });

  warnings.sort((a, b) => {
    const aUrgent = a.gap3h > 0 ? 0 : 1;
    const bUrgent = b.gap3h > 0 ? 0 : 1;
    if (aUrgent !== bUrgent) {
      return aUrgent - bUrgent;
    }
    const aHours = a.runOutHours ?? 999;
    const bHours = b.runOutHours ?? 999;
    if (aHours !== bHours) {
      return aHours - bHours;
    }
    return b.gap6h - a.gap6h;
  });

  const cities = Array.from(citySet).sort((a, b) => a.localeCompare(b));
  return { areas, warnings, cities, eligibleRequestCount: eligible.length, excludedDuplicateCount };
}

export function getDemandTypeLabel(demandType: ForecastDemandType, t: TFunction): string {
  if (demandType === 'shelter_places') {
    return t('forecast.shelterPlaces');
  }
  return t(`resources.types.${demandType}`);
}

export function isHeavyRainRisk(level: ImdRainLevel | null | undefined): boolean {
  return level === 'heavy' || level === 'very_heavy' || level === 'extremely_heavy';
}

export function buildTemplateForecastBriefing(
  items: ForecastItemRow[],
  rainLevel: ImdRainLevel | null,
  t: TFunction
): string[] {
  const tips: string[] = [];
  const urgent3h = items.filter((r) => r.gap3h > 0);
  const urgent6h = items.filter((r) => r.gap3h === 0 && r.gap6h > 0);

  if (urgent3h.length > 0) {
    const top = urgent3h[0];
    tips.push(
      t('forecast.template.urgent3h', {
        resource: getDemandTypeLabel(top.demandType, t),
        area: top.areaName,
        city: top.city,
        gap: top.gap3h,
        predicted: top.predicted3h,
        available: top.available,
      })
    );
  }

  if (urgent6h.length > 0 && tips.length < 3) {
    const next = urgent6h[0];
    tips.push(
      t('forecast.template.urgent6h', {
        resource: getDemandTypeLabel(next.demandType, t),
        area: next.areaName,
        city: next.city,
        gap: next.gap6h,
        predicted: next.predicted6h,
        available: next.available,
      })
    );
  } else if (urgent3h.length > 1 && tips.length < 3) {
    const second = urgent3h[1];
    tips.push(
      t('forecast.template.second3h', {
        resource: getDemandTypeLabel(second.demandType, t),
        area: second.areaName,
        gap: second.gap3h,
      })
    );
  }

  if (isHeavyRainRisk(rainLevel) && tips.length < 3) {
    tips.push(
      t('forecast.template.rainRisk', {
        level: t(`alerts.imd.${rainLevel}`),
      })
    );
  }

  if (tips.length === 0) {
    tips.push(t('forecast.template.stable'));
  }

  if (tips.length < 3) {
    tips.push(t('forecast.template.monitor'));
  }

  if (tips.length < 3) {
    tips.push(t('forecast.template.estimateNote'));
  }

  return tips.slice(0, 3);
}

export interface ForecastBriefingResult {
  tips: string[];
  source: 'gemini' | 'template';
  errorCode?: string;
}

const CLIENT_BRIEFING_TIMEOUT_MS = 40000;
const MAX_ITEMS_SENT = 20;

export async function requestForecastBriefing(
  idToken: string,
  language: string,
  items: ForecastItemRow[],
  rainLevel: ImdRainLevel | null
): Promise<{ ok: true; tips: string[] } | { ok: false; errorCode: string }> {
  const langCode = language.slice(0, 2).toLowerCase();
  const safeLang = langCode === 'hi' || langCode === 'gu' ? langCode : 'en';

  // Strictly aggregated non-personal numbers only
  const payloadItems = items.slice(0, MAX_ITEMS_SENT).map((r) => ({
    area: r.areaName.slice(0, 80),
    city: r.city.slice(0, 80),
    demandType: r.demandType,
    trend: r.trend,
    currentNeed: Math.max(0, Math.floor(r.currentNeed)),
    predicted3h: Math.max(0, Math.floor(r.predicted3h)),
    predicted6h: Math.max(0, Math.floor(r.predicted6h)),
    available: Math.max(0, Math.floor(r.available)),
    gap3h: Math.max(0, Math.floor(r.gap3h)),
    gap6h: Math.max(0, Math.floor(r.gap6h)),
    runOutHours: r.runOutHours,
  }));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_BRIEFING_TIMEOUT_MS);

  try {
    const res = await fetch('/api/forecast-briefing', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        language: safeLang,
        rainRiskLevel: isHeavyRainRisk(rainLevel) ? rainLevel : null,
        items: payloadItems,
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => null)) as {
      tips?: unknown;
      code?: unknown;
    } | null;

    if (!res.ok) {
      const code = typeof data?.code === 'string' && data.code ? data.code : `HTTP_${res.status}`;
      return { ok: false, errorCode: code };
    }

    const tips = Array.isArray(data?.tips)
      ? data.tips
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .slice(0, 3)
      : [];

    if (tips.length === 0) {
      return { ok: false, errorCode: 'EMPTY_TIPS' };
    }

    return { ok: true, tips };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return { ok: false, errorCode: isAbort ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}
