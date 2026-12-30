import type { TFunction } from 'i18next';
import { getEffectivePriority, type EmergencyRequest } from './requestService';
import { haversineMeters, type ResourceAssignment } from './resourceService';
import type { ReliefShelter } from './shelterService';
import type { RoadReport } from './roadReportService';

export type ImpactTimeRange = '24h' | '7d';
export type ImpactLevel = 'severe' | 'high' | 'moderate' | 'low';

export const SERVICE_DISRUPTION_TYPES = [
  'electricity',
  'drinking_water',
  'mobile_network',
  'hospital',
  'transport',
] as const;

export type ServiceDisruptionType = (typeof SERVICE_DISRUPTION_TYPES)[number];

export const HOUSEHOLD_SIZE_ASSUMPTION = 4.4;
export const IMPACT_AREA_RADIUS_METERS = 2000;

export const IMPACT_LEVEL_HEX: Record<ImpactLevel, string> = {
  severe: '#DC2626',
  high: '#EA580C',
  moderate: '#D97706',
  low: '#2563EB',
};

const TIME_RANGE_MS: Record<ImpactTimeRange, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

const DISRUPTION_KEYWORDS: Record<ServiceDisruptionType, readonly string[]> = {
  electricity: [
    'electricity',
    'power cut',
    'power outage',
    'no power',
    'blackout',
    'electric',
    'transformer',
    'pole fallen',
    'live wire',
    'short circuit',
    'बिजली',
    'लाइट',
    'करंट',
    'पावर कट',
    'विद्युत',
    'ट्रांसफार्मर',
    'तार',
    'વીજળી',
    'લાઈટ',
    'લાઇટ',
    'કરંટ',
    'પાવર કટ',
    'ટ્રાન્સફોર્મર',
    'વાયર',
  ],
  drinking_water: [
    'drinking water',
    'water supply',
    'no water',
    'tap water',
    'clean water',
    'pipeline',
    'water shortage',
    'contaminated water',
    'water tank',
    'पीने का पानी',
    'पेयजल',
    'पानी की कमी',
    'पानी नहीं',
    'नल',
    'पाइपलाइन',
    'दूषित पानी',
    'પીવાનું પાણી',
    'પાણીની અછત',
    'પાણી નથી',
    'નળ',
    'પાઇપલાઇન',
    'દૂષિત પાણી',
    'જળ પુરવઠો',
  ],
  mobile_network: [
    'mobile network',
    'no network',
    'no signal',
    'phone down',
    'internet down',
    'tower down',
    'telecom',
    'communication',
    'network down',
    'signal down',
    'wifi',
    'मोबाइल नेटवर्क',
    'नेटवर्क नहीं',
    'सिग्नल नहीं',
    'इंटरनेट',
    'टावर',
    'संपर्क नहीं',
    'फोन नहीं',
    'મોબાઇલ નેટવર્ક',
    'નેટવર્ક નથી',
    'સિગ્નલ નથી',
    'ઇન્ટરનેટ',
    'ટાવર',
    'સંપર્ક નથી',
    'ફોન નથી',
  ],
  hospital: [
    'hospital',
    'clinic',
    'phc',
    'medical center',
    'icu',
    'oxygen',
    'doctor',
    'healthcare',
    'health centre',
    'अस्पताल',
    'हॉस्पिटल',
    'क्लिनिक',
    'दवाखाना',
    'डॉक्टर',
    'ऑक्सीजन',
    'आईसीयू',
    'चिकित्सा',
    'હોસ્પિટલ',
    'દવાખાનું',
    'ક્લિનિક',
    'ડોક્ટર',
    'ઓક્સિજન',
    'આઈસીયુ',
    'સારવાર',
  ],
  transport: [
    'transport',
    'bus',
    'train',
    'railway',
    'highway',
    'bridge',
    'traffic',
    'cut off',
    'stranded',
    'marooned',
    'road washed',
    'परिवहन',
    'बस',
    'ट्रेन',
    'रेल',
    'पुल',
    'हाईवे',
    'रास्ता बंद',
    'संपर्क कटा',
    'फंसे',
    'फँसे',
    'यातायात',
    'વાહનવ્યવહાર',
    'બસ',
    'ટ્રેન',
    'રેલ',
    'પુલ',
    'હાઇવે',
    'રસ્તો બંધ',
    'સંપર્ક કપાયો',
    'ફસાયા',
    'ટ્રાફિક',
  ],
};

