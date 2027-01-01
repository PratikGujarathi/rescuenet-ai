import type { IncomingMessage } from 'http';
import { dispatchApiRequest, type RoutableApiRequest, type RoutableApiResponse } from '../server/router.ts';

const MAX_BODY_BYTES = 32 * 1024; // 32 KB limit matching server.ts

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
};

type VercelLikeRequest = IncomingMessage & {
  method?: string;
  url?: string;
  originalUrl?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
};

type VercelLikeResponse = RoutableApiResponse & {
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
  statusCode?: number;
};

function wrapResponse(res: VercelLikeResponse): RoutableApiResponse {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res;
  }
  const wrapper: RoutableApiResponse = {
    get headersSent() {
      return res.headersSent;
    },
    setHeader(name: string, value: string) {
      res.setHeader(name, value);
    },
    status(code: number) {
      res.statusCode = code;
      return wrapper;
    },
    json(payload: unknown) {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(payload));
    },
  };
  return wrapper;
}

async function readJsonBodyWithLimit(req: VercelLikeRequest): Promise<{
  ok: true;
  body: unknown;
} | {
  ok: false;
  status: number;
  error: string;
  code: string;
}> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        return { ok: false, status: 413, error: 'Request body too large', code: 'BODY_TOO_LARGE' };
      }
      if (!req.body.trim()) {
        return { ok: true, body: {} };
      }
      try {
        return { ok: true, body: JSON.parse(req.body) };
      } catch {
        return { ok: false, status: 400, error: 'Invalid JSON request body', code: 'BAD_JSON' };
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > MAX_BODY_BYTES) {
        return { ok: false, status: 413, error: 'Request body too large', code: 'BODY_TOO_LARGE' };
      }
      const text = req.body.toString('utf8');
      if (!text.trim()) {
        return { ok: true, body: {} };
      }
      try {
        return { ok: true, body: JSON.parse(text) };
      } catch {
        return { ok: false, status: 400, error: 'Invalid JSON request body', code: 'BAD_JSON' };
      }
    }
    return { ok: true, body: req.body };
  }

  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true, body: undefined };
  }

  // Fallback stream reader when running without pre-parsed body
  if (typeof req.on !== 'function') {
    return { ok: true, body: {} };
  }

  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        resolve({
          ok: false,
          status: 413,
          error: 'Request body too large',
          code: 'BODY_TOO_LARGE',
        });
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (totalBytes === 0) {
        resolve({ ok: true, body: {} });
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: true, body: text.trim() ? JSON.parse(text) : {} });
      } catch {
        resolve({
          ok: false,
          status: 400,
          error: 'Invalid JSON request body',
          code: 'BAD_JSON',
        });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        status: 400,
        error: 'Unable to read request body',
        code: 'BAD_BODY',
      });
    });
  });
}

export default async function handler(
  req: VercelLikeRequest,
  rawRes: VercelLikeResponse
): Promise<void> {
  const res = wrapResponse(rawRes);
  const parsedBody = await readJsonBodyWithLimit(req);

  if (!parsedBody.ok) {
    res.status(parsedBody.status).json({
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const routableReq: RoutableApiRequest = {
    method: req.method,
    url: req.url,
    originalUrl: req.originalUrl,
    query: req.query ?? {},
    body: parsedBody.body,
    headers: req.headers ?? {},
  };

  await dispatchApiRequest(routableReq, res);
}
