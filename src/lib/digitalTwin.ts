import type { TFunction } from 'i18next';
import { haversineMeters } from './resourceService';
import type { ReliefShelter } from './shelterService';
import type { EmergencyRequest } from './requestService';
import type { RoadReport } from './roadReportService';

export type TwinHazardType = 'flood' | 'fire' | 'building_collapse';
export type TwinSeverity = 'mild' | 'moderate' | 'severe';
export type AssetStatus = 'operating' | 'access_reduced' | 'at_risk';

export const TWIN_MAX_MAP_RADIUS = 1500;
export const TWIN_CLOSED_ACCESS_METERS = 500;
export const TWIN_POWER_LOSS_METERS = 800;
export const TWIN_WATER_LOSS_METERS = 1000;

export const ASSET_STATUS_HEX: Record<AssetStatus, string> = {
  operating: '#059669',
  access_reduced: '#D97706',
  at_risk: '#DC2626',
};

export interface TwinCoord {
  lat: number;
  lng: number;
}

export interface TwinPointItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface TwinLineItem {
  id: string;
  name: string;
  coords: TwinCoord[];
  lat: number;
  lng: number;
}

export interface TwinBuildingItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  coords: TwinCoord[];
}

export interface TwinMapData {
  center: TwinCoord;
  radiusMeters: number;
  cached: boolean;
  fetchedAt: string;
  attribution: string;
  truncated: boolean;
  layers: {
    buildings: TwinBuildingItem[];
    roads: TwinLineItem[];
    bridges: TwinLineItem[];
    hospitals: TwinPointItem[];
    clinics: TwinPointItem[];
    schools: TwinPointItem[];
    police: TwinPointItem[];
    fireStations: TwinPointItem[];
    substations: TwinPointItem[];
    waterWorks: TwinPointItem[];
  };
}

export interface TwinHazard {
  type: TwinHazardType;
  severity: TwinSeverity;
  lat: number;
  lng: number;
  radiusMeters: number;
}

export interface TwinLayerVisibility {
  buildings: boolean;
  roads: boolean;
  bridges: boolean;
  hospitals: boolean;
  clinics: boolean;
  schools: boolean;
  police: boolean;
  fireStations: boolean;
  substations: boolean;
  waterWorks: boolean;
  appShelters: boolean;
  appRequests: boolean;
  appBlockedRoads: boolean;
}

export const DEFAULT_TWIN_LAYERS: TwinLayerVisibility = {
  buildings: true,
  roads: true,
  bridges: true,
  hospitals: true,
  clinics: true,
  schools: true,
  police: true,
  fireStations: true,
  substations: true,
  waterWorks: true,
  appShelters: true,
  appRequests: true,
  appBlockedRoads: true,
};

export interface EvaluatedFacility {
  id: string;
  name: string;
  kind: 'hospital' | 'clinic' | 'school' | 'police' | 'fire_station' | 'shelter' | 'substation' | 'water_works';
  lat: number;
  lng: number;
  status: AssetStatus;
  mayLosePower: boolean;
  mayLoseWater: boolean;
  distanceToHazardMeters: number | null;
}

export interface TwinAnalysisSummary {
  hospitalsAtRisk: number;
  sheltersAtRisk: number;
  facilitiesAccessReduced: number;
  substationsAtRisk: number;
  facilitiesPowerRisk: number;
  waterWorksAtRisk: number;
  facilitiesWaterRisk: number;
  closedRoadsOrBridgesCount: number;
  nearestWorkingHospital: { name: string; distanceKm: number } | null;
  nearestWorkingShelter: { name: string; distanceKm: number } | null;
  evaluatedFacilities: EvaluatedFacility[];
  statusById: Record<string, AssetStatus>;
}

export interface SavedTwinScenario {
  id: string;
  name: string;
  city: string;
  savedAt: string;
  hazard: TwinHazard;
  closedLineIds: string[];
  summary: {
    hospitalsAtRisk: number;
    sheltersAtRisk: number;
    facilitiesAccessReduced: number;
    substationsAtRisk: number;
    facilitiesPowerRisk: number;
    waterWorksAtRisk: number;
    facilitiesWaterRisk: number;
    closedRoadsOrBridgesCount: number;
    nearestWorkingHospital: string | null;
    nearestWorkingShelter: string | null;
  };
}

export const TWIN_SCENARIOS_STORAGE_KEY = 'rescuenet.twin.savedScenarios.v1';