export function detectServiceDisruptions(
  text: string,
  category?: string | null
): ServiceDisruptionType[] {
  const haystack = (text ?? '').toLowerCase();
  const found: ServiceDisruptionType[] = [];

  for (const type of SERVICE_DISRUPTION_TYPES) {
    if (type === 'drinking_water' && category === 'water') {
      found.push(type);
      continue;
    }
    const keywords = DISRUPTION_KEYWORDS[type];
    if (keywords.some((kw) => haystack.includes(kw))) {
      found.push(type);
    }
  }

  return found;
}

export function classifyImpactLevel(score: number): ImpactLevel {
  if (score >= 75) {
    return 'severe';
  }
  if (score >= 50) {
    return 'high';
  }
  if (score >= 25) {
    return 'moderate';
  }
  return 'low';
}

export interface ImpactScoreBreakdown {
  people: number; // 0-30
  critical: number; // 0-25
  collapseOrFire: number; // 0-20
  blockedRoads: number; // 0-15
  disruptions: number; // 0-10
  total: number; // 0-100
}

export interface ImpactAreaSummary {
  id: string;
  areaName: string;
  city: string;
  stateName: string;
  lat: number;
  lng: number;
  score: number;
  level: ImpactLevel;
  breakdown: ImpactScoreBreakdown;
  // Kept strictly separate inside each area
  verifiedResolvedRequests: number;
  verifiedBlockedRoads: number;
  reportedPeopleOpen: number;
  reportedCriticalOpen: number;
  reportedCollapseOrFire: number;
  unverifiedRoadReports: number;
  disruptionTypes: ServiceDisruptionType[];
  estimatedHouseholds: number;
}

export interface VerifiedImpactSection {
  blockedRoads: number;
  shelterOccupied: number;
  shelterCapacity: number;
  shelterFreePlaces: number;
  resolvedRequests: number;
  assignedResourceUnits: number;
  activeOfficialAlerts: number;
}

export interface ReportedImpactSection {
  peopleInOpenRequests: number;
  openRequestsCount: number;
  unverifiedRoadReports: number;
  collapseOrFireReports: number;
  disruptionCounts: Record<ServiceDisruptionType, number>;
  totalDisruptionReports: number;
}

export interface EstimatedImpactSection {
  householdAssumption: number;
  estimatedHouseholds: number;
  shelterPlacesNeeded: number;
  shelterFreePlacesAvailable: number;
  shelterPlacesGap: number;
}

export interface ImpactEstimatorResult {
  timeRange: ImpactTimeRange;
  verified: VerifiedImpactSection;
  reported: ReportedImpactSection;
  estimated: EstimatedImpactSection;
  areas: ImpactAreaSummary[];
  excludedDuplicatesCount: number;
}

function normalizeGeoKey(stateName: string, city: string): string {
  return `${stateName.trim().toLowerCase()}||${city.trim().toLowerCase()}`;
}

function getReqCreatedMs(req: EmergencyRequest): number {
  return req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? 0;
}

function getReqUpdatedMs(req: EmergencyRequest): number {
  return req.updatedAt?.toMillis() ?? req.createdAt?.toMillis() ?? 0;
}

