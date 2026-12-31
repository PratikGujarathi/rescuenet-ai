import fs from 'fs';
import path from 'path';
import type { ApiRequest, ApiResponse } from './_types.js';

const SACHET_RSS_URL = 'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml';
const SACHET_HOME_URL = 'https://sachet.ndma.gov.in';
const SACHET_DETAIL_PREFIX = 'https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?';

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RSS_TIMEOUT_MS = 10000;
const CAP_TIMEOUT_MS = 5000;
const WEATHER_TIMEOUT_MS = 8000;
const FLOOD_TIMEOUT_MS = 8000;
const MAX_CAP_ENRICH_FOR_MATCHES = 8;
const MAX_RECENT_CAP_SCAN = 12;

export type ImdRainLevel = 'none' | 'light_moderate' | 'heavy' | 'very_heavy' | 'extremely_heavy';
export type RiverTrend = 'rising' | 'steady' | 'falling';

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

interface RawRssItem {
  id: string;
  title: string;
  time: string | null;
  link: string;
  severity: string | null;
  area: string | null;
  description: string | null;
}

interface CapDetail {
  headline: string | null;
  severity: string | null;
  area: string | null;
  event: string | null;
  sender: string | null;
  sent: string | null;
  expires: string | null;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

let rssCache: CacheEntry<RawRssItem[]> | null = null;
const capDetailCache = new Map<string, CacheEntry<CapDetail>>();
const forecastCache = new Map<string, CacheEntry<{ days: ForecastDayItem[]; fetchedAt: string }>>();
const riverCache = new Map<
  string,
  CacheEntry<{ status: 'ok' | 'no_data'; trend: RiverTrend | null; fetchedAt: string }>
>();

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
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
    6000
  );
  if (!res.ok) {
    return false;
  }
  const data = (await res.json()) as {
    users?: Array<{ localId?: string; emailVerified?: boolean }>;
  };
  const user = data.users?.[0];
  return Boolean(user?.localId && user.emailVerified === true);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'");
}

function stripTagsAndNormalize(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSafeUrl(raw: string | null | undefined): string {
  if (!raw) {
    return SACHET_HOME_URL;
  }
  const trimmed = decodeXmlEntities(raw).trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fall back to SACHET home page
  }
  return SACHET_HOME_URL;
}

function extractTagText(block: string, tagNames: string[]): string | null {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      const text = stripTagsAndNormalize(match[1]);
      if (text) {
        return text;
      }
    }
  }
  return null;
}

/**
 * Safely parses NDMA SACHET's feed in either:
 * 1. Standard RSS/Atom XML (<item> or <entry>)
 * 2. SACHET's HTML-rendered RSS view (<dd><a href="FetchXMLFile?identifier=...">TITLE</a></dd><dt>...<span class="comments">DATE</span></dt>)
 */
