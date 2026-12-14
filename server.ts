import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { SERVER_CONFIG } from './server/config.ts';
import { createExpressApp } from './server/app.ts';

async function startServer() {
  const app = createExpressApp();
  const isProd = process.env.NODE_ENV === 'production';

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