function pickAreaName(labels: string[], fallbackCity: string): string {
  const counts = new Map<string, { display: string; count: number }>();
  for (const raw of labels) {
    const trimmed = (raw ?? '').trim();
    if (trimmed.length < 2) {
      continue;
    }
    const key = trimmed.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { display: trimmed, count: 1 });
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

interface AreaBucket {
  id: string;
  anchorLat: number;
  anchorLng: number;
  stateName: string;
  city: string;
  geoKey: string;
  sumLat: number;
  sumLng: number;
  pointCount: number;
  labels: string[];
  verifiedResolvedRequests: number;
  verifiedBlockedRoads: number;
  reportedPeopleOpen: number;
  reportedCriticalOpen: number;
  reportedCollapseOrFire: number;
  unverifiedRoadReports: number;
  disruptionSet: Set<ServiceDisruptionType>;
}

export function calculateDisasterImpact(params: {
  requests: EmergencyRequest[];
  roadReports: RoadReport[];
  shelters: ReliefShelter[];
  assignments: ResourceAssignment[];
  duplicateIds: Set<string>;
  selectedCity: string;
  timeRange: ImpactTimeRange;
  activeOfficialAlertsCount: number;
  nowMs: number;
}): ImpactEstimatorResult {
  const {
    requests,
    roadReports,
    shelters,
    assignments,
    duplicateIds,
    selectedCity,
    timeRange,
    activeOfficialAlertsCount,
    nowMs,
  } = params;

  const cityFilterLower = selectedCity !== 'all' ? selectedCity.trim().toLowerCase() : '';
  const windowStart = nowMs - TIME_RANGE_MS[timeRange];

  const matchesCity = (city: string) =>
    !cityFilterLower || city.trim().toLowerCase() === cityFilterLower;

  // --- VERIFIED SECTION ---
  let shelterOccupied = 0;
  let shelterCapacity = 0;
  for (const shelter of shelters) {
    if (!shelter.active || !matchesCity(shelter.city)) {
      continue;
    }
    const cap = Number.isFinite(shelter.capacity) ? Math.max(0, shelter.capacity) : 0;
    const occ = Number.isFinite(shelter.occupied) ? Math.max(0, Math.min(cap, shelter.occupied)) : 0;
    shelterCapacity += cap;
    shelterOccupied += occ;
  }
  const shelterFreePlaces = Math.max(0, shelterCapacity - shelterOccupied);

  let verifiedBlockedRoads = 0;
  let unverifiedRoadReports = 0;
  const relevantRoads: RoadReport[] = [];
  for (const report of roadReports) {
    if (!matchesCity(report.city) || report.status === 'cleared') {
      continue;
    }
    relevantRoads.push(report);
    if (report.status === 'verified') {
      verifiedBlockedRoads += 1;
    } else if (report.status === 'reported') {
      unverifiedRoadReports += 1;
    }
  }

  let assignedResourceUnits = 0;
  for (const asg of assignments) {
    if (asg.status !== 'active' || !matchesCity(asg.city)) {
      continue;
    }
    assignedResourceUnits += Number.isFinite(asg.quantity) ? Math.max(0, asg.quantity) : 0;
  }

  // --- REQUESTS (skip cancelled & possible duplicates) ---
  let resolvedRequests = 0;
  let peopleInOpenRequests = 0;
  let openRequestsCount = 0;
  let collapseOrFireReports = 0;
  let shelterPlacesNeeded = 0;
  let excludedDuplicatesCount = 0;

  const disruptionCounts: Record<ServiceDisruptionType, number> = {
    electricity: 0,
    drinking_water: 0,
    mobile_network: 0,
    hospital: 0,
    transport: 0,
  };
  let totalDisruptionReports = 0;

  const areaBuckets: AreaBucket[] = [];
  const findOrCreateArea = (
    id: string,
    stateName: string,
    city: string,
    lat: number,
    lng: number
  ): AreaBucket => {
    const cleanState = stateName.trim() || 'Unknown';
    const cleanCity = city.trim() || 'Unknown';
    const geoKey = normalizeGeoKey(cleanState, cleanCity);

    for (const bucket of areaBuckets) {
      if (bucket.geoKey !== geoKey) {
        continue;
      }
      if (haversineMeters(bucket.anchorLat, bucket.anchorLng, lat, lng) <= IMPACT_AREA_RADIUS_METERS) {
        return bucket;
      }
    }

    const created: AreaBucket = {
      id,
      anchorLat: lat,
      anchorLng: lng,
      stateName: cleanState,
      city: cleanCity,
      geoKey,
      sumLat: 0,
      sumLng: 0,
      pointCount: 0,
      labels: [],
      verifiedResolvedRequests: 0,
      verifiedBlockedRoads: 0,
      reportedPeopleOpen: 0,
      reportedCriticalOpen: 0,
      reportedCollapseOrFire: 0,
      unverifiedRoadReports: 0,
      disruptionSet: new Set<ServiceDisruptionType>(),
    };
    areaBuckets.push(created);
    return created;
  };

  for (const req of requests) {
    if (req.status === 'cancelled' || !matchesCity(req.city)) {
      continue;
    }

    const timeMs = req.status === 'resolved' ? getReqUpdatedMs(req) : getReqCreatedMs(req);
    if (!timeMs || timeMs < windowStart) {
      continue;
    }

    if (duplicateIds.has(req.id)) {
      excludedDuplicatesCount += 1;
      continue;
    }

    const hasCoords = Number.isFinite(req.lat) && Number.isFinite(req.lng);
    const bucket = hasCoords
      ? findOrCreateArea(req.id, req.stateName, req.city, req.lat, req.lng)
      : null;

    if (bucket) {
      bucket.sumLat += req.lat;
      bucket.sumLng += req.lng;
      bucket.pointCount += 1;
      if (req.landmark?.trim()) {
        bucket.labels.push(req.landmark);
      }
    }

    if (req.status === 'resolved') {
      resolvedRequests += 1;
      if (bucket) {
        bucket.verifiedResolvedRequests += 1;
      }
      continue;
    }

    // Open citizen requests (pending or assigned) -> Reported, not verified
    const people = Number.isFinite(req.peopleCount) ? Math.max(0, req.peopleCount) : 0;
    openRequestsCount += 1;
    peopleInOpenRequests += people;

    if (req.category === 'shelter') {
      shelterPlacesNeeded += Math.ceil(people);
    }

    const isCollapseOrFire = req.category === 'building_collapse' || req.category === 'fire';
    if (isCollapseOrFire) {
      collapseOrFireReports += 1;
    }

    const effectivePriority = getEffectivePriority(req, nowMs);
    const disruptions = detectServiceDisruptions(
      `${req.description ?? ''} ${req.landmark ?? ''}`,
      req.category
    );
    if (disruptions.length > 0) {
      totalDisruptionReports += 1;
      for (const dt of disruptions) {
        disruptionCounts[dt] += 1;
      }
    }

    if (bucket) {
      bucket.reportedPeopleOpen += people;
      if (effectivePriority === 'critical') {
        bucket.reportedCriticalOpen += 1;
      }
      if (isCollapseOrFire) {
        bucket.reportedCollapseOrFire += 1;
      }
      for (const dt of disruptions) {
        bucket.disruptionSet.add(dt);
      }
    }
  }

  // Fold active road reports into ~2 km areas
  for (const report of relevantRoads) {
    if (!Number.isFinite(report.lat) || !Number.isFinite(report.lng)) {
      continue;
    }
    const bucket = findOrCreateArea(
      `road-${report.id}`,
      report.stateName,
      report.city,
      report.lat,
      report.lng
    );
    bucket.sumLat += report.lat;
    bucket.sumLng += report.lng;
    bucket.pointCount += 1;
    if (report.area?.trim()) {
      bucket.labels.push(report.area);
    }

    if (report.status === 'verified') {
      bucket.verifiedBlockedRoads += 1;
    } else if (report.status === 'reported') {
      bucket.unverifiedRoadReports += 1;
    }

    const disruptions = detectServiceDisruptions(report.description);
    for (const dt of disruptions) {
      bucket.disruptionSet.add(dt);
      if (report.status === 'reported') {
        disruptionCounts[dt] += 1;
      }
    }
    if (report.status === 'reported' && disruptions.length > 0) {
      totalDisruptionReports += 1;
    }
  }

  // Build scored area summaries
  const areas: ImpactAreaSummary[] = areaBuckets.map((b) => {
    const disruptionTypes = Array.from(b.disruptionSet);
    const peopleScore = Math.min(30, Math.round((b.reportedPeopleOpen / 50) * 30));
    const criticalScore = Math.min(25, b.reportedCriticalOpen * 9);
    const collapseFireScore = Math.min(20, b.reportedCollapseOrFire * 10);
    const blockedRoadsScore = Math.min(
      15,
      b.verifiedBlockedRoads * 8 + b.unverifiedRoadReports * 4
    );
    const disruptionsScore = Math.min(10, disruptionTypes.length * 2);
    const total = Math.min(
      100,
      peopleScore + criticalScore + collapseFireScore + blockedRoadsScore + disruptionsScore
    );

    return {
      id: b.id,
      areaName: pickAreaName(b.labels, b.city),
      city: b.city,
      stateName: b.stateName,
      lat: b.pointCount > 0 ? b.sumLat / b.pointCount : b.anchorLat,
      lng: b.pointCount > 0 ? b.sumLng / b.pointCount : b.anchorLng,
      score: total,
      level: classifyImpactLevel(total),
      breakdown: {
        people: peopleScore,
        critical: criticalScore,
        collapseOrFire: collapseFireScore,
        blockedRoads: blockedRoadsScore,
        disruptions: disruptionsScore,
        total,
      },
      verifiedResolvedRequests: b.verifiedResolvedRequests,
      verifiedBlockedRoads: b.verifiedBlockedRoads,
      reportedPeopleOpen: b.reportedPeopleOpen,
      reportedCriticalOpen: b.reportedCriticalOpen,
      reportedCollapseOrFire: b.reportedCollapseOrFire,
      unverifiedRoadReports: b.unverifiedRoadReports,
      disruptionTypes,
      estimatedHouseholds:
        b.reportedPeopleOpen > 0
          ? Number((b.reportedPeopleOpen / HOUSEHOLD_SIZE_ASSUMPTION).toFixed(1))
          : 0,
    };
  });

  areas.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.reportedPeopleOpen - a.reportedPeopleOpen;
  });

  const estimatedHouseholds =
    peopleInOpenRequests > 0
      ? Number((peopleInOpenRequests / HOUSEHOLD_SIZE_ASSUMPTION).toFixed(1))
      : 0;

  return {
    timeRange,
    verified: {
      blockedRoads: verifiedBlockedRoads,
      shelterOccupied,
      shelterCapacity,
      shelterFreePlaces,
      resolvedRequests,
      assignedResourceUnits,
      activeOfficialAlerts: Math.max(0, activeOfficialAlertsCount),
    },
    reported: {
      peopleInOpenRequests,
      openRequestsCount,
      unverifiedRoadReports,
      collapseOrFireReports,
      disruptionCounts,
      totalDisruptionReports,
    },
    estimated: {
      householdAssumption: HOUSEHOLD_SIZE_ASSUMPTION,
      estimatedHouseholds,
      shelterPlacesNeeded,
      shelterFreePlacesAvailable: shelterFreePlaces,
      shelterPlacesGap: Math.max(0, shelterPlacesNeeded - shelterFreePlaces),
    },
    areas,
    excludedDuplicatesCount,
  };
}

