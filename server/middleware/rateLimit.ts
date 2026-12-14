import type { NextFunction, Response } from 'express';
import { SERVER_CONFIG } from '../config.ts';
import type { AuthenticatedRequest } from './auth.ts';

const requestLogByUser = new Map<string, number[]>();

export function aiRateLimiter(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const uid = req.user?.uid || req.ip || 'anonymous';
  const now = Date.now();
  const windowStart = now - SERVER_CONFIG.RATE_LIMIT_WINDOW_MS;

  const recent = (requestLogByUser.get(uid) || []).filter((ts) => ts > windowStart);

  if (recent.length >= SERVER_CONFIG.RATE_LIMIT_MAX) {
    const errorId = `EDM-RATE-${Date.now().toString(36).toUpperCase()}`;
    res.status(429).json({
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        errorId,
        message: 'You have reached the limit of 30 AI requests per minute.',
        fix: 'Wait about 60 seconds before sending another request.',
      },
    });
    return;
  }

  recent.push(now);
  requestLogByUser.set(uid, recent);

  // Periodically prune stale map entries to avoid unbounded memory growth.
  if (requestLogByUser.size > 5000) {
    for (const [key, timestamps] of requestLogByUser.entries()) {
      const valid = timestamps.filter((ts) => ts > windowStart);
      if (valid.length === 0) {
        requestLogByUser.delete(key);
      } else {
        requestLogByUser.set(key, valid);
      }
    }
  }

  next();
}