function parseSachetFeed(rawBody: string): RawRssItem[] {
  const items: RawRssItem[] = [];
  const seenIds = new Set<string>();

  // 1. Check standard RSS <item> or Atom <entry>
  const rssItemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
  let rssMatch: RegExpExecArray | null;
  while ((rssMatch = rssItemRegex.exec(rawBody)) !== null) {
    const block = rssMatch[1];
    const title = extractTagText(block, ['title', 'cap:headline', 'headline']);
    if (!title) {
      continue;
    }
    const rawLink = extractTagText(block, ['link', 'guid']);
    let link = sanitizeSafeUrl(rawLink);
    if (link === SACHET_HOME_URL) {
      const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (hrefMatch?.[1]) {
        link = sanitizeSafeUrl(hrefMatch[1]);
      }
    }
    const id = extractTagText(block, ['guid', 'id', 'cap:identifier']) || `${link}|${title.slice(0, 60)}`;
    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    items.push({
      id,
      title,
      time: extractTagText(block, ['pubDate', 'updated', 'published', 'cap:sent', 'dc:date']),
      link,
      severity: extractTagText(block, ['cap:severity', 'severity']),
      area: extractTagText(block, ['cap:areaDesc', 'areaDesc', 'area']),
      description: extractTagText(block, ['description', 'cap:description', 'summary']),
    });
  }

  if (items.length > 0) {
    return items;
  }

  // 2. Parse SACHET's actual HTML-transformed feed (<dd><a href="...">...</a></dd><dt>...DATE...</dt>)
  const ddDtRegex =
    /<dd\b[^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/dd>\s*(?:<dt\b[^>]*>([\s\S]*?)<\/dt>)?/gi;
  let htmlMatch: RegExpExecArray | null;
  while ((htmlMatch = ddDtRegex.exec(rawBody)) !== null) {
    const rawHref = htmlMatch[1];
    const rawTitle = htmlMatch[2];
    const rawDt = htmlMatch[3] ?? '';
    const title = stripTagsAndNormalize(rawTitle);
    if (!title) {
      continue;
    }
    const link = sanitizeSafeUrl(rawHref);
    const idMatch = link.match(/identifier=([a-zA-Z0-9_-]+)/);
    const id = idMatch?.[1] || `${link}|${title.slice(0, 60)}`;
    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    const timeText = stripTagsAndNormalize(rawDt) || null;
    items.push({
      id,
      title,
      time: timeText,
      link,
      severity: null,
      area: null,
      description: null,
    });
  }

  return items;
}

function parseCapXml(xml: string): CapDetail {
  return {
    headline: extractTagText(xml, ['cap:headline', 'headline']),
    severity: extractTagText(xml, ['cap:severity', 'severity']),
    area: extractTagText(xml, ['cap:areaDesc', 'areaDesc']),
    event: extractTagText(xml, ['cap:event', 'event']),
    sender: extractTagText(xml, ['cap:sender', 'sender']),
    sent: extractTagText(xml, ['cap:sent', 'sent', 'cap:effective', 'effective']),
    expires: extractTagText(xml, ['cap:expires', 'expires']),
  };
}

function normalizeMatchText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\u0a80-\u0aff\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function itemMatchesLocation(
  haystack: string,
  stateName: string,
  cityName: string
): boolean {
  const normalizedHaystack = ` ${normalizeMatchText(haystack)} `;
  const normCity = normalizeMatchText(cityName);
  const normState = normalizeMatchText(stateName);

  if (normCity && normCity.length >= 3 && normalizedHaystack.includes(` ${normCity} `)) {
    return true;
  }
  if (normState && normState.length >= 3) {
    if (normalizedHaystack.includes(` ${normState} `)) {
      return true;
    }
    // Handle hyphenated SDMA sender strings like "Uttarakhand-SDMA" -> "uttarakhand sdma"
    const stateTokens = normState.split(' ');
    if (stateTokens.length === 1 && normalizedHaystack.includes(normState)) {
      return true;
    }
  }
  return false;
}

async function fetchSachetRssItems(): Promise<RawRssItem[]> {
  const now = Date.now();
  if (rssCache && rssCache.expiresAt > now) {
    return rssCache.value;
  }

  const res = await fetchWithTimeout(
    SACHET_RSS_URL,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'RescueNetAI/1.0 (+https://rescuenet.app)',
        Accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.9',
      },
    },
    RSS_TIMEOUT_MS
  );

  if (!res.ok) {
    throw new Error(`SACHET_HTTP_${res.status}`);
  }

  const body = await res.text();
  const parsed = parseSachetFeed(body);
  rssCache = {
    value: parsed,
    expiresAt: now + CACHE_TTL_MS,
  };
  return parsed;
}

async function fetchCapDetail(link: string): Promise<CapDetail | null> {
  // Strictly allow only NDMA SACHET detail URLs (prevents SSRF)
  if (!link.startsWith(SACHET_DETAIL_PREFIX)) {
    return null;
  }
  const now = Date.now();
  const cached = capDetailCache.get(link);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }
  try {
    const res = await fetchWithTimeout(
      link,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'RescueNetAI/1.0 (+https://rescuenet.app)',
          Accept: 'application/xml, text/xml',
        },
      },
      CAP_TIMEOUT_MS
    );
    if (!res.ok) {
      return null;
    }
    const xml = await res.text();
    const detail = parseCapXml(xml);
    capDetailCache.set(link, {
      value: detail,
      expiresAt: now + CACHE_TTL_MS,
    });
    return detail;
  } catch {
    return null;
  }
}

