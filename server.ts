import 'dotenv/config';
import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import healthHandler from './api/health.ts';
import analyzeHandler from './api/analyze.ts';
import matchReasonHandler from './api/match-reason.ts';
import alertsHandler from './api/alerts.ts';
import alertsExplainHandler from './api/alerts-explain.ts';
import routeHandler from './api/route.ts';
import shortageAdviceHandler from './api/shortage-advice.ts';
import forecastBriefingHandler from './api/forecast-briefing.ts';
import impactSummaryHandler from './api/impact-summary.ts';
import simulateHandler from './api/simulate.ts';
import twinMapHandler from './api/twin-map.ts';
import twinAnalyzeHandler from './api/twin-analyze.ts';
import copilotHandler from './api/copilot.ts';
import chatHandler from './api/chat.ts';
import type { ApiRequest, ApiResponse } from './api/_types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({ limit: '32kb' }));

// Always return JSON (with a code) for JSON body-parser errors on /api/*
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!err || !req.originalUrl.startsWith('/api/')) {
    next(err);
    return;
  }
  const errObj = err as { type?: string; status?: number };
  if (errObj.type === 'entity.too.large' || errObj.status === 413) {
    res.status(413).json({ error: 'Request body too large', code: 'BODY_TOO_LARGE' });
    return;
  }
  if (errObj.type === 'entity.parse.failed' || errObj.status === 400) {
    res.status(400).json({ error: 'Invalid JSON request body', code: 'BAD_JSON' });
    return;
  }
  next(err);
});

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

app.all('/api/alerts', async (req, res) => {
  try {
    await alertsHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/alerts error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

app.all('/api/alerts-explain', async (req, res) => {
  try {
    await alertsExplainHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/alerts-explain error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/route', async (req, res) => {
  try {
    await routeHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/route error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/shortage-advice', async (req, res) => {
  try {
    await shortageAdviceHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/shortage-advice error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/forecast-briefing', async (req, res) => {
  try {
    await forecastBriefingHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/forecast-briefing error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/impact-summary', async (req, res) => {
  try {
    await impactSummaryHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/impact-summary error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/simulate', async (req, res) => {
  try {
    await simulateHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/simulate error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/twin-map', async (req, res) => {
  try {
    await twinMapHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/twin-map error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/twin-analyze', async (req, res) => {
  try {
    await twinAnalyzeHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/twin-analyze error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/copilot', async (req, res) => {
  try {
    await copilotHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/copilot error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  }
});

app.all('/api/chat', async (req, res) => {
  try {
    await chatHandler(req as unknown as ApiRequest, res as unknown as ApiResponse);
  } catch (error) {
    console.error('Unhandled /api/chat error:', error instanceof Error ? error.message : String(error));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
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