export interface ImpactAiSummarySections {
  verified: string;
  reported: string;
  estimated: string;
}

export interface ImpactSummaryResult {
  sections: ImpactAiSummarySections;
  source: 'gemini' | 'template';
  errorCode?: string;
}

export function buildTemplateImpactSummary(
  result: ImpactEstimatorResult,
  t: TFunction
): ImpactAiSummarySections {
  return {
    verified: t('impact.template.verified', {
      roads: result.verified.blockedRoads,
      occupied: result.verified.shelterOccupied,
      free: result.verified.shelterFreePlaces,
      resolved: result.verified.resolvedRequests,
      assigned: result.verified.assignedResourceUnits,
      alerts: result.verified.activeOfficialAlerts,
    }),
    reported: t('impact.template.reported', {
      people: result.reported.peopleInOpenRequests,
      requests: result.reported.openRequestsCount,
      unverifiedRoads: result.reported.unverifiedRoadReports,
      collapseFire: result.reported.collapseOrFireReports,
      disruptions: result.reported.totalDisruptionReports,
    }),
    estimated: t('impact.template.estimated', {
      households: result.estimated.estimatedHouseholds,
      assumption: result.estimated.householdAssumption,
      needed: result.estimated.shelterPlacesNeeded,
      available: result.estimated.shelterFreePlacesAvailable,
      gap: result.estimated.shelterPlacesGap,
    }),
  };
}

