import type { TFunction } from 'i18next';
import {
  haversineMeters,
  type ReliefResource,
  type ResourceType,
} from './resourceService';
import type { EmergencyRequest } from './requestService';
import type { ReliefShelter } from './shelterService';
import type { RoadReport } from './roadReportService';
import {
  classifyShortageLevel,
  estimateResourceNeed,
  type ShortageLevel,
} from './shortage';

export type ScenarioType = 'flood' | 'building_collapse' | 'fire';
export type ScenarioSeverity = 'mild' | 'moderate' | 'severe';

export const SIM_SCENARIO_TYPES: readonly ScenarioType[] = [
  'flood',
  'building_collapse',
  'fire',
];

export const SIM_SEVERITIES: readonly ScenarioSeverity[] = [
  'mild',
  'moderate',
  'severe',
];

export const SIM_RESOURCE_TYPES = [
  'food_packets',
  'drinking_water',
  'medicine_kit',
  'volunteer_team',
  'rescue_boat',
  'ambulance',
  'search_rescue_team',
  'generator',
] as const;

export type SimResourceType = (typeof SIM_RESOURCE_TYPES)[number];

export const SEVERITY_MULTIPLIER: Record<ScenarioSeverity, number> = {
  mild: 1,
  moderate: 1.6,
  severe: 2.4,
};

export const SCENARIO_EVAC_RATIO: Record<ScenarioType, number> = {
  flood: 0.5,
  building_collapse: 0.7,
  fire: 0.6,
};

const BLOCKED_ROUTE_THRESHOLD_METERS = 1500;
const BLOCKED_AREA_THRESHOLD_METERS = 2000;
const PEOPLE_PER_BATCH_REQUEST = 20;

export interface SimArea {
  id: string;
  name: string;
  lat: number;
  lng: number;
  people: number;
}

export interface SimShelter {
  id: string;
  name: string;
  lat: number;
  lng: number;
  capacity: number;
  occupied: number;
}

export interface SimStockDepot {
  id: string;
  name: string;
  lat: number;
  lng: number;
  stock: Record<SimResourceType, number>;
}

export interface BlockedRoadPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
}

export interface SimulationInput {
  stateCode: string;
  stateName: string;
  city: string;
  scenario: ScenarioType;
  severity: ScenarioSeverity;
  areas: SimArea[];
  shelters: SimShelter[];
  depots: SimStockDepot[];
  blockedPins: BlockedRoadPin[];
}

export interface SimResourceResult {
  resourceType: SimResourceType;
  need: number;
  available: number;
  gap: number;
  level: ShortageLevel;
}

export interface SimShelterResult {
  id: string;
  name: string;
  capacity: number;
  beforeOccupied: number;
  addedPeople: number;
  afterOccupied: number;
  beforeOccupancyPct: number;
  afterOccupancyPct: number;
  freeRemaining: number;
  overcrowded: boolean;
}

export type PriorityReasonKey =
  | 'high_population'
  | 'scenario_hazard'
  | 'near_blocked_road'
  | 'shelter_pressure';

export interface SimPriorityAreaResult {
  id: string;
  name: string;
  people: number;
  score: number;
  unplacedPeople: number;
  nearBlockedRoad: boolean;
  reasons: PriorityReasonKey[];
}

export interface SimTransferPlan {
  id: string;
  resourceType: SimResourceType;
  quantity: number;
  fromName: string;
  toAreaName: string;
  distanceKm: number;
  routeMayBeBlocked: boolean;
}

export interface SimulationResult {
  totalAffectedPeople: number;
  totalDisplacedPeople: number;
  totalShelterCapacity: number;
  totalShelterOccupiedBefore: number;
  totalShelterOccupiedAfter: number;
  peopleWithoutPlace: number;
  evacRatio: number;
  resources: SimResourceResult[];
  shelters: SimShelterResult[];
  priorityAreas: SimPriorityAreaResult[];
  transfers: SimTransferPlan[];
  blockedPinsCount: number;
  blockedTransfersCount: number;
  shortageCount: number;
}

export interface SimAiAnalysis {
  explanation: string;
  actions: string[];
}

export interface SimAnalysisResult {
  analysis: SimAiAnalysis;
  source: 'gemini' | 'template';
  errorCode?: string;
}

export function emptyStockRecord(): Record<SimResourceType, number> {
  return {
    food_packets: 0,
    drinking_water: 0,
    medicine_kit: 0,
    volunteer_team: 0,
    rescue_boat: 0,
    ambulance: 0,
    search_rescue_team: 0,
    generator: 0,
  };
}

