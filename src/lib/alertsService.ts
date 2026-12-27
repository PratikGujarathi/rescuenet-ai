import type { IndiaLocationValue } from './indiaLocations';

export type ImdRainLevel = 'none' | 'light_moderate' | 'heavy' | 'very_heavy' | 'extremely_heavy';
export type RiverTrend = 'rising' | 'steady' | 'falling';
export type SafetyTipLevel = 'official' | 'extremely_heavy' | 'very_heavy' | 'heavy' | 'normal';

export interface OfficialAlertItem {
  id: string;
  title: string;
  severity: string | null;
  area: string | null;
  event: string | null;
  sender: string | null;
  time: string | null;
  expires: string | null;
  link: string;
}

export interface ForecastDayItem {
  date: string;
  rainMm: number;
  windKmh: number;
  tempMaxC: number;
  tempMinC: number;
  imdLevel: ImdRainLevel;
}

export interface EarlyWarningResponse {
  location: {
    state: string;
    city: string;
    hasCoords: boolean;
  };
  updatedAt: string;
  official: {
    status: 'ok' | 'unavailable';
    alerts: OfficialAlertItem[];
    errorCode?: string;
  };
  forecast: {
    status: 'ok' | 'unavailable';
    days: ForecastDayItem[];
  };
  river: {
    status: 'ok' | 'no_data' | 'unavailable';
    trend: RiverTrend | null;
  };
  sources: {
    sachetUrl: string;
    openMeteoUrl: string;
  };
}

export interface AlertsExplainPayload {
  language: string;
  state: string;
  city: string;
  officialStatus: 'ok' | 'unavailable';
  officialAlerts: Array<{
    title: string;
    severity: string | null;
    area: string | null;
    time: string | null;
    expires: string | null;
  }>;
  forecastStatus: 'ok' | 'unavailable';
  forecastDays: ForecastDayItem[];
  riverTrend: RiverTrend | null;
  recentIncidentsCount: number;
}

export const ALERT_LOCATION_STORAGE_KEY = 'rescuenet.alerts.lastLocation';
export const SACHET_URL = 'https://sachet.ndma.gov.in';
export const OPEN_METEO_URL = 'https://open-meteo.com';
const EXPLAIN_CLIENT_TIMEOUT_MS = 65000; // Longer than server 30s x 2 attempts + retry delay
const MAX_ALERTS_FOR_EXPLAIN = 5;

const IMD_RANK: Record<ImdRainLevel, number> = {
  none: 0,
  light_moderate: 1,
  heavy: 2,
  very_heavy: 3,
  extremely_heavy: 4,
};

export function parseAlertTimestampMs(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  // Treat naive ISO timestamps without timezone offsets as IST (+05:30)
  const hasIsoNoTz = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(trimmed);
  const candidate = hasIsoNoTz ? `${trimmed}+05:30` : trimmed;
  const ms = Date.parse(candidate);
  return Number.isFinite(ms) ? ms : null;
}

export function isAlertExpired(
  expires: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  const expMs = parseAlertTimestampMs(expires);
  if (expMs === null) {
    return false;
  }
  return expMs <= nowMs;
}

export function getSeverityRank(severity: string | null | undefined): number {
  const norm = (severity ?? '').trim().toLowerCase();
  if (norm === 'extreme') {
    return 4;
  }
  if (norm === 'severe') {
    return 3;
  }
  if (norm === 'moderate') {
    return 2;
  }
  if (norm === 'minor') {
    return 1;
  }
  return 0;
}

export function filterAndSortActiveAlerts(
  alerts: OfficialAlertItem[],
  nowMs: number = Date.now()
): OfficialAlertItem[] {
  return alerts
    .filter((alert) => !isAlertExpired(alert.expires, nowMs))
    .sort((a, b) => {
      const sevDiff = getSeverityRank(b.severity) - getSeverityRank(a.severity);
      if (sevDiff !== 0) {
        return sevDiff;
      }
      const timeA = parseAlertTimestampMs(a.time) ?? 0;
      const timeB = parseAlertTimestampMs(b.time) ?? 0;
      return timeB - timeA;
    });
}

