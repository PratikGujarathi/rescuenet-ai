export const FIELD_LIMITS = {
  id: 128,
  name: 120,
  email: 200,
  photoURL: 500,
  organizationNameMin: 2,
  organizationNameMax: 160,
  organizationIdMin: 2,
  organizationIdMax: 80,
  scopeStateMin: 2,
  scopeStateMax: 80,
  scopeStateCodeMin: 2,
  scopeStateCodeMax: 5,
  scopeCityMax: 100,
  phoneMin: 7,
  phoneMax: 20,
  reviewNoteMax: 400,
  descriptionMin: 5,
  descriptionMax: 1000,
  peopleMin: 1,
  peopleMax: 1000,
  landmarkMax: 200,
  statusHistoryMax: 20,
} as const;

export const VALIDATION_PATTERNS = {
  id: /^[a-zA-Z0-9_-]+$/,
  stateCode: /^[A-Z]{2,5}$/,
  phone: /^[+0-9][0-9\s\-()]{6,19}$/,
  indianMobile: /^\+91[6-9][0-9]{9}$/,
  shortId: /^RN-[A-Z0-9]{6}$/,
} as const;

export function sanitizeString(input: string, maxLength: number): string {
  return input.trim().slice(0, maxLength);
}

/**
 * Normalizes an Indian mobile number input (e.g. "98765 43210", "09876543210",
 * "+91-9876543210") to "+91XXXXXXXXXX". Returns null if invalid.
 */
export function normalizeIndianMobile(raw: string): string | null {
  const digitsOnly = raw.replace(/\D/g, '');
  let local = digitsOnly;
  if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    local = digitsOnly.slice(2);
  } else if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
    local = digitsOnly.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(local)) {
    return null;
  }
  return `+91${local}`;
}