function isSimResourceType(value: ResourceType): value is SimResourceType {
  return (SIM_RESOURCE_TYPES as readonly string[]).includes(value);
}

/**
 * Compute shortest distance (in meters) from point P to line segment A-B
 * using a local equirectangular projection suitable for city-scale routing.
 */
function pointToSegmentDistanceMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const refLatRad = (((aLat + bLat + pLat) / 3) * Math.PI) / 180;
  const metersPerDegLat = 111132;
  const metersPerDegLng = 111320 * Math.cos(refLatRad);

  const ax = 0;
  const ay = 0;
  const bx = (bLng - aLng) * metersPerDegLng;
  const by = (bLat - aLat) * metersPerDegLat;
  const px = (pLng - aLng) * metersPerDegLng;
  const py = (pLat - aLat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 0.0001) {
    return Math.hypot(px - ax, py - ay);
  }

  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function isSegmentNearBlockedPin(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  pins: BlockedRoadPin[],
  thresholdMeters: number = BLOCKED_ROUTE_THRESHOLD_METERS
): boolean {
  for (const pin of pins) {
    if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
      continue;
    }
    const dist = pointToSegmentDistanceMeters(
      pin.lat,
      pin.lng,
      fromLat,
      fromLng,
      toLat,
      toLng
    );
    if (dist <= thresholdMeters) {
      return true;
    }
  }
  return false;
}

function getScenarioTypeFactor(scenario: ScenarioType, resourceType: SimResourceType): number {
  if (resourceType === 'rescue_boat') {
    if (scenario === 'flood') {
      return 1;
    }
    return 0;
  }
  if (resourceType === 'search_rescue_team') {
    return scenario === 'building_collapse' ? 1.5 : 1;
  }
  if (resourceType === 'ambulance') {
    return scenario === 'building_collapse' || scenario === 'fire' ? 1.3 : 1;
  }
  return 1;
}

export function estimateAreaResourceNeed(
  areaPeople: number,
  scenario: ScenarioType,
  resourceType: SimResourceType
): number {
  if (areaPeople <= 0) {
    return 0;
  }
  const factor = getScenarioTypeFactor(scenario, resourceType);
  if (factor <= 0) {
    return 0;
  }
  const batchRequests = Math.max(1, Math.ceil(areaPeople / PEOPLE_PER_BATCH_REQUEST));
  const baseNeed = estimateResourceNeed(resourceType, batchRequests, areaPeople);
  return Math.max(0, Math.ceil(baseNeed * factor));
}

