import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { normalizeIndianMobile } from './validation';
import type { UserProfile } from './userService';

export type MissingPersonGender = 'female' | 'male' | 'other' | 'prefer_not_to_say';
export type MissingPersonStatus =
  | 'reported'
  | 'verified'
  | 'information_received'
  | 'reunited'
  | 'closed';

export const MISSING_GENDERS: MissingPersonGender[] = [
  'female',
  'male',
  'other',
  'prefer_not_to_say',
];

export const MISSING_STATUSES: MissingPersonStatus[] = [
  'reported',
  'verified',
  'information_received',
  'reunited',
  'closed',
];

export interface MissingStatusHistoryEntry {
  status: MissingPersonStatus;
  changedBy: string;
  at: Timestamp;
}

export interface MissingPersonCase {
  id: string;
  name: string;
  age: number;
  gender: MissingPersonGender;
  description: string;
  clothing: string;
  stateCode?: string;
  stateName: string;
  city: string;
  area?: string;
  lat: number;
  lng: number;
  lastSeenAt?: Timestamp;
  relation: string;
  phone: string;
  photo?: string;
  photoConsent?: boolean;
  consentAccepted: boolean;
  reporterId: string;
  status: MissingPersonStatus;
  statusHistory: MissingStatusHistoryEntry[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MissingIndexEntry {
  id: string;
  name: string;
  age: number;
  city: string;
  stateName: string;
  status: 'verified' | 'information_received';
  thumbnail?: string;
  coordinatorPhone?: string;
}

export interface SightingReport {
  id: string;
  caseId?: string | null;
  place: string;
  seenAt?: Timestamp;
  note: string;
  phone: string;
  stateName: string;
  city: string;
  reporterId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MissingPersonFormInput {
  name: string;
  age: number;
  gender: MissingPersonGender;
  description: string;
  clothing: string;
  stateCode: string;
  stateName: string;
  city: string;
  area: string;
  lat: number | null;
  lng: number | null;
  lastSeenDateTime: string; // datetime-local value
  relation: string;
  phone: string;
  photoDataUrl: string | null;
  photoConsent: boolean;
  consentAccepted: boolean;
}

export interface SightingFormInput {
  caseId: string | null;
  place: string;
  seenDateTime: string; // datetime-local value
  note: string;
  phone: string;
  stateName: string;
  city: string;
}

const MISSING_COLLECTION = 'missingPersons';
const INDEX_COLLECTION = 'missingIndex';
const SIGHTINGS_COLLECTION = 'sightings';

export function formatMissingLocation(record: {
  area?: string;
  city: string;
  stateName: string;
}): string {
  const area = (record.area ?? '').trim();
  return area ? `${area}, ${record.city}, ${record.stateName}` : `${record.city}, ${record.stateName}`;
}

export function validateMissingPersonInput(input: MissingPersonFormInput): string | null {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) {
    return 'missing.errors.name';
  }
  if (!Number.isInteger(input.age) || input.age < 0 || input.age > 120) {
    return 'missing.errors.age';
  }
  if (input.description.trim().length < 5 || input.description.trim().length > 1000) {
    return 'missing.errors.description';
  }
  if (input.clothing.trim().length > 300) {
    return 'missing.errors.clothing';
  }
  if (!input.stateName.trim()) {
    return 'missing.errors.state';
  }
  if (!input.city.trim()) {
    return 'missing.errors.city';
  }
  if (
    input.lat === null ||
    input.lng === null ||
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng)
  ) {
    return 'missing.errors.pinRequired';
  }
  if (!input.lastSeenDateTime.trim() || Number.isNaN(new Date(input.lastSeenDateTime).getTime())) {
    return 'missing.errors.lastSeenAt';
  }
  const rel = input.relation.trim();
  if (rel.length < 2 || rel.length > 80) {
    return 'missing.errors.relation';
  }
  if (!normalizeIndianMobile(input.phone)) {
    return 'missing.errors.phone';
  }
  if (!input.consentAccepted) {
    return 'missing.errors.consentRequired';
  }
  return null;
}

export function validateSightingInput(input: SightingFormInput): string | null {
  const place = input.place.trim();
  if (place.length < 2 || place.length > 200) {
    return 'missing.sightings.errors.place';
  }
  if (!input.seenDateTime.trim() || Number.isNaN(new Date(input.seenDateTime).getTime())) {
    return 'missing.sightings.errors.seenAt';
  }
  const note = input.note.trim();
  if (note.length < 5 || note.length > 1000) {
    return 'missing.sightings.errors.note';
  }
  if (!normalizeIndianMobile(input.phone)) {
    return 'missing.sightings.errors.phone';
  }
  if (!input.stateName.trim() || !input.city.trim()) {
    return 'missing.sightings.errors.location';
  }
  return null;
}

/** Public-safe searchable index of verified adult (18+) missing persons only. */
export function subscribeMissingIndex(
  onData: (items: MissingIndexEntry[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(collection(db, INDEX_COLLECTION), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MissingIndexEntry, 'id'>),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, INDEX_COLLECTION);
    }
  );
}

