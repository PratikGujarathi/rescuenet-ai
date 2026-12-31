import {
  getEffectivePriority,
  getLiveScoreBreakdown,
  type EmergencyRequest,
} from './requestService';
import {
  haversineMeters,
  RESOURCE_TYPES,
  type ReliefResource,
  type ResourceAssignment,
  type ResourceType,
} from './resourceService';
import { getAvailablePlaces, getShelterWaterStatus, type ReliefShelter } from './shelterService';
import type { RoadReport } from './roadReportService';
import type { MissingPersonCase } from './missingPersonsService';
import { getRequestEscalationState } from './escalation';
import { detectPossibleDuplicates } from './clustering';
import { calculateResourceShortages, type ResourceShortageRow } from './shortage';
import { calculateDemandForecast, type ForecastItemRow } from './forecasting';
import type { TriagePriority } from './scoring';

export type CopilotReadTool =
  | 'get_unresolved_requests'
  | 'get_available_resources'
  | 'get_low_water_shelters'
  | 'get_verification_queue'
  | 'get_shortages_and_forecast'
  | 'get_situation_report';

export type CopilotActionTool =
  | 'assign_resource'
  | 'resolve_request'
  | 'verify_road_report'
  | 'clear_road_report'
  | 'verify_missing_person';

export type CopilotToolName = CopilotReadTool | CopilotActionTool;

export type CopilotOutcome = 'tool_call' | 'clarify' | 'unsupported';

export type CopilotVerificationItemType =
  | 'all'
  | 'road_reports'
  | 'missing_persons'
  | 'requests_review';

export type CopilotRequestSelector = 'latest' | 'oldest' | 'highest_score';

export interface CopilotParams {
  city?: string;
  priority?: 'all' | TriagePriority;
  resourceType?: 'all' | ResourceType;
  itemType?: CopilotVerificationItemType;
  requestShortId?: string;
  requestSelector?: CopilotRequestSelector;
  requestPriority?: 'all' | TriagePriority;
  resourceRef?: string;
  quantity?: number;
  roadRef?: string;
  missingRef?: string;
  missingParam?: string;
}

export interface CopilotDecision {
  outcome: CopilotOutcome;
  tool: CopilotToolName | null;
  params: CopilotParams;
  message: string;
  source: 'gemini' | 'template';
  errorCode?: string;
}

export interface CopilotCatalog {
  cities: string[];
  openRequestShortIds: string[];
  resourceRefs: Array<{ ref: string; type: ResourceType; available: number; city: string }>;
  roadReportRefs: Array<{ ref: string; status: string; city: string }>;
  missingCaseRefs: Array<{ ref: string; status: string; city: string }>;
}

export interface CopilotCatalogMaps {
  requestsByShortId: Map<string, EmergencyRequest>;
  resourcesByRef: Map<string, ReliefResource>;
  roadReportsByRef: Map<string, RoadReport>;
  missingCasesByRef: Map<string, MissingPersonCase>;
}

export interface CopilotLiveData {
  requests: EmergencyRequest[];
  resources: ReliefResource[];
  assignments: ResourceAssignment[];
  shelters: ReliefShelter[];
  roadReports: RoadReport[];
  missingCases: MissingPersonCase[];
}

export interface CopilotMapMarker {
  id: string;
  lat: number;
  lng: number;
  kind: 'request' | 'resource' | 'shelter' | 'road';
  title: string;
  subtitle: string;
  priority?: TriagePriority | null;
  linkTo: string;
}

export interface CopilotResultItem {
  id: string;
  ref?: string;
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: 'red' | 'orange' | 'amber' | 'blue' | 'emerald' | 'slate';
  meta?: string[];
  linkTo: string;
}

export interface CopilotSituationReport {
  generatedAtIso: string;
  cityFilter: string | null;
  verified: {
    verifiedBlockedRoads: number;
    sheltersCount: number;
    shelterOccupied: number;
    shelterCapacity: number;
    shelterFree: number;
    lowWaterShelters: number;
    resolvedToday: number;
    activeAssignedUnits: number;
    verifiedMissingCases: number;
  };
  reported: {
    openRequests: number;
    criticalOpen: number;
    escalatedOpen: number;
    peopleInOpenRequests: number;
    unverifiedRoadReports: number;
    pendingMissingCases: number;
    requestsNeedingReview: number;
    possibleDuplicatesExcluded: number;
  };
}

export interface CopilotExecutionResult {
  tool: CopilotReadTool;
  cityFilter: string | null;
  items: CopilotResultItem[];
  mapMarkers: CopilotMapMarker[];
  shortageRows?: ResourceShortageRow[];
  forecastWarnings?: ForecastItemRow[];
  noWaterDataCount?: number;
  situationReport?: CopilotSituationReport;
}

export interface CopilotResourceCandidate {
  resource: ReliefResource;
  distanceKm: number | null;
}

export type CopilotPendingAction =
  | {
      tool: 'assign_resource';
      request: EmergencyRequest;
      resource: ReliefResource;
      candidates: CopilotResourceCandidate[];
      quantity: number;
      distanceKm: number | null;
      linkTo: string;
    }
  | {
      tool: 'resolve_request';
      request: EmergencyRequest;
      activeAssignmentCount: number;
      linkTo: string;
    }
  | {
      tool: 'verify_road_report' | 'clear_road_report';
      report: RoadReport;
      roadRef: string;
      linkTo: string;
    }
  | {
      tool: 'verify_missing_person';
      record: MissingPersonCase;
      missingRef: string;
      requiresAdultPublishConsent: boolean;
      linkTo: string;
    };

export type CopilotPendingActionResult =
  | { ok: true; action: CopilotPendingAction }
  | { ok: false; messageKey: string; messageVars?: Record<string, string | number> };

export interface CopilotActivityItem {
  id: string;
  timestampIso: string;
  command: string;
  outcome: CopilotOutcome | 'executed' | 'cancelled' | 'error';
  tool: CopilotToolName | null;
  source: 'gemini' | 'template' | 'user';
  summary: string;
}