export function buildBaselineFromLiveData(params: {
  city: string;
  cityCenter: { lat: number; lng: number };
  requests: EmergencyRequest[];
  resources: ReliefResource[];
  shelters: ReliefShelter[];
  roadReports: RoadReport[];
}): {
  areas: SimArea[];
  shelters: SimShelter[];
  depots: SimStockDepot[];
  blockedPins: BlockedRoadPin[];
  loadedCounts: { requests: number; resources: number; shelters: number; roads: number };
} {
  const { city, cityCenter, requests, resources, shelters, roadReports } = params;
  const cityLower = city.trim().toLowerCase();
  const inCity = (c?: string | null) => (c ?? '').trim().toLowerCase() === cityLower;

  const cityRequests = requests.filter(
    (r) => inCity(r.city) && r.status !== 'cancelled' && r.status !== 'resolved'
  );
  const cityResources = resources.filter((r) => inCity(r.city) && r.active);
  const cityShelters = shelters.filter((s) => inCity(s.city) && s.active);
  const cityRoads = roadReports.filter((r) => inCity(r.city) && r.status === 'verified');

  // Group open requests into ~2km simulation areas
  const areaBuckets: Array<{
    id: string;
    nameCounts: Map<string, { label: string; count: number }>;
    sumLat: number;
    sumLng: number;
    count: number;
    anchorLat: number;
    anchorLng: number;
    people: number;
  }> = [];

  for (const req of cityRequests) {
    const lat = Number.isFinite(req.lat) ? req.lat : cityCenter.lat;
    const lng = Number.isFinite(req.lng) ? req.lng : cityCenter.lng;
    let bucket = areaBuckets.find(
      (b) => haversineMeters(b.anchorLat, b.anchorLng, lat, lng) <= BLOCKED_AREA_THRESHOLD_METERS
    );
    if (!bucket) {
      bucket = {
        id: `area-${areaBuckets.length + 1}`,
        nameCounts: new Map(),
        sumLat: 0,
        sumLng: 0,
        count: 0,
        anchorLat: lat,
        anchorLng: lng,
        people: 0,
      };
      areaBuckets.push(bucket);
    }
    bucket.sumLat += lat;
    bucket.sumLng += lng;
    bucket.count += 1;
    bucket.people += Number.isFinite(req.peopleCount) ? Math.max(0, Math.round(req.peopleCount)) : 0;
    const label = (req.landmark ?? '').trim();
    if (label.length >= 2) {
      const k = label.toLowerCase();
      const prev = bucket.nameCounts.get(k);
      if (prev) {
        prev.count += 1;
      } else {
        bucket.nameCounts.set(k, { label, count: 1 });
      }
    }
  }

  const areas: SimArea[] = areaBuckets.map((b, idx) => {
    let bestName = `${city} Zone ${idx + 1}`;
    let bestCount = 0;
    for (const entry of b.nameCounts.values()) {
      if (entry.count > bestCount) {
        bestCount = entry.count;
        bestName = entry.label;
      }
    }
    return {
      id: b.id,
      name: bestName,
      lat: b.count > 0 ? Number((b.sumLat / b.count).toFixed(5)) : cityCenter.lat,
      lng: b.count > 0 ? Number((b.sumLng / b.count).toFixed(5)) : cityCenter.lng,
      people: b.people,
    };
  });

  const simShelters: SimShelter[] = cityShelters.map((s) => ({
    id: s.id,
    name: s.name,
    lat: Number.isFinite(s.lat) ? s.lat : cityCenter.lat,
    lng: Number.isFinite(s.lng) ? s.lng : cityCenter.lng,
    capacity: Math.max(0, Math.round(s.capacity || 0)),
    occupied: Math.max(0, Math.min(Math.round(s.capacity || 0), Math.round(s.occupied || 0))),
  }));

  // Group live resource stock by depot name/area/coordinates
  const depotMap = new Map<string, SimStockDepot>();
  for (const res of cityResources) {
    if (!isSimResourceType(res.type)) {
      continue;
    }
    const depotLabel = (res.area || res.name || `${city} Depot`).trim();
    const key = depotLabel.toLowerCase();
    let depot = depotMap.get(key);
    if (!depot) {
      depot = {
        id: `depot-${depotMap.size + 1}`,
        name: depotLabel,
        lat: Number.isFinite(res.lat) ? res.lat : cityCenter.lat,
        lng: Number.isFinite(res.lng) ? res.lng : cityCenter.lng,
        stock: emptyStockRecord(),
      };
      depotMap.set(key, depot);
    }
    const avail = Number.isFinite(res.available) ? Math.max(0, Math.round(res.available)) : 0;
    depot.stock[res.type] += avail;
  }

  const depots = Array.from(depotMap.values());

  const blockedPins: BlockedRoadPin[] = cityRoads.map((r, idx) => ({
    id: `road-${r.id}`,
    lat: r.lat,
    lng: r.lng,
    label: (r.area || `Blocked road ${idx + 1}`).trim(),
  }));

  return {
    areas,
    shelters: simShelters,
    depots,
    blockedPins,
    loadedCounts: {
      requests: cityRequests.length,
      resources: cityResources.length,
      shelters: cityShelters.length,
      roads: cityRoads.length,
    },
  };
}

export function createScenarioPresetAreas(
  city: string,
  center: { lat: number; lng: number },
  severity: ScenarioSeverity
): SimArea[] {
  const mult = SEVERITY_MULTIPLIER[severity];
  const baseLabel = city.trim() || 'City';
  return [
    {
      id: 'preset-area-1',
      name: `${baseLabel} North`,
      lat: Number((center.lat + 0.025).toFixed(5)),
      lng: Number((center.lng + 0.01).toFixed(5)),
      people: Math.round(120 * mult),
    },
    {
      id: 'preset-area-2',
      name: `${baseLabel} Central`,
      lat: Number(center.lat.toFixed(5)),
      lng: Number(center.lng.toFixed(5)),
      people: Math.round(180 * mult),
    },
    {
      id: 'preset-area-3',
      name: `${baseLabel} South`,
      lat: Number((center.lat - 0.024).toFixed(5)),
      lng: Number((center.lng - 0.015).toFixed(5)),
      people: Math.round(90 * mult),
    },
  ];
}

