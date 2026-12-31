import {
  addDoc,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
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
import type { UserProfile } from './userService';
import type { EmergencyRequest, RequestHistoryEntry } from './requestService';
import type { RequestCategory, TriagePriority } from './scoring';
import { FIELD_LIMITS, sanitizeString } from './validation';
import type { LocalizedReason } from './keywordFallback';

export const RESOURCE_TYPES = [
  'rescue_boat',
  'search_rescue_team',
  'ambulance',
  'fire_brigade',
  'medical_team',
  'heavy_machinery',
  'volunteer_team',
  'police',
  'generator',
  'food_packets',
  'drinking_water',
  'shelter_kit',
  'medicine_kit',
  'blankets_clothes',
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

export type AssignmentStatus = 'active' | 'returned' | 'consumed' | 'unassigned';

export const RETURNABLE_RESOURCE_TYPES: ReadonlySet<ResourceType> = new Set<ResourceType>([
  'rescue_boat',
  'medical_team',
  'search_rescue_team',
  'ambulance',
  'fire_brigade',
  'heavy_machinery',
  'volunteer_team',
  'police',
  'generator',
]);

export function isReturnableResourceType(type: ResourceType): boolean {
  return RETURNABLE_RESOURCE_TYPES.has(type);
}

/**
 * Ordered resource suggestions per emergency category.
 * 'other' is intentionally empty (manual coordinator choice).
 */
export const CATEGORY_SUGGESTED_RESOURCE_TYPES: Record<RequestCategory, readonly ResourceType[]> = {
  rescue: ['rescue_boat', 'search_rescue_team', 'volunteer_team'],
  building_collapse: ['search_rescue_team', 'ambulance', 'heavy_machinery', 'generator', 'police'],
  fire: ['fire_brigade', 'ambulance', 'police'],
  medical: ['ambulance', 'medical_team', 'medicine_kit'],
  food: ['food_packets', 'volunteer_team'],
  water: ['drinking_water', 'volunteer_team'],
  shelter: ['shelter_kit', 'blankets_clothes'],
  blocked_road: ['heavy_machinery', 'police'],
  security: ['police'],
  other: [],
};

// Backwards-compatible primary resource type lookup
export const CATEGORY_TO_RESOURCE_TYPE: Partial<Record<RequestCategory, ResourceType>> = {
  rescue: 'rescue_boat',
  building_collapse: 'search_rescue_team',
  fire: 'fire_brigade',
  medical: 'ambulance',
  food: 'food_packets',
  water: 'drinking_water',
  shelter: 'shelter_kit',
  blocked_road: 'heavy_machinery',
  security: 'police',
};

export interface SuggestedTypeMatch {
  type: ResourceType;
  match: MatchedResource | null;
}

export interface ReliefResource {
  id: string;
  name: string;
  type: ResourceType;
  total: number;
  available: number;
  stateCode?: string;
  stateName: string;
  city: string;
  area?: string;
  lat: number;
  lng: number;
  phone: string;
  active: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ResourceInput {
  name: string;
  type: ResourceType;
  total: number;
  stateCode?: string;
  stateName: string;
  city: string;
  area?: string;
  lat: number;
  lng: number;
  phone: string;
  active: boolean;
}

export function formatResourceLocation(
  resource: Pick<ReliefResource, 'area' | 'city' | 'stateName'>
): string {
  const area = resource.area?.trim() ?? '';
  if (area) {
    return `${area}, ${resource.city}, ${resource.stateName}`;
  }
  return `${resource.city}, ${resource.stateName}`;
}

export interface ResourceAssignment {
  id: string;
  requestId: string;
  requestShortId: string;
  requestOwnerId: string;
  resourceId: string;
  resourceName: string;
  resourceType: ResourceType;
  quantity: number;
  status: AssignmentStatus;
  stateName: string;
  city: string;
  assignedBy: string;
  assignedAt?: Timestamp;
  resolvedAt?: Timestamp;
  unassignedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MatchedResource {
  resource: ReliefResource;
  distanceMeters: number;
  distanceKm: number;
}

export interface MatchReasonOutcome {
  reason: LocalizedReason | null;
  source: 'gemini' | 'template';
  model?: string;
  errorCode?: string;
}

const RESOURCES_COLLECTION = 'resources';
const ASSIGNMENTS_COLLECTION = 'assignments';
const REQUESTS_COLLECTION = 'requests';

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) {
    return '—';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function subscribeScopedResources(
  profile: UserProfile,
  onData: (items: ReliefResource[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, RESOURCES_COLLECTION), limit(200));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, RESOURCES_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(200)
      );
    } else {
      q = query(
        collection(db, RESOURCES_COLLECTION),
        where('stateName', '==', profile.scopeState),
        limit(200)
      );
    }
  } else {
    return null;
  }

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ReliefResource, 'id'>),
        }))
        .sort((a, b) => {
          if (a.active !== b.active) {
            return a.active ? -1 : 1;
          }
          return a.name.localeCompare(b.name, 'en');
        });
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, RESOURCES_COLLECTION);
    }
  );
}