export function loadSavedTwinScenarios(): SavedTwinScenario[] {
  try {
    const raw = window.localStorage.getItem(TWIN_SCENARIOS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function saveTwinScenarios(items: SavedTwinScenario[]): void {
  try {
    window.localStorage.setItem(TWIN_SCENARIOS_STORAGE_KEY, JSON.stringify(items.slice(0, 8)));
  } catch {
    // Ignore storage quota errors
  }
}

function minDistanceToLineMeters(lat: number, lng: number, line: TwinLineItem): number {
  let best = haversineMeters(lat, lng, line.lat, line.lng);
  for (const c of line.coords) {
    const d = haversineMeters(lat, lng, c.lat, c.lng);
    if (d < best) {
      best = d;
    }
  }
  return best;
}

export function evaluateTwinDependencies(params: {
  mapData: TwinMapData | null;
  appShelters: ReliefShelter[];
  appRequests: EmergencyRequest[];
  appBlockedRoads: RoadReport[];
  hazard: TwinHazard | null;
  closedLineIds: Set<string>;
}): TwinAnalysisSummary {
  const { mapData, appShelters, appBlockedRoads, hazard, closedLineIds } = params;

  const statusById: Record<string, AssetStatus> = {};
  const closedLines: TwinLineItem[] = [];

  if (mapData) {
    for (const r of mapData.layers.roads) {
      if (closedLineIds.has(r.id)) {
        closedLines.push(r);
      }
    }
    for (const b of mapData.layers.bridges) {
      if (closedLineIds.has(b.id)) {
        closedLines.push(b);
      }
    }
  }

  // Also include verified blocked roads from app data as closed points
  const blockedPoints: TwinCoord[] = appBlockedRoads
    .filter((r) => r.status === 'verified' && Number.isFinite(r.lat) && Number.isFinite(r.lng))
    .map((r) => ({ lat: r.lat, lng: r.lng }));

  const isNearClosedRoadOrBridge = (lat: number, lng: number): boolean => {
    for (const line of closedLines) {
      if (minDistanceToLineMeters(lat, lng, line) <= TWIN_CLOSED_ACCESS_METERS) {
        return true;
      }
    }
    for (const pt of blockedPoints) {
      if (haversineMeters(lat, lng, pt.lat, pt.lng) <= TWIN_CLOSED_ACCESS_METERS) {
        return true;
      }
    }
    return false;
  };

  const isInsideHazard = (lat: number, lng: number): boolean => {
    if (!hazard) {
      return false;
    }
    return haversineMeters(lat, lng, hazard.lat, hazard.lng) <= hazard.radiusMeters;
  };

  const atRiskSubstations: TwinPointItem[] = [];
  const atRiskWaterWorks: TwinPointItem[] = [];

  if (mapData) {
    for (const sub of mapData.layers.substations) {
      const hit = isInsideHazard(sub.lat, sub.lng);
      statusById[sub.id] = hit ? 'at_risk' : 'operating';
      if (hit) {
        atRiskSubstations.push(sub);
      }
    }
    for (const ww of mapData.layers.waterWorks) {
      const hit = isInsideHazard(ww.lat, ww.lng);
      statusById[ww.id] = hit ? 'at_risk' : 'operating';
      if (hit) {
        atRiskWaterWorks.push(ww);
      }
    }
  }

  const nearAtRiskSubstation = (lat: number, lng: number) =>
    atRiskSubstations.some((s) => haversineMeters(lat, lng, s.lat, s.lng) <= TWIN_POWER_LOSS_METERS);

  const nearAtRiskWaterWorks = (lat: number, lng: number) =>
    atRiskWaterWorks.some((w) => haversineMeters(lat, lng, w.lat, w.lng) <= TWIN_WATER_LOSS_METERS);

  const evaluated: EvaluatedFacility[] = [];
  let hospitalsAtRisk = 0;
  let sheltersAtRisk = 0;
  let facilitiesAccessReduced = 0;
  let facilitiesPowerRisk = 0;
  let facilitiesWaterRisk = 0;

  const evaluateItem = (
    item: TwinPointItem,
    kind: EvaluatedFacility['kind']
  ) => {
    const inside = isInsideHazard(item.lat, item.lng);
    const accessReduced = !inside && isNearClosedRoadOrBridge(item.lat, item.lng);
    const status: AssetStatus = inside ? 'at_risk' : accessReduced ? 'access_reduced' : 'operating';
    const mayLosePower = nearAtRiskSubstation(item.lat, item.lng);
    const mayLoseWater = nearAtRiskWaterWorks(item.lat, item.lng);

    statusById[item.id] = status;
    if (status === 'at_risk' && kind === 'hospital') {
      hospitalsAtRisk += 1;
    }
    if (status === 'at_risk' && kind === 'shelter') {
      sheltersAtRisk += 1;
    }
    if (status === 'access_reduced') {
      facilitiesAccessReduced += 1;
    }
    if (mayLosePower) {
      facilitiesPowerRisk += 1;
    }
    if (mayLoseWater) {
      facilitiesWaterRisk += 1;
    }

    evaluated.push({
      id: item.id,
      name: item.name,
      kind,
      lat: item.lat,
      lng: item.lng,
      status,
      mayLosePower,
      mayLoseWater,
      distanceToHazardMeters: hazard
        ? Math.round(haversineMeters(item.lat, item.lng, hazard.lat, hazard.lng))
        : null,
    });
  };

  if (mapData) {
    mapData.layers.hospitals.forEach((h) => evaluateItem(h, 'hospital'));
    mapData.layers.clinics.forEach((c) => evaluateItem(c, 'clinic'));
    mapData.layers.schools.forEach((s) => evaluateItem(s, 'school'));
    mapData.layers.police.forEach((p) => evaluateItem(p, 'police'));
    mapData.layers.fireStations.forEach((f) => evaluateItem(f, 'fire_station'));
    mapData.layers.substations.forEach((sub) => {
      evaluated.push({
        id: sub.id,
        name: sub.name,
        kind: 'substation',
        lat: sub.lat,
        lng: sub.lng,
        status: statusById[sub.id] ?? 'operating',
        mayLosePower: false,
        mayLoseWater: false,
        distanceToHazardMeters: hazard
          ? Math.round(haversineMeters(sub.lat, sub.lng, hazard.lat, hazard.lng))
          : null,
      });
    });
    mapData.layers.waterWorks.forEach((ww) => {
      evaluated.push({
        id: ww.id,
        name: ww.name,
        kind: 'water_works',
        lat: ww.lat,
        lng: ww.lng,
        status: statusById[ww.id] ?? 'operating',
        mayLosePower: false,
        mayLoseWater: false,
        distanceToHazardMeters: hazard
          ? Math.round(haversineMeters(ww.lat, ww.lng, hazard.lat, hazard.lng))
          : null,
      });
    });
  }

  for (const s of appShelters) {
    if (!s.active || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) {
      continue;
    }
    evaluateItem({ id: `shelter-${s.id}`, name: s.name, lat: s.lat, lng: s.lng }, 'shelter');
  }

  // Nearest working hospital and shelter relative to hazard center (or map center)
  const refCenter = hazard ?? mapData?.center ?? null;
  let nearestWorkingHospital: TwinAnalysisSummary['nearestWorkingHospital'] = null;
  let nearestWorkingShelter: TwinAnalysisSummary['nearestWorkingShelter'] = null;

  if (refCenter) {
    const workingHospitals = evaluated
      .filter((f) => f.kind === 'hospital' && f.status !== 'at_risk')
      .map((f) => ({
        name: f.name,
        distanceKm: Number((haversineMeters(refCenter.lat, refCenter.lng, f.lat, f.lng) / 1000).toFixed(2)),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
    nearestWorkingHospital = workingHospitals[0] ?? null;

    const workingShelters = evaluated
      .filter((f) => f.kind === 'shelter' && f.status !== 'at_risk')
      .map((f) => ({
        name: f.name,
        distanceKm: Number((haversineMeters(refCenter.lat, refCenter.lng, f.lat, f.lng) / 1000).toFixed(2)),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
    nearestWorkingShelter = workingShelters[0] ?? null;
  }

  return {
    hospitalsAtRisk,
    sheltersAtRisk,
    facilitiesAccessReduced,
    substationsAtRisk: atRiskSubstations.length,
    facilitiesPowerRisk,
    waterWorksAtRisk: atRiskWaterWorks.length,
    facilitiesWaterRisk,
    closedRoadsOrBridgesCount: closedLines.length + blockedPoints.length,
    nearestWorkingHospital,
    nearestWorkingShelter,
    evaluatedFacilities: evaluated,
    statusById,
  };
}

export async function fetchTwinMapData(
  idToken: string,
  lat: number,
  lng: number,
  radiusMeters: number
): Promise<{ ok: true; data: TwinMapData } | { ok: false; code: string; message: string }> {
  const qs = new URLSearchParams({
    lat: lat.toFixed(5),
    lng: lng.toFixed(5),
    radius: String(Math.min(TWIN_MAX_MAP_RADIUS, Math.round(radiusMeters))),
  });

  try {
    const res = await fetch(`/api/twin-map?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
    });
    const body = (await res.json().catch(() => null)) as
      | (TwinMapData & { error?: string; code?: string })
      | null;
    if (!res.ok) {
      return {
        ok: false,
        code: body?.code ?? `HTTP_${res.status}`,
        message: body?.error ?? 'Unable to load OpenStreetMap data.',
      };
    }
    if (!body?.layers) {
      return { ok: false, code: 'BAD_RESPONSE', message: 'Invalid map data received.' };
    }
    return { ok: true, data: body };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR', message: 'Network error loading map data.' };
  }
}

export interface TwinAiResult {
  explanation: string;
  actions: string[];
  source: 'gemini' | 'template';
}

export function buildTemplateTwinAnalysis(
  summary: TwinAnalysisSummary,
  hazard: TwinHazard | null,
  city: string,
  t: TFunction
): { explanation: string; actions: string[] } {
  const explanation = t('twin.template.explanation', {
    city: city || t('twin.selectedCityFallback'),
    hazard: hazard ? t(`simulator.scenarios.${hazard.type}`) : t('twin.noHazard'),
    hospitals: summary.hospitalsAtRisk,
    shelters: summary.sheltersAtRisk,
    accessReduced: summary.facilitiesAccessReduced,
    powerRisk: summary.facilitiesPowerRisk,
    waterRisk: summary.facilitiesWaterRisk,
  });

  const actions: string[] = [];
  if (summary.nearestWorkingHospital) {
    actions.push(
      t('twin.template.actionHospital', {
        name: summary.nearestWorkingHospital.name,
        km: summary.nearestWorkingHospital.distanceKm,
      })
    );
  }
  if (summary.nearestWorkingShelter) {
    actions.push(
      t('twin.template.actionShelter', {
        name: summary.nearestWorkingShelter.name,
        km: summary.nearestWorkingShelter.distanceKm,
      })
    );
  }
  if (summary.substationsAtRisk > 0 || summary.waterWorksAtRisk > 0) {
    actions.push(
      t('twin.template.actionUtilities', {
        power: summary.substationsAtRisk,
        water: summary.waterWorksAtRisk,
      })
    );
  }
  if (actions.length < 3) {
    actions.push(t('twin.template.actionVerify'));
  }

  return { explanation, actions: actions.slice(0, 3) };
}

export async function requestTwinAiAnalysis(
  idToken: string,
  language: string,
  city: string,
  hazard: TwinHazard | null,
  summary: TwinAnalysisSummary
): Promise<{ ok: true; explanation: string; actions: string[] } | { ok: false; code: string }> {
  const langCode = language.slice(0, 2).toLowerCase();
  const safeLang = langCode === 'hi' || langCode === 'gu' ? langCode : 'en';

  const payload = {
    language: safeLang,
    city: city.slice(0, 60),
    hazardType: hazard?.type ?? 'flood',
    severity: hazard?.severity ?? 'moderate',
    hazardRadiusMeters: hazard?.radiusMeters ?? 0,
    closedRoadsOrBridgesCount: summary.closedRoadsOrBridgesCount,
    hospitalsAtRisk: summary.hospitalsAtRisk,
    sheltersAtRisk: summary.sheltersAtRisk,
    facilitiesAccessReduced: summary.facilitiesAccessReduced,
    substationsAtRisk: summary.substationsAtRisk,
    facilitiesPowerRisk: summary.facilitiesPowerRisk,
    waterWorksAtRisk: summary.waterWorksAtRisk,
    facilitiesWaterRisk: summary.facilitiesWaterRisk,
    nearestWorkingHospital: summary.nearestWorkingHospital?.name ?? null,
    nearestWorkingShelter: summary.nearestWorkingShelter?.name ?? null,
  };

  try {
    const res = await fetch('/api/twin-analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      explanation?: unknown;
      actions?: unknown;
      code?: unknown;
    } | null;

    if (!res.ok) {
      return { ok: false, code: typeof data?.code === 'string' ? data.code : `HTTP_${res.status}` };
    }
    const explanation = typeof data?.explanation === 'string' ? data.explanation.trim() : '';
    const actions = Array.isArray(data?.actions)
      ? data.actions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4)
      : [];
    if (!explanation || actions.length === 0) {
      return { ok: false, code: 'INCOMPLETE' };
    }
    return { ok: true, explanation, actions };
  } catch {
    return { ok: false, code: 'NETWORK_ERROR' };
  }
}
