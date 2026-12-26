import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { EmergencyRequest } from './requestService';
import type { RequestCategory, TriagePriority } from './scoring';

export type PublicPinStatus = 'pending' | 'assigned' | 'resolved';

export interface PublicPin {
  id: string;
  lat: number;
  lng: number;
  category: RequestCategory | null;
  priority: TriagePriority | null;
  status: PublicPinStatus;
  stateName: string;
  city: string;
  updatedAt?: Timestamp;
}

const PUBLIC_PINS_COLLECTION = 'publicPins';
export const RESOLVED_PIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function roundCoord2(value: number): number {
  return Number(value.toFixed(2));
}

export function isWithinLast24Hours(ts?: Timestamp, nowMs: number = Date.now()): boolean {
  if (!ts) {
    return true;
  }
  const ms = ts.toMillis();
  if (!Number.isFinite(ms)) {
    return true;
  }
  return nowMs - ms <= RESOLVED_PIN_MAX_AGE_MS;
}

export function isEligibleForPublicPin(
  status: string,
  updatedAt?: Timestamp,
  nowMs: number = Date.now()
): status is PublicPinStatus {
  if (status === 'pending' || status === 'assigned') {
    return true;
  }
  if (status === 'resolved') {
    return isWithinLast24Hours(updatedAt, nowMs);
  }
  return false;
}

export function buildPublicPinPayload(
  req: EmergencyRequest,
  overrides?: {
    status?: PublicPinStatus;
    category?: RequestCategory | null;
    priority?: TriagePriority | null;
  }
) {
  const status = (overrides?.status ?? req.status) as PublicPinStatus;
  return {
    lat: roundCoord2(req.lat),
    lng: roundCoord2(req.lng),
    category: overrides?.category !== undefined ? overrides.category : req.category ?? null,
    priority: overrides?.priority !== undefined ? overrides.priority : req.priority ?? null,
    status,
    stateName: req.stateName.trim().slice(0, 80),
    city: req.city.trim().slice(0, 100),
    updatedAt: serverTimestamp(),
  };
}

/**
 * Creates or updates the privacy-safe publicPins/{requestId} document.
 * Strictly stores ONLY rounded coordinates, category, priority, status, stateName, city, and updatedAt.
 */
export async function upsertPublicPinFromRequest(
  req: EmergencyRequest,
  overrides?: {
    status?: PublicPinStatus;
    category?: RequestCategory | null;
    priority?: TriagePriority | null;
  }
): Promise<void> {
  const targetStatus = overrides?.status ?? req.status;
  if (targetStatus === 'cancelled') {
    await deletePublicPin(req.id);
    return;
  }

  const path = `${PUBLIC_PINS_COLLECTION}/${req.id}`;
  const payload = buildPublicPinPayload(req, {
    ...overrides,
    status: targetStatus as PublicPinStatus,
  });

  try {
    await setDoc(doc(db, PUBLIC_PINS_COLLECTION, req.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePublicPin(requestId: string): Promise<void> {
  const path = `${PUBLIC_PINS_COLLECTION}/${requestId}`;
  try {
    await deleteDoc(doc(db, PUBLIC_PINS_COLLECTION, requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribePublicPins(
  onData: (items: PublicPin[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(collection(db, PUBLIC_PINS_COLLECTION), limit(300));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PublicPin, 'id'>),
        }))
        .filter((pin) =>
          pin.status === 'pending' || pin.status === 'assigned' || pin.status === 'resolved'
        );
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, PUBLIC_PINS_COLLECTION);
    }
  );
}
