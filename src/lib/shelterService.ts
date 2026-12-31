import {
  addDoc,
  collection,
  deleteField,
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

export type ShelterType = 'relief_camp' | 'medical_post';

export const SHELTER_TYPES: ShelterType[] = ['relief_camp', 'medical_post'];

export interface ShelterAccessibility {
  wheelchair: boolean;
  medicalSupport: boolean;
  toilets: boolean;
  drinkingWater: boolean;
}

export interface ReliefShelter {
  id: string;
  name: string;
  type: ShelterType;
  area?: string;
  stateCode?: string;
  stateName: string;
  city: string;
  lat: number;
  lng: number;
  capacity: number;
  occupied: number;
  waterAvailable?: number;
  waterNeededPerDay?: number;
  accessibility: ShelterAccessibility;
  phone: string;
  active: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShelterFormInput {
  name: string;
  type: ShelterType;
  area: string;
  stateCode: string;
  stateName: string;
  city: string;
  lat: number | null;
  lng: number | null;
  capacity: number;
  occupied: number;
  waterAvailable: number | null;
  waterNeededPerDay: number | null;
  accessibility: ShelterAccessibility;
  phone: string;
}

export type ShelterWaterStatus = 'low' | 'ok' | 'no_data';

export const MAX_SHELTER_WATER_LITRES = 10000000;

const SHELTERS_COLLECTION = 'shelters';

export function normalizeShelterPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let local = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    local = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    local = digits.slice(1);
  }
  if (/^[6-9][0-9]{9}$/.test(local)) {
    return `+91${local}`;
  }
  return null;
}

export function formatShelterLocation(shelter: {
  area?: string;
  city: string;
  stateName: string;
}): string {
  const area = (shelter.area ?? '').trim();
  return area ? `${area}, ${shelter.city}, ${shelter.stateName}` : `${shelter.city}, ${shelter.stateName}`;
}

export function getAvailablePlaces(shelter: Pick<ReliefShelter, 'capacity' | 'occupied'>): number {
  return Math.max(0, shelter.capacity - shelter.occupied);
}

export function isShelterFull(shelter: Pick<ReliefShelter, 'capacity' | 'occupied'>): boolean {
  return shelter.occupied >= shelter.capacity;
}

export function getShelterWaterStatus(
  shelter: Pick<ReliefShelter, 'waterAvailable' | 'waterNeededPerDay'>
): ShelterWaterStatus {
  const avail = shelter.waterAvailable;
  const need = shelter.waterNeededPerDay;
  if (
    typeof avail !== 'number' ||
    !Number.isFinite(avail) ||
    typeof need !== 'number' ||
    !Number.isFinite(need)
  ) {
    return 'no_data';
  }
  if (need > 0 && avail < need) {
    return 'low';
  }
  return 'ok';
}

export function validateShelterInput(input: ShelterFormInput): string | null {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) {
    return 'shelters.errors.name';
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 100000) {
    return 'shelters.errors.capacity';
  }
  if (!Number.isInteger(input.occupied) || input.occupied < 0 || input.occupied > input.capacity) {
    return 'shelters.errors.occupiedRange';
  }
  if (
    input.waterAvailable !== null &&
    (!Number.isInteger(input.waterAvailable) ||
      input.waterAvailable < 0 ||
      input.waterAvailable > MAX_SHELTER_WATER_LITRES)
  ) {
    return 'shelters.errors.waterInvalid';
  }
  if (
    input.waterNeededPerDay !== null &&
    (!Number.isInteger(input.waterNeededPerDay) ||
      input.waterNeededPerDay < 0 ||
      input.waterNeededPerDay > MAX_SHELTER_WATER_LITRES)
  ) {
    return 'shelters.errors.waterInvalid';
  }
  if (!normalizeShelterPhone(input.phone)) {
    return 'shelters.errors.phone';
  }
  if (!input.stateName.trim()) {
    return 'shelters.errors.state';
  }
  if (!input.city.trim()) {
    return 'shelters.errors.city';
  }
  if (
    input.lat === null ||
    input.lng === null ||
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng)
  ) {
    return 'shelters.errors.pinRequired';
  }
  return null;
}

export function subscribeAllShelters(
  onData: (items: ReliefShelter[]) => void,
  onError: () => void
): Unsubscribe {
  const q = query(collection(db, SHELTERS_COLLECTION), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ReliefShelter, 'id'>),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, SHELTERS_COLLECTION);
    }
  );
}