export function createDefaultSheltersForCity(
  city: string,
  center: { lat: number; lng: number }
): SimShelter[] {
  const baseLabel = city.trim() || 'City';
  return [
    {
      id: 'preset-shelter-1',
      name: `${baseLabel} Community Hall`,
      lat: Number((center.lat + 0.012).toFixed(5)),
      lng: Number((center.lng - 0.014).toFixed(5)),
      capacity: 250,
      occupied: 60,
    },
    {
      id: 'preset-shelter-2',
      name: `${baseLabel} High School Shelter`,
      lat: Number((center.lat - 0.015).toFixed(5)),
      lng: Number((center.lng + 0.016).toFixed(5)),
      capacity: 200,
      occupied: 40,
    },
  ];
}

export function runDisasterSimulation(input: SimulationInput): SimulationResult {
  const { scenario, severity, areas, shelters, depots, blockedPins } = input;
  const evacRatio = SCENARIO_EVAC_RATIO[scenario];

  // 1. Resource totals (available across all depots vs estimated need across all areas)
  const totalAvailable = emptyStockRecord();
  for (const depot of depots) {
    for (const type of SIM_RESOURCE_TYPES) {
      const val = Number.isFinite(depot.stock[type]) ? Math.max(0, Math.floor(depot.stock[type])) : 0;
      totalAvailable[type] += val;
    }
  }

  const totalNeed = emptyStockRecord();
  const areaNeedMap = new Map<string, Record<SimResourceType, number>>();
  let totalAffectedPeople = 0;

  for (const area of areas) {
    const people = Number.isFinite(area.people) ? Math.max(0, Math.round(area.people)) : 0;
    totalAffectedPeople += people;
    const perArea = emptyStockRecord();
    for (const type of SIM_RESOURCE_TYPES) {
      const n = estimateAreaResourceNeed(people, scenario, type);
      perArea[type] = n;
      totalNeed[type] += n;
    }
    areaNeedMap.set(area.id, perArea);
  }

  const resources: SimResourceResult[] = SIM_RESOURCE_TYPES.map((type) => {
    const need = totalNeed[type];
    const available = totalAvailable[type];
    const gap = Math.max(0, need - available);
    const level = classifyShortageLevel(need, available, available);
    return { resourceType: type, need, available, gap, level };
  });

  const shortageCount = resources.filter((r) => r.level === 'shortage').length;

  // 2. Shelter overcrowding simulation (assign displaced people to nearest shelters with free places)
  const workingShelters = shelters.map((s) => {
    const cap = Math.max(0, Math.round(s.capacity || 0));
    const occ = Math.max(0, Math.min(cap, Math.round(s.occupied || 0)));
    return {
      ...s,
      capacity: cap,
      beforeOccupied: occ,
      addedPeople: 0,
      freeLeft: Math.max(0, cap - occ),
    };
  });

  const areaUnplacedMap = new Map<string, number>();
  let totalDisplacedPeople = 0;
  let peopleWithoutPlace = 0;

  const sortedAreasForShelter = [...areas].sort((a, b) => (b.people || 0) - (a.people || 0));
  for (const area of sortedAreasForShelter) {
    const people = Math.max(0, Math.round(area.people || 0));
    const displaced = Math.ceil(people * evacRatio);
    totalDisplacedPeople += displaced;
    let remaining = displaced;

    const nearestShelters = workingShelters
      .filter((s) => s.freeLeft > 0)
      .sort(
        (a, b) =>
          haversineMeters(area.lat, area.lng, a.lat, a.lng) -
          haversineMeters(area.lat, area.lng, b.lat, b.lng)
      );

    for (const shelter of nearestShelters) {
      if (remaining <= 0) {
        break;
      }
      const placed = Math.min(remaining, shelter.freeLeft);
      shelter.addedPeople += placed;
      shelter.freeLeft -= placed;
      remaining -= placed;
    }

    areaUnplacedMap.set(area.id, remaining);
    peopleWithoutPlace += remaining;
  }

  let totalShelterCapacity = 0;
  let totalShelterOccupiedBefore = 0;
  let totalShelterOccupiedAfter = 0;

  const shelterResults: SimShelterResult[] = workingShelters.map((s) => {
    const afterOccupied = s.beforeOccupied + s.addedPeople;
    const beforePct = s.capacity > 0 ? Math.round((s.beforeOccupied / s.capacity) * 100) : 0;
    const afterPct = s.capacity > 0 ? Math.round((afterOccupied / s.capacity) * 100) : 0;
    totalShelterCapacity += s.capacity;
    totalShelterOccupiedBefore += s.beforeOccupied;
    totalShelterOccupiedAfter += afterOccupied;

    return {
      id: s.id,
      name: s.name,
      capacity: s.capacity,
      beforeOccupied: s.beforeOccupied,
      addedPeople: s.addedPeople,
      afterOccupied,
      beforeOccupancyPct: beforePct,
      afterOccupancyPct: afterPct,
      freeRemaining: s.freeLeft,
      overcrowded: s.capacity > 0 && afterPct >= 95,
    };
  });

  shelterResults.sort((a, b) => b.afterOccupancyPct - a.afterOccupancyPct);

  // 3. Priority areas ranked with reasons
  const maxPeople = Math.max(1, ...areas.map((a) => Math.max(0, a.people || 0)));
  const severityBonus = severity === 'severe' ? 18 : severity === 'moderate' ? 10 : 4;

  const priorityAreas: SimPriorityAreaResult[] = areas.map((area) => {
    const people = Math.max(0, Math.round(area.people || 0));
    const unplaced = areaUnplacedMap.get(area.id) ?? 0;
    const nearBlocked = blockedPins.some(
      (pin) => haversineMeters(area.lat, area.lng, pin.lat, pin.lng) <= BLOCKED_AREA_THRESHOLD_METERS
    );

    const peopleScore = Math.round((people / maxPeople) * 50);
    const blockedScore = nearBlocked ? 17 : 0;
    const shelterScore = unplaced > 0 ? Math.min(15, Math.ceil((unplaced / Math.max(1, people)) * 20)) : 0;
    const score = Math.min(100, peopleScore + severityBonus + blockedScore + shelterScore);

    const reasons: PriorityReasonKey[] = [];
    if (people >= maxPeople * 0.5 && people > 0) {
      reasons.push('high_population');
    }
    if (severity === 'severe' || severity === 'moderate') {
      reasons.push('scenario_hazard');
    }
    if (nearBlocked) {
      reasons.push('near_blocked_road');
    }
    if (unplaced > 0) {
      reasons.push('shelter_pressure');
    }

    return {
      id: area.id,
      name: area.name,
      people,
      score,
      unplacedPeople: unplaced,
      nearBlockedRoad: nearBlocked,
      reasons,
    };
  });

  priorityAreas.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.people - a.people;
  });

  // 4. Redistribution plan (nearest depot first, never exceed available stock, flag blocked pins)
  const workingDepots = depots.map((d) => ({
    ...d,
    remaining: { ...d.stock },
  }));

  const transfers: SimTransferPlan[] = [];
  let transferIdx = 0;

  for (const areaInfo of priorityAreas) {
    const area = areas.find((a) => a.id === areaInfo.id);
    if (!area) {
      continue;
    }
    const needRecord = areaNeedMap.get(area.id);
    if (!needRecord) {
      continue;
    }

    for (const type of SIM_RESOURCE_TYPES) {
      let remainingNeed = needRecord[type];
      if (remainingNeed <= 0) {
        continue;
      }

      const candidateDepots = workingDepots
        .filter((d) => d.remaining[type] > 0)
        .map((d) => ({
          depot: d,
          distanceMeters: haversineMeters(d.lat, d.lng, area.lat, area.lng),
        }))
        .sort((a, b) => a.distanceMeters - b.distanceMeters);

      for (const { depot, distanceMeters } of candidateDepots) {
        if (remainingNeed <= 0) {
          break;
        }
        const availHere = Math.max(0, Math.floor(depot.remaining[type]));
        if (availHere <= 0) {
          continue;
        }
        const qty = Math.min(remainingNeed, availHere);
        depot.remaining[type] -= qty;
        remainingNeed -= qty;
        transferIdx += 1;

        const routeMayBeBlocked = isSegmentNearBlockedPin(
          depot.lat,
          depot.lng,
          area.lat,
          area.lng,
          blockedPins
        );

        transfers.push({
          id: `tx-${transferIdx}`,
          resourceType: type,
          quantity: qty,
          fromName: depot.name,
          toAreaName: area.name,
          distanceKm: Number((distanceMeters / 1000).toFixed(1)),
          routeMayBeBlocked,
        });
      }
    }
  }

  const blockedTransfersCount = transfers.filter((tx) => tx.routeMayBeBlocked).length;

  return {
    totalAffectedPeople,
    totalDisplacedPeople,
    totalShelterCapacity,
    totalShelterOccupiedBefore,
    totalShelterOccupiedAfter,
    peopleWithoutPlace,
    evacRatio,
    resources,
    shelters: shelterResults,
    priorityAreas,
    transfers,
    blockedPinsCount: blockedPins.length,
    blockedTransfersCount,
    shortageCount,
  };
}

