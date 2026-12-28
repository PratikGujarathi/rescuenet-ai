import type { TFunction } from 'i18next';
import {
  CATEGORY_SUGGESTED_RESOURCE_TYPES,
  type ReliefResource,
  type ResourceType,
} from './resourceService';
import type { EnrichedRequestEntry } from '../components/coordinator/OverviewTab';

export type ShortageLevel = 'shortage' | 'low' | 'ok';

export interface ResourceShortageRow {
  key: string;
  stateName: string;
  city: string;
  resourceType: ResourceType;
  openRequests: number;
  peopleCount: number;
  need: number;
  available: number;
  total: number;
  gap: number;
  level: ShortageLevel;
}

export interface ShortageSummary {
  rows: ResourceShortageRow[];
  shortageCount: number;
  lowCount: number;
  okCount: number;
  cities: string[];
}

const PER_PERSON_TYPES: ReadonlySet<ResourceType> = new Set<ResourceType>([
  'food_packets',
  'drinking_water',
]);

const PER_FOUR_PEOPLE_TYPES: ReadonlySet<ResourceType> = new Set<ResourceType>([
  'shelter_kit',
  'blankets_clothes',
  'medicine_kit',
]);

const LOW_STOCK_RATIO = 0.2;
const MAX_ROWS_SENT_TO_AI = 20;
const CLIENT_ADVICE_TIMEOUT_MS = 40000;

function normalizeGeoKey(stateName: string, city: string): string {
  return `${stateName.trim().toLowerCase()}||${city.trim().toLowerCase()}`;
}

export function estimateResourceNeed(
  resourceType: ResourceType,
  openRequests: number,
  peopleCount: number
): number {
  if (openRequests <= 0) {
    return 0;
  }
  if (PER_PERSON_TYPES.has(resourceType)) {
    return Math.max(0, Math.ceil(peopleCount));
  }
  if (PER_FOUR_PEOPLE_TYPES.has(resourceType)) {
    return Math.max(0, Math.ceil(peopleCount / 4));
  }
  // Teams and vehicles: 1 unit per open request
  return openRequests;
}

export function classifyShortageLevel(
  need: number,
  available: number,
  total: number
): ShortageLevel {
  if (need > available) {
    return 'shortage';
  }
  if (total > 0 && available / total < LOW_STOCK_RATIO) {
    return 'low';
  }
  return 'ok';
}

interface BucketAccumulator {
  stateName: string;
  city: string;
  resourceType: ResourceType;
  openRequests: number;
  peopleCount: number;
  available: number;
  total: number;
}

const LEVEL_RANK: Record<ShortageLevel, number> = {
  shortage: 0,
  low: 1,
  ok: 2,
};