export function subscribeScopedShelters(
  profile: UserProfile,
  onData: (items: ReliefShelter[]) => void,
  onError: () => void
): Unsubscribe | null {
  let q;
  if (profile.role === 'admin') {
    q = query(collection(db, SHELTERS_COLLECTION), limit(300));
  } else if (profile.role === 'coordinator' && profile.scopeState) {
    if (profile.scopeCity) {
      q = query(
        collection(db, SHELTERS_COLLECTION),
        where('stateName', '==', profile.scopeState),
        where('city', '==', profile.scopeCity),
        limit(300)
      );
    } else {
      q = query(
        collection(db, SHELTERS_COLLECTION),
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
          ...(d.data() as Omit<ReliefShelter, 'id'>),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
      onData(items);
    },
    (error) => {
      onError();
      handleFirestoreError(error, OperationType.LIST, SHELTERS_COLLECTION);
    }
  );
}

export async function createShelter(
  userId: string,
  input: ShelterFormInput
): Promise<string> {
  const normalizedPhone = normalizeShelterPhone(input.phone);
  if (!normalizedPhone || input.lat === null || input.lng === null) {
    throw new Error('INVALID_SHELTER_INPUT');
  }
  const cleanArea = input.area.trim().slice(0, 150);
  const cleanStateCode = input.stateCode.trim().toUpperCase().slice(0, 5);
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 120),
    type: input.type,
    stateName: input.stateName.trim().slice(0, 80),
    city: input.city.trim().slice(0, 100),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    capacity: Math.floor(input.capacity),
    occupied: Math.max(0, Math.min(Math.floor(input.capacity), Math.floor(input.occupied))),
    accessibility: {
      wheelchair: Boolean(input.accessibility.wheelchair),
      medicalSupport: Boolean(input.accessibility.medicalSupport),
      toilets: Boolean(input.accessibility.toilets),
      drinkingWater: Boolean(input.accessibility.drinkingWater),
    },
    phone: normalizedPhone,
    active: true,
    createdBy: userId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanArea) {
    payload.area = cleanArea;
  }
  if (cleanStateCode.length >= 2) {
    payload.stateCode = cleanStateCode;
  }
  if (input.waterAvailable !== null) {
    payload.waterAvailable = Math.floor(input.waterAvailable);
  }
  if (input.waterNeededPerDay !== null) {
    payload.waterNeededPerDay = Math.floor(input.waterNeededPerDay);
  }

  try {
    const docRef = await addDoc(collection(db, SHELTERS_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, SHELTERS_COLLECTION);
    throw error;
  }
}

export async function updateShelter(
  existing: ReliefShelter,
  input: ShelterFormInput
): Promise<void> {
  const normalizedPhone = normalizeShelterPhone(input.phone);
  if (!normalizedPhone || input.lat === null || input.lng === null) {
    throw new Error('INVALID_SHELTER_INPUT');
  }
  const cleanArea = input.area.trim().slice(0, 150);
  const cleanStateCode = input.stateCode.trim().toUpperCase().slice(0, 5);
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 120),
    type: input.type,
    area: cleanArea,
    stateName: input.stateName.trim().slice(0, 80),
    city: input.city.trim().slice(0, 100),
    lat: Number(input.lat.toFixed(6)),
    lng: Number(input.lng.toFixed(6)),
    capacity: Math.floor(input.capacity),
    occupied: Math.max(0, Math.min(Math.floor(input.capacity), Math.floor(input.occupied))),
    waterAvailable:
      input.waterAvailable === null ? deleteField() : Math.floor(input.waterAvailable),
    waterNeededPerDay:
      input.waterNeededPerDay === null ? deleteField() : Math.floor(input.waterNeededPerDay),
    accessibility: {
      wheelchair: Boolean(input.accessibility.wheelchair),
      medicalSupport: Boolean(input.accessibility.medicalSupport),
      toilets: Boolean(input.accessibility.toilets),
      drinkingWater: Boolean(input.accessibility.drinkingWater),
    },
    phone: normalizedPhone,
    active: existing.active,
    createdBy: existing.createdBy,
    createdAt: existing.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanStateCode.length >= 2) {
    payload.stateCode = cleanStateCode;
  }

  const docPath = `${SHELTERS_COLLECTION}/${existing.id}`;
  try {
    await updateDoc(doc(db, SHELTERS_COLLECTION, existing.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
    throw error;
  }
}

export async function setShelterActive(shelter: ReliefShelter, active: boolean): Promise<void> {
  const docPath = `${SHELTERS_COLLECTION}/${shelter.id}`;
  try {
    await updateDoc(doc(db, SHELTERS_COLLECTION, shelter.id), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
    throw error;
  }
}
