export type RouteProfile = 'driving-car' | 'foot-walking';

export interface RouteCoord {
  lat: number;
  lng: number;
}

export interface SafeRouteResponse {
  profile: RouteProfile;
  coordinates: Array<[number, number]>; // [lng, lat][]
  distanceMeters: number;
  durationSeconds: number;
  avoidedCount: number;
}

const ROUTE_CLIENT_TIMEOUT_MS = 20000;

export function haversineDistanceKm(a: RouteCoord, b: RouteCoord): number {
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

export function formatRouteDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) {
    return '0 m';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatRouteDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '1 min';
  }
  const totalMins = Math.max(1, Math.round(seconds / 60));
  if (totalMins < 60) {
    return `${totalMins} min`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
}

export function buildGoogleMapsDirectionsUrl(
  origin: RouteCoord,
  destination: RouteCoord,
  profile: RouteProfile
): string {
  const travelMode = profile === 'foot-walking' ? 'walking' : 'driving';
  return (
    `https://www.google.com/maps/dir/?api=1` +
    `&origin=${encodeURIComponent(`${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`)}` +
    `&destination=${encodeURIComponent(`${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`)}` +
    `&travelmode=${travelMode}`
  );
}

export async function fetchSafeRoute(
  idToken: string,
  payload: {
    profile: RouteProfile;
    origin: RouteCoord;
    destination: RouteCoord;
    blockedRoads: RouteCoord[];
  },
  externalSignal?: AbortSignal
): Promise<SafeRouteResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ROUTE_CLIENT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    let res: Response;
    try {
      res = await fetch('/api/route', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new Error('CLIENT_TIMEOUT');
      }
      if (externalSignal?.aborted) {
        throw error;
      }
      throw new Error('NETWORK_ERROR');
    }

    if (!res.ok) {
      let code = `HTTP_${res.status}`;
      try {
        const errBody = (await res.json()) as { code?: string };
        if (errBody.code) {
          code = errBody.code;
        }
      } catch {
        // non-JSON response
      }
      throw new Error(code);
    }

    return (await res.json()) as SafeRouteResponse;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
