import type { User } from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { FIELD_LIMITS, sanitizeString } from './validation';

export type UserRole = 'citizen' | 'coordinator' | 'admin';
export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'removed';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  role: UserRole;
  scopeState?: string;
  scopeCity?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CoordinatorApplication {
  uid: string;
  applicantName: string;
  applicantEmail: string;
  organizationName: string;
  organizationId: string;
  scopeState: string;
  scopeStateCode: string;
  scopeCity: string;
  wholeState: boolean;
  phone: string;
  status: ApplicationStatus;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp;
  removedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CoordinatorApplicationInput {
  organizationName: string;
  organizationId: string;
  scopeState: string;
  scopeStateCode: string;
  scopeCity: string;
  wholeState: boolean;
  phone: string;
}

const USERS_COLLECTION = 'users';
const APPLICATIONS_COLLECTION = 'coordinatorApplications';

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `${USERS_COLLECTION}/${user.uid}`;
  const ref = doc(db, USERS_COLLECTION, user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    return existingSnap.data() as UserProfile;
  }

  const email = user.email ? sanitizeString(user.email, FIELD_LIMITS.email) : '';
  const fallbackName = email.includes('@') ? email.split('@')[0] : 'User';
  const name = sanitizeString(user.displayName || fallbackName, FIELD_LIMITS.name) || 'User';
  const photo = user.photoURL ? sanitizeString(user.photoURL, FIELD_LIMITS.photoURL) : '';

  const payload: Record<string, unknown> = {
    uid: user.uid,
    name,
    email,
    role: 'citizen',
    createdAt: serverTimestamp(),
  };

  if (photo) {
    payload.photoURL = photo;
  }

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  try {
    const createdSnap = await getDoc(ref);
    if (createdSnap.exists()) {
      return createdSnap.data() as UserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  return {
    uid: user.uid,
    name,
    email,
    ...(photo ? { photoURL: photo } : {}),
    role: 'citizen',
  };
}

export async function getMyApplication(uid: string): Promise<CoordinatorApplication | null> {
  const path = `${APPLICATIONS_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(doc(db, APPLICATIONS_COLLECTION, uid));
    return snap.exists() ? (snap.data() as CoordinatorApplication) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function submitCoordinatorApplication(
  user: User,
  profile: UserProfile,
  input: CoordinatorApplicationInput,
  isResubmit: boolean
): Promise<void> {
  const path = `${APPLICATIONS_COLLECTION}/${user.uid}`;
  const ref = doc(db, APPLICATIONS_COLLECTION, user.uid);

  const applicantName = sanitizeString(
    profile.name || user.displayName || 'User',
    FIELD_LIMITS.name
  );
  const applicantEmail = sanitizeString(user.email || profile.email, FIELD_LIMITS.email);
  const organizationName = sanitizeString(input.organizationName, FIELD_LIMITS.organizationNameMax);
  const organizationId = sanitizeString(input.organizationId, FIELD_LIMITS.organizationIdMax);
  const scopeState = sanitizeString(input.scopeState, FIELD_LIMITS.scopeStateMax);
  const scopeStateCode = sanitizeString(
    input.scopeStateCode.toUpperCase(),
    FIELD_LIMITS.scopeStateCodeMax
  );
  const scopeCity = input.wholeState
    ? ''
    : sanitizeString(input.scopeCity, FIELD_LIMITS.scopeCityMax);
  const phone = sanitizeString(input.phone, FIELD_LIMITS.phoneMax);

  if (isResubmit) {
    try {
      await updateDoc(ref, {
        applicantName,
        applicantEmail,
        organizationName,
        organizationId,
        scopeState,
        scopeStateCode,
        scopeCity,
        wholeState: input.wholeState,
        phone,
        status: 'pending',
        reviewedBy: deleteField(),
        reviewedAt: deleteField(),
        reviewNote: deleteField(),
        removedAt: deleteField(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    return;
  }

  try {
    await setDoc(ref, {
      uid: user.uid,
      applicantName,
      applicantEmail,
      organizationName,
      organizationId,
      scopeState,
      scopeStateCode,
      scopeCity,
      wholeState: input.wholeState,
      phone,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCoordinatorApplications(): Promise<CoordinatorApplication[]> {
  try {
    const q = query(collection(db, APPLICATIONS_COLLECTION), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as CoordinatorApplication)
      .sort((a, b) => {
        const aTime = a.updatedAt?.toMillis() ?? a.createdAt?.toMillis() ?? 0;
        const bTime = b.updatedAt?.toMillis() ?? b.createdAt?.toMillis() ?? 0;
        return bTime - aTime;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, APPLICATIONS_COLLECTION);
  }
}

export async function approveCoordinatorApplication(
  adminUid: string,
  application: CoordinatorApplication,
  reviewNote: string
): Promise<void> {
  const appRef = doc(db, APPLICATIONS_COLLECTION, application.uid);
  const userRef = doc(db, USERS_COLLECTION, application.uid);
  const cleanNote = sanitizeString(reviewNote, FIELD_LIMITS.reviewNoteMax);

  const batch = writeBatch(db);
  batch.update(userRef, {
    role: 'coordinator',
    scopeState: application.scopeState,
    scopeCity: application.wholeState ? '' : application.scopeCity,
    updatedAt: serverTimestamp(),
  });

  const appUpdate: Record<string, unknown> = {
    status: 'approved',
    reviewedBy: adminUid,
    reviewedAt: serverTimestamp(),
    removedAt: deleteField(),
    updatedAt: serverTimestamp(),
  };
  if (cleanNote) {
    appUpdate.reviewNote = cleanNote;
  } else {
    appUpdate.reviewNote = deleteField();
  }
  batch.update(appRef, appUpdate);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${APPLICATIONS_COLLECTION}/${application.uid}`);
  }
}