const ACTION_TOOLS: ReadonlySet<CopilotToolName> = new Set<CopilotActionTool>([
  'assign_resource',
  'resolve_request',
  'verify_road_report',
  'clear_road_report',
  'verify_missing_person',
]);

export function isActionTool(tool: CopilotToolName | null): tool is CopilotActionTool {
  return tool !== null && ACTION_TOOLS.has(tool);
}

const PRIORITY_SORT_RANK: Record<string, number> = {
  critical: 0,
  unanalysed: 1,
  high: 2,
  medium: 3,
  low: 4,
};

const COPILOT_TIMEOUT_MS = 32000;

export function getShortRequestId(id: string): string {
  return `RN-${id.slice(0, 6).toUpperCase()}`;
}

export function getRequestCode(req: Pick<EmergencyRequest, 'id' | 'shortId'>): string {
  const real = (req.shortId ?? '').trim().toUpperCase();
  if (/^RN-[A-Z0-9]{6}$/.test(real)) {
    return real;
  }
  return getShortRequestId(req.id);
}

export function buildCopilotCatalog(data: CopilotLiveData): {
  catalog: CopilotCatalog;
  maps: CopilotCatalogMaps;
} {
  const citySet = new Set<string>();
  const requestsByShortId = new Map<string, EmergencyRequest>();
  const resourcesByRef = new Map<string, ReliefResource>();
  const roadReportsByRef = new Map<string, RoadReport>();
  const missingCasesByRef = new Map<string, MissingPersonCase>();

  const openRequests = data.requests.filter(
    (r) => r.status === 'pending' || r.status === 'assigned'
  );
  const openRequestShortIds: string[] = [];
  for (const req of openRequests.slice(0, 80)) {
    const shortId = getRequestCode(req);
    requestsByShortId.set(shortId, req);
    requestsByShortId.set(getShortRequestId(req.id), req);
    openRequestShortIds.push(shortId);
    if (req.city?.trim()) {
      citySet.add(req.city.trim());
    }
  }

  const activeResources = data.resources.filter((r) => r.active);
  const resourceRefs: CopilotCatalog['resourceRefs'] = [];
  activeResources.slice(0, 80).forEach((res, idx) => {
    const ref = `RS${idx + 1}`;
    resourcesByRef.set(ref, res);
    resourceRefs.push({
      ref,
      type: res.type,
      available: Math.max(0, Math.floor(res.available)),
      city: res.city.trim().slice(0, 80),
    });
    if (res.city?.trim()) {
      citySet.add(res.city.trim());
    }
  });

  const roadReportRefs: CopilotCatalog['roadReportRefs'] = [];
  data.roadReports.slice(0, 60).forEach((rep, idx) => {
    const ref = `R${idx + 1}`;
    roadReportsByRef.set(ref, rep);
    roadReportRefs.push({
      ref,
      status: rep.status,
      city: rep.city.trim().slice(0, 80),
    });
    if (rep.city?.trim()) {
      citySet.add(rep.city.trim());
    }
  });

  const missingCaseRefs: CopilotCatalog['missingCaseRefs'] = [];
  data.missingCases.slice(0, 60).forEach((mc, idx) => {
    const ref = `M${idx + 1}`;
    missingCasesByRef.set(ref, mc);
    missingCaseRefs.push({
      ref,
      status: mc.status,
      city: mc.city.trim().slice(0, 80),
    });
    if (mc.city?.trim()) {
      citySet.add(mc.city.trim());
    }
  });

  for (const s of data.shelters) {
    if (s.city?.trim()) {
      citySet.add(s.city.trim());
    }
  }

  const cities = Array.from(citySet).sort((a, b) => a.localeCompare(b)).slice(0, 30);

  return {
    catalog: {
      cities,
      openRequestShortIds,
      resourceRefs,
      roadReportRefs,
      missingCaseRefs,
    },
    maps: {
      requestsByShortId,
      resourcesByRef,
      roadReportsByRef,
      missingCasesByRef,
    },
  };
}