function parseAlertTimestampMs(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  // If an ISO-like date/time lacks an explicit timezone offset, treat it as IST (+05:30)
  const hasIsoNoTz =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(trimmed);
  const candidate = hasIsoNoTz ? `${trimmed}+05:30` : trimmed;
  const ms = Date.parse(candidate);
  return Number.isFinite(ms) ? ms : null;
}

function isAlertExpired(expires: string | null | undefined, nowMs: number = Date.now()): boolean {
  const expMs = parseAlertTimestampMs(expires);
  if (expMs === null) {
    return false;
  }
  return expMs <= nowMs;
}

function getSeverityRank(severity: string | null | undefined): number {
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

function filterAndSortActiveAlerts(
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

async function getOfficialAlertsForLocation(
  stateName: string,
  cityName: string
): Promise<{ status: 'ok' | 'unavailable'; alerts: OfficialAlertItem[]; errorCode?: string }> {
  let rawItems: RawRssItem[];
  try {
    rawItems = await fetchSachetRssItems();
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'SACHET_FETCH_FAILED';
    const isAbort = error instanceof Error && error.name === 'AbortError';
    console.error('SACHET RSS failed:', JSON.stringify({ code: isAbort ? 'TIMEOUT' : msg }));
    return { status: 'unavailable', alerts: [], errorCode: isAbort ? 'TIMEOUT' : msg };
  }

  const matchedMap = new Map<string, OfficialAlertItem>();
  const directMatches: RawRssItem[] = [];

  for (const item of rawItems) {
    const haystack = [item.title, item.area ?? '', item.description ?? ''].join(' ');
    if (itemMatchesLocation(haystack, stateName, cityName)) {
      directMatches.push(item);
    }
  }

  // Enrich matched alerts with exact CAP 1.2 severity, area, sender, and expiry
  const toEnrichDirect = directMatches.slice(0, MAX_CAP_ENRICH_FOR_MATCHES);
  const enrichedDirectResults = await Promise.all(
    toEnrichDirect.map(async (item) => ({ item, detail: await fetchCapDetail(item.link) }))
  );

  for (const { item, detail } of enrichedDirectResults) {
    matchedMap.set(item.id, {
      id: item.id,
      title: item.title, // Exact verbatim title from NDMA SACHET
      severity: detail?.severity ?? item.severity ?? null,
      area: detail?.area ?? item.area ?? null,
      event: detail?.event ?? null,
      sender: detail?.sender ?? null,
      time: detail?.sent ?? item.time ?? null,
      expires: detail?.expires ?? null,
      link: item.link,
    });
  }

  // Also add any remaining direct matches without exceeding CAP detail fetch budget
  for (const item of directMatches.slice(MAX_CAP_ENRICH_FOR_MATCHES, 20)) {
    matchedMap.set(item.id, {
      id: item.id,
      title: item.title,
      severity: item.severity,
      area: item.area,
      event: null,
      sender: null,
      time: item.time,
      expires: null,
      link: item.link,
    });
  }

  // Inspect the newest few CAP XML files whose headlines omit the state name (e.g., sender="Uttarakhand-SDMA")
  const recentUnmatched = rawItems
    .filter((item) => !matchedMap.has(item.id) && item.link.startsWith(SACHET_DETAIL_PREFIX))
    .slice(0, MAX_RECENT_CAP_SCAN);

  if (recentUnmatched.length > 0) {
    const scanned = await Promise.all(
      recentUnmatched.map(async (item) => ({ item, detail: await fetchCapDetail(item.link) }))
    );
    for (const { item, detail } of scanned) {
      if (!detail) {
        continue;
      }
      const capHaystack = [detail.sender ?? '', detail.area ?? '', detail.headline ?? ''].join(' ');
      if (itemMatchesLocation(capHaystack, stateName, cityName)) {
        matchedMap.set(item.id, {
          id: item.id,
          title: item.title,
          severity: detail.severity ?? item.severity ?? null,
          area: detail.area ?? item.area ?? null,
          event: detail.event ?? null,
          sender: detail.sender ?? null,
          time: detail.sent ?? item.time ?? null,
          expires: detail.expires ?? null,
          link: item.link,
        });
      }
    }
  }

  // Always drop expired alerts against current UTC time (even when served from 10-min cache)
  const activeSorted = filterAndSortActiveAlerts(Array.from(matchedMap.values()), Date.now());

  return {
    status: 'ok',
    alerts: activeSorted,
  };
}

function getImdRainLevel(rainMm: number): ImdRainLevel {
  if (rainMm >= 204.5) {
    return 'extremely_heavy';
  }
  if (rainMm >= 115.6) {
    return 'very_heavy';
  }
  if (rainMm >= 64.5) {
    return 'heavy';
  }
  if (rainMm > 0) {
    return 'light_moderate';
  }
  return 'none';
}

async function fetchForecastForCoords(
  lat: number,
  lng: number
): Promise<{ status: 'ok' | 'unavailable'; days: ForecastDayItem[] }> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cached = forecastCache.get(key);
  if (cached && cached.expiresAt > now) {
    return { status: 'ok', days: cached.value.days };
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat.toFixed(4))}` +
    `&longitude=${encodeURIComponent(lng.toFixed(4))}` +
    `&daily=precipitation_sum,wind_speed_10m_max,temperature_2m_max,temperature_2m_min` +
    `&timezone=Asia%2FKolkata&forecast_days=3`;

  try {
    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Accept: 'application/json' } },
      WEATHER_TIMEOUT_MS
    );
    if (!res.ok) {
      throw new Error(`OPEN_METEO_HTTP_${res.status}`);
    }
    const json = (await res.json()) as {
      daily?: {
        time?: string[];
        precipitation_sum?: Array<number | null>;
        wind_speed_10m_max?: Array<number | null>;
        temperature_2m_max?: Array<number | null>;
        temperature_2m_min?: Array<number | null>;
      };
    };

    const times = json.daily?.time ?? [];
    const days: ForecastDayItem[] = [];
    for (let i = 0; i < Math.min(3, times.length); i += 1) {
      const rainRaw = Number(json.daily?.precipitation_sum?.[i] ?? 0);
      const windRaw = Number(json.daily?.wind_speed_10m_max?.[i] ?? 0);
      const maxRaw = Number(json.daily?.temperature_2m_max?.[i] ?? 0);
      const minRaw = Number(json.daily?.temperature_2m_min?.[i] ?? 0);
      const rainMm = Number.isFinite(rainRaw) ? Math.max(0, Number(rainRaw.toFixed(1))) : 0;

      days.push({
        date: String(times[i]),
        rainMm,
        windKmh: Number.isFinite(windRaw) ? Math.max(0, Number(windRaw.toFixed(1))) : 0,
        tempMaxC: Number.isFinite(maxRaw) ? Number(maxRaw.toFixed(1)) : 0,
        tempMinC: Number.isFinite(minRaw) ? Number(minRaw.toFixed(1)) : 0,
        imdLevel: getImdRainLevel(rainMm),
      });
    }

    if (days.length === 0) {
      return { status: 'unavailable', days: [] };
    }

    forecastCache.set(key, {
      value: { days, fetchedAt: new Date(now).toISOString() },
      expiresAt: now + CACHE_TTL_MS,
    });
    return { status: 'ok', days };
  } catch (error) {
    console.error(
      'Open-Meteo forecast failed:',
      JSON.stringify({ code: error instanceof Error ? error.name : 'ERROR' })
    );
    return { status: 'unavailable', days: [] };
  }
}

function computeRiverTrend(values: Array<number | null>): RiverTrend | null {
  const clean = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (clean.length < 3) {
    return null;
  }
  const splitIdx = Math.min(2, Math.floor(clean.length / 2));
  const baselineSlice = clean.slice(0, splitIdx);
  const futureSlice = clean.slice(splitIdx);
  const baselineAvg = baselineSlice.reduce((sum, n) => sum + n, 0) / baselineSlice.length;
  const futureAvg = futureSlice.reduce((sum, n) => sum + n, 0) / futureSlice.length;

  const diff = futureAvg - baselineAvg;
  const absThreshold = 0.08;
  const relThreshold = Math.max(absThreshold, baselineAvg * 0.12);

  if (diff > relThreshold) {
    return 'rising';
  }
  if (diff < -relThreshold) {
    return 'falling';
  }
  return 'steady';
}

async function fetchRiverTrendForCoords(
  lat: number,
  lng: number
): Promise<{ status: 'ok' | 'no_data' | 'unavailable'; trend: RiverTrend | null }> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const now = Date.now();
  const cached = riverCache.get(key);
  if (cached && cached.expiresAt > now) {
    return { status: cached.value.status, trend: cached.value.trend };
  }

  const url =
    `https://flood-api.open-meteo.com/v1/flood?latitude=${encodeURIComponent(lat.toFixed(4))}` +
    `&longitude=${encodeURIComponent(lng.toFixed(4))}` +
    `&daily=river_discharge&forecast_days=5&past_days=2`;

  try {
    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Accept: 'application/json' } },
      FLOOD_TIMEOUT_MS
    );
    if (!res.ok) {
      throw new Error(`OPEN_METEO_FLOOD_HTTP_${res.status}`);
    }
    const json = (await res.json()) as {
      daily?: {
        river_discharge?: Array<number | null>;
      };
    };

    const values = Array.isArray(json.daily?.river_discharge) ? json.daily!.river_discharge! : [];
    const trend = computeRiverTrend(values);
    const status = trend ? 'ok' : 'no_data';

    riverCache.set(key, {
      value: { status, trend, fetchedAt: new Date(now).toISOString() },
      expiresAt: now + CACHE_TTL_MS,
    });
    return { status, trend };
  } catch (error) {
    console.error(
      'Open-Meteo flood failed:',
      JSON.stringify({ code: error instanceof Error ? error.name : 'ERROR' })
    );
    return { status: 'unavailable', trend: null };
  }
}

