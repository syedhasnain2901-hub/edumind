import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { aiRouter } from './routes/ai.ts';
import { materialsRouter } from './routes/materials.ts';
import { researchRouter } from './routes/research.ts';
import { questionBankRouter } from './routes/questionBank.ts';
import { rewardsRouter } from './routes/rewards.ts';
import { debugRouter } from './routes/debug.ts';

export function createExpressApp(): Express {
  const app = express();

  app.disable('x-powered-by');

  // Universal CORS support so frontend deployed on Netlify / Vercel / custom domains can call API seamlessly
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Combined API router
  const apiRouter = express.Router();
  apiRouter.use('/materials', materialsRouter);
  apiRouter.use('/research', researchRouter);
  apiRouter.use('/level', questionBankRouter);
  apiRouter.use('/rewards', rewardsRouter);
  apiRouter.use('/debug', debugRouter);
  apiRouter.use('/', aiRouter);

  // Mount at /api, /.netlify/functions/api, and root
  app.use('/api', apiRouter);
  app.use('/.netlify/functions/api', apiRouter);

  // Health check endpoint for deployment monitoring (Render, Railway, Netlify, Cloud Run)
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'EduMind AI API',
      status: 'operational',
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'EduMind AI API',
      status: 'operational',
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  // Handle oversized or malformed request bodies cleanly
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err) {
      const status = Number((err as { status?: number }).status || 400);
      if (status === 413) {
        const isMaterialUpload = req.path.startsWith('/api/materials') || req.path.startsWith('/materials');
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

  return app;
}
