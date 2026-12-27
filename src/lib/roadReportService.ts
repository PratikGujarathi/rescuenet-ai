import {
  addDoc,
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
import { db, handleFirestoreError, OperationType } from './firebase';
import type { UserProfile } from './userService';

export type RoadReportStatus = 'reported' | 'verified' | 'cleared';

export interface RoadReport {
  id: string;
  lat: number;
  lng: number;
  description: string;
  stateName: string;
  city: string;
  area?: string;
  status: RoadReportStatus;
  reportedBy: string;
  verifiedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RoadReportInput {
  lat: number | null;
  lng: number | null;
  description: string;
  stateName: string;
  city: string;
  area: string;
}

const ROAD_REPORTS_COLLECTION = 'roadReports';

export function validateRoadReportInput(input: RoadReportInput): string | null {
  const desc = input.description.trim();
  if (desc.length < 3 || desc.length > 240) {
    return 'roadReports.errors.description';
  }
  if (!input.stateName.trim()) {
    return 'roadReports.errors.state';
  }
  if (!input.city.trim()) {
    return 'roadReports.errors.city';
  }
  if (
    input.lat === null ||
    input.lng === null ||
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng)
  ) {
    return 'roadReports.errors.pinRequired';
  }
  return null;
}

export function subscribeAllRoadReports(
  onData: (items: RoadReport[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(collection(db, ROAD_REPORTS_COLLECTION), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RoadReport, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, ROAD_REPORTS_COLLECTION);
    }
  );
}

export function subscribeScopedRoadReports(
  profile: UserProfile,
  onData: (items: RoadReport[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, ROAD_REPORTS_COLLECTION), limit(300));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, ROAD_REPORTS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(300)
      );
    } else {
      q = query(
        collection(db, ROAD_REPORTS_COLLECTION),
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
          ...(d.data() as Omit<RoadReport, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, ROAD_REPORTS_COLLECTION);
    }
  );
}

/** Strictly stores NO name or phone in roadReports/{id}. */
export async function createRoadReport(
  userId: string,
  input: RoadReportInput
): Promise<string> {
  if (input.lat === null || input.lng === null) {
    throw new Error('INVALID_ROAD_REPORT');
  }
  const cleanArea = input.area.trim().slice(0, 150);
  const payload: Record<string, unknown> = {
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    description: input.description.trim().slice(0, 240),
    stateName: input.stateName.trim().slice(0, 80),
    city: input.city.trim().slice(0, 100),
    status: 'reported',
    reportedBy: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanArea) {
    payload.area = cleanArea;
  }

  try {
    const docRef = await addDoc(collection(db, ROAD_REPORTS_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ROAD_REPORTS_COLLECTION);
    throw error;
  }
}

export async function updateRoadReportStatus(
  reportId: string,
  status: RoadReportStatus,
  reviewerUid: string
): Promise<void> {
  const docPath = `${ROAD_REPORTS_COLLECTION}/${reportId}`;
  try {
    await updateDoc(doc(db, ROAD_REPORTS_COLLECTION, reportId), {
      status,
      verifiedBy: reviewerUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
    throw error;
  }
}