/** Reporter's own full missing person cases. */
export function subscribeMyMissingCases(
  userId: string,
  onData: (items: MissingPersonCase[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(
    collection(db, MISSING_COLLECTION),
    where('reporterId', '==', userId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MissingPersonCase, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, MISSING_COLLECTION);
    }
  );
}

/** Reporter's own submitted sightings. */
export function subscribeMySightings(
  userId: string,
  onData: (items: SightingReport[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(
    collection(db, SIGHTINGS_COLLECTION),
    where('reporterId', '==', userId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SightingReport, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, SIGHTINGS_COLLECTION);
    }
  );
}

/** Coordinator/admin scoped missing person cases. */
export function subscribeScopedMissingCases(
  profile: UserProfile,
  onData: (items: MissingPersonCase[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, MISSING_COLLECTION), limit(300));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, MISSING_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(300)
      );
    } else {
      q = query(
        collection(db, MISSING_COLLECTION),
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
          ...(d.data() as Omit<MissingPersonCase, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, MISSING_COLLECTION);
    }
  );
}

/** Coordinator/admin scoped sightings. */
export function subscribeScopedSightings(
  profile: UserProfile,
  onData: (items: SightingReport[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, SIGHTINGS_COLLECTION), limit(300));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, SIGHTINGS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(300)
      );
    } else {
      q = query(
        collection(db, SIGHTINGS_COLLECTION),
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
          ...(d.data() as Omit<SightingReport, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, SIGHTINGS_COLLECTION);
    }
  );
}

