import 'dotenv/config';
import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { dispatchApiRequest, type RoutableApiRequest, type RoutableApiResponse } from './server/router.ts';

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

// Mount all /api handlers through the exact same router used by Vercel (api/index.ts)
app.all(/^\/api(?:\/.*)?$/, async (req, res) => {
  await dispatchApiRequest(
    req as unknown as RoutableApiRequest,
    res as unknown as RoutableApiResponse
  );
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
    app.get(/^\/(?!api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RescueNet AI server listening on port ${PORT}`);
  });
}

void startServer();
