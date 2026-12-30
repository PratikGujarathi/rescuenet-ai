import fs from 'fs';
import path from 'path';
import type { ApiRequest, ApiResponse } from './_types.js';

const AUTH_TIMEOUT_MS = 6000;
const OVERPASS_TIMEOUT_MS = 28000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_RADIUS_METERS = 1500;
const MIN_RADIUS_METERS = 200;

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'RescueNet-AI-Digital-Twin/1.0 (+https://rescuenet.ai)';

const MAX_ITEMS = {
  buildings: 180,
  roads: 100,
  bridges: 50,
  hospitals: 40,
  clinics: 50,
  schools: 60,
  police: 30,
  fireStations: 30,
  substations: 40,
  waterWorks: 40,
} as const;

interface FirebaseConfigSubset {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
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

interface OsmCoord {
  lat: number;
  lng: number;
}

interface OsmPointItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

interface OsmLineItem {
  id: string;
  name: string;
  coords: OsmCoord[];
  lat: number;
  lng: number;
}

interface OsmBuildingItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  coords: OsmCoord[];
}

export interface TwinMapPayload {
  center: OsmCoord;
  radiusMeters: number;
  cached: boolean;
  fetchedAt: string;
  attribution: string;
  truncated: boolean;
  layers: {
    buildings: OsmBuildingItem[];
    roads: OsmLineItem[];
    bridges: OsmLineItem[];
    hospitals: OsmPointItem[];
    clinics: OsmPointItem[];
    schools: OsmPointItem[];
    police: OsmPointItem[];
    fireStations: OsmPointItem[];
    substations: OsmPointItem[];
    waterWorks: OsmPointItem[];
  };
}

interface CacheEntry {
  expiresAt: number;
  payload: TwinMapPayload;
}

const mapCache = new Map<string, CacheEntry>();

function pruneCache(nowMs: number) {
  if (mapCache.size < 40) {
    return;
  }
  for (const [k, v] of mapCache.entries()) {
    if (v.expiresAt <= nowMs) {
      mapCache.delete(k);
    }
  }
  while (mapCache.size > 40) {
    const oldestKey = mapCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    mapCache.delete(oldestKey);
  }
}

function getQueryParam(req: ApiRequest, key: string): string {
  const q = req.query as Record<string, string | string[] | undefined> | undefined;
  const raw = q?.[key];
  if (Array.isArray(raw)) {
    return (raw[0] ?? '').trim();
  }
  return typeof raw === 'string' ? raw.trim() : '';
}

function simplifyCoords(geometry: Array<{ lat: number; lon: number }> | undefined, maxPts: number): OsmCoord[] {
  if (!Array.isArray(geometry) || geometry.length === 0) {
    return [];
  }
  const step = geometry.length > maxPts ? Math.ceil(geometry.length / maxPts) : 1;
  const out: OsmCoord[] = [];
  for (let i = 0; i < geometry.length; i += step) {
    const pt = geometry[i];
    if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lon)) {
      out.push({ lat: Number(pt.lat.toFixed(5)), lng: Number(pt.lon.toFixed(5)) });
    }
  }
  const last = geometry[geometry.length - 1];
  if (last && Number.isFinite(last.lat) && Number.isFinite(last.lon)) {
    const lastCoord = { lat: Number(last.lat.toFixed(5)), lng: Number(last.lon.toFixed(5)) };
    const prev = out[out.length - 1];
    if (!prev || prev.lat !== lastCoord.lat || prev.lng !== lastCoord.lng) {
      out.push(lastCoord);
    }
  }
  return out;
}

interface RawOverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: Array<{ lat: number; lon: number }>;
  tags?: Record<string, string>;
}

function elementCenter(el: RawOverpassElement, coords: OsmCoord[]): OsmCoord | null {
  if (typeof el.lat === 'number' && typeof el.lon === 'number') {
    return { lat: Number(el.lat.toFixed(5)), lng: Number(el.lon.toFixed(5)) };
  }
  if (el.center && typeof el.center.lat === 'number' && typeof el.center.lon === 'number') {
    return { lat: Number(el.center.lat.toFixed(5)), lng: Number(el.center.lon.toFixed(5)) };
  }
  if (coords.length > 0) {
    const mid = coords[Math.floor(coords.length / 2)];
    return { lat: mid.lat, lng: mid.lng };
  }
  return null;
}