export async function createMissingPersonReport(
  userId: string,
  input: MissingPersonFormInput
): Promise<string> {
  const normalizedPhone = normalizeIndianMobile(input.phone);
  if (!normalizedPhone || input.lat === null || input.lng === null || !input.consentAccepted) {
    throw new Error('INVALID_MISSING_REPORT');
  }

  const lastSeenDate = new Date(input.lastSeenDateTime);
  if (Number.isNaN(lastSeenDate.getTime())) {
    throw new Error('INVALID_LAST_SEEN');
  }

  const cleanArea = input.area.trim().slice(0, 150);
  const cleanStateCode = input.stateCode.trim().toUpperCase().slice(0, 5);
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 120),
    age: Math.floor(input.age),
    gender: input.gender,
    description: input.description.trim().slice(0, 1000),
    clothing: input.clothing.trim().slice(0, 300),
    stateName: input.stateName.trim().slice(0, 80),
    city: input.city.trim().slice(0, 100),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    lastSeenAt: Timestamp.fromDate(lastSeenDate),
    relation: input.relation.trim().slice(0, 80),
    phone: normalizedPhone,
    consentAccepted: true,
    reporterId: userId,
    status: 'reported',
    statusHistory: [
      {
        status: 'reported',
        changedBy: userId,
        at: Timestamp.now(),
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanArea) {
    payload.area = cleanArea;
  }
  if (cleanStateCode.length >= 2) {
    payload.stateCode = cleanStateCode;
  }
  if (input.photoDataUrl) {
    payload.photo = input.photoDataUrl;
  }
  payload.photoConsent = Boolean(input.photoConsent && input.photoDataUrl && input.age >= 18);

  try {
    const docRef = await addDoc(collection(db, MISSING_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, MISSING_COLLECTION);
    throw error;
  }
}

export interface VerifyIndexOptions {
  coordinatorPhone?: string;
  thumbnailDataUrl?: string | null;
}

/**
 * Updates case status atomically:
 * - If verified or information_received AND age >= 18:
 *   - Writes missingIndex/{id} with name, age, city, stateName, status,
 *     optional coordinatorPhone (verified & agreed by coordinator), and
 *     optional thumbnail (<40 KB) strictly only when photoConsent === true.
 *   - When moving from verified -> information_received without verifyOptions,
 *     updates existing index entry only (does NOT re-publish if reporter withdrew consent).
 * - If age < 18: NEVER writes to missingIndex.
 * - If reunited or closed: deletes missingIndex/{id} (including thumbnail) and deletes photo field.
 */
export async function updateMissingPersonStatus(
  record: MissingPersonCase,
  nextStatus: MissingPersonStatus,
  actorUid: string,
  verifyOptions?: VerifyIndexOptions
): Promise<void> {
  const caseRef = doc(db, MISSING_COLLECTION, record.id);
  const indexRef = doc(db, INDEX_COLLECTION, record.id);

  const nextHistory = [
    ...(record.statusHistory ?? []).slice(-19),
    {
      status: nextStatus,
      changedBy: actorUid,
      at: Timestamp.now(),
    },
  ];

  const isTerminal = nextStatus === 'reunited' || nextStatus === 'closed';
  const caseUpdate: Record<string, unknown> = {
    status: nextStatus,
    statusHistory: nextHistory,
    updatedAt: serverTimestamp(),
  };
  if (isTerminal) {
    caseUpdate.photo = deleteField();
  }

  try {
    const batch = writeBatch(db);
    batch.update(caseRef, caseUpdate);

    if (isTerminal) {
      const existingIndex = await getDoc(indexRef);
      if (existingIndex.exists()) {
        batch.delete(indexRef);
      }
    } else if (nextStatus === 'verified' || nextStatus === 'information_received') {
      if (record.age >= 18) {
        const existingIndex = await getDoc(indexRef);
        const shouldCreateOrReplace =
          nextStatus === 'verified' || Boolean(verifyOptions?.coordinatorPhone);

        if (shouldCreateOrReplace) {
          const indexPayload: Record<string, unknown> = {
            name: record.name.trim().slice(0, 120),
            age: Math.floor(record.age),
            city: record.city.trim().slice(0, 100),
            stateName: record.stateName.trim().slice(0, 80),
            status: nextStatus,
          };

          const normalizedCoordPhone = verifyOptions?.coordinatorPhone
            ? normalizeIndianMobile(verifyOptions.coordinatorPhone)
            : null;
          if (normalizedCoordPhone) {
            indexPayload.coordinatorPhone = normalizedCoordPhone;
          } else if (existingIndex.exists()) {
            const prevPhone = existingIndex.data().coordinatorPhone;
            if (typeof prevPhone === 'string' && prevPhone) {
              indexPayload.coordinatorPhone = prevPhone;
            }
          }

          if (record.photoConsent === true && verifyOptions?.thumbnailDataUrl) {
            indexPayload.thumbnail = verifyOptions.thumbnailDataUrl;
          }

          batch.set(indexRef, indexPayload);
        } else if (existingIndex.exists()) {
          // Keep existing published entry in sync without re-publishing withdrawn entries
          const updatePayload: Record<string, unknown> = {
            name: record.name.trim().slice(0, 120),
            age: Math.floor(record.age),
            city: record.city.trim().slice(0, 100),
            stateName: record.stateName.trim().slice(0, 80),
            status: nextStatus,
          };
          if (record.photoConsent !== true) {
            updatePayload.thumbnail = deleteField();
          }
          batch.update(indexRef, updatePayload);
        }
      } else {
        // Double safety: ensure minor cases are never left in missingIndex
        const existingIndex = await getDoc(indexRef);
        if (existingIndex.exists()) {
          batch.delete(indexRef);
        }
      }
    } else if (nextStatus === 'reported') {
      const existingIndex = await getDoc(indexRef);
      if (existingIndex.exists()) {
        batch.delete(indexRef);
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${MISSING_COLLECTION}/${record.id}`);
    throw error;
  }
}

/**
 * Reporter withdraws photo consent: sets photoConsent to false on the private report
 * and deletes missingIndex/{id} (removing the thumbnail and index entry immediately).
 */
export async function withdrawMissingPhotoConsent(record: MissingPersonCase): Promise<void> {
  const caseRef = doc(db, MISSING_COLLECTION, record.id);
  const indexRef = doc(db, INDEX_COLLECTION, record.id);
  try {
    const batch = writeBatch(db);
    batch.update(caseRef, {
      photoConsent: false,
      updatedAt: serverTimestamp(),
    });
    const existingIndex = await getDoc(indexRef);
    if (existingIndex.exists()) {
      batch.delete(indexRef);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${MISSING_COLLECTION}/${record.id}`);
    throw error;
  }
}

export async function createSighting(
  userId: string,
  input: SightingFormInput
): Promise<string> {
  const normalizedPhone = normalizeIndianMobile(input.phone);
  if (!normalizedPhone) {
    throw new Error('INVALID_SIGHTING_PHONE');
  }
  const seenDate = new Date(input.seenDateTime);
  if (Number.isNaN(seenDate.getTime())) {
    throw new Error('INVALID_SIGHTING_TIME');
  }

  const payload: Record<string, unknown> = {
    place: input.place.trim().slice(0, 200),
    seenAt: Timestamp.fromDate(seenDate),
    note: input.note.trim().slice(0, 1000),
    phone: normalizedPhone,
    stateName: input.stateName.trim().slice(0, 80),
    city: input.city.trim().slice(0, 100),
    reporterId: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.caseId) {
    payload.caseId = input.caseId;
  }

  try {
    const docRef = await addDoc(collection(db, SIGHTINGS_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, SIGHTINGS_COLLECTION);
    throw error;
  }
}

export async function linkSightingToCase(
  sightingId: string,
  caseId: string | null
): Promise<void> {
  const docPath = `${SIGHTINGS_COLLECTION}/${sightingId}`;
  try {
    await updateDoc(doc(db, SIGHTINGS_COLLECTION, sightingId), {
      caseId: caseId || null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
    throw error;
  }
}
