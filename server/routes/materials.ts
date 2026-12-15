import express, { Router, type Response } from 'express';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError, embedTexts } from '../gemini.ts';
import { verifyFirebaseToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import { aiRateLimiter } from '../middleware/rateLimit.ts';
import {
  inspectDocumentBuffer,
  processDocumentPageRange,
} from '../services/materialProcessor.ts';

export const materialsRouter = Router();

const rawFileParser = express.raw({
  type: [
    'application/octet-stream',
    'application/pdf',
    'multipart/form-data',
  ],
  limit: '21mb',
});

function handleMaterialRouteError(res: Response, err: unknown) {
  if (err instanceof AiServiceError) {
    res.status(err.status).json({
      ok: false,
      error: {
        code: err.code,
        errorId: err.errorId,
        message: err.message,
        fix: err.fix,
      },
    });
    return;
  }
  const errorId = `EDM-MAT-${Date.now().toString(36).toUpperCase()}`;
  res.status(500).json({
    ok: false,
    error: {
      code: 'E-UPLOAD-006',
      errorId,
      message: 'Press Try again; it continues from the last finished page.',
      fix: 'Click Try again to resume from your last finished page.',
    },
  });
}

function parseHeaderFileName(req: AuthenticatedRequest): string {
  const raw = String(req.headers['x-file-name'] || req.query.fileName || '').trim();
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).slice(0, 180);
  } catch {
    return raw.slice(0, 180);
  }
}

function extractBinaryPayload(req: AuthenticatedRequest): { buffer: Buffer; fileName?: string } {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const contentType = String(req.headers['content-type'] || '').toLowerCase();

  if (contentType.includes('multipart/form-data') && body.length > 0) {
    const boundaryMatch = req.headers['content-type']?.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    const boundary = boundaryMatch ? (boundaryMatch[1] || boundaryMatch[2])?.trim() : null;
    if (boundary) {
      const boundaryBuf = Buffer.from(`--${boundary}`);
      const headerEndCrlf = Buffer.from('\r\n\r\n');
      const headerEndLf = Buffer.from('\n\n');

      const startIdx = body.indexOf(boundaryBuf);
      if (startIdx !== -1) {
        let contentStart = -1;
        let headersEnd = body.indexOf(headerEndCrlf, startIdx);
        let headerLength = 4;
        if (headersEnd !== -1) {
          contentStart = headersEnd + headerLength;
        } else {
          headersEnd = body.indexOf(headerEndLf, startIdx);
          headerLength = 2;
          if (headersEnd !== -1) {
            contentStart = headersEnd + headerLength;
          }
        }

        if (contentStart !== -1) {
          const partHeaderStr = body.subarray(startIdx, headersEnd).toString('utf-8');
          const fileNameMatch = partHeaderStr.match(/filename=(?:"([^"]+)"|([^\s;]+))/i);
          const extractedFileName = fileNameMatch ? (fileNameMatch[1] || fileNameMatch[2])?.replace(/"/g, '') : undefined;

          const nextBoundaryIdx = body.indexOf(boundaryBuf, contentStart);
          let contentEnd = nextBoundaryIdx !== -1 ? nextBoundaryIdx : body.length;
          if (contentEnd >= contentStart + 2 && body[contentEnd - 2] === 13 && body[contentEnd - 1] === 10) {
            contentEnd -= 2;
          } else if (contentEnd >= contentStart + 1 && body[contentEnd - 1] === 10) {
            contentEnd -= 1;
          }

          return {
            buffer: body.subarray(contentStart, contentEnd),
            fileName: extractedFileName,
          };
        }
      }
    }
  }

  return { buffer: body };
}

// Step 1 pre-AI validation: type, size <= 20 MB, encryption check, page count <= 100, SHA-256 hash
materialsRouter.post(
  '/inspect',
  verifyFirebaseToken,
  rawFileParser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { buffer, fileName: multipartFileName } = extractBinaryPayload(req);
      const fileName = parseHeaderFileName(req) || multipartFileName || 'document.pdf';
      const data = await inspectDocumentBuffer(buffer, fileName);
      res.json({ ok: true, data });
    } catch (err) {
      handleMaterialRouteError(res, err);
    }
  },
);

// Step 2 & 3 resumable page-range reader + vision OCR fallback + heading-aware chunking + gemini-embedding-2
materialsRouter.post(
  '/process-range',
  verifyFirebaseToken,
  aiRateLimiter,
  rawFileParser,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { buffer, fileName: multipartFileName } = extractBinaryPayload(req);
      const fileName = parseHeaderFileName(req) || multipartFileName || 'document.pdf';
      const startPage = Number(req.headers['x-start-page'] || req.query.startPage || 1);
      const endPage = Number(req.headers['x-end-page'] || req.query.endPage || startPage);
      const alreadySliced =
        String(req.headers['x-already-sliced'] || req.query.alreadySliced || '') === 'true';

      if (
        !Number.isInteger(startPage) ||
        !Number.isInteger(endPage) ||
        startPage < 1 ||
        endPage < startPage ||
        endPage > SERVER_CONFIG.MAX_PAGES ||
        endPage - startPage + 1 > 15
      ) {
        throw new AiServiceError(
          'VALIDATION_ERROR',
          400,
          'Invalid page range requested.',
          'Process between 1 and 15 pages per batch within pages 1 to 100.',
        );
      }

      if (buffer.length === 0) {
        throw new AiServiceError(
          'E-UPLOAD-004',
          400,
          'Upload a clearer scan or a text version.',
          'No file bytes were received for this page range.',
        );
      }
      if (buffer.length > SERVER_CONFIG.MAX_FILE_BYTES) {
        throw new AiServiceError(
          'E-UPLOAD-002',
          400,
          'Split the file into smaller parts and upload each.',
          'Maximum file size is 20 MB.',
        );
      }

      const data = await processDocumentPageRange(
        buffer,
        fileName,
        startPage,
        endPage,
        alreadySliced,
      );

      res.json({
        ok: true,
        model: SERVER_CONFIG.MODEL_NAME,
        embeddingModel: SERVER_CONFIG.EMBEDDING_MODEL,
        data,
      });
    } catch (err) {
      handleMaterialRouteError(res, err);
    }
  },
);

// Query embedding endpoint for Shared Retrieval Service (topK cosine similarity)
materialsRouter.post(
  '/embed-query',
  verifyFirebaseToken,
  aiRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body || {}) as { query?: unknown };
      const queryText = typeof body.query === 'string' ? body.query.trim() : '';
      if (queryText.length < 1 || queryText.length > 2000) {
        res.status(400).json({
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            errorId: `EDM-VAL-${Date.now().toString(36).toUpperCase()}`,
            message: 'Enter a search question between 1 and 2000 characters.',
            fix: 'Shorten your question and try again.',
          },
        });
        return;
      }

      const [embedding] = await embedTexts([queryText], 'RETRIEVAL_QUERY');
      res.json({
        ok: true,
        embeddingModel: SERVER_CONFIG.EMBEDDING_MODEL,
        embedding: embedding || [],
      });
    } catch (err) {
      handleMaterialRouteError(res, err);
    }
  },
);
