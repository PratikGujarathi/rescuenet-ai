import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  extractFirestoreErrorCode,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { FIELD_LIMITS, sanitizeString } from './validation';
import type { UserProfile } from './userService';
import {
  calculatePriorityScore,
  REQUEST_CATEGORIES,
  type RequestCategory,
  type ScoreBreakdown,
  type TriagePriority,
} from './scoring';
import {
  analyzeWithKeywordRules,
  type AnalysisResultPayload,
  type LocalizedReason,
} from './keywordFallback';

export type RequestStatus = 'pending' | 'assigned' | 'resolved' | 'cancelled';
export type AnalysisSource = 'gemini' | 'fallback';

export interface RequestFlags {
  lifeInDanger: boolean;
  medicalNeed: boolean;
  vulnerableGroup: boolean;
}

export interface RequestHistoryEntry {
  status: RequestStatus;
  changedBy: string;
  at: Timestamp;
}

export interface RequestAnalysis {
  source: AnalysisSource;
  needsReview: boolean;
  dangerToLife: boolean;
  medicalNeed: boolean;
  vulnerablePeople: boolean;
  reason: LocalizedReason;
  analyzedBy: string;
  analyzedAt?: Timestamp;
  model?: string;
  errorCode?: string;
}

export interface PriorityOverride {
  priority: TriagePriority;
  reason: string;
  overriddenBy: string;
  overriddenAt?: Timestamp;
}

export interface EmergencyRequest {
  id: string;
  shortId: string;
  userId: string;
  description: string;
  peopleCount: number;
  phone: string;
  stateCode: string;
  stateName: string;
  city: string;
  landmark: string;
  lat: number;
  lng: number;
  flags: RequestFlags;
  status: RequestStatus;
  priority: TriagePriority | null;
  category: RequestCategory | null;
  priorityScore?: number;
  analysis?: RequestAnalysis;
  priorityOverride?: PriorityOverride;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  statusHistory: RequestHistoryEntry[];
}

export interface CreateRequestInput {
  description: string;
  peopleCount: number;
  phone: string;
  stateCode: string;
  stateName: string;
  city: string;
  landmark: string;
  lat: number;
  lng: number;
  flags: RequestFlags;
}

const REQUESTS_COLLECTION = 'requests';
const SHORT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateShortId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += SHORT_ID_ALPHABET[bytes[i] % SHORT_ID_ALPHABET.length];
  }
  return `RN-${suffix}`;
}

function sortByNewest(items: EmergencyRequest[]): EmergencyRequest[] {
  return [...items].sort((a, b) => {
    const aMs = a.createdAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
    const bMs = b.createdAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
    return bMs - aMs;
  });
}

export async function createEmergencyRequest(
  userId: string,
  input: CreateRequestInput
): Promise<{ id: string; shortId: string }> {
  const shortId = generateShortId();
  const nowClient = Timestamp.now();

  const payload = {
    shortId,
    userId,
    description: sanitizeString(input.description, FIELD_LIMITS.descriptionMax),
    peopleCount: Math.max(
      FIELD_LIMITS.peopleMin,
      Math.min(FIELD_LIMITS.peopleMax, Math.floor(input.peopleCount))
    ),
    phone: input.phone,
    stateCode: sanitizeString(input.stateCode.toUpperCase(), FIELD_LIMITS.scopeStateCodeMax),
    stateName: sanitizeString(input.stateName, FIELD_LIMITS.scopeStateMax),
    city: sanitizeString(input.city, FIELD_LIMITS.scopeCityMax),
    landmark: sanitizeString(input.landmark, FIELD_LIMITS.landmarkMax),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    flags: {
      lifeInDanger: Boolean(input.flags.lifeInDanger),
      medicalNeed: Boolean(input.flags.medicalNeed),
      vulnerableGroup: Boolean(input.flags.vulnerableGroup),
    },
    status: 'pending' as RequestStatus,
    priority: null,
    category: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    statusHistory: [
      {
        status: 'pending' as RequestStatus,
        changedBy: userId,
        at: nowClient,
      },
    ],
  };

  try {
    const docRef = await addDoc(collection(db, REQUESTS_COLLECTION), payload);
    return { id: docRef.id, shortId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, REQUESTS_COLLECTION);
  }
}