function cleanName(tags: Record<string, string> | undefined, fallback: string): string {
  const candidate =
    tags?.['name:en'] ||
    tags?.name ||
    tags?.ref ||
    tags?.operator ||
    fallback;
  return candidate.replace(/\s+/g, ' ').trim().slice(0, 80);
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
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

  const lat = Number(getQueryParam(req, 'lat'));
  const lng = Number(getQueryParam(req, 'lng'));
  const rawRadius = Number(getQueryParam(req, 'radius'));

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 5 || lat > 38 || lng < 66 || lng > 99) {
    res.status(400).json({ error: 'Valid coordinates inside India are required', code: 'BAD_COORDS' });
    return;
  }

  const radiusMeters = Math.max(
    MIN_RADIUS_METERS,
    Math.min(MAX_RADIUS_METERS, Math.round(Number.isFinite(rawRadius) ? rawRadius : 1000))
  );

  const cacheKey = `${lat.toFixed(3)}|${lng.toFixed(3)}|${Math.round(radiusMeters / 50) * 50}`;
  const nowMs = Date.now();
  const cached = mapCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    res.status(200).json({ ...cached.payload, cached: true });
    return;
  }

  // Single Overpass request combining all requested layers (strictly limited radius <= 1.5 km)
  const overpassQuery = [
    '[out:json][timeout:25][maxsize:16777216];',
    '(',
    `  way["building"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  way["bridge"="yes"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["amenity"="hospital"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["amenity"~"^(clinic|doctors)$"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["amenity"="school"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["amenity"="police"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["amenity"="fire_station"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["power"="substation"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    `  nwr["man_made"~"^(water_works|water_tower)$"](around:${radiusMeters},${lat.toFixed(5)},${lng.toFixed(5)});`,
    ');',
    'out geom 900;',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);

  let rawData: { elements?: RawOverpassElement[] };
  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: controller.signal,
    });

    if (response.status === 429) {
      res.status(429).json({
        error: 'OpenStreetMap Overpass API rate limit reached. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      });
      return;
    }

    if (response.status === 504 || response.status === 503 || response.status === 502) {
      res.status(503).json({
        error: 'OpenStreetMap Overpass API is temporarily busy. Please try again shortly.',
        code: 'OVERPASS_BUSY',
      });
      return;
    }

    if (!response.ok) {
      res.status(502).json({
        error: 'Unable to load OpenStreetMap data right now.',
        code: 'OVERPASS_ERROR',
      });
      return;
    }

    rawData = (await response.json()) as { elements?: RawOverpassElement[] };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.error('[/api/twin-map] fetch error:', err instanceof Error ? err.message : String(err));
    res.status(isAbort ? 504 : 502).json({
      error: isAbort
        ? 'OpenStreetMap request timed out. Try a smaller radius.'
        : 'Unable to reach OpenStreetMap Overpass API.',
      code: isAbort ? 'OVERPASS_TIMEOUT' : 'OVERPASS_NETWORK_ERROR',
    });
    return;
  } finally {
    clearTimeout(timer);
  }

  const elements = Array.isArray(rawData.elements) ? rawData.elements : [];
  let truncated = elements.length >= 900;

  const layers: TwinMapPayload['layers'] = {
    buildings: [],
    roads: [],
    bridges: [],
    hospitals: [],
    clinics: [],
    schools: [],
    police: [],
    fireStations: [],
    substations: [],
    waterWorks: [],
  };

  for (const el of elements) {
    const tags = el.tags ?? {};
    const id = `${el.type}-${el.id}`;

    if (tags.amenity === 'hospital') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.hospitals.length < MAX_ITEMS.hospitals) {
          layers.hospitals.push({ id, name: cleanName(tags, 'Hospital'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.amenity === 'clinic' || tags.amenity === 'doctors') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.clinics.length < MAX_ITEMS.clinics) {
          layers.clinics.push({ id, name: cleanName(tags, 'Clinic'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.amenity === 'school') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.schools.length < MAX_ITEMS.schools) {
          layers.schools.push({ id, name: cleanName(tags, 'School'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.amenity === 'police') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.police.length < MAX_ITEMS.police) {
          layers.police.push({ id, name: cleanName(tags, 'Police Station'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.amenity === 'fire_station') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.fireStations.length < MAX_ITEMS.fireStations) {
          layers.fireStations.push({ id, name: cleanName(tags, 'Fire Station'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.power === 'substation') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.substations.length < MAX_ITEMS.substations) {
          layers.substations.push({ id, name: cleanName(tags, 'Power Substation'), ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (tags.man_made === 'water_works' || tags.man_made === 'water_tower') {
      const c = elementCenter(el, simplifyCoords(el.geometry, 8));
      if (c) {
        if (layers.waterWorks.length < MAX_ITEMS.waterWorks) {
          layers.waterWorks.push({
            id,
            name: cleanName(tags, tags.man_made === 'water_tower' ? 'Water Tower' : 'Water Works'),
            ...c,
          });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (el.type === 'way' && tags.bridge === 'yes') {
      const coords = simplifyCoords(el.geometry, 14);
      const c = elementCenter(el, coords);
      if (c && coords.length >= 2) {
        if (layers.bridges.length < MAX_ITEMS.bridges) {
          layers.bridges.push({ id, name: cleanName(tags, 'Bridge'), coords, ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (el.type === 'way' && tags.highway) {
      const coords = simplifyCoords(el.geometry, 18);
      const c = elementCenter(el, coords);
      if (c && coords.length >= 2) {
        if (layers.roads.length < MAX_ITEMS.roads) {
          layers.roads.push({ id, name: cleanName(tags, 'Major Road'), coords, ...c });
        } else {
          truncated = true;
        }
      }
      continue;
    }
    if (el.type === 'way' && tags.building) {
      const coords = simplifyCoords(el.geometry, 10);
      const c = elementCenter(el, coords);
      if (c) {
        if (layers.buildings.length < MAX_ITEMS.buildings) {
          layers.buildings.push({ id, name: cleanName(tags, 'Building'), coords, ...c });
        } else {
          truncated = true;
        }
      }
    }
  }

  const payload: TwinMapPayload = {
    center: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
    radiusMeters,
    cached: false,
    fetchedAt: new Date(nowMs).toISOString(),
    attribution: '© OpenStreetMap contributors (Overpass API)',
    truncated,
    layers,
  };

  pruneCache(nowMs);
  mapCache.set(cacheKey, {
    expiresAt: nowMs + CACHE_TTL_MS,
    payload,
  });

  res.status(200).json(payload);
}
