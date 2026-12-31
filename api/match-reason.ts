import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { ApiRequest, ApiResponse } from './_types.js';

const ALLOWED_CATEGORIES = [
  'rescue',
  'building_collapse',
  'fire',
  'medical',
  'food',
  'water',
  'shelter',
  'blocked_road',
  'security',
  'other',
] as const;

const ALLOWED_RESOURCE_TYPES = [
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

const ALLOWED_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;

interface FirebaseConfigSubset {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

interface LocalizedReason {
  en: string;
  hi: string;
  gu: string;
}

interface GeminiErrorMeta {
  httpStatus: number | null;
  code: string;
  message: string;
  retryable: boolean;
}

const GEMINI_TIMEOUT_MS = 30000;
const GEMINI_MAX_ATTEMPTS = 2; // 1 initial + 1 retry
const RETRY_DELAY_MS = 600;

let cachedFirebaseConfig: FirebaseConfigSubset | null = null;

function getFirebaseConfig(): FirebaseConfigSubset {
  if (cachedFirebaseConfig) {
    return cachedFirebaseConfig;
  }

  const fromEnv: Partial<FirebaseConfigSubset> = {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID,
    apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY,
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID,
  };

  if (fromEnv.projectId && fromEnv.apiKey && fromEnv.firestoreDatabaseId) {
    cachedFirebaseConfig = {
      projectId: fromEnv.projectId,
      apiKey: fromEnv.apiKey,
      firestoreDatabaseId: fromEnv.firestoreDatabaseId,
    };
    return cachedFirebaseConfig;
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseConfigSubset>;
  if (!raw.projectId || !raw.apiKey || !raw.firestoreDatabaseId) {
    throw new Error('Firebase configuration is incomplete');
  }

  cachedFirebaseConfig = {
    projectId: raw.projectId,
    apiKey: raw.apiKey,
    firestoreDatabaseId: raw.firestoreDatabaseId,
  };
  return cachedFirebaseConfig;
}

function getBearerToken(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers.authorization ?? headers.Authorization;
  const headerValue = Array.isArray(raw) ? raw[0] : raw;
  if (!headerValue || !headerValue.startsWith('Bearer ')) {
    return null;
  }
  const token = headerValue.slice('Bearer '.length).trim();
  return token.length > 20 ? token : null;
}

async function verifyFirebaseIdToken(
  idToken: string,
  firebaseApiKey: string
): Promise<{ uid: string; emailVerified: boolean } | null> {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });

  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as {
    users?: Array<{ localId?: string; emailVerified?: boolean }>;
  };
  const user = data.users?.[0];
  if (!user?.localId) {
    return null;
  }

  return {
    uid: user.localId,
    emailVerified: Boolean(user.emailVerified),
  };
}

async function readUserRoleWithCallerToken(
  uid: string,
  idToken: string,
  cfg: FirebaseConfigSubset
): Promise<string | null> {
  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}` +
    `/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}` +
    `/documents/users/${encodeURIComponent(uid)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!res.ok) {
    return null;
  }

  const docData = (await res.json()) as {
    fields?: {
      role?: { stringValue?: string };
    };
  };

  return docData.fields?.role?.stringValue ?? null;
}

