import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { SERVER_CONFIG } from './server/config.ts';
import { aiRouter } from './server/routes/ai.ts';
import { materialsRouter } from './server/routes/materials.ts';
import { researchRouter } from './server/routes/research.ts';
import { questionBankRouter } from './server/routes/questionBank.ts';
import { rewardsRouter } from './server/routes/rewards.ts';
import { debugRouter } from './server/routes/debug.ts';

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/materials', materialsRouter);
  app.use('/api/research', researchRouter);
  app.use('/api/level', questionBankRouter);
  app.use('/api/rewards', rewardsRouter);
  app.use('/api/debug', debugRouter);
  app.use('/api', aiRouter);

  // Handle oversized or malformed request bodies cleanly (after route-level parsers too)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err) {
      const status = Number((err as { status?: number }).status || 400);
      if (status === 413) {
        const isMaterialUpload = req.path.startsWith('/api/materials');
        res.status(413).json({
          ok: false,
          error: {
            code: isMaterialUpload ? 'E-UPLOAD-002' : 'PAYLOAD_TOO_LARGE',
            errorId: `EDM-413-${Date.now().toString(36).toUpperCase()}`,
            message: isMaterialUpload
              ? 'Split the file into smaller parts and upload each.'
              : 'The request payload exceeds the 1 MB server limit.',
            fix: isMaterialUpload
              ? 'Keep each file under 20 MB and 100 pages.'
              : 'Reduce the text size or split your request into smaller parts.',
          },
        });
        return;
      }
      if (status === 400) {
        res.status(400).json({
          ok: false,
          error: {
            code: 'INVALID_JSON',
            errorId: `EDM-400-${Date.now().toString(36).toUpperCase()}`,
            message: 'The request body was not valid JSON.',
            fix: 'Refresh the page and try your action again.',
          },
        });
        return;
      }
    }
    next(err);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(SERVER_CONFIG.PORT, '0.0.0.0', () => {
    console.log(`EduMind AI server listening on http://0.0.0.0:${SERVER_CONFIG.PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
