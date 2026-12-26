export interface NominatimSearchResult {
  placeId: string;
  lat: number;
  lng: number;
  displayName: string;
  shortName: string;
  areaName: string;
}

interface NominatimAddress {
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  hamlet?: string;
  locality?: string;
  city_district?: string;
  road?: string;
  village?: string;
  town?: string;
  city?: string;
  county?: string;
  state_district?: string;
}

interface RawNominatimItem {
  place_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  address?: NominatimAddress;
}

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
const MIN_REQUEST_INTERVAL_MS = 1100; // Strictly stay <= 1 request/second per Nominatim policy
const MAX_CACHE_ENTRIES = 100;
const MAX_AREA_LENGTH = 150;

const searchCache = new Map<string, NominatimSearchResult[]>();
const reverseCache = new Map<string, string>();
let lastRequestTimestamp = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function waitForRateLimit(signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRequestTimestamp;
  if (lastRequestTimestamp > 0 && elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  if (signal?.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }
  lastRequestTimestamp = Date.now();
}

function getAcceptLanguage(language?: string): string {
  const langCode = (language ?? 'en').slice(0, 2).toLowerCase();
  return langCode === 'en' ? 'en' : `${langCode},en;q=0.8`;
}

function clampArea(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_AREA_LENGTH);
}

/**
 * Extracts a concise, human-friendly area/landmark label from Nominatim address fields.
 */
function extractAreaName(item: RawNominatimItem): string {
  const addr = item.address;
  const named = typeof item.name === 'string' ? item.name.trim() : '';
  const cityLower = (addr?.city ?? addr?.town ?? '').trim().toLowerCase();

  const candidates = [
    named && named.toLowerCase() !== cityLower ? named : '',
    addr?.suburb ?? '',
    addr?.neighbourhood ?? '',
    addr?.quarter ?? '',
    addr?.locality ?? '',
    addr?.hamlet ?? '',
    addr?.village ?? '',
    addr?.road ?? '',
    addr?.city_district ?? '',
    addr?.town ?? '',
  ];

  for (const raw of candidates) {
    const cleaned = clampArea(raw);
    if (cleaned && cleaned.toLowerCase() !== cityLower) {
      return cleaned;
    }
  }

  const firstPart = typeof item.display_name === 'string' ? item.display_name.split(',')[0] ?? '' : '';
  const fallback = clampArea(firstPart);
  if (fallback && fallback.toLowerCase() !== cityLower) {
    return fallback;
  }
  return clampArea(addr?.county ?? addr?.state_district ?? '');
}

function buildQuery(rawQuery: string, city?: string, state?: string): string {
  const parts: string[] = [rawQuery.trim()];
  const cleanCity = city?.trim() ?? '';
  const cleanState = state?.trim() ?? '';

  if (cleanCity && !rawQuery.toLowerCase().includes(cleanCity.toLowerCase())) {
    parts.push(cleanCity);
  }
  if (cleanState && !rawQuery.toLowerCase().includes(cleanState.toLowerCase())) {
    parts.push(cleanState);
  }
  parts.push('India');
  return parts.join(', ');
}

function buildSearchCacheKey(query: string, city?: string, state?: string, lang?: string): string {
  return [
    query.trim().toLowerCase(),
    (city ?? '').trim().toLowerCase(),
    (state ?? '').trim().toLowerCase(),
    (lang ?? 'en').slice(0, 2).toLowerCase(),
  ].join('|');
}

function storeBounded<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

/**
 * Searches India locations via OpenStreetMap Nominatim.
 * Call ONLY on explicit user action (button click or Enter), never for autocomplete.
 * Enforces <= 1 request/second and caches repeated searches in memory.
 */
export async function searchIndiaLocation(params: {
  query: string;
  city?: string;
  state?: string;
  language?: string;
  signal?: AbortSignal;
}): Promise<NominatimSearchResult[]> {
  const trimmed = params.query.trim();
  if (!trimmed) {
    return [];
  }

  const cacheKey = buildSearchCacheKey(trimmed, params.city, params.state, params.language);
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  await waitForRateLimit(params.signal);

  const fullQuery = buildQuery(trimmed, params.city, params.state);
  const url = new URL(NOMINATIM_SEARCH_URL);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('countrycodes', 'in');
  url.searchParams.set('limit', '5');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('q', fullQuery);

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'Accept-Language': getAcceptLanguage(params.language),
    },
    signal: params.signal,
  });

  if (!response.ok) {
    throw new Error(`NOMINATIM_HTTP_${response.status}`);
  }

  const rawItems = (await response.json()) as unknown;
  if (!Array.isArray(rawItems)) {
    throw new Error('NOMINATIM_INVALID_RESPONSE');
  }

  const results: NominatimSearchResult[] = [];
  for (const item of rawItems.slice(0, 5) as RawNominatimItem[]) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    const displayName = typeof item.display_name === 'string' ? item.display_name.trim() : '';
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !displayName) {
      continue;
    }
    const shortName =
      typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : displayName.split(',')[0].trim();

    results.push({
      placeId: String(item.place_id ?? `${lat},${lng}`),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      displayName,
      shortName,
      areaName: extractAreaName(item) || clampArea(shortName),
    });
  }

  storeBounded(searchCache, cacheKey, results);
  return results;
}

/**
 * Reverse-geocodes coordinates in India via OpenStreetMap Nominatim to a concise area/landmark name.
 * Shares the same <= 1 request/second rate limit and caches responses.
 */
export async function reverseGeocodeArea(params: {
  lat: number;
  lng: number;
  language?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const lang = (params.language ?? 'en').slice(0, 2).toLowerCase();
  const cacheKey = `${params.lat.toFixed(4)},${params.lng.toFixed(4)}|${lang}`;
  const cached = reverseCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  await waitForRateLimit(params.signal);

  const url = new URL(NOMINATIM_REVERSE_URL);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('lat', params.lat.toFixed(6));
  url.searchParams.set('lon', params.lng.toFixed(6));
  url.searchParams.set('zoom', '16');
  url.searchParams.set('addressdetails', '1');

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'Accept-Language': getAcceptLanguage(params.language),
    },
    signal: params.signal,
  });

  if (!response.ok) {
    throw new Error(`NOMINATIM_REVERSE_HTTP_${response.status}`);
  }

  const rawItem = (await response.json()) as RawNominatimItem;
  const areaName = extractAreaName(rawItem);
  storeBounded(reverseCache, cacheKey, areaName);
  return areaName;
}