export async function requestCopilotCommand(
  idToken: string,
  language: string,
  command: string,
  catalog: CopilotCatalog
): Promise<{ ok: true; decision: CopilotDecision } | { ok: false; errorCode: string }> {
  const langRaw = language.slice(0, 2).toLowerCase();
  const safeLang = langRaw === 'hi' || langRaw === 'gu' ? langRaw : 'en';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);

  try {
    const res = await fetch('/api/copilot', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        language: safeLang,
        command: command.trim().slice(0, 400),
        catalog,
      }),
      signal: controller.signal,
    });

    const body = (await res.json().catch(() => null)) as {
      outcome?: unknown;
      tool?: unknown;
      params?: unknown;
      message?: unknown;
      code?: unknown;
    } | null;

    if (!res.ok) {
      const code = typeof body?.code === 'string' && body.code ? body.code : `HTTP_${res.status}`;
      return { ok: false, errorCode: code };
    }

    const outcome =
      body?.outcome === 'tool_call' || body?.outcome === 'clarify' || body?.outcome === 'unsupported'
        ? body.outcome
        : 'unsupported';

    const tool =
      outcome === 'tool_call' && typeof body?.tool === 'string'
        ? (body.tool as CopilotToolName)
        : null;

    const params =
      body?.params && typeof body.params === 'object' ? (body.params as CopilotParams) : {};
    const message = typeof body?.message === 'string' ? body.message.trim() : '';

    return {
      ok: true,
      decision: {
        outcome,
        tool,
        params,
        message,
        source: 'gemini',
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return { ok: false, errorCode: isAbort ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}

const RESOURCE_KEYWORDS: Record<ResourceType, string[]> = {
  rescue_boat: ['boat', 'नाव', 'હોડી'],
  search_rescue_team: ['rescue team', 'search', 'बचाव दल', 'બચાવ ટીમ'],
  ambulance: ['ambulance', 'एम्बुलेंस', 'એમ્બ્યુલન્સ'],
  fire_brigade: ['fire brigade', 'fire engine', 'फायर ब्रिगेड', 'दमकल', 'ફાયર બ્રિગેડ'],
  medical_team: ['medical team', 'doctor', 'मेडिकल टीम', 'डॉक्टर', 'મેડિકલ ટીમ', 'ડૉક્ટર'],
  heavy_machinery: ['jcb', 'crane', 'machinery', 'मशीन', 'જેસીબી', 'મશીન'],
  volunteer_team: ['volunteer', 'स्वयंसेवक', 'સ્વયંસેવક'],
  police: ['police', 'पुलिस', 'પોલીસ'],
  generator: ['generator', 'जनरेटर', 'જનરેટર'],
  food_packets: ['food', 'खाना', 'राशन', 'ખોરાક', 'અનાજ'],
  drinking_water: ['water', 'पानी', 'પાણી'],
  shelter_kit: ['shelter kit', 'tent', 'टेंट', 'તંબુ'],
  medicine_kit: ['medicine', 'दवा', 'દવા'],
  blankets_clothes: ['blanket', 'clothes', 'कंबल', 'कपड़े', 'ધાબળા', 'કપડાં'],
};

function detectCity(textLower: string, cities: string[]): string | undefined {
  for (const c of cities) {
    if (c.length >= 2 && textLower.includes(c.toLowerCase())) {
      return c;
    }
  }
  return undefined;
}

function detectResourceType(textLower: string): ResourceType | undefined {
  for (const rt of RESOURCE_TYPES) {
    const kws = RESOURCE_KEYWORDS[rt];
    if (kws.some((kw) => textLower.includes(kw))) {
      return rt;
    }
  }
  return undefined;
}

/**
 * Deterministic fallback command parser (EN/HI/GU) used when AI is unavailable.
 */
export function parseCommandWithFallback(
  rawCommand: string,
  catalog: CopilotCatalog,
  errorCode?: string
): CopilotDecision {
  const clean = rawCommand.trim();
  const lower = clean.toLowerCase();
  const city = detectCity(lower, catalog.cities);

  const hasForbidden =
    /\b(delete|remove|drop|wipe|destroy|promote|demote|change role|make admin|firestore rule|password|weather chat|joke)\b/.test(
      lower
    ) ||
    /(हटाओ|डिलीट|मिटा|रोल बदल|एडमिन बना|नियम बदल|ડીલીટ|કાઢી નાખ|રોલ બદલ|એડમિન બનાવ|નિયમ બદલ)/.test(
      lower
    );

  if (hasForbidden) {
    return {
      outcome: 'unsupported',
      tool: null,
      params: {},
      message: '',
      source: 'template',
      errorCode,
    };
  }

  const shortIdMatch = clean.toUpperCase().match(/\bRN-[A-Z0-9]{6}\b/);
  const roadRefMatch = clean.toUpperCase().match(/\bR[0-9]{1,4}\b/);
  const missingRefMatch = clean.toUpperCase().match(/\bM[0-9]{1,4}\b/);
  const resRefMatch = clean.toUpperCase().match(/\bRS[0-9]{1,4}\b/);

  // Strip reference codes before extracting quantity so digits inside RN-123456 / RS2 aren't read as quantity
  const textWithoutRefs = lower
    .replace(/\brn-[a-z0-9]{6}\b/gi, ' ')
    .replace(/\brs[0-9]{1,4}\b/gi, ' ')
    .replace(/\b[rm][0-9]{1,4}\b/gi, ' ');
  const qtyMatch = textWithoutRefs.match(/\b(\d{1,4})\b/);

  const detectSelector = (text: string): CopilotRequestSelector | undefined => {
    if (
      /\b(highest\s*score|top\s*score|highest\s*priority|top\s*priority|most\s*urgent)\b/.test(text) ||
      /(उच्चतम\s*स्कोर|सबसे\s*अधिक\s*स्कोर|सबसे\s*ज्यादा\s*स्कोर|उच्चतम\s*प्राथमिकता|સૌથી\s*વધુ\s*સ્કોર|ઉચ્ચતમ\s*સ્કોર|ટોચની\s*પ્રાથમિકતા)/.test(text)
    ) {
      return 'highest_score';
    }
    if (
      /\b(oldest|earliest|first|longest\s*waiting)\b/.test(text) ||
      /(सबसे\s*पुराना|सबसे\s*पुरानी|पुराना|पुरानी|पहले\s*वाला|સૌથી\s*જૂની|સૌથી\s*જૂનું|જૂની|જૂનો)/.test(text)
    ) {
      return 'oldest';
    }
    if (
      /\b(latest|newest|most\s*recent|recent|last)\b/.test(text) ||
      /(नवीनतम|सबसे\s*नया|सबसे\s*नई|ताज़ा|ताजा|ताज़ातरीन|નવીનતમ|સૌથી\s*નવી|સૌથી\s*નવું|તાજી)/.test(text)
    ) {
      return 'latest';
    }
    return undefined;
  };

  const detectPriority = (text: string): 'all' | TriagePriority => {
    if (/\b(critical)\b/.test(text) || /(गंभीर|अति\s*गंभीर|ગંભીર|અતિ\s*ગંભીર)/.test(text)) {
      return 'critical';
    }
    if (/\b(high)\b/.test(text) || /(उच्च|ઉચ્ચ)/.test(text)) {
      return 'high';
    }
    if (/\b(medium)\b/.test(text) || /(मध्यम|મધ્યમ)/.test(text)) {
      return 'medium';
    }
    if (/\b(low)\b/.test(text) || /(निम्न|कम\s*प्राथमिकता|ઓછી)/.test(text)) {
      return 'low';
    }
    return 'all';
  };

  const requestSelector = detectSelector(textWithoutRefs);
  const requestPriority = detectPriority(textWithoutRefs);

  // Action intents
  const wantsAssign =
    /\b(assign|dispatch|send|allocate|deploy)\b/.test(lower) ||
    /(भेजो|भेजें|भेज|तैनात|सौंपो|सौंपें|आवंटित|મોકલો|ફાળવો|તૈનાત)/.test(lower);
  if (wantsAssign && (shortIdMatch || requestSelector)) {
    const quantity = qtyMatch ? Math.min(10000, Math.max(1, Number(qtyMatch[1]))) : 1;
    const rt = detectResourceType(lower);
    if (resRefMatch || rt) {
      return {
        outcome: 'tool_call',
        tool: 'assign_resource',
        params: {
          ...(city ? { city } : {}),
          ...(shortIdMatch ? { requestShortId: shortIdMatch[0] } : {}),
          ...(!shortIdMatch && requestSelector ? { requestSelector, requestPriority } : {}),
          ...(resRefMatch ? { resourceRef: resRefMatch[0] } : {}),
          ...(rt ? { resourceType: rt } : {}),
          quantity,
        },
        message: '',
        source: 'template',
        errorCode,
      };
    }
    return {
      outcome: 'clarify',
      tool: null,
      params: { missingParam: 'MISSING_RESOURCE_TYPE' },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  const wantsResolve =
    /\b(resolve|complete|close request|mark resolved|mark done|resolved)\b/.test(lower) ||
    /(हल\s*करो|हल\s*करें|पूर्ण\s*करो|सुलझा|ઉકેલો|પૂર્ણ\s*કરો|ઉકેલાયેલ)/.test(lower);
  if (wantsResolve && (shortIdMatch || requestSelector)) {
    return {
      outcome: 'tool_call',
      tool: 'resolve_request',
      params: {
        ...(city ? { city } : {}),
        ...(shortIdMatch ? { requestShortId: shortIdMatch[0] } : {}),
        ...(!shortIdMatch && requestSelector ? { requestSelector, requestPriority } : {}),
      },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  const wantsClearRoad =
    (/\b(clear|reopen|open)\b/.test(lower) && /\b(road|r\d+)\b/.test(lower)) ||
    (/(साफ़|खुला|साफ|ખુલ્લો|સાફ)/.test(lower) && /(सड़क|रोड|રસ્તો|રોડ)/.test(lower));
  if (wantsClearRoad && roadRefMatch) {
    return {
      outcome: 'tool_call',
      tool: 'clear_road_report',
      params: { roadRef: roadRefMatch[0] },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  const wantsVerifyRoad =
    (/\b(verify|confirm)\b/.test(lower) && /\b(road|r\d+)\b/.test(lower)) ||
    (/(सत्यापित|पुष्टि|ચકાસો|ખાતરી)/.test(lower) && /(सड़क|रोड|રસ્તો|રોડ)/.test(lower));
  if (wantsVerifyRoad && roadRefMatch) {
    return {
      outcome: 'tool_call',
      tool: 'verify_road_report',
      params: { roadRef: roadRefMatch[0] },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  const wantsVerifyMissing =
    (/\b(verify|confirm)\b/.test(lower) && /\b(missing|case|person|m\d+)\b/.test(lower)) ||
    (/(सत्यापित|पुष्टि|ચકાસો|ખાતરી)/.test(lower) && /(लापता|ગુમ)/.test(lower));
  if (wantsVerifyMissing && missingRefMatch) {
    return {
      outcome: 'tool_call',
      tool: 'verify_missing_person',
      params: { missingRef: missingRefMatch[0] },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  // Read intents
  if (
    /\b(situation report|sitrep|summary report|daily report|today's report|report)\b/.test(lower) ||
    /(स्थिति रिपोर्ट|दैनिक रिपोर्ट|आज की रिपोर्ट|परिસ્થિતિ અહેવાલ|આજનો અહેવાલ|રિપોર્ટ)/.test(lower)
  ) {
    return {
      outcome: 'tool_call',
      tool: 'get_situation_report',
      params: city ? { city } : {},
      message: '',
      source: 'template',
      errorCode,
    };
  }

  if (
    /\b(shortage|forecast|demand|run out|running out|gap)\b/.test(lower) ||
    /(कमी|अभाव|पूर्वानुमान|अनुमान|અછત|આગાહી|માંગ)/.test(lower)
  ) {
    return {
      outcome: 'tool_call',
      tool: 'get_shortages_and_forecast',
      params: city ? { city } : {},
      message: '',
      source: 'template',
      errorCode,
    };
  }

  if (
    (/\b(shelter|camp|camps)\b/.test(lower) && /\b(water|low)\b/.test(lower)) ||
    /(आश्रय|शिविर|कैंप)/.test(lower) && /(पानी|कम)/.test(lower) ||
    /(આશ્રય|કેમ્પ|શિબિર)/.test(lower) && /(પાણી|ઓછું)/.test(lower)
  ) {
    return {
      outcome: 'tool_call',
      tool: 'get_low_water_shelters',
      params: city ? { city } : {},
      message: '',
      source: 'template',
      errorCode,
    };
  }

  if (
    /\b(verification|unverified|waiting|review|queue|pending road|missing)\b/.test(lower) ||
    /(सत्यापन|समीक्षा|लंबित रोड|लापता|ચકાસણી|સમીક્ષા|ગુમ)/.test(lower)
  ) {
    let itemType: CopilotVerificationItemType = 'all';
    if (/\b(road|roads)\b/.test(lower) || /(सड़क|रोड|રસ્તા|રોડ)/.test(lower)) {
      itemType = 'road_reports';
    } else if (/\b(missing|person|persons)\b/.test(lower) || /(लापता|ગુમ)/.test(lower)) {
      itemType = 'missing_persons';
    } else if (/\b(review|request|requests)\b/.test(lower) || /(अनुरोध|વિનંતી)/.test(lower)) {
      itemType = 'requests_review';
    }
    return {
      outcome: 'tool_call',
      tool: 'get_verification_queue',
      params: { ...(city ? { city } : {}), itemType },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  if (
    /\b(resource|resources|available|stock|inventory|depot|generator|boat|ambulance|volunteer)\b/.test(
      lower
    ) ||
    /(संसाधन|उपलब्ध|स्टॉक|नाव|एम्बुलेंस|जनरेटर|સ્ત્રોત|ઉપલબ્ધ|સ્ટોક|હોડી|એમ્બ્યુલન્સ|જનરેટર)/.test(
      lower
    )
  ) {
    const rt = detectResourceType(lower);
    return {
      outcome: 'tool_call',
      tool: 'get_available_resources',
      params: { ...(city ? { city } : {}), resourceType: rt ?? 'all' },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  if (
    /\b(request|requests|unresolved|open|pending|critical|high|medium|low|priority)\b/.test(lower) ||
    /(अनुरोध|लंबित|गंभीर|उच्च|प्राथमिकता|વિનંતી|બાકી|ગંભીર|ઉચ્ચ|પ્રાથમિકતા)/.test(lower)
  ) {
    let priority: 'all' | TriagePriority = 'all';
    if (/\b(critical)\b/.test(lower) || /(गंभीर|अति गंभीर|ગંભીર)/.test(lower)) {
      priority = 'critical';
    } else if (/\b(high)\b/.test(lower) || /(उच्च|ઉચ્ચ)/.test(lower)) {
      priority = 'high';
    } else if (/\b(medium)\b/.test(lower) || /(मध्यम|મધ્યમ)/.test(lower)) {
      priority = 'medium';
    } else if (/\b(low)\b/.test(lower) || /(निम्न|कम प्राथमिकता|ઓછી)/.test(lower)) {
      priority = 'low';
    }
    return {
      outcome: 'tool_call',
      tool: 'get_unresolved_requests',
      params: { ...(city ? { city } : {}), priority },
      message: '',
      source: 'template',
      errorCode,
    };
  }

  return {
    outcome: 'clarify',
    tool: null,
    params: {},
    message: '',
    source: 'template',
    errorCode,
  };
}

function matchesCity(itemCity: string, filterCity: string | null): boolean {
  if (!filterCity) {
    return true;
  }
  return itemCity.trim().toLowerCase() === filterCity.trim().toLowerCase();
}

function priorityTone(p: TriagePriority | null): CopilotResultItem['badgeTone'] {
  if (p === 'critical') return 'red';
  if (p === 'high') return 'orange';
  if (p === 'medium') return 'amber';
  if (p === 'low') return 'blue';
  return 'slate';
}

export function executeReadTool(
  tool: CopilotReadTool,
  params: CopilotParams,
  data: CopilotLiveData,
  nowMs: number
): CopilotExecutionResult {
  const cityFilter = params.city?.trim() || null;

  const filteredRequests = data.requests.filter((r) => matchesCity(r.city, cityFilter));
  const filteredResources = data.resources.filter((r) => matchesCity(r.city, cityFilter));
  const filteredShelters = data.shelters.filter((s) => matchesCity(s.city, cityFilter));
  const filteredRoads = data.roadReports.filter((r) => matchesCity(r.city, cityFilter));
  const filteredMissing = data.missingCases.filter((m) => matchesCity(m.city, cityFilter));
  const filteredAssignments = data.assignments.filter((a) => matchesCity(a.city, cityFilter));

  const duplicateIds = detectPossibleDuplicates(filteredRequests);

  if (tool === 'get_unresolved_requests') {
    const priorityFilter = params.priority && params.priority !== 'all' ? params.priority : null;
    const open = filteredRequests
      .filter((r) => r.status === 'pending' || r.status === 'assigned')
      .map((req) => {
        const effPriority = getEffectivePriority(req, nowMs);
        const esc = getRequestEscalationState(req, effPriority, nowMs);
        return { req, effPriority, isEscalated: Boolean(esc?.isEscalated) };
      })
      .filter((entry) => (!priorityFilter ? true : entry.effPriority === priorityFilter))
      .sort((a, b) => {
        const ra = a.effPriority ? PRIORITY_SORT_RANK[a.effPriority] : PRIORITY_SORT_RANK.unanalysed;
        const rb = b.effPriority ? PRIORITY_SORT_RANK[b.effPriority] : PRIORITY_SORT_RANK.unanalysed;
        if (ra !== rb) return ra - rb;
        return (b.req.createdAt?.toMillis() ?? 0) - (a.req.createdAt?.toMillis() ?? 0);
      });

    const items: CopilotResultItem[] = open.slice(0, 60).map(({ req, effPriority, isEscalated }) => {
      const shortId = getRequestCode(req);
      return {
        id: req.id,
        ref: shortId,
        title: `${shortId} · ${req.category ?? 'unclassified'} · ${req.city}`,
        subtitle: req.landmark?.trim() || `${req.city}, ${req.stateName}`,
        badge: isEscalated ? 'ESCALATED' : effPriority ?? 'pending',
        badgeTone: isEscalated ? 'red' : priorityTone(effPriority),
        meta: [
          `status:${req.status}`,
          `people:${req.peopleCount}`,
          duplicateIds.has(req.id) ? 'possible_duplicate' : '',
        ].filter(Boolean),
        linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(req.id)}`,
      };
    });

    const mapMarkers: CopilotMapMarker[] = open
      .slice(0, 60)
      .filter((e) => Number.isFinite(e.req.lat) && Number.isFinite(e.req.lng))
      .map(({ req, effPriority }) => ({
        id: `req-${req.id}`,
        lat: req.lat,
        lng: req.lng,
        kind: 'request',
        title: `${getRequestCode(req)} (${effPriority ?? 'pending'})`,
        subtitle: `${req.city} · ${req.peopleCount} people`,
        priority: effPriority,
        linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(req.id)}`,
      }));

    return { tool, cityFilter, items, mapMarkers };
  }

  if (tool === 'get_available_resources') {
    const rtFilter = params.resourceType && params.resourceType !== 'all' ? params.resourceType : null;
    const openReqs = filteredRequests.filter(
      (r) => (r.status === 'pending' || r.status === 'assigned') && Number.isFinite(r.lat) && Number.isFinite(r.lng)
    );

    const refMap = new Map<string, string>();
    data.resources
      .filter((r) => r.active)
      .slice(0, 80)
      .forEach((r, idx) => refMap.set(r.id, `RS${idx + 1}`));

    const available = filteredResources
      .filter((r) => r.active && r.available > 0 && (!rtFilter || r.type === rtFilter))
      .map((res) => {
        let nearestKm: number | null = null;
        for (const req of openReqs) {
          const d = haversineMeters(res.lat, res.lng, req.lat, req.lng) / 1000;
          if (nearestKm === null || d < nearestKm) {
            nearestKm = d;
          }
        }
        return { res, nearestKm };
      })
      .sort((a, b) => {
        if (a.nearestKm !== null && b.nearestKm !== null) return a.nearestKm - b.nearestKm;
        if (a.nearestKm !== null) return -1;
        if (b.nearestKm !== null) return 1;
        return b.res.available - a.res.available;
      });

    const items: CopilotResultItem[] = available.slice(0, 60).map(({ res, nearestKm }) => {
      const ref = refMap.get(res.id);
      return {
        id: res.id,
        ref,
        title: `${res.name} (${res.type})`,
        subtitle: res.area ? `${res.area}, ${res.city}` : `${res.city}, ${res.stateName}`,
        badge: `${res.available}/${res.total}`,
        badgeTone: res.available / Math.max(1, res.total) < 0.2 ? 'amber' : 'emerald',
        meta: nearestKm !== null ? [`${nearestKm.toFixed(1)} km nearest open request`] : [],
        linkTo: '/coordinator?tab=resources',
      };
    });

    const mapMarkers: CopilotMapMarker[] = available
      .slice(0, 60)
      .filter((e) => Number.isFinite(e.res.lat) && Number.isFinite(e.res.lng))
      .map(({ res, nearestKm }) => ({
        id: `res-${res.id}`,
        lat: res.lat,
        lng: res.lng,
        kind: 'resource',
        title: res.name,
        subtitle: `${res.type} · ${res.available}/${res.total}${nearestKm !== null ? ` · ${nearestKm.toFixed(1)} km` : ''}`,
        linkTo: '/coordinator?tab=resources',
      }));

    return { tool, cityFilter, items, mapMarkers };
  }

  if (tool === 'get_low_water_shelters') {
    const activeShelters = filteredShelters.filter((s) => s.active);
    const lowShelters = activeShelters
      .filter((s) => getShelterWaterStatus(s) === 'low')
      .sort((a, b) => {
        const ra = (a.waterAvailable ?? 0) / Math.max(1, a.waterNeededPerDay ?? 1);
        const rb = (b.waterAvailable ?? 0) / Math.max(1, b.waterNeededPerDay ?? 1);
        return ra - rb;
      });
    const noWaterDataCount = activeShelters.filter((s) => getShelterWaterStatus(s) === 'no_data').length;

    const items: CopilotResultItem[] = lowShelters.map((s) => ({
      id: s.id,
      title: s.name,
      subtitle: s.area ? `${s.area}, ${s.city}` : `${s.city}, ${s.stateName}`,
      badge: `${s.waterAvailable ?? 0} L / ${s.waterNeededPerDay ?? 0} L`,
      badgeTone: 'red',
      meta: [`occupancy:${s.occupied}/${s.capacity}`, `free:${getAvailablePlaces(s)}`],
      linkTo: '/coordinator?tab=shelters',
    }));

    const mapMarkers: CopilotMapMarker[] = lowShelters
      .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
      .map((s) => ({
        id: `sh-${s.id}`,
        lat: s.lat,
        lng: s.lng,
        kind: 'shelter',
        title: s.name,
        subtitle: `Water: ${s.waterAvailable ?? 0}L / ${s.waterNeededPerDay ?? 0}L`,
        linkTo: '/coordinator?tab=shelters',
      }));

    return { tool, cityFilter, items, mapMarkers, noWaterDataCount };
  }

  if (tool === 'get_verification_queue') {
    const itemType: CopilotVerificationItemType = params.itemType ?? 'all';
    const items: CopilotResultItem[] = [];
    const mapMarkers: CopilotMapMarker[] = [];

    const roadRefById = new Map<string, string>();
    data.roadReports.slice(0, 60).forEach((r, idx) => roadRefById.set(r.id, `R${idx + 1}`));
    const missingRefById = new Map<string, string>();
    data.missingCases.slice(0, 60).forEach((m, idx) => missingRefById.set(m.id, `M${idx + 1}`));

    if (itemType === 'all' || itemType === 'road_reports') {
      const pendingRoads = filteredRoads.filter((r) => r.status === 'reported');
      for (const rep of pendingRoads) {
        const ref = roadRefById.get(rep.id);
        items.push({
          id: `road-${rep.id}`,
          ref,
          title: `${ref ?? 'ROAD'} · ${rep.city}`,
          subtitle: rep.description?.trim() || `${rep.city}, ${rep.stateName}`,
          badge: 'road_report',
          badgeTone: 'amber',
          meta: [`status:${rep.status}`],
          linkTo: '/coordinator?tab=roadReports',
        });
        if (Number.isFinite(rep.lat) && Number.isFinite(rep.lng)) {
          mapMarkers.push({
            id: `road-${rep.id}`,
            lat: rep.lat,
            lng: rep.lng,
            kind: 'road',
            title: `${ref ?? 'Road'} (${rep.status})`,
            subtitle: rep.city,
            linkTo: '/coordinator?tab=roadReports',
          });
        }
      }
    }

    if (itemType === 'all' || itemType === 'missing_persons') {
      const pendingMissing = filteredMissing.filter((m) => m.status === 'reported');
      for (const mc of pendingMissing) {
        const ref = missingRefById.get(mc.id);
        items.push({
          id: `missing-${mc.id}`,
          ref,
          title: `${ref ?? 'CASE'} · ${mc.city} (${mc.age >= 18 ? '18+' : '<18'})`,
          subtitle: `${mc.city}, ${mc.stateName}`,
          badge: 'missing_person',
          badgeTone: 'orange',
          meta: [`status:${mc.status}`],
          linkTo: '/coordinator?tab=missingPersons',
        });
      }
    }

    if (itemType === 'all' || itemType === 'requests_review') {
      const reviewReqs = filteredRequests.filter(
        (r) =>
          (r.status === 'pending' || r.status === 'assigned') &&
          (!r.category || !r.priority || duplicateIds.has(r.id))
      );
      for (const req of reviewReqs.slice(0, 40)) {
        const shortId = getRequestCode(req);
        items.push({
          id: `req-${req.id}`,
          ref: shortId,
          title: `${shortId} · ${req.category ?? 'unclassified'} · ${req.city}`,
          subtitle: req.landmark?.trim() || `${req.city}, ${req.stateName}`,
          badge: duplicateIds.has(req.id) ? 'possible_duplicate' : 'needs_review',
          badgeTone: 'blue',
          meta: [`priority:${req.priority ?? 'unanalysed'}`],
          linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(req.id)}`,
        });
        if (Number.isFinite(req.lat) && Number.isFinite(req.lng)) {
          mapMarkers.push({
            id: `req-${req.id}`,
            lat: req.lat,
            lng: req.lng,
            kind: 'request',
            title: `${shortId} (review)`,
            subtitle: req.city,
            priority: getEffectivePriority(req, nowMs),
            linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(req.id)}`,
          });
        }
      }
    }

    return { tool, cityFilter, items, mapMarkers };
  }

  if (tool === 'get_shortages_and_forecast') {
    const entries = filteredRequests.map((req) => {
      const effectivePriority = getEffectivePriority(req, nowMs);
      return {
        req,
        effectivePriority,
        liveScore: req.priorityScore ?? 0,
      };
    });
    const shortageSummary = calculateResourceShortages(entries, filteredResources);
    const forecastSummary = calculateDemandForecast(
      filteredRequests,
      filteredResources,
      filteredShelters,
      duplicateIds,
      nowMs
    );

    const shortageRows = shortageSummary.rows.filter((r) => r.level !== 'ok').slice(0, 20);
    const forecastWarnings = forecastSummary.warnings.slice(0, 20);

    const items: CopilotResultItem[] = shortageRows.map((row) => ({
      id: `sh-${row.key}`,
      title: `${row.resourceType} · ${row.city}`,
      subtitle: `need:${row.need} / available:${row.available} (gap:${row.gap})`,
      badge: row.level,
      badgeTone: row.level === 'shortage' ? 'red' : 'amber',
      meta: [`requests:${row.openRequests}`, `people:${row.peopleCount}`],
      linkTo: '/coordinator?tab=forecast',
    }));

    return { tool, cityFilter, items, mapMarkers: [], shortageRows, forecastWarnings };
  }

  // get_situation_report — verified & reported strictly separate
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const startOfDayMs = startOfDay.getTime();

  const activeShelters = filteredShelters.filter((s) => s.active);
  const shelterOccupied = activeShelters.reduce((sum, s) => sum + Math.max(0, s.occupied), 0);
  const shelterCapacity = activeShelters.reduce((sum, s) => sum + Math.max(0, s.capacity), 0);
  const lowWaterShelters = activeShelters.filter((s) => getShelterWaterStatus(s) === 'low').length;

  const verifiedBlockedRoads = filteredRoads.filter((r) => r.status === 'verified').length;
  const resolvedToday = filteredRequests.filter((r) => {
    if (r.status !== 'resolved') return false;
    const ms = r.updatedAt?.toMillis() ?? r.createdAt?.toMillis() ?? 0;
    return ms >= startOfDayMs;
  }).length;
  const activeAssignedUnits = filteredAssignments
    .filter((a) => a.status === 'active')
    .reduce((sum, a) => sum + Math.max(0, a.quantity), 0);
  const verifiedMissingCases = filteredMissing.filter((m) => m.status === 'verified').length;

  const openRequestsAll = filteredRequests.filter(
    (r) => r.status === 'pending' || r.status === 'assigned'
  );
  const openNonDup = openRequestsAll.filter((r) => !duplicateIds.has(r.id));
  const criticalOpen = openNonDup.filter((r) => getEffectivePriority(r, nowMs) === 'critical').length;
  const escalatedOpen = openNonDup.filter((r) =>
    Boolean(getRequestEscalationState(r, getEffectivePriority(r, nowMs), nowMs)?.isEscalated)
  ).length;
  const peopleInOpenRequests = openNonDup.reduce((sum, r) => sum + Math.max(0, r.peopleCount), 0);
  const unverifiedRoadReports = filteredRoads.filter((r) => r.status === 'reported').length;
  const pendingMissingCases = filteredMissing.filter((m) => m.status === 'reported').length;
  const requestsNeedingReview = openRequestsAll.filter(
    (r) => !r.category || !r.priority
  ).length;

  const situationReport: CopilotSituationReport = {
    generatedAtIso: new Date(nowMs).toISOString(),
    cityFilter,
    verified: {
      verifiedBlockedRoads,
      sheltersCount: activeShelters.length,
      shelterOccupied,
      shelterCapacity,
      shelterFree: Math.max(0, shelterCapacity - shelterOccupied),
      lowWaterShelters,
      resolvedToday,
      activeAssignedUnits,
      verifiedMissingCases,
    },
    reported: {
      openRequests: openNonDup.length,
      criticalOpen,
      escalatedOpen,
      peopleInOpenRequests,
      unverifiedRoadReports,
      pendingMissingCases,
      requestsNeedingReview,
      possibleDuplicatesExcluded: openRequestsAll.length - openNonDup.length,
    },
  };

  return { tool, cityFilter, items: [], mapMarkers: [], situationReport };
}

function computeDistanceKm(
  req: Pick<EmergencyRequest, 'lat' | 'lng'>,
  res: Pick<ReliefResource, 'lat' | 'lng'>
): number | null {
  if (
    !Number.isFinite(req.lat) ||
    !Number.isFinite(req.lng) ||
    !Number.isFinite(res.lat) ||
    !Number.isFinite(res.lng)
  ) {
    return null;
  }
  return haversineMeters(req.lat, req.lng, res.lat, res.lng) / 1000;
}

function resolveTargetRequest(
  params: CopilotParams,
  data: CopilotLiveData,
  maps: CopilotCatalogMaps,
  nowMs: number
): { ok: true; request: EmergencyRequest } | { ok: false; messageKey: string; messageVars?: Record<string, string | number> } {
  const shortId = params.requestShortId?.toUpperCase();
  if (shortId) {
    const request = maps.requestsByShortId.get(shortId);
    if (!request || (request.status !== 'pending' && request.status !== 'assigned')) {
      return { ok: false, messageKey: 'copilot.errors.requestNotOpen', messageVars: { id: shortId } };
    }
    return { ok: true, request };
  }

  if (params.requestSelector) {
    const cityFilter = params.city?.trim() || null;
    const priorityFilter =
      params.requestPriority && params.requestPriority !== 'all'
        ? params.requestPriority
        : params.priority && params.priority !== 'all'
          ? params.priority
          : null;

    const candidates = data.requests.filter((r) => {
      if (r.status !== 'pending' && r.status !== 'assigned') return false;
      if (!matchesCity(r.city, cityFilter)) return false;
      if (priorityFilter && getEffectivePriority(r, nowMs) !== priorityFilter) return false;
      return true;
    });

    if (candidates.length === 0) {
      return {
        ok: false,
        messageKey: 'copilot.errors.noMatchingRequest',
        messageVars: { priority: priorityFilter ?? 'open' },
      };
    }

    candidates.sort((a, b) => {
      const aTime = a.createdAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
      const bTime = b.createdAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
      if (params.requestSelector === 'oldest') {
        return aTime - bTime;
      }
      if (params.requestSelector === 'highest_score') {
        const aScore = getLiveScoreBreakdown(a, nowMs)?.totalScore ?? a.priorityScore ?? 0;
        const bScore = getLiveScoreBreakdown(b, nowMs)?.totalScore ?? b.priorityScore ?? 0;
        if (bScore !== aScore) {
          return bScore - aScore;
        }
        return bTime - aTime;
      }
      // latest
      return bTime - aTime;
    });

    return { ok: true, request: candidates[0] };
  }

  return { ok: false, messageKey: 'copilot.errors.missingRequest' };
}

export function resolvePendingAction(
  tool: CopilotActionTool,
  params: CopilotParams,
  data: CopilotLiveData,
  maps: CopilotCatalogMaps,
  nowMs: number = Date.now()
): CopilotPendingActionResult {
  if (tool === 'assign_resource') {
    const reqResult = resolveTargetRequest(params, data, maps, nowMs);
    if (!reqResult.ok) {
      return reqResult;
    }
    const request = reqResult.request;

    const sortByDistance = (items: ReliefResource[]): CopilotResourceCandidate[] =>
      items
        .map((r) => ({ resource: r, distanceKm: computeDistanceKm(request, r) }))
        .sort((a, b) => {
          if (a.distanceKm !== null && b.distanceKm !== null) {
            return a.distanceKm - b.distanceKm;
          }
          if (a.distanceKm !== null) return -1;
          if (b.distanceKm !== null) return 1;
          return b.resource.available - a.resource.available;
        });

    let candidates: CopilotResourceCandidate[] = [];
    let selected: CopilotResourceCandidate | undefined;

    if (params.resourceRef) {
      const refResource = maps.resourcesByRef.get(params.resourceRef.toUpperCase());
      if (refResource) {
        if (!refResource.active || refResource.available < 1) {
          return {
            ok: false,
            messageKey: 'copilot.errors.noStock',
            messageVars: { name: refResource.name },
          };
        }
        const sameTypeAvailable = data.resources.filter(
          (r) => r.active && r.available > 0 && r.type === refResource.type
        );
        candidates = sortByDistance(sameTypeAvailable);
        selected = candidates.find((c) => c.resource.id === refResource.id) ?? {
          resource: refResource,
          distanceKm: computeDistanceKm(request, refResource),
        };
      }
    }

    if (!selected && params.resourceType && params.resourceType !== 'all') {
      const allOfType = data.resources.filter((r) => r.active && r.type === params.resourceType);
      const availableOfType = allOfType.filter((r) => r.available > 0);
      if (availableOfType.length === 0) {
        return {
          ok: false,
          messageKey: 'copilot.errors.noStockForType',
          messageVars: { type: params.resourceType.replace(/_/g, ' ') },
        };
      }
      candidates = sortByDistance(availableOfType);
      selected = candidates[0];
    }

    if (!selected) {
      return { ok: false, messageKey: 'copilot.errors.missingResource' };
    }

    const quantity = Math.max(
      1,
      Math.min(Math.floor(params.quantity ?? 1), selected.resource.available)
    );

    return {
      ok: true,
      action: {
        tool: 'assign_resource',
        request,
        resource: selected.resource,
        candidates,
        quantity,
        distanceKm: selected.distanceKm,
        linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(request.id)}`,
      },
    };
  }

  if (tool === 'resolve_request') {
    const reqResult = resolveTargetRequest(params, data, maps, nowMs);
    if (!reqResult.ok) {
      return reqResult;
    }
    const request = reqResult.request;
    const activeAssignmentCount = data.assignments.filter(
      (a) => a.requestId === request.id && a.status === 'active'
    ).length;

    return {
      ok: true,
      action: {
        tool: 'resolve_request',
        request,
        activeAssignmentCount,
        linkTo: `/coordinator?tab=requests&request=${encodeURIComponent(request.id)}`,
      },
    };
  }

  if (tool === 'verify_road_report' || tool === 'clear_road_report') {
    const roadRef = params.roadRef?.toUpperCase();
    if (!roadRef) {
      return { ok: false, messageKey: 'copilot.errors.missingRoad' };
    }
    const report = maps.roadReportsByRef.get(roadRef);
    if (!report) {
      return { ok: false, messageKey: 'copilot.errors.roadNotFound', messageVars: { ref: roadRef } };
    }
    return {
      ok: true,
      action: {
        tool,
        report,
        roadRef,
        linkTo: '/coordinator?tab=roadReports',
      },
    };
  }

  // verify_missing_person
  const missingRef = params.missingRef?.toUpperCase();
  if (!missingRef) {
    return { ok: false, messageKey: 'copilot.errors.missingCase' };
  }
  const record = maps.missingCasesByRef.get(missingRef);
  if (!record) {
    return {
      ok: false,
      messageKey: 'copilot.errors.missingCaseNotFound',
      messageVars: { ref: missingRef },
    };
  }

  return {
    ok: true,
    action: {
      tool: 'verify_missing_person',
      record,
      missingRef,
      requiresAdultPublishConsent: record.age >= 18,
      linkTo: '/coordinator?tab=missingPersons',
    },
  };
}
