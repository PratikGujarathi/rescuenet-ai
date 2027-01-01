import fs from 'fs';
import path from 'path';
import type { ApiRequest, ApiResponse } from './_types.js';

const ORS_BASE_URL = 'https://api.heigit.org/openrouteservice/v2/directions';
const ALLOWED_PROFILES = ['driving-car', 'foot-walking'] as const;
type RouteProfile = (typeof ALLOWED_PROFILES)[number];

const AUTH_TIMEOUT_MS = 6000;
const ORS_TIMEOUT_MS = 15000;
const MAX_ROUTE_DISTANCE_KM = 150;
const MAX_AVOID_POLYGONS = 20;
const BLOCK_HALF_SIZE_METERS = 55; // ~110m x 110m polygon around each verified road block

interface FirebaseConfigSubset {
  projectId: string;
  apiKey: string;
}

let cachedFirebaseConfig: FirebaseConfigSubset | null = null;

function getFirebaseConfig(): FirebaseConfigSubset {
  if (cachedFirebaseConfig) {
    return cachedFirebaseConfig;
  }
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  const apiKey = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  if (projectId && apiKey) {
    cachedFirebaseConfig = { projectId, apiKey };
    return cachedFirebaseConfig;
  }
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseConfigSubset>;
  if (!raw.projectId || !raw.apiKey) {
    throw new Error('Firebase configuration is incomplete');
  }
  cachedFirebaseConfig = { projectId: raw.projectId, apiKey: raw.apiKey };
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

async function verifyFirebaseIdToken(idToken: string, firebaseApiKey: string): Promise<boolean> {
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
      return false;
    }
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    return Boolean(user?.localId && user.emailVerified === true);
  } finally {
    clearTimeout(timer);
  }
}

interface Coord {
  lat: number;
  lng: number;
}

function parseCoord(raw: unknown): Coord | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const lat = typeof obj.lat === 'number' ? obj.lat : Number(obj.lat);
  const lng = typeof obj.lng === 'number' ? obj.lng : Number(obj.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function haversineKm(a: Coord, b: Coord): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Approximate distance (km) from point P to line segment AB using local equirectangular projection. */
function distancePointToSegmentKm(p: Coord, a: Coord, b: Coord): number {
  const midLatRad = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.1, Math.cos(midLatRad));
  const kmPerDegLat = 111.32;
  const kmPerDegLng = 111.32 * cosLat;

  const ax = 0;
  const ay = 0;
  const bx = (b.lng - a.lng) * kmPerDegLng;
  const by = (b.lat - a.lat) * kmPerDegLat;
  const px = (p.lng - a.lng) * kmPerDegLng;
  const py = (p.lat - a.lat) * kmPerDegLat;

  const segLenSq = bx * bx + by * by;
  if (segLenSq < 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq));
  const projX = ax + t * bx;
  const projY = ay + t * by;
  return Math.hypot(px - projX, py - projY);
}