export function calculateResourceShortages(
  entries: EnrichedRequestEntry[],
  resources: ReliefResource[]
): ShortageSummary {
  const buckets = new Map<string, BucketAccumulator>();
  const cityDisplayByKey = new Map<string, { stateName: string; city: string }>();

  const ensureBucket = (stateName: string, city: string, resourceType: ResourceType): BucketAccumulator => {
    const cleanState = stateName.trim() || 'Unknown';
    const cleanCity = city.trim() || 'Unknown';
    const geoKey = normalizeGeoKey(cleanState, cleanCity);
    if (!cityDisplayByKey.has(geoKey)) {
      cityDisplayByKey.set(geoKey, { stateName: cleanState, city: cleanCity });
    }
    const display = cityDisplayByKey.get(geoKey)!;
    const key = `${geoKey}||${resourceType}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        stateName: display.stateName,
        city: display.city,
        resourceType,
        openRequests: 0,
        peopleCount: 0,
        available: 0,
        total: 0,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  };

  // Aggregate demand from open pending requests with a mapped category
  for (const { req } of entries) {
    if (req.status !== 'pending' || !req.category) {
      continue;
    }
    const suggestedTypes = CATEGORY_SUGGESTED_RESOURCE_TYPES[req.category];
    if (!suggestedTypes || suggestedTypes.length === 0) {
      continue;
    }
    const people = Number.isFinite(req.peopleCount) ? Math.max(0, req.peopleCount) : 0;
    for (const resourceType of suggestedTypes) {
      const bucket = ensureBucket(req.stateName, req.city, resourceType);
      bucket.openRequests += 1;
      bucket.peopleCount += people;
    }
  }

  // Aggregate supply from active resources in the same city
  for (const res of resources) {
    if (!res.active) {
      continue;
    }
    const bucket = ensureBucket(res.stateName, res.city, res.type);
    const available = Number.isFinite(res.available) ? Math.max(0, res.available) : 0;
    const total = Number.isFinite(res.total) ? Math.max(0, res.total) : 0;
    bucket.available += available;
    bucket.total += total;
  }

  const rows: ResourceShortageRow[] = [];
  let shortageCount = 0;
  let lowCount = 0;
  let okCount = 0;
  const citySet = new Set<string>();

  for (const [key, b] of buckets.entries()) {
    const need = estimateResourceNeed(b.resourceType, b.openRequests, b.peopleCount);
    const level = classifyShortageLevel(need, b.available, b.total);

    // Keep rows with active demand OR low-stock supply so the panel stays focused and actionable
    if (need === 0 && level !== 'low') {
      continue;
    }

    const gap = Math.max(0, need - b.available);
    if (level === 'shortage') {
      shortageCount += 1;
    } else if (level === 'low') {
      lowCount += 1;
    } else {
      okCount += 1;
    }

    citySet.add(b.city);
    rows.push({
      key,
      stateName: b.stateName,
      city: b.city,
      resourceType: b.resourceType,
      openRequests: b.openRequests,
      peopleCount: b.peopleCount,
      need,
      available: b.available,
      total: b.total,
      gap,
      level,
    });
  }

  rows.sort((a, b) => {
    const rankDiff = LEVEL_RANK[a.level] - LEVEL_RANK[b.level];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    if (a.level === 'shortage') {
      if (b.gap !== a.gap) {
        return b.gap - a.gap;
      }
      return b.need - a.need;
    }
    if (a.level === 'low') {
      const aRatio = a.total > 0 ? a.available / a.total : 0;
      const bRatio = b.total > 0 ? b.available / b.total : 0;
      return aRatio - bRatio;
    }
    return b.need - a.need;
  });

  const cities = Array.from(citySet).sort((a, b) => a.localeCompare(b));
  return { rows, shortageCount, lowCount, okCount, cities };
}

export function buildTemplateShortageAdvice(rows: ResourceShortageRow[], t: TFunction): string[] {
  const shortages = rows.filter((r) => r.level === 'shortage');
  const lowItems = rows.filter((r) => r.level === 'low');
  const tips: string[] = [];

  if (shortages.length > 0) {
    const top = shortages[0];
    tips.push(
      t('shortage.template.topShortage', {
        resource: t(`resources.types.${top.resourceType}`),
        city: top.city,
        gap: top.gap,
        need: top.need,
        available: top.available,
      })
    );
    if (shortages.length > 1) {
      const second = shortages[1];
      tips.push(
        t('shortage.template.secondShortage', {
          resource: t(`resources.types.${second.resourceType}`),
          city: second.city,
          gap: second.gap,
          count: shortages.length,
        })
      );
    }
  }

  if (lowItems.length > 0 && tips.length < 3) {
    const firstLow = lowItems[0];
    tips.push(
      t('shortage.template.lowStock', {
        resource: t(`resources.types.${firstLow.resourceType}`),
        city: firstLow.city,
        available: firstLow.available,
        total: firstLow.total,
        count: lowItems.length,
      })
    );
  }

  if (tips.length === 0) {
    tips.push(t('shortage.template.allOk'));
  }

  if (tips.length < 3) {
    tips.push(t('shortage.template.estimateReminder'));
  }

  return tips.slice(0, 3);
}

export interface ShortageAdviceResult {
  tips: string[];
  source: 'gemini' | 'template';
  errorCode?: string;
}

export async function requestShortageAdvice(
  idToken: string,
  language: string,
  rows: ResourceShortageRow[]
): Promise<{ ok: true; tips: string[] } | { ok: false; errorCode: string }> {
  const langCode = language.slice(0, 2).toLowerCase();
  const safeLang = langCode === 'hi' || langCode === 'gu' ? langCode : 'en';

  // Strictly send only aggregated non-personal numbers
  const items = rows.slice(0, MAX_ROWS_SENT_TO_AI).map((r) => ({
    city: r.city.slice(0, 80),
    resourceType: r.resourceType,
    need: Math.max(0, Math.floor(r.need)),
    available: Math.max(0, Math.floor(r.available)),
    total: Math.max(0, Math.floor(r.total)),
    gap: Math.max(0, Math.floor(r.gap)),
    level: r.level,
  }));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_ADVICE_TIMEOUT_MS);

  try {
    const res = await fetch('/api/shortage-advice', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ language: safeLang, items }),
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