function getQueryString(
  query: Record<string, string | string[] | undefined>,
  key: string
): string {
  const val = query[key];
  if (Array.isArray(val)) {
    return (val[0] ?? '').trim();
  }
  return typeof val === 'string' ? val.trim() : '';
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'GET') {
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

  const stateName = getQueryString(req.query, 'state').slice(0, 80);
  const cityName = getQueryString(req.query, 'city').slice(0, 100);
  const latRaw = Number(getQueryString(req.query, 'lat'));
  const lngRaw = Number(getQueryString(req.query, 'lng'));
  const hasCoords =
    Number.isFinite(latRaw) &&
    Number.isFinite(lngRaw) &&
    latRaw >= -90 &&
    latRaw <= 90 &&
    lngRaw >= -180 &&
    lngRaw <= 180;

  if (!stateName) {
    res.status(400).json({ error: 'state query parameter is required', code: 'BAD_INPUT' });
    return;
  }

  const [officialResult, forecastResult, riverResult] = await Promise.all([
    getOfficialAlertsForLocation(stateName, cityName),
    hasCoords
      ? fetchForecastForCoords(latRaw, lngRaw)
      : Promise.resolve({ status: 'unavailable' as const, days: [] }),
    hasCoords
      ? fetchRiverTrendForCoords(latRaw, lngRaw)
      : Promise.resolve({ status: 'no_data' as const, trend: null }),
  ]);

  res.status(200).json({
    location: {
      state: stateName,
      city: cityName,
      hasCoords,
    },
    updatedAt: new Date().toISOString(),
    official: officialResult,
    forecast: forecastResult,
    river: riverResult,
    sources: {
      sachetUrl: SACHET_HOME_URL,
      openMeteoUrl: 'https://open-meteo.com',
    },
  });
}