const CLIENT_SUMMARY_TIMEOUT_MS = 40000;

export async function requestImpactSummary(
  idToken: string,
  language: string,
  result: ImpactEstimatorResult,
  scopeLabel: string
): Promise<{ ok: true; sections: ImpactAiSummarySections } | { ok: false; errorCode: string }> {
  const langCode = language.slice(0, 2).toLowerCase();
  const safeLang = langCode === 'hi' || langCode === 'gu' ? langCode : 'en';

  // Strictly aggregated non-personal numbers only
  const payload = {
    language: safeLang,
    timeRange: result.timeRange,
    scope: scopeLabel.slice(0, 80),
    verified: result.verified,
    reported: {
      peopleInOpenRequests: result.reported.peopleInOpenRequests,
      openRequestsCount: result.reported.openRequestsCount,
      unverifiedRoadReports: result.reported.unverifiedRoadReports,
      collapseOrFireReports: result.reported.collapseOrFireReports,
      totalDisruptionReports: result.reported.totalDisruptionReports,
      disruptionCounts: result.reported.disruptionCounts,
    },
    estimated: result.estimated,
    topAreas: result.areas.slice(0, 8).map((a) => ({
      area: a.areaName.slice(0, 60),
      city: a.city.slice(0, 60),
      score: a.score,
      level: a.level,
      verifiedBlockedRoads: a.verifiedBlockedRoads,
      reportedPeopleOpen: a.reportedPeopleOpen,
      unverifiedRoadReports: a.unverifiedRoadReports,
    })),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_SUMMARY_TIMEOUT_MS);

  try {
    const res = await fetch('/api/impact-summary', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => null)) as {
      sections?: Partial<ImpactAiSummarySections>;
      code?: unknown;
    } | null;

    if (!res.ok) {
      const code = typeof data?.code === 'string' && data.code ? data.code : `HTTP_${res.status}`;
      return { ok: false, errorCode: code };
    }

    const v = typeof data?.sections?.verified === 'string' ? data.sections.verified.trim() : '';
    const r = typeof data?.sections?.reported === 'string' ? data.sections.reported.trim() : '';
    const e = typeof data?.sections?.estimated === 'string' ? data.sections.estimated.trim() : '';

    if (!v || !r || !e) {
      return { ok: false, errorCode: 'INCOMPLETE_SUMMARY' };
    }

    return { ok: true, sections: { verified: v, reported: r, estimated: e } };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return { ok: false, errorCode: isAbort ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}