export function subscribeMyRequests(
  userId: string,
  onData: (items: EmergencyRequest[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(
    collection(db, REQUESTS_COLLECTION),
    where('userId', '==', userId),
    limit(100)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EmergencyRequest, 'id'>),
      }));
      onData(sortByNewest(items));
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, REQUESTS_COLLECTION);
    }
  );
}

export function subscribeScopedRequests(
  profile: UserProfile,
  onData: (items: EmergencyRequest[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, REQUESTS_COLLECTION), limit(150));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, REQUESTS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(150)
      );
    } else {
      q = query(
        collection(db, REQUESTS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        limit(150)
      );
    }
  } else {
    return null;
  }

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EmergencyRequest, 'id'>),
      }));
      onData(sortByNewest(items));
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, REQUESTS_COLLECTION);
    }
  );
}

export async function updateRequestStatus(
  requestId: string,
  nextStatus: RequestStatus,
  changedBy: string
): Promise<void> {
  const path = `${REQUESTS_COLLECTION}/${requestId}`;
  const entry: RequestHistoryEntry = {
    status: nextStatus,
    changedBy,
    at: Timestamp.now(),
  };

  try {
    await updateDoc(doc(db, REQUESTS_COLLECTION, requestId), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(entry),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface AnalysisAttemptOutcome {
  result: AnalysisResultPayload;
  source: AnalysisSource;
  needsReview: boolean;
  model?: string;
  errorCode?: string;
}

function isValidCategory(value: unknown): value is RequestCategory {
  return typeof value === 'string' && (REQUEST_CATEGORIES as readonly string[]).includes(value);
}

function normalizeReason(raw: unknown): LocalizedReason | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const en = typeof obj.en === 'string' ? obj.en.trim().slice(0, 240) : '';
  const hi = typeof obj.hi === 'string' ? obj.hi.trim().slice(0, 240) : '';
  const gu = typeof obj.gu === 'string' ? obj.gu.trim().slice(0, 240) : '';
  if (!en || !hi || !gu) {
    return null;
  }
  return { en, hi, gu };
}

export async function analyzeRequestWithFallback(
  idToken: string,
  req: EmergencyRequest
): Promise<AnalysisAttemptOutcome> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 70000);

  try {
    // Send ONLY description, peopleCount, and flags — never PII or exact location
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        description: req.description,
        peopleCount: req.peopleCount,
        flags: {
          lifeInDanger: Boolean(req.flags.lifeInDanger),
          medicalNeed: Boolean(req.flags.medicalNeed),
          vulnerableGroup: Boolean(req.flags.vulnerableGroup),
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let serverCode = `HTTP_${response.status}`;
      try {
        const errPayload = (await response.json()) as { code?: unknown };
        if (
          typeof errPayload.code === 'string' &&
          /^[A-Z0-9_:-]{2,40}$/.test(errPayload.code.trim())
        ) {
          serverCode = errPayload.code.trim();
        }
      } catch {
        // Ignore non-JSON error body
      }
      return {
        result: analyzeWithKeywordRules(req.description, req.flags),
        source: 'fallback',
        needsReview: true,
        errorCode: serverCode.slice(0, 40),
      };
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const reason = normalizeReason(payload.reason);
    if (
      !isValidCategory(payload.category) ||
      typeof payload.dangerToLife !== 'boolean' ||
      typeof payload.medicalNeed !== 'boolean' ||
      typeof payload.vulnerablePeople !== 'boolean' ||
      !reason
    ) {
      return {
        result: analyzeWithKeywordRules(req.description, req.flags),
        source: 'fallback',
        needsReview: true,
        errorCode: 'INVALID_PAYLOAD',
      };
    }

    const model =
      typeof payload.model === 'string' && payload.model.trim()
        ? payload.model.trim().slice(0, 80)
        : undefined;

    return {
      result: {
        category: payload.category,
        dangerToLife: Boolean(payload.dangerToLife || req.flags.lifeInDanger),
        medicalNeed: Boolean(payload.medicalNeed || req.flags.medicalNeed),
        vulnerablePeople: Boolean(payload.vulnerablePeople || req.flags.vulnerableGroup),
        reason,
        model,
      },
      source: 'gemini',
      needsReview: false,
      model,
    };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      result: analyzeWithKeywordRules(req.description, req.flags),
      source: 'fallback',
      needsReview: true,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function getLiveScoreBreakdown(req: EmergencyRequest, nowMs: number): ScoreBreakdown | null {
  if (!req.analysis) {
    return null;
  }
  const createdAtMs = req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? nowMs;
  return calculatePriorityScore({
    geminiDangerToLife: req.analysis.dangerToLife,
    geminiMedicalNeed: req.analysis.medicalNeed,
    geminiVulnerablePeople: req.analysis.vulnerablePeople,
    flagLifeInDanger: req.flags.lifeInDanger,
    flagMedicalNeed: req.flags.medicalNeed,
    flagVulnerableGroup: req.flags.vulnerableGroup,
    peopleCount: req.peopleCount,
    createdAtMs,
    nowMs,
  });
}

export function getEffectivePriority(
  req: EmergencyRequest,
  nowMs: number
): TriagePriority | null {
  if (req.priorityOverride) {
    return req.priorityOverride.priority;
  }
  const live = getLiveScoreBreakdown(req, nowMs);
  if (live) {
    return live.priority;
  }
  return req.priority;
}

function clampCodePoints(text: string, maxLen: number, fallback: string): string {
  const cleaned = text.trim();
  if (!cleaned) {
    return fallback;
  }
  return Array.from(cleaned).slice(0, maxLen).join('');
}

export async function saveRequestAnalysis(
  req: EmergencyRequest,
  userId: string,
  outcome: AnalysisAttemptOutcome,
  callerRole?: string
): Promise<void> {
  const path = `${REQUESTS_COLLECTION}/${req.id}`;
  const createdAtMs = req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? Date.now();
  const breakdown = calculatePriorityScore({
    geminiDangerToLife: outcome.result.dangerToLife,
    geminiMedicalNeed: outcome.result.medicalNeed,
    geminiVulnerablePeople: outcome.result.vulnerablePeople,
    flagLifeInDanger: req.flags.lifeInDanger,
    flagMedicalNeed: req.flags.medicalNeed,
    flagVulnerableGroup: req.flags.vulnerableGroup,
    peopleCount: req.peopleCount,
    createdAtMs,
    nowMs: Date.now(),
  });

  const safeScore = Math.max(0, Math.min(100, Math.round(breakdown.totalScore)));
  const reasonEn = clampCodePoints(
    outcome.result.reason.en,
    240,
    'Emergency request classified.'
  );
  const reasonHi = clampCodePoints(
    outcome.result.reason.hi,
    240,
    'आपातकालीन अनुरोध वर्गीकृत किया गया।'
  );
  const reasonGu = clampCodePoints(
    outcome.result.reason.gu,
    240,
    'કટોકટી વિનંતી વર્ગીકૃત કરવામાં આવી.'
  );

  const analysisPayload: Record<string, unknown> = {
    source: outcome.source === 'gemini' ? 'gemini' : 'fallback',
    needsReview: Boolean(outcome.needsReview),
    dangerToLife: Boolean(outcome.result.dangerToLife),
    medicalNeed: Boolean(outcome.result.medicalNeed),
    vulnerablePeople: Boolean(outcome.result.vulnerablePeople),
    reason: {
      en: reasonEn,
      hi: reasonHi,
      gu: reasonGu,
    },
    analyzedBy: userId,
    analyzedAt: serverTimestamp(),
  };

  if (typeof outcome.model === 'string' && outcome.model.trim()) {
    analysisPayload.model = outcome.model.trim().slice(0, 80);
  }
  if (typeof outcome.errorCode === 'string' && outcome.errorCode.trim()) {
    analysisPayload.errorCode = outcome.errorCode.trim().slice(0, 40);
  }

  // Preserve manual coordinator override priority if one was already set
  const nextPriority: TriagePriority = req.priorityOverride
    ? req.priorityOverride.priority
    : breakdown.priority;

  const updateData = {
    category: outcome.result.category,
    priority: nextPriority,
    priorityScore: safeScore,
    analysis: analysisPayload,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, REQUESTS_COLLECTION, req.id), updateData);
  } catch (error) {
    const errorCode = extractFirestoreErrorCode(error);
    // Log strictly non-PII diagnostic metadata (no phone, description, landmark, coordinates, name, or email)
    const diagnostic = {
      requestId: req.id,
      errorCode,
      writtenKeys: Object.keys(updateData),
      writtenTypes: {
        category: `${typeof updateData.category} (${String(updateData.category)})`,
        priority: `${typeof updateData.priority} (${String(updateData.priority)})`,
        priorityScore: `${typeof updateData.priorityScore} int=${Number.isInteger(updateData.priorityScore)} val=${updateData.priorityScore}`,
        analysisKeys: Object.keys(analysisPayload),
        analysisTypes: {
          source: typeof analysisPayload.source,
          needsReview: typeof analysisPayload.needsReview,
          dangerToLife: typeof analysisPayload.dangerToLife,
          medicalNeed: typeof analysisPayload.medicalNeed,
          vulnerablePeople: typeof analysisPayload.vulnerablePeople,
          reasonKeys: ['en', 'hi', 'gu'],
          reasonLengths: {
            en: reasonEn.length,
            hi: reasonHi.length,
            gu: reasonGu.length,
          },
          analyzedByType: typeof analysisPayload.analyzedBy,
          analyzedByLen: userId.length,
          analyzedAt: 'serverTimestamp',
          model: typeof analysisPayload.model === 'string' ? analysisPayload.model : 'omitted',
          errorCode:
            typeof analysisPayload.errorCode === 'string' ? analysisPayload.errorCode : 'omitted',
        },
        updatedAt: 'serverTimestamp',
      },
      existingStatus: req.status,
      existingKeys: Object.keys(req).filter((k) => k !== 'id').sort(),
      existingHadAnalysis: Boolean(req.analysis),
      existingHadPriorityScore: req.priorityScore !== undefined && req.priorityScore !== null,
      existingHadOverride: Boolean(req.priorityOverride),
      callerRole: callerRole ?? 'unknown',
    };
    console.error('saveRequestAnalysis failed:', JSON.stringify(diagnostic));
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function overrideRequestPriority(
  requestId: string,
  userId: string,
  nextPriority: TriagePriority,
  reason: string
): Promise<void> {
  const path = `${REQUESTS_COLLECTION}/${requestId}`;
  const cleanReason = sanitizeString(reason, 400);
  if (cleanReason.length < 3) {
    throw new Error('Override reason must be at least 3 characters');
  }

  try {
    await updateDoc(doc(db, REQUESTS_COLLECTION, requestId), {
      priority: nextPriority,
      priorityOverride: {
        priority: nextPriority,
        reason: cleanReason,
        overriddenBy: userId,
        overriddenAt: serverTimestamp(),
      },
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function formatRequestTimestamp(ts?: Timestamp): string {
  if (!ts) {
    return '—';
  }
  try {
    return ts.toDate().toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}
