import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { ApiRequest, ApiResponse } from './_types.js';

const LANGUAGE_NAMES: Record<'en' | 'hi' | 'gu', string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  gu: 'Gujarati (Gujarati script)',
};

const ALLOWED_HAZARDS = ['flood', 'fire', 'building_collapse'] as const;
const ALLOWED_SEVERITIES = ['mild', 'moderate', 'severe'] as const;

const GEMINI_TIMEOUT_MS = 30000;
const AUTH_TIMEOUT_MS = 6000;
const GEMINI_MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 600;

interface FirebaseConfigSubset {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

interface GeminiErrorMeta {
  httpStatus: number | null;
  code: string;
  message: string;
  retryable: boolean;
}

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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: controller.signal,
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
  } finally {
    clearTimeout(timer);
  }
}

async function readUserRoleWithCallerToken(
  uid: string,
  idToken: string,
  cfg: FirebaseConfigSubset
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}` +
      `/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}` +
      `/documents/users/${encodeURIComponent(uid)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    const docData = (await res.json()) as { fields?: { role?: { stringValue?: string } } };
    return docData.fields?.role?.stringValue ?? null;
  } finally {
    clearTimeout(timer);
  }
}

function clampText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function toSafeInt(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.min(max, Math.floor(value));
}

function classifyGeminiError(error: unknown): GeminiErrorMeta {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const statusRaw = typeof errObj.status === 'number' ? errObj.status : null;
  const nameRaw = typeof errObj.name === 'string' ? errObj.name : '';
  const msgRaw =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
  const cleanMsg = msgRaw.replace(/\s+/g, ' ').slice(0, 220);
  const lower = cleanMsg.toLowerCase();

  if (nameRaw === 'AbortError' || lower.includes('timed out') || lower.includes('timeout')) {
    return { httpStatus: 504, code: 'TIMEOUT', message: cleanMsg, retryable: true };
  }
  if (statusRaw === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    return { httpStatus: 429, code: 'RATE_LIMIT', message: cleanMsg, retryable: true };
  }
  if (
    statusRaw === 500 ||
    statusRaw === 502 ||
    statusRaw === 503 ||
    statusRaw === 504 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded')
  ) {
    return {
      httpStatus: statusRaw ?? 503,
      code: 'UPSTREAM_UNAVAILABLE',
      message: cleanMsg,
      retryable: true,
    };
  }
  if (statusRaw === 401 || statusRaw === 403 || lower.includes('api key')) {
    return { httpStatus: 502, code: 'GEMINI_AUTH_ERROR', message: cleanMsg, retryable: false };
  }
  return { httpStatus: statusRaw, code: 'GEMINI_ERROR', message: cleanMsg, retryable: false };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    explanation: {
      type: 'string',
      description: '2-3 short sentences summarizing dependency impacts and clearly stating this is a simulation based on OpenStreetMap data and assumptions, not a flood model or prediction.',
    },
    actions: {
      type: 'array',
      items: { type: 'string' },
      description: '3 concise preparedness/routing actions grounded only in the provided counts and facility names.',
    },
  },
  required: ['explanation', 'actions'],
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const idToken = getBearerToken(req.headers);
  if (!idToken) {
    res.status(401).json({ error: 'Missing Authorization Bearer token', code: 'UNAUTHORIZED' });
    return;
  }

  let cfg: FirebaseConfigSubset;
  try {
    cfg = getFirebaseConfig();
  } catch {
    res.status(500).json({ error: 'Server auth config missing', code: 'CONFIG_ERROR' });
    return;
  }

  let caller: { uid: string; emailVerified: boolean } | null = null;
  try {
    caller = await verifyFirebaseIdToken(idToken, cfg.apiKey);
  } catch {
    res.status(503).json({ error: 'Unable to verify authentication token', code: 'AUTH_UNAVAILABLE' });
    return;
  }

  if (!caller || !caller.emailVerified) {
    res.status(401).json({ error: 'Invalid or unverified user token', code: 'UNAUTHORIZED' });
    return;
  }

  let role: string | null = null;
  try {
    role = await readUserRoleWithCallerToken(caller.uid, idToken, cfg);
  } catch {
    res.status(503).json({ error: 'Unable to verify user role', code: 'ROLE_CHECK_FAILED' });
    return;
  }

  if (role !== 'coordinator' && role !== 'admin') {
    res.status(403).json({ error: 'Coordinator or admin role required', code: 'FORBIDDEN' });
    return;
  }

  const raw = (req.body ?? {}) as Record<string, unknown>;
  const langRaw = typeof raw.language === 'string' ? raw.language.slice(0, 2).toLowerCase() : 'en';
  const language: 'en' | 'hi' | 'gu' =
    langRaw === 'hi' || langRaw === 'gu' ? langRaw : 'en';

  const hazardType =
    typeof raw.hazardType === 'string' && (ALLOWED_HAZARDS as readonly string[]).includes(raw.hazardType)
      ? raw.hazardType
      : 'flood';
  const severity =
    typeof raw.severity === 'string' && (ALLOWED_SEVERITIES as readonly string[]).includes(raw.severity)
      ? raw.severity
      : 'moderate';

  const safePayload = {
    city: clampText(raw.city, 60),
    hazardType,
    severity,
    hazardRadiusMeters: toSafeInt(raw.hazardRadiusMeters, 2000),
    closedRoadsOrBridgesCount: toSafeInt(raw.closedRoadsOrBridgesCount, 200),
    hospitalsAtRisk: toSafeInt(raw.hospitalsAtRisk, 100),
    sheltersAtRisk: toSafeInt(raw.sheltersAtRisk, 100),
    facilitiesAccessReduced: toSafeInt(raw.facilitiesAccessReduced, 500),
    substationsAtRisk: toSafeInt(raw.substationsAtRisk, 100),
    facilitiesPowerRisk: toSafeInt(raw.facilitiesPowerRisk, 500),
    waterWorksAtRisk: toSafeInt(raw.waterWorksAtRisk, 100),
    facilitiesWaterRisk: toSafeInt(raw.facilitiesWaterRisk, 500),
    nearestWorkingHospital: clampText(raw.nearestWorkingHospital, 80) || null,
    nearestWorkingShelter: clampText(raw.nearestWorkingShelter, 80) || null,
  };

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';
  if (!apiKey) {
    res.status(503).json({ error: 'AI service not configured', code: 'MISSING_API_KEY', model });
    return;
  }

  const langName = LANGUAGE_NAMES[language];
  const prompt = [
    `You are explaining a hypothetical Digital Twin disaster dependency simulation in ${langName}.`,
    'STRICT RULES:',
    '- Return valid JSON matching the requested schema.',
    `- Write ALL text in ${langName}.`,
    '- Explicitly state this is a SIMULATION based on OpenStreetMap data and assumptions, not a flood model or prediction.',
    '- Use ONLY the aggregated counts and facility names provided below. Do not invent facts or personal details.',
    '- Give a short explanation (2-3 sentences) and 3 actionable steps.',
    '',
    'Simulation dependency results:',
    JSON.stringify(safePayload),
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  let lastError: GeminiErrorMeta = {
    httpStatus: null,
    code: 'UNKNOWN',
    message: 'Unknown failure',
    retryable: false,
  };

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
    try {
      const interaction = await ai.interactions.create(
        {
          model,
          input: prompt,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: RESPONSE_SCHEMA,
          },
          generation_config: {
            thinking_level: 'low',
          },
        },
        {
          signal: controller.signal,
          timeout: GEMINI_TIMEOUT_MS,
          maxRetries: 0,
        }
      );

      const textOutput = (interaction.output_text ?? '').trim();
      if (!textOutput) {
        throw new Error('Empty response text from Gemini');
      }

      const parsed = JSON.parse(textOutput) as {
        explanation?: unknown;
        actions?: unknown;
      };
      const explanation = clampText(parsed.explanation, 600);
      const actions = Array.isArray(parsed.actions)
        ? parsed.actions
            .map((a) => clampText(a, 240))
            .filter((s) => s.length > 0)
            .slice(0, 4)
        : [];

      if (!explanation || actions.length === 0) {
        throw new Error('Incomplete structured digital twin analysis');
      }

      res.status(200).json({ explanation, actions, model });
      return;
    } catch (error) {
      lastError = classifyGeminiError(error);
      console.error(
        `[/api/twin-analyze] attempt=${attempt} model=${model} code=${lastError.code} status=${lastError.httpStatus ?? 'none'} msg=${lastError.message}`
      );
      if (attempt < GEMINI_MAX_ATTEMPTS && lastError.retryable) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  res.status(lastError.httpStatus && lastError.httpStatus >= 400 ? lastError.httpStatus : 502).json({
    error: 'Unable to generate digital twin analysis',
    code: lastError.code,
    model,
  });
}