function clampReason(text: unknown): string {
  if (typeof text !== 'string') {
    return '';
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function classifyGeminiError(error: unknown): GeminiErrorMeta {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const statusRaw = typeof errObj.status === 'number' ? errObj.status : null;
  const nameRaw = typeof errObj.name === 'string' ? errObj.name : '';
  const msgRaw =
    error instanceof Error
      ? error.message
      : typeof errObj.message === 'string'
        ? errObj.message
        : String(error);
  const cleanMessage = msgRaw.replace(/\s+/g, ' ').trim().slice(0, 240);

  const isTimeout =
    nameRaw === 'APIConnectionTimeoutError' ||
    nameRaw === 'APIUserAbortError' ||
    nameRaw === 'AbortError' ||
    /abort|timed?\s*out/i.test(cleanMessage);

  if (isTimeout) {
    return {
      httpStatus: null,
      code: 'GEMINI_TIMEOUT',
      message: cleanMessage || 'Request timed out',
      retryable: true,
    };
  }

  if (statusRaw !== null) {
    const retryable = statusRaw === 408 || statusRaw === 429 || statusRaw >= 500;
    return {
      httpStatus: statusRaw,
      code: `GEMINI_${statusRaw}`,
      message: cleanMessage,
      retryable,
    };
  }

  return {
    httpStatus: null,
    code: 'GEMINI_ERROR',
    message: cleanMessage,
    retryable: true,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    en: {
      type: 'string',
      description: 'Concise one-line recommendation reason in English.',
    },
    hi: {
      type: 'string',
      description: 'Concise one-line recommendation reason in Hindi (Devanagari).',
    },
    gu: {
      type: 'string',
      description: 'Concise one-line recommendation reason in Gujarati.',
    },
  },
  required: ['en', 'hi', 'gu'],
};

const SYSTEM_INSTRUCTION = [
  'You are a disaster relief dispatch assistant for India.',
  'Given ONLY non-personal structured match metrics (category, peopleCount, priority, flags, resourceType, resourceAvailable, distanceKm), write a concise, factual one-line reason why this resource is the best match.',
  'Return valid JSON with keys en (English), hi (Hindi Devanagari), and gu (Gujarati).',
  'Mention distance and available quantity naturally. Never invent names, locations, or phone numbers. Keep each sentence under 160 characters.',
].join(' ');

function validateReasonOutput(rawText: string): LocalizedReason {
  const parsed = JSON.parse(rawText.trim()) as Record<string, unknown>;
  const en = clampReason(parsed.en);
  const hi = clampReason(parsed.hi);
  const gu = clampReason(parsed.gu);
  if (!en || !hi || !gu) {
    throw new Error('Incomplete localized reason output');
  }
  return { en, hi, gu };
}

async function callGeminiOnce(
  ai: GoogleGenAI,
  model: string,
  promptInput: string
): Promise<{ outputText: string; durationMs: number }> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const interaction = await ai.interactions.create(
      {
        model,
        input: promptInput,
        system_instruction: SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
      },
      {
        signal: controller.signal,
        timeout: GEMINI_TIMEOUT_MS,
        maxRetries: 0,
      }
    );

    return {
      outputText: interaction.output_text ?? '',
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed', code: 'HTTP_405' });
    return;
  }

  const idToken = getBearerToken(req.headers);
  if (!idToken) {
    res.status(401).json({ error: 'Missing authorization token', code: 'AUTH_MISSING' });
    return;
  }

  let firebaseCfg: FirebaseConfigSubset;
  try {
    firebaseCfg = getFirebaseConfig();
  } catch {
    res.status(500).json({ error: 'Server Firebase configuration unavailable', code: 'CONFIG_ERROR' });
    return;
  }

  let verifiedUser: { uid: string; emailVerified: boolean } | null = null;
  try {
    verifiedUser = await verifyFirebaseIdToken(idToken, firebaseCfg.apiKey);
  } catch {
    res.status(502).json({ error: 'Failed to verify authentication token', code: 'AUTH_VERIFY_FAIL' });
    return;
  }

  if (!verifiedUser || !verifiedUser.emailVerified) {
    res.status(401).json({ error: 'Invalid or unverified authentication token', code: 'AUTH_INVALID' });
    return;
  }

  let role: string | null = null;
  try {
    role = await readUserRoleWithCallerToken(verifiedUser.uid, idToken, firebaseCfg);
  } catch {
    res.status(502).json({ error: 'Failed to check user role', code: 'ROLE_CHECK_FAIL' });
    return;
  }

  if (role !== 'coordinator' && role !== 'admin') {
    res.status(403).json({ error: 'Coordinator or admin access required', code: 'FORBIDDEN' });
    return;
  }

  // Strictly extract ONLY non-personal numeric/enum fields — never names, phones, emails, descriptions, or exact coordinates
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const category =
    typeof body.category === 'string' && (ALLOWED_CATEGORIES as readonly string[]).includes(body.category)
      ? body.category
      : 'other';
  const priority =
    typeof body.priority === 'string' && (ALLOWED_PRIORITIES as readonly string[]).includes(body.priority)
      ? body.priority
      : 'medium';
  const resourceType =
    typeof body.resourceType === 'string' &&
    (ALLOWED_RESOURCE_TYPES as readonly string[]).includes(body.resourceType)
      ? body.resourceType
      : null;

  const peopleCount =
    typeof body.peopleCount === 'number' && Number.isFinite(body.peopleCount)
      ? Math.max(1, Math.min(1000, Math.floor(body.peopleCount)))
      : NaN;
  const resourceAvailable =
    typeof body.resourceAvailable === 'number' && Number.isFinite(body.resourceAvailable)
      ? Math.max(1, Math.min(1000000, Math.floor(body.resourceAvailable)))
      : NaN;
  const distanceKm =
    typeof body.distanceKm === 'number' && Number.isFinite(body.distanceKm) && body.distanceKm >= 0
      ? Number(Math.min(10000, body.distanceKm).toFixed(2))
      : NaN;

  if (!resourceType || Number.isNaN(peopleCount) || Number.isNaN(resourceAvailable) || Number.isNaN(distanceKm)) {
    res.status(400).json({ error: 'Invalid match reason input', code: 'BAD_INPUT' });
    return;
  }

  const rawFlags = (body.flags && typeof body.flags === 'object' ? body.flags : {}) as Record<string, unknown>;
  const sanitizedInput = {
    category,
    priority,
    peopleCount,
    flags: {
      lifeInDanger: Boolean(rawFlags.lifeInDanger),
      medicalNeed: Boolean(rawFlags.medicalNeed),
      vulnerableGroup: Boolean(rawFlags.vulnerableGroup),
    },
    resourceType,
    resourceAvailable,
    distanceKm,
  };

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error('Gemini match-reason skipped:', JSON.stringify({ model: null, status: 503, error: 'NO_API_KEY', durationMs: 0 }));
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured', code: 'NO_API_KEY' });
    return;
  }

  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const promptInput = `Explain in one concise sentence why this resource is the best match for the emergency request:\n${JSON.stringify(sanitizedInput)}`;

  let lastMeta: GeminiErrorMeta = {
    httpStatus: null,
    code: 'GEMINI_ERROR',
    message: 'Unknown error',
    retryable: false,
  };

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt += 1) {
    const attemptStart = Date.now();
    try {
      const { outputText, durationMs } = await callGeminiOnce(ai, model, promptInput);
      if (!outputText) {
        lastMeta = {
          httpStatus: 200,
          code: 'GEMINI_EMPTY',
          message: 'Empty response from Gemini',
          retryable: true,
        };
        console.error(
          'Gemini match-reason failed:',
          JSON.stringify({ model, attempt, httpStatus: 200, durationMs, error: lastMeta.message })
        );
      } else {
        const reason = validateReasonOutput(outputText);
        console.log(
          'Gemini match-reason ok:',
          JSON.stringify({ model, attempt, httpStatus: 200, durationMs })
        );
        res.status(200).json({ reason, model });
        return;
      }
    } catch (error) {
      const durationMs = Date.now() - attemptStart;
      lastMeta = classifyGeminiError(error);
      console.error(
        'Gemini match-reason failed:',
        JSON.stringify({
          model,
          attempt,
          httpStatus: lastMeta.httpStatus,
          code: lastMeta.code,
          durationMs,
          error: lastMeta.message,
        })
      );
    }

    if (attempt < GEMINI_MAX_ATTEMPTS && lastMeta.retryable) {
      await sleep(RETRY_DELAY_MS);
    } else {
      break;
    }
  }

  const responseStatus =
    lastMeta.code === 'GEMINI_TIMEOUT'
      ? 504
      : lastMeta.httpStatus === 503 || lastMeta.httpStatus === 429
        ? lastMeta.httpStatus
        : 502;

  res.status(responseStatus).json({
    error: 'AI match reason request failed',
    code: lastMeta.code,
    model,
  });
}
