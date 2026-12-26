import type { ApiRequest, ApiResponse } from './_types.js';

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  res.status(200).json({
    ok: true,
    service: 'rescuenet-ai',
    timestamp: new Date().toISOString(),
  });
}
