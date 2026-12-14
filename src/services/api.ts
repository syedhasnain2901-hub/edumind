import {
  buildAppError,
  resolveCanonicalErrorCode,
  type AppErrorInfo,
  type ErrorCode,
} from '../config/errors';
import { auth } from '../lib/firebase';

export class ApiClientError extends Error {
  public readonly info: AppErrorInfo;

  constructor(info: AppErrorInfo) {
    super(info.message);
    this.info = info;
  }
}

interface ServerErrorShape {
  ok?: boolean;
  error?: {
    code?: string;
    errorId?: string;
    message?: string;
    fix?: string;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapStatusToErrorCode(status: number, serverCode?: string): ErrorCode {
  if (serverCode) {
    return resolveCanonicalErrorCode(serverCode);
  }
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'E-DB-001';
  if (status === 429) return 'E-AI-001';
  if (status === 413) return 'E-AI-004';
  if (status === 503) return 'E-SERVER-001';
  if (status === 502) return 'E-AI-002';
  if (status === 504) return 'AI_TIMEOUT';
  return 'UNKNOWN_ERROR';
}

const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  language: 'en' | 'ur' = 'en',
): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiClientError(buildAppError('E-NET-001', language));
  }

  const targetUrl =
    path.startsWith('http://') || path.startsWith('https://')
      ? path
      : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof ArrayBuffer) && !(options.body instanceof Uint8Array)) {
    headers.set('Content-Type', 'application/json');
  }

  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  const maxNetworkAttempts = 3; // initial + 2 automatic retries on transient connection failure
  let rateLimitRetried = false;

  for (let attempt = 1; attempt <= maxNetworkAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetch(targetUrl, {
        ...options,
        headers,
      });
    } catch (err) {
      if (options.signal?.aborted) {
        throw err;
      }
      if (attempt < maxNetworkAttempts && (typeof navigator === 'undefined' || navigator.onLine)) {
        await sleep(900 * attempt);
        continue;
      }
      throw new ApiClientError(buildAppError('E-NET-001', language));
    }

    // Automatic single retry for HTTP 429 rate limits (bounded backoff so UI stays responsive)
    if (response.status === 429 && !rateLimitRetried) {
      rateLimitRetried = true;
      const retryAfterSec = Number(response.headers.get('retry-after') || '0');
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(4000, Math.max(1000, retryAfterSec * 1000))
        : 2000;
      await sleep(waitMs);
      attempt -= 1;
      continue;
    }

    const text = await response.text();
    const isHtml = text.trim().startsWith('<') || text.includes('<!DOCTYPE') || text.includes('<html');
    let parsed: (ServerErrorShape & T) | null = null;
    if (!isHtml) {
      try {
        parsed = text ? (JSON.parse(text) as ServerErrorShape & T) : null;
      } catch {
        parsed = null;
      }
    }

    if (isHtml || !response.ok || (parsed && parsed.ok === false)) {
      if (isHtml) {
        throw new ApiClientError(
          buildAppError(
            'E-SERVER-001',
            language,
            'The backend API server could not be reached. Ensure the server is running and GEMINI_API_KEY is configured.',
            typeof window !== 'undefined' ? window.location.pathname : '/',
          ),
        );
      }
      const code = mapStatusToErrorCode(response.status, parsed?.error?.code);
      const info = buildAppError(
        code,
        language,
        parsed?.error?.message,
        typeof window !== 'undefined' ? window.location.pathname : '/',
        parsed?.error?.errorId,
      );
      throw new ApiClientError(info);
    }

    if (!parsed) {
      throw new ApiClientError(buildAppError('E-AI-003', language));
    }

    return parsed;
  }

  throw new ApiClientError(buildAppError('E-NET-001', language));
}