export function buildTemplateSimulationAnalysis(
  result: SimulationResult,
  input: SimulationInput,
  t: TFunction
): SimAiAnalysis {
  const shortages = result.resources
    .filter((r) => r.level === 'shortage')
    .sort((a, b) => b.gap - a.gap);
  const overcrowdedCount = result.shelters.filter((s) => s.overcrowded).length;

  const explanation = t('simulator.template.explanation', {
    scenario: t(`simulator.scenarios.${input.scenario}`),
    severity: t(`simulator.severities.${input.severity}`),
    city: input.city || t('simulator.selectedCityFallback'),
    people: result.totalAffectedPeople,
    shortages: shortages.length,
    unplaced: result.peopleWithoutPlace,
    overcrowded: overcrowdedCount,
  });

  const actions: string[] = [];
  if (shortages.length > 0) {
    const top = shortages[0];
    actions.push(
      t('simulator.template.actionShortage', {
        resource: t(`resources.types.${top.resourceType}`),
        gap: top.gap,
        need: top.need,
      })
    );
  } else {
    actions.push(t('simulator.template.actionStockOk'));
  }

  if (result.peopleWithoutPlace > 0) {
    actions.push(
      t('simulator.template.actionShelter', {
        unplaced: result.peopleWithoutPlace,
        overcrowded: overcrowdedCount,
      })
    );
  }

  if (result.blockedTransfersCount > 0) {
    actions.push(
      t('simulator.template.actionBlockedRoutes', {
        count: result.blockedTransfersCount,
      })
    );
  }

  if (actions.length < 3) {
    actions.push(t('simulator.template.actionSimulationNote'));
  }

  return { explanation, actions: actions.slice(0, 3) };
}

