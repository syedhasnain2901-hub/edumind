import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';
import { SERVER_CONFIG } from '../config.ts';

function getAdminApp() {
  return getApps().length
    ? getApp()
    : initializeApp({ projectId: SERVER_CONFIG.FIREBASE_PROJECT_ID });
}

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

function sendAuthError(
  res: Response,
  status: number,
  code: string,
  message: string,
  fix: string,
) {
  const errorId = `EDM-${code.slice(0, 6)}-${Date.now().toString(36).toUpperCase()}`;
  res.status(status).json({
    ok: false,
    error: {
      code,
      errorId,
      message,
      fix,
    },
  });
}

export async function verifyFirebaseToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    sendAuthError(
      res,
      401,
      'AUTH_REQUIRED',
      'You need to be signed in before calling this study service.',
      'Sign in with your Google or email account and try again.',
    );
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    sendAuthError(
      res,
      401,
      'AUTH_INVALID_TOKEN',
      'Your sign-in session looks incomplete or invalid.',
      'Refresh the page or sign out and sign back in.',
    );
    return;
  }

  try {
    const decoded = await getAuth(getAdminApp()).verifyIdToken(token);
    req.user = decoded;
    next();
  } catch {
    sendAuthError(
      res,
      401,
      'AUTH_EXPIRED',
      'Your sign-in session could not be verified or has expired.',
      'Sign in again and retry your request.',
    );
  }
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const email = req.user?.email?.toLowerCase();
  const emailVerified = req.user?.email_verified === true;
  const isAdminEmail = Boolean(
    email && SERVER_CONFIG.ADMIN_EMAILS.some((adm) => adm.toLowerCase() === email),
  );
  if (!emailVerified || !isAdminEmail) {
    sendAuthError(
      res,
      403,
      'ADMIN_ONLY',
      'This diagnostic view is reserved for the app administrator.',
      'Return to the student dashboard using the navigation bar.',
    );
    return;
  }
  next();
}
