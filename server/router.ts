import healthHandler from './handlers/health.ts';
import analyzeHandler from './handlers/analyze.ts';
import matchReasonHandler from './handlers/match-reason.ts';
import alertsHandler from './handlers/alerts.ts';
import alertsExplainHandler from './handlers/alerts-explain.ts';
import routeHandler from './handlers/route.ts';
import shortageAdviceHandler from './handlers/shortage-advice.ts';
import forecastBriefingHandler from './handlers/forecast-briefing.ts';
import impactSummaryHandler from './handlers/impact-summary.ts';
import simulateHandler from './handlers/simulate.ts';
import twinMapHandler from './handlers/twin-map.ts';
import twinAnalyzeHandler from './handlers/twin-analyze.ts';
import copilotHandler from './handlers/copilot.ts';
import chatHandler from './handlers/chat.ts';
import type { ApiHandler, ApiRequest, ApiResponse } from './handlers/_types.ts';

export const API_ROUTES: Readonly<Record<string, ApiHandler>> = {
  '/api/health': healthHandler,
  '/api/analyze': analyzeHandler,
  '/api/match-reason': matchReasonHandler,
  '/api/alerts': alertsHandler,
  '/api/alerts-explain': alertsExplainHandler,
  '/api/route': routeHandler,
  '/api/shortage-advice': shortageAdviceHandler,
  '/api/forecast-briefing': forecastBriefingHandler,
  '/api/impact-summary': impactSummaryHandler,
  '/api/simulate': simulateHandler,
  '/api/twin-map': twinMapHandler,
  '/api/twin-analyze': twinAnalyzeHandler,
  '/api/copilot': copilotHandler,
  '/api/chat': chatHandler,
};

export interface RoutableApiRequest extends ApiRequest {
  url?: string;
  originalUrl?: string;
  headersSent?: boolean;
}

export interface RoutableApiResponse extends ApiResponse {
  headersSent?: boolean;
}

function getFirstHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | null {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeApiPath(rawPath: string): string {
  const withoutQuery = rawPath.split('?')[0].split('#')[0];
  const collapsed = withoutQuery.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

/**
 * Resolves the original /api/<route> path across Express (server.ts) and
 * Vercel rewrites (/api/(.*) -> /api/index?__path=$1).
 */
export function resolveApiPathname(req: RoutableApiRequest): string {
  const query = req.query ?? {};
  const rewriteParam = query.__path;
  if (rewriteParam !== undefined) {
    const rawSubpath = Array.isArray(rewriteParam) ? rewriteParam.join('/') : rewriteParam;
    const cleaned = rawSubpath.replace(/^\/+/, '');
    if (cleaned) {
      return normalizeApiPath(`/api/${cleaned}`);
    }
  }

  // Raw URL fallback when query wasn't pre-parsed (e.g. plain IncomingMessage)
  if (typeof req.url === 'string' && req.url.includes('__path=')) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const sub = parsed.searchParams.get('__path');
      if (sub) {
        return normalizeApiPath(`/api/${sub.replace(/^\/+/, '')}`);
      }
    } catch {
      // Fall through to other headers/paths
    }
  }

  if (typeof req.originalUrl === 'string' && req.originalUrl.startsWith('/api')) {
    const candidate = normalizeApiPath(req.originalUrl);
    if (candidate !== '/api/index') {
      return candidate;
    }
  }

  const vercelOriginal =
    getFirstHeader(req.headers, 'x-vercel-original-url') ??
    getFirstHeader(req.headers, 'x-invoke-path') ??
    getFirstHeader(req.headers, 'x-matched-path');
  if (vercelOriginal && vercelOriginal.startsWith('/api')) {
    const candidate = normalizeApiPath(vercelOriginal);
    if (candidate !== '/api/index') {
      return candidate;
    }
  }

  if (typeof req.url === 'string' && req.url.startsWith('/api')) {
    return normalizeApiPath(req.url);
  }

  return normalizeApiPath(typeof req.url === 'string' ? req.url : '/');
}

function buildSanitizedQuery(req: RoutableApiRequest): Record<string, string | string[] | undefined> {
  const query: Record<string, string | string[] | undefined> = {};

  // Populate from req.url first if req.query was missing/empty
  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      parsed.searchParams.forEach((value, key) => {
        if (key === '__path') return;
        const existing = query[key];
        if (existing === undefined) {
          query[key] = value;
        } else if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          query[key] = [existing, value];
        }
      });
    } catch {
      // Ignore malformed query string
    }
  }

  if (req.query && typeof req.query === 'object') {
    for (const [key, value] of Object.entries(req.query)) {
      if (key === '__path') continue;
      query[key] = value;
    }
  }

  return query;
}

export async function dispatchApiRequest(
  req: RoutableApiRequest,
  res: RoutableApiResponse
): Promise<void> {
  const pathname = resolveApiPathname(req);
  const handler = Object.prototype.hasOwnProperty.call(API_ROUTES, pathname)
    ? API_ROUTES[pathname]
    : undefined;

  if (!handler) {
    res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
    return;
  }

  const sanitizedReq: ApiRequest = {
    method: req.method,
    query: buildSanitizedQuery(req),
    body: req.body,
    headers: req.headers ?? {},
  };

  try {
    await handler(sanitizedReq, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Unhandled ${pathname} error:`, message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
}