const CLIENT_SIM_TIMEOUT_MS = 40000;

export async function requestSimulationAnalysis(
  idToken: string,
  language: string,
  input: SimulationInput,
  result: SimulationResult
): Promise<{ ok: true; analysis: SimAiAnalysis } | { ok: false; errorCode: string }> {
  const langCode = language.slice(0, 2).toLowerCase();
  const safeLang = langCode === 'hi' || langCode === 'gu' ? langCode : 'en';

  // Strictly aggregated non-personal numbers only
  const payload = {
    language: safeLang,
    scenario: input.scenario,
    severity: input.severity,
    state: input.stateName.slice(0, 60),
    city: input.city.slice(0, 60),
    totalAffectedPeople: result.totalAffectedPeople,
    totalDisplacedPeople: result.totalDisplacedPeople,
    totalShelterCapacity: result.totalShelterCapacity,
    peopleWithoutPlace: result.peopleWithoutPlace,
    overcrowdedSheltersCount: result.shelters.filter((s) => s.overcrowded).length,
    blockedPinsCount: result.blockedPinsCount,
    blockedTransfersCount: result.blockedTransfersCount,
    resources: result.resources.map((r) => ({
      type: r.resourceType,
      need: r.need,
      available: r.available,
      gap: r.gap,
      level: r.level,
    })),
    topPriorityAreas: result.priorityAreas.slice(0, 5).map((a) => ({
      area: a.name.slice(0, 60),
      people: a.people,
      score: a.score,
      unplacedPeople: a.unplacedPeople,
      nearBlockedRoad: a.nearBlockedRoad,
    })),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_SIM_TIMEOUT_MS);

  try {
    const res = await fetch('/api/simulate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => null)) as {
      explanation?: unknown;
      actions?: unknown;
      code?: unknown;
    } | null;

    if (!res.ok) {
      const code = typeof data?.code === 'string' && data.code ? data.code : `HTTP_${res.status}`;
      return { ok: false, errorCode: code };
    }

    const explanation = typeof data?.explanation === 'string' ? data.explanation.trim() : '';
    const actions = Array.isArray(data?.actions)
      ? data.actions
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .slice(0, 4)
      : [];

    if (!explanation || actions.length === 0) {
      return { ok: false, errorCode: 'INCOMPLETE_ANALYSIS' };
    }

    return { ok: true, analysis: { explanation, actions } };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return { ok: false, errorCode: isAbort ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}
