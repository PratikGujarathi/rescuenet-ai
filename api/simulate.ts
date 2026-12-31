import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { ApiRequest, ApiResponse } from './_types.js';

const LANGUAGE_NAMES: Record<'en' | 'hi' | 'gu', string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  gu: 'Gujarati (Gujarati script)',
};

const ALLOWED_SCENARIOS = ['flood', 'building_collapse', 'fire'] as const;
const ALLOWED_SEVERITIES = ['mild', 'moderate', 'severe'] as const;
const ALLOWED_LEVELS = ['shortage', 'low', 'ok'] as const;
const ALLOWED_RESOURCES = [
  'food_packets',
  'drinking_water',
  'medicine_kit',
  'volunteer_team',
  'rescue_boat',
  'ambulance',
  'search_rescue_team',
  'generator',
] as const;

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

const SIMULATION_SCHEMA = {
  type: 'object',
  properties: {
    explanation: {
      type: 'string',
      description: '2-3 concise sentences explaining the simulated bottlenecks. Clearly state this is a simulation, not a prediction.',
    },
    actions: {
      type: 'array',
      items: { type: 'string' },
      description: '3 concrete preparedness actions grounded strictly in the provided simulation numbers.',
    },
  },
  required: ['explanation', 'actions'],
};

function sanitizeBody(raw: unknown) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const b = raw as Record<string, unknown>;
  const langRaw = typeof b.language === 'string' ? b.language.slice(0, 2).toLowerCase() : 'en';
  const language: 'en' | 'hi' | 'gu' =
    langRaw === 'hi' || langRaw === 'gu' ? langRaw : 'en';

  const scenario =
    typeof b.scenario === 'string' &&
    (ALLOWED_SCENARIOS as readonly string[]).includes(b.scenario)
      ? b.scenario
      : 'flood';

  const severity =
    typeof b.severity === 'string' &&
    (ALLOWED_SEVERITIES as readonly string[]).includes(b.severity)
      ? b.severity
      : 'moderate';

  const resources = Array.isArray(b.resources)
    ? b.resources
        .slice(0, 10)
        .map((item) => {
          if (!item || typeof item !== 'object') {
            return null;
          }
          const r = item as Record<string, unknown>;
          const type =
            typeof r.type === 'string' &&
            (ALLOWED_RESOURCES as readonly string[]).includes(r.type)
              ? r.type
              : null;
          if (!type) {
            return null;
          }
          const level =
            typeof r.level === 'string' &&
            (ALLOWED_LEVELS as readonly string[]).includes(r.level)
              ? r.level
              : 'ok';
          return {
            type,
            need: toSafeInt(r.need, 500000),
            available: toSafeInt(r.available, 500000),
            gap: toSafeInt(r.gap, 500000),
            level,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const topPriorityAreas = Array.isArray(b.topPriorityAreas)
    ? b.topPriorityAreas
        .slice(0, 6)
        .map((item) => {
          if (!item || typeof item !== 'object') {
            return null;
          }
          const a = item as Record<string, unknown>;
          return {
            area: clampText(a.area, 60) || 'Area',
            people: toSafeInt(a.people, 500000),
            score: toSafeInt(a.score, 100),
            unplacedPeople: toSafeInt(a.unplacedPeople, 500000),
            nearBlockedRoad: Boolean(a.nearBlockedRoad),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  return {
    language,
    scenario,
    severity,
    state: clampText(b.state, 60),
    city: clampText(b.city, 60),
    totalAffectedPeople: toSafeInt(b.totalAffectedPeople, 5000000),
    totalDisplacedPeople: toSafeInt(b.totalDisplacedPeople, 5000000),
    totalShelterCapacity: toSafeInt(b.totalShelterCapacity, 5000000),
    peopleWithoutPlace: toSafeInt(b.peopleWithoutPlace, 5000000),
    overcrowdedSheltersCount: toSafeInt(b.overcrowdedSheltersCount, 5000),
    blockedPinsCount: toSafeInt(b.blockedPinsCount, 1000),
    blockedTransfersCount: toSafeInt(b.blockedTransfersCount, 5000),
    resources,
    topPriorityAreas,
  };
}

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

  // Strictly ADMIN ONLY (reject citizens and coordinators)
  let role: string | null = null;
  try {
    role = await readUserRoleWithCallerToken(caller.uid, idToken, cfg);
  } catch {
    res.status(503).json({ error: 'Unable to verify user role', code: 'ROLE_CHECK_FAILED' });
    return;
  }

  if (role !== 'admin') {
    res.status(403).json({ error: 'Admin access required for simulator API', code: 'FORBIDDEN' });
    return;
  }

  const clean = sanitizeBody(req.body);
  if (!clean) {
    res.status(400).json({ error: 'Invalid simulation payload', code: 'BAD_REQUEST' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';
  if (!apiKey) {
    res.status(503).json({ error: 'AI service not configured', code: 'MISSING_API_KEY', model });
    return;
  }

  const langName = LANGUAGE_NAMES[clean.language];
  const prompt = [
    `You are helping a disaster-management administrator review a hypothetical tabletop SIMULATION in ${langName}.`,
    'STRICT RULES:',
    '- Respond ONLY in JSON matching the requested schema.',
    `- Write ALL text in ${langName}.`,
    '- Explicitly state that this is a SIMULATION and not a prediction.',
    '- Use ONLY the aggregated numbers provided below. Do not invent statistics or personal details.',
    '- Give a crisp explanation (2-3 sentences) and 3 practical preparedness actions.',
    '',
    'Simulation input and calculated results:',
    JSON.stringify(clean),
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
            schema: SIMULATION_SCHEMA,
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
            .map((x) => clampText(x, 240))
            .filter((s) => s.length > 0)
            .slice(0, 4)
        : [];

      if (!explanation || actions.length === 0) {
        throw new Error('Incomplete structured simulation analysis');
      }

      res.status(200).json({ explanation, actions, model });
      return;
    } catch (error) {
      lastError = classifyGeminiError(error);
      console.error(
        `[/api/simulate] attempt=${attempt} model=${model} code=${lastError.code} status=${lastError.httpStatus ?? 'none'} msg=${lastError.message}`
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
    error: 'Unable to generate simulation analysis',
    code: lastError.code,
    model,
  });
}