function trimShort(value: string | null | undefined, maxLen: number): string {
  if (!value) {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function buildCompactExplainPayload(params: {
  language: string;
  data: EarlyWarningResponse;
  activeAlerts: OfficialAlertItem[];
  recentIncidentsCount: number;
}): AlertsExplainPayload {
  const topAlerts = params.activeAlerts.slice(0, MAX_ALERTS_FOR_EXPLAIN).map((a) => ({
    title: trimShort(a.title, 180),
    severity: trimShort(a.severity, 24) || null,
    area: trimShort(a.area, 100) || null,
    time: trimShort(a.time, 48) || null,
    expires: trimShort(a.expires, 48) || null,
  }));

  return {
    language: params.language,
    state: trimShort(params.data.location.state, 80),
    city: trimShort(params.data.location.city, 80),
    officialStatus: params.data.official.status,
    officialAlerts: topAlerts,
    forecastStatus: params.data.forecast.status,
    forecastDays: params.data.forecast.days.slice(0, 3),
    riverTrend: params.data.river.status === 'ok' ? params.data.river.trend : null,
    recentIncidentsCount: Math.max(0, Math.floor(params.recentIncidentsCount)),
  };
}

export function loadLastAlertLocation(): IndiaLocationValue | null {
  try {
    const raw = window.localStorage.getItem(ALERT_LOCATION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<IndiaLocationValue>;
    if (!parsed || typeof parsed.stateName !== 'string' || !parsed.stateName.trim()) {
      return null;
    }
    return {
      stateCode: typeof parsed.stateCode === 'string' ? parsed.stateCode : '',
      stateName: parsed.stateName,
      city: typeof parsed.city === 'string' ? parsed.city : '',
      isOtherCity: Boolean(parsed.isOtherCity),
      customCity: typeof parsed.customCity === 'string' ? parsed.customCity : '',
    };
  } catch {
    return null;
  }
}

export function saveLastAlertLocation(value: IndiaLocationValue): void {
  try {
    if (!value.stateName.trim()) {
      window.localStorage.removeItem(ALERT_LOCATION_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(ALERT_LOCATION_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function resolveSelectedCity(loc: IndiaLocationValue): string {
  return (loc.isOtherCity ? loc.customCity : loc.city).trim();
}

export function getHighestImdLevel(days: ForecastDayItem[]): ImdRainLevel {
  let highest: ImdRainLevel = 'none';
  for (const day of days) {
    if (IMD_RANK[day.imdLevel] > IMD_RANK[highest]) {
      highest = day.imdLevel;
    }
  }
  return highest;
}

export function getCurrentSafetyLevel(
  officialStatus: 'ok' | 'unavailable',
  officialCount: number,
  highestImd: ImdRainLevel
): SafetyTipLevel {
  if (officialStatus === 'ok' && officialCount > 0) {
    return 'official';
  }
  if (highestImd === 'extremely_heavy') {
    return 'extremely_heavy';
  }
  if (highestImd === 'very_heavy') {
    return 'very_heavy';
  }
  if (highestImd === 'heavy') {
    return 'heavy';
  }
  return 'normal';
}

export async function fetchEarlyWarningAlerts(
  idToken: string,
  params: { state: string; city?: string; lat?: number; lng?: number },
  signal?: AbortSignal
): Promise<EarlyWarningResponse> {
  const qs = new URLSearchParams();
  qs.set('state', params.state);
  if (params.city) {
    qs.set('city', params.city);
  }
  if (typeof params.lat === 'number' && Number.isFinite(params.lat)) {
    qs.set('lat', params.lat.toFixed(4));
  }
  if (typeof params.lng === 'number' && Number.isFinite(params.lng)) {
    qs.set('lng', params.lng.toFixed(4));
  }

  let res: Response;
  try {
    res = await fetch(`/api/alerts?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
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
      // ignore non-JSON error responses
    }
    throw new Error(code);
  }

  return (await res.json()) as EarlyWarningResponse;
}

export async function fetchAlertsSummary(
  idToken: string,
  payload: AlertsExplainPayload,
  externalSignal?: AbortSignal
): Promise<{ summary: string; model: string }> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, EXPLAIN_CLIENT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    let res: Response;
    try {
      res = await fetch('/api/alerts-explain', {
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
        // ignore non-JSON error bodies
      }
      throw new Error(code);
    }

    const data = (await res.json()) as { summary?: string; model?: string };
    if (!data.summary || typeof data.summary !== 'string') {
      throw new Error('EMPTY_SUMMARY');
    }
    return { summary: data.summary, model: data.model ?? '' };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