export async function rejectCoordinatorApplication(
  adminUid: string,
  applicationUid: string,
  reviewNote: string
): Promise<void> {
  const path = `${APPLICATIONS_COLLECTION}/${applicationUid}`;
  const cleanNote = sanitizeString(reviewNote, FIELD_LIMITS.reviewNoteMax);
  const appUpdate: Record<string, unknown> = {
    status: 'rejected',
    reviewedBy: adminUid,
    reviewedAt: serverTimestamp(),
    removedAt: deleteField(),
    updatedAt: serverTimestamp(),
  };
  if (cleanNote) {
    appUpdate.reviewNote = cleanNote;
  } else {
    appUpdate.reviewNote = deleteField();
  }

  try {
    await updateDoc(doc(db, APPLICATIONS_COLLECTION, applicationUid), appUpdate);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listActiveCoordinators(): Promise<UserProfile[]> {
  try {
    const q = query(
      collection(db, USERS_COLLECTION),
      where('role', '==', 'coordinator'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserProfile)
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, USERS_COLLECTION);
  }
}

export async function removeCoordinatorRole(adminUid: string, targetUid: string): Promise<void> {
  const userPath = `${USERS_COLLECTION}/${targetUid}`;
  const appRef = doc(db, APPLICATIONS_COLLECTION, targetUid);
  const userRef = doc(db, USERS_COLLECTION, targetUid);

  let appExists = false;
  try {
    const appSnap = await getDoc(appRef);
    appExists = appSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${APPLICATIONS_COLLECTION}/${targetUid}`);
  }

  const batch = writeBatch(db);
  batch.update(userRef, {
    role: 'citizen',
    scopeState: deleteField(),
    scopeCity: deleteField(),
    updatedAt: serverTimestamp(),
  });

  if (appExists) {
    batch.update(appRef, {
      status: 'removed',
      removedAt: serverTimestamp(),
      reviewedBy: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}
