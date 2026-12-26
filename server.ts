import 'dotenv/config';
import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import healthHandler from './api/health.js';
import analyzeHandler from './api/analyze.js';
import matchReasonHandler from './api/match-reason.js';
import type { ApiRequest, ApiResponse } from './api/_types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({ limit: '16kb' }));

// Mount Vercel-style /api handlers through a thin Express adapter
app.all('/api/health', (req, res) => {
  healthHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
});

app.all('/api/analyze', async (req, res) => {
  try {
    await analyzeHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/analyze error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

app.all('/api/match-reason', async (req, res) => {
  try {
    await matchReasonHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/match-reason error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

// Return JSON 404 for unknown /api routes
app.all(/^\/api\/.*/, (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const indexHtmlPath = path.resolve(__dirname, 'index.html');
        const template = fs.readFileSync(indexHtmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (error) {
        vite.ssrFixStacktrace(error as Error);
        next(error);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RescueNet AI server listening on port ${PORT}`);
  });
}

void startServer();