/** Build a small closed counter-clockwise GeoJSON square polygon ([lng, lat][][]) around a blocked road coordinate. */
function buildBlockPolygon(center: Coord): Array<Array<[number, number]>> {
  const dLat = BLOCK_HALF_SIZE_METERS / 111320;
  const cosLat = Math.max(0.2, Math.cos((center.lat * Math.PI) / 180));
  const dLng = BLOCK_HALF_SIZE_METERS / (111320 * cosLat);

  const minLng = Number((center.lng - dLng).toFixed(6));
  const maxLng = Number((center.lng + dLng).toFixed(6));
  const minLat = Number((center.lat - dLat).toFixed(6));
  const maxLat = Number((center.lat + dLat).toFixed(6));

  return [
    [
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat],
    ],
  ];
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

  try {
    const valid = await verifyFirebaseIdToken(idToken, firebaseCfg.apiKey);
    if (!valid) {
      res.status(401).json({ error: 'Invalid authentication token', code: 'AUTH_INVALID' });
      return;
    }
  } catch {
    res.status(502).json({ error: 'Failed to verify authentication token', code: 'AUTH_VERIFY_FAIL' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const profileRaw = typeof body.profile === 'string' ? body.profile.trim() : 'driving-car';
  const profile: RouteProfile = (ALLOWED_PROFILES as readonly string[]).includes(profileRaw)
    ? (profileRaw as RouteProfile)
    : 'driving-car';

  const origin = parseCoord(body.origin);
  const destination = parseCoord(body.destination);
  if (!origin || !destination) {
    res.status(400).json({ error: 'Valid origin and destination coordinates are required', code: 'BAD_INPUT' });
    return;
  }

  const straightLineKm = haversineKm(origin, destination);
  if (straightLineKm > MAX_ROUTE_DISTANCE_KM) {
    res.status(400).json({
      error: `Route exceeds ${MAX_ROUTE_DISTANCE_KM} km limit`,
      code: 'ROUTE_TOO_LONG',
    });
    return;
  }

  const orsKey = process.env.ORS_API_KEY?.trim();
  if (!orsKey) {
    console.error('ORS route skipped:', JSON.stringify({ profile, code: 'NO_ORS_KEY' }));
    res.status(503).json({ error: 'ORS_API_KEY is not configured', code: 'NO_ORS_KEY' });
    return;
  }

  // Keep only verified blocked roads near the route corridor (within API limits)
  const corridorKm = Math.min(15, Math.max(3, straightLineKm * 0.35 + 2));
  const rawBlocks = Array.isArray(body.blockedRoads) ? body.blockedRoads : [];
  const nearbyBlocks = rawBlocks
    .slice(0, 60)
    .map((item) => parseCoord(item))
    .filter((c): c is Coord => c !== null)
    .map((coord) => ({
      coord,
      distKm: distancePointToSegmentKm(coord, origin, destination),
    }))
    .filter((entry) => entry.distKm <= corridorKm)
    // Skip points sitting directly on top of origin or destination (< 80m) so ORS can still start/end cleanly
    .filter(
      (entry) =>
        haversineKm(entry.coord, origin) > 0.08 &&
        haversineKm(entry.coord, destination) > 0.08
    )
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, MAX_AVOID_POLYGONS);

  const orsPayload: Record<string, unknown> = {
    coordinates: [
      [origin.lng, origin.lat],
      [destination.lng, destination.lat],
    ],
  };

  if (nearbyBlocks.length > 0) {
    orsPayload.options = {
      avoid_polygons: {
        type: 'MultiPolygon',
        coordinates: nearbyBlocks.map((b) => buildBlockPolygon(b.coord)),
      },
    };
  }

  const url = `${ORS_BASE_URL}/${encodeURIComponent(profile)}/geojson`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ORS_TIMEOUT_MS);

  try {
    const orsRes = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: orsKey,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(orsPayload),
      signal: controller.signal,
    });

    const durationMs = Date.now() - startedAt;

    if (!orsRes.ok) {
      let errCode = `ORS_${orsRes.status}`;
      try {
        const errJson = (await orsRes.json()) as { error?: { code?: number; message?: string } };
        if (errJson.error?.code) {
          errCode = `ORS_${orsRes.status}_${errJson.error.code}`;
        }
      } catch {
        // non-JSON response
      }
      console.error(
        'ORS route failed:',
        JSON.stringify({
          profile,
          httpStatus: orsRes.status,
          code: errCode,
          avoidedCount: nearbyBlocks.length,
          durationMs,
        })
      );
      res.status(orsRes.status >= 400 && orsRes.status < 600 ? orsRes.status : 502).json({
        error: 'Could not calculate safe route',
        code: errCode,
      });
      return;
    }

    const geojson = (await orsRes.json()) as {
      features?: Array<{
        geometry?: {
          type?: string;
          coordinates?: Array<[number, number]>;
        };
        properties?: {
          summary?: {
            distance?: number;
            duration?: number;
          };
        };
      }>;
    };

    const feature = geojson.features?.[0];
    const coords = feature?.geometry?.coordinates;
    const summary = feature?.properties?.summary;

    if (!Array.isArray(coords) || coords.length < 2) {
      res.status(502).json({ error: 'No route geometry returned', code: 'ORS_EMPTY_ROUTE' });
      return;
    }

    const distanceMeters = Number(summary?.distance ?? 0);
    if (distanceMeters > MAX_ROUTE_DISTANCE_KM * 1000) {
      res.status(400).json({
        error: `Calculated route exceeds ${MAX_ROUTE_DISTANCE_KM} km limit`,
        code: 'ROUTE_TOO_LONG',
      });
      return;
    }

    console.log(
      'ORS route ok:',
      JSON.stringify({
        profile,
        distanceMeters: Math.round(distanceMeters),
        avoidedCount: nearbyBlocks.length,
        durationMs,
      })
    );

    res.status(200).json({
      profile,
      coordinates: coords, // [lng, lat][]
      distanceMeters: Number.isFinite(distanceMeters) ? distanceMeters : 0,
      durationSeconds: Number.isFinite(Number(summary?.duration)) ? Number(summary!.duration) : 0,
      avoidedCount: nearbyBlocks.length,
    });
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const code = isAbort ? 'ORS_TIMEOUT' : 'ORS_NETWORK_ERROR';
    console.error('ORS route exception:', JSON.stringify({ profile, code, durationMs }));
    res.status(isAbort ? 504 : 502).json({
      error: 'Route service request failed',
      code,
    });
  } finally {
    clearTimeout(timer);
  }
}