export function subscribeScopedAssignments(
  profile: UserProfile,
  onData: (items: ResourceAssignment[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, ASSIGNMENTS_COLLECTION), limit(300));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, ASSIGNMENTS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(300)
      );
    } else {
      q = query(
        collection(db, ASSIGNMENTS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        limit(300)
      );
    }
  } else {
    return null;
  }

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ResourceAssignment, 'id'>),
        }))
        .sort((a, b) => {
          const aMs = a.assignedAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
          const bMs = b.assignedAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
          return bMs - aMs;
        });
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, ASSIGNMENTS_COLLECTION);
    }
  );
}

export function subscribeMyAssignments(
  userId: string,
  onData: (items: ResourceAssignment[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(
    collection(db, ASSIGNMENTS_COLLECTION),
    where('requestOwnerId', '==', userId),
    limit(150)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ResourceAssignment, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, ASSIGNMENTS_COLLECTION);
    }
  );
}

export async function createResource(userId: string, input: ResourceInput): Promise<string> {
  const total = Math.max(0, Math.min(1000000, Math.floor(input.total)));
  const payload: Record<string, unknown> = {
    name: sanitizeString(input.name, 120),
    type: input.type,
    total,
    available: total,
    stateName: sanitizeString(input.stateName, FIELD_LIMITS.scopeStateMax),
    city: sanitizeString(input.city, FIELD_LIMITS.scopeCityMax),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    phone: input.phone,
    active: Boolean(input.active),
    createdBy: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const cleanArea = sanitizeString(input.area ?? '', 150);
  if (cleanArea) {
    payload.area = cleanArea;
  }

  if (input.stateCode && input.stateCode.trim().length >= 2) {
    payload.stateCode = sanitizeString(input.stateCode.toUpperCase(), FIELD_LIMITS.scopeStateCodeMax);
  }

  try {
    const docRef = await addDoc(collection(db, RESOURCES_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, RESOURCES_COLLECTION);
  }
}

export async function updateResource(
  resourceId: string,
  input: ResourceInput
): Promise<void> {
  const ref = doc(db, RESOURCES_COLLECTION, resourceId);
  const path = `${RESOURCES_COLLECTION}/${resourceId}`;
  const requestedTotal = Math.max(0, Math.min(1000000, Math.floor(input.total)));
  const cleanArea = sanitizeString(input.area ?? '', 150);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        throw new Error('RESOURCE_NOT_FOUND');
      }
      const existing = snap.data() as Omit<ReliefResource, 'id'>;
      const inUse = Math.max(0, existing.total - existing.available);
      if (requestedTotal < inUse) {
        throw new Error('TOTAL_BELOW_ASSIGNED');
      }
      const nextAvailable = Math.max(0, Math.min(requestedTotal, requestedTotal - inUse));

      const updatePayload: Record<string, unknown> = {
        name: sanitizeString(input.name, 120),
        type: input.type,
        total: requestedTotal,
        available: nextAvailable,
        stateName: sanitizeString(input.stateName, FIELD_LIMITS.scopeStateMax),
        city: sanitizeString(input.city, FIELD_LIMITS.scopeCityMax),
        area: cleanArea ? cleanArea : deleteField(),
        lat: Number(input.lat.toFixed(6)),
        lng: Number(input.lng.toFixed(6)),
        phone: input.phone,
        active: Boolean(input.active),
        updatedAt: serverTimestamp(),
      };
      if (input.stateCode && input.stateCode.trim().length >= 2) {
        updatePayload.stateCode = sanitizeString(
          input.stateCode.toUpperCase(),
          FIELD_LIMITS.scopeStateCodeMax
        );
      }

      tx.update(ref, updatePayload);
    });
  } catch (error) {
    if (error instanceof Error && (error.message === 'TOTAL_BELOW_ASSIGNED' || error.message === 'RESOURCE_NOT_FOUND')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setResourceActive(resourceId: string, active: boolean): Promise<void> {
  const path = `${RESOURCES_COLLECTION}/${resourceId}`;
  try {
    await updateDoc(doc(db, RESOURCES_COLLECTION, resourceId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function getTopMatchingResources(
  req: EmergencyRequest,
  resources: ReliefResource[],
  profile: UserProfile | null,
  selectedType: ResourceType | 'all',
  limitCount = 3
): MatchedResource[] {
  const scoped = resources.filter((res) => {
    if (!res.active || res.available <= 0) {
      return false;
    }
    // Must match the request's stateName so matches stay inside the request's scope
    if (res.stateName !== req.stateName) {
      return false;
    }
    // City-scoped coordinator only sees resources in their assigned city
    if (profile?.role === 'coordinator' && profile.scopeCity) {
      if (res.city !== profile.scopeCity) {
        return false;
      }
    }
    if (selectedType !== 'all' && res.type !== selectedType) {
      return false;
    }
    return true;
  });

  return scoped
    .map((resource) => {
      const distanceMeters = haversineMeters(req.lat, req.lng, resource.lat, resource.lng);
      return {
        resource,
        distanceMeters,
        distanceKm: Number((distanceMeters / 1000).toFixed(2)),
      };
    })
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limitCount);
}

/**
 * Returns the nearest available in-scope resource for EACH suggested type in order.
 */
export function getSuggestedMatchesByType(
  req: EmergencyRequest,
  resources: ReliefResource[],
  profile: UserProfile | null
): SuggestedTypeMatch[] {
  if (!req.category) {
    return [];
  }
  const suggestedTypes = CATEGORY_SUGGESTED_RESOURCE_TYPES[req.category] ?? [];
  return suggestedTypes.map((type) => {
    const top = getTopMatchingResources(req, resources, profile, type, 1);
    return {
      type,
      match: top[0] ?? null,
    };
  });
}

export async function fetchMatchReason(
  idToken: string,
  req: EmergencyRequest,
  priority: TriagePriority | null,
  bestMatch: MatchedResource
): Promise<MatchReasonOutcome> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 70000);

  try {
    // Strictly send ONLY non-personal numeric/enum fields — never name, phone, email, description, landmark, or coordinates
    const response = await fetch('/api/match-reason', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        category: req.category ?? 'other',
        priority: priority ?? 'medium',
        peopleCount: req.peopleCount,
        flags: {
          lifeInDanger: Boolean(req.flags.lifeInDanger),
          medicalNeed: Boolean(req.flags.medicalNeed),
          vulnerableGroup: Boolean(req.flags.vulnerableGroup),
        },
        resourceType: bestMatch.resource.type,
        resourceAvailable: bestMatch.resource.available,
        distanceKm: bestMatch.distanceKm,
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
      return { reason: null, source: 'template', errorCode: serverCode };
    }

    const payload = (await response.json()) as {
      reason?: { en?: unknown; hi?: unknown; gu?: unknown };
      model?: unknown;
    };
    const en = typeof payload.reason?.en === 'string' ? payload.reason.en.trim() : '';
    const hi = typeof payload.reason?.hi === 'string' ? payload.reason.hi.trim() : '';
    const gu = typeof payload.reason?.gu === 'string' ? payload.reason.gu.trim() : '';
    if (!en || !hi || !gu) {
      return { reason: null, source: 'template', errorCode: 'INVALID_PAYLOAD' };
    }

    return {
      reason: { en, hi, gu },
      source: 'gemini',
      model: typeof payload.model === 'string' ? payload.model.trim().slice(0, 80) : undefined,
    };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      reason: null,
      source: 'template',
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function assignResourceTransaction(
  requestId: string,
  resourceId: string,
  quantity: number,
  coordinatorUid: string
): Promise<string> {
  const safeQty = Math.floor(quantity);
  if (!Number.isInteger(safeQty) || safeQty < 1) {
    throw new Error('INVALID_QUANTITY');
  }

  const reqRef = doc(db, REQUESTS_COLLECTION, requestId);
  const resRef = doc(db, RESOURCES_COLLECTION, resourceId);
  const assignmentRef = doc(collection(db, ASSIGNMENTS_COLLECTION));

  try {
    await runTransaction(db, async (tx) => {
      const reqSnap = await tx.get(reqRef);
      const resSnap = await tx.get(resRef);

      if (!reqSnap.exists()) {
        throw new Error('REQUEST_NOT_FOUND');
      }
      if (!resSnap.exists()) {
        throw new Error('RESOURCE_NOT_FOUND');
      }

      const reqData = reqSnap.data() as Omit<EmergencyRequest, 'id'>;
      const resData = resSnap.data() as Omit<ReliefResource, 'id'>;

      if (reqData.status !== 'pending' && reqData.status !== 'assigned') {
        throw new Error('REQUEST_NOT_OPEN');
      }
      if (!resData.active) {
        throw new Error('RESOURCE_INACTIVE');
      }
      if (safeQty > resData.available) {
        throw new Error('INSUFFICIENT_STOCK');
      }

      const nextAvailable = resData.available - safeQty;
      if (nextAvailable < 0 || nextAvailable > resData.total) {
        throw new Error('STOCK_OUT_OF_BOUNDS');
      }

      tx.update(resRef, {
        available: nextAvailable,
        updatedAt: serverTimestamp(),
      });

      tx.set(assignmentRef, {
        requestId,
        requestShortId: reqData.shortId,
        requestOwnerId: reqData.userId,
        resourceId,
        resourceName: resData.name,
        resourceType: resData.type,
        quantity: safeQty,
        status: 'active' as AssignmentStatus,
        stateName: reqData.stateName,
        city: reqData.city,
        assignedBy: coordinatorUid,
        assignedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (reqData.status === 'pending') {
        const entry: RequestHistoryEntry = {
          status: 'assigned',
          changedBy: coordinatorUid,
          at: Timestamp.now(),
        };
        tx.update(reqRef, {
          status: 'assigned',
          updatedAt: serverTimestamp(),
          statusHistory: arrayUnion(entry),
        });
      }
    });

    return assignmentRef.id;
  } catch (error) {
    if (
      error instanceof Error &&
      [
        'INVALID_QUANTITY',
        'REQUEST_NOT_FOUND',
        'RESOURCE_NOT_FOUND',
        'REQUEST_NOT_OPEN',
        'RESOURCE_INACTIVE',
        'INSUFFICIENT_STOCK',
        'STOCK_OUT_OF_BOUNDS',
      ].includes(error.message)
    ) {
      throw error;
    }
    const code = extractFirestoreErrorCode(error);
    console.error('assignResourceTransaction failed:', JSON.stringify({ code, requestId, resourceId }));
    handleFirestoreError(error, OperationType.WRITE, `${ASSIGNMENTS_COLLECTION}/${assignmentRef.id}`);
  }
}

async function queryScopedAssignmentsForRequest(
  profile: UserProfile,
  requestId: string
): Promise<Array<{ id: string; data: Omit<ResourceAssignment, 'id'> }>> {
  const constraints = [
    where('requestId', '==', requestId),
    where('status', '==', 'active'),
  ];
  if (profile.role === 'coordinator' && profile.scopeState) {
    constraints.push(where('stateName', '==', profile.scopeState));
    if (profile.scopeCity) {
      constraints.push(where('city', '==', profile.scopeCity));
    }
  }
  const q = query(collection(db, ASSIGNMENTS_COLLECTION), ...constraints, limit(50));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    data: d.data() as Omit<ResourceAssignment, 'id'>,
  }));
}

export async function unassignResourceTransaction(
  profile: UserProfile,
  assignment: ResourceAssignment,
  coordinatorUid: string
): Promise<void> {
  const assignmentRef = doc(db, ASSIGNMENTS_COLLECTION, assignment.id);
  const resourceRef = doc(db, RESOURCES_COLLECTION, assignment.resourceId);
  const reqRef = doc(db, REQUESTS_COLLECTION, assignment.requestId);

  let siblingRefs: Array<{ id: string }> = [];
  try {
    const activeForRequest = await queryScopedAssignmentsForRequest(profile, assignment.requestId);
    siblingRefs = activeForRequest.filter((item) => item.id !== assignment.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ASSIGNMENTS_COLLECTION);
  }

  try {
    await runTransaction(db, async (tx) => {
      const asgSnap = await tx.get(assignmentRef);
      const resSnap = await tx.get(resourceRef);
      const reqSnap = await tx.get(reqRef);

      if (!asgSnap.exists()) {
        throw new Error('ASSIGNMENT_NOT_FOUND');
      }
      const asgData = asgSnap.data() as Omit<ResourceAssignment, 'id'>;
      if (asgData.status !== 'active') {
        throw new Error('ASSIGNMENT_NOT_ACTIVE');
      }

      const activeSiblings = [];
      for (const sib of siblingRefs) {
        const sibSnap = await tx.get(doc(db, ASSIGNMENTS_COLLECTION, sib.id));
        if (sibSnap.exists() && (sibSnap.data() as { status?: string }).status === 'active') {
          activeSiblings.push(sib.id);
        }
      }

      if (resSnap.exists()) {
        const resData = resSnap.data() as Omit<ReliefResource, 'id'>;
        const nextAvailable = Math.min(resData.total, Math.max(0, resData.available + asgData.quantity));
        tx.update(resourceRef, {
          available: nextAvailable,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(assignmentRef, {
        status: 'unassigned' as AssignmentStatus,
        unassignedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (reqSnap.exists()) {
        const reqData = reqSnap.data() as Omit<EmergencyRequest, 'id'>;
        if (reqData.status === 'assigned' && activeSiblings.length === 0) {
          const entry: RequestHistoryEntry = {
            status: 'pending',
            changedBy: coordinatorUid,
            at: Timestamp.now(),
          };
          tx.update(reqRef, {
            status: 'pending',
            updatedAt: serverTimestamp(),
            statusHistory: arrayUnion(entry),
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && ['ASSIGNMENT_NOT_FOUND', 'ASSIGNMENT_NOT_ACTIVE'].includes(error.message)) {
      throw error;
    }
    const code = extractFirestoreErrorCode(error);
    console.error('unassignResourceTransaction failed:', JSON.stringify({ code, assignmentId: assignment.id }));
    handleFirestoreError(error, OperationType.WRITE, `${ASSIGNMENTS_COLLECTION}/${assignment.id}`);
  }
}

export async function resolveRequestWithAssignmentsTransaction(
  profile: UserProfile,
  requestId: string,
  coordinatorUid: string
): Promise<{ returnedCount: number; consumedCount: number }> {
  const reqRef = doc(db, REQUESTS_COLLECTION, requestId);
  let activeAssignments: Array<{ id: string; data: Omit<ResourceAssignment, 'id'> }> = [];

  try {
    activeAssignments = await queryScopedAssignmentsForRequest(profile, requestId);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, ASSIGNMENTS_COLLECTION);
  }

  let returnedCount = 0;
  let consumedCount = 0;

  try {
    await runTransaction(db, async (tx) => {
      // Phase 1: all reads first (Firestore transaction requirement)
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error('REQUEST_NOT_FOUND');
      }
      const reqData = reqSnap.data() as Omit<EmergencyRequest, 'id'>;

      const asgEntries: Array<{
        ref: ReturnType<typeof doc>;
        data: Omit<ResourceAssignment, 'id'>;
      }> = [];
      const resourceIds = new Set<string>();

      for (const item of activeAssignments) {
        const ref = doc(db, ASSIGNMENTS_COLLECTION, item.id);
        const snap = await tx.get(ref);
        if (snap.exists()) {
          const data = snap.data() as Omit<ResourceAssignment, 'id'>;
          if (data.status === 'active') {
            asgEntries.push({ ref, data });
            if (isReturnableResourceType(data.resourceType)) {
              resourceIds.add(data.resourceId);
            }
          }
        }
      }

      const resourceMap = new Map<string, Omit<ReliefResource, 'id'>>();
      for (const resId of resourceIds) {
        const snap = await tx.get(doc(db, RESOURCES_COLLECTION, resId));
        if (snap.exists()) {
          resourceMap.set(resId, snap.data() as Omit<ReliefResource, 'id'>);
        }
      }

      // Accumulate stock returns per resource so multiple assignments from the same resource never overwrite each other
      const addedByResource = new Map<string, number>();

      // Phase 2: all writes
      for (const { ref, data } of asgEntries) {
        if (isReturnableResourceType(data.resourceType)) {
          addedByResource.set(
            data.resourceId,
            (addedByResource.get(data.resourceId) ?? 0) + data.quantity
          );
          tx.update(ref, {
            status: 'returned' as AssignmentStatus,
            resolvedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          returnedCount += 1;
        } else {
          tx.update(ref, {
            status: 'consumed' as AssignmentStatus,
            resolvedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          consumedCount += 1;
        }
      }

      for (const [resId, addQty] of addedByResource.entries()) {
        const resData = resourceMap.get(resId);
        if (resData) {
          const nextAvailable = Math.min(resData.total, Math.max(0, resData.available + addQty));
          tx.update(doc(db, RESOURCES_COLLECTION, resId), {
            available: nextAvailable,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (reqData.status !== 'resolved' && reqData.status !== 'cancelled') {
        const entry: RequestHistoryEntry = {
          status: 'resolved',
          changedBy: coordinatorUid,
          at: Timestamp.now(),
        };
        tx.update(reqRef, {
          status: 'resolved',
          updatedAt: serverTimestamp(),
          statusHistory: arrayUnion(entry),
        });
      }
    });

    return { returnedCount, consumedCount };
  } catch (error) {
    if (error instanceof Error && error.message === 'REQUEST_NOT_FOUND') {
      throw error;
    }
    const code = extractFirestoreErrorCode(error);
    console.error('resolveRequestWithAssignmentsTransaction failed:', JSON.stringify({ code, requestId }));
    handleFirestoreError(error, OperationType.WRITE, `${REQUESTS_COLLECTION}/${requestId}`);
  }
}
