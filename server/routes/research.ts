import { Router, type Response } from 'express';
import { AiServiceError, extractReadableSourceLabel } from '../gemini.ts';
import { requireAdmin, verifyFirebaseToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  discoverBoardsWithGrounding,
  enqueueSyllabusRequest,
  ensureSyllabusRecord,
  getAllBoards,
  getAllSyllabusRecords,
  getOrGenerateUniversalSyllabus,
  getResearchQueue,
  processNextQueueItem,
  researchBatchSyllabi,
  researchBoardSyllabus,
} from '../services/boardResearchService.ts';

export const researchRouter = Router();

function handleResearchError(res: Response, err: unknown) {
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
  const errorId = `EDM-SYL-${Date.now().toString(36).toUpperCase()}`;
  res.status(500).json({
    ok: false,
    error: {
      code: 'UNKNOWN_ERROR',
      errorId,
      message: err instanceof Error ? err.message : 'Curriculum research encountered an unexpected issue.',
      fix: 'Retry research or check official board textbook portals.',
    },
  });
}

// 1. Get Pakistani education board registry
researchRouter.get('/boards', (_req, res) => {
  const boards = getAllBoards();
  res.json({
    ok: true,
    boards,
    count: boards.length,
    timestamp: new Date().toISOString(),
  });
});

// 1b. Admin-only: Live grounded board discovery (M13 BOARD_REGISTRY)
researchRouter.post(
  '/boards/discover',
  verifyFirebaseToken,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const hint = typeof req.body?.hint === 'string' ? req.body.hint.trim() : undefined;
      const discovered = await discoverBoardsWithGrounding(hint);
      res.json({
        ok: true,
        ...discovered,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      handleResearchError(res, err);
    }
  },
);

// 2. Query syllabus record by board, class, and subject (resolves via live Search Grounding if not yet cached)
researchRouter.get('/syllabus', async (req, res) => {
  try {
    const board = String(req.query.board ?? '').trim();
    const rawClass = req.query.class ?? req.query.grade;
    const grade = Number(rawClass);
    const subject = String(req.query.subject ?? '').trim();
    const group = String(req.query.group ?? 'Science').trim() || 'Science';

    if (!board || !grade || !subject) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          errorId: `EDM-VAL-${Date.now().toString(36).toUpperCase()}`,
          message: 'board, class/grade, and subject query parameters are required.',
          fix: 'Specify board, class, and subject in the request query.',
        },
      });
      return;
    }

    let record = await ensureSyllabusRecord(board, grade, subject, group);
    if (!record || record.status === 'not_found' || record.chapters.length === 0) {
      record = getOrGenerateUniversalSyllabus(board, grade, subject, group);
    }

    res.json({
      ok: true,
      syllabus: record,
      locked: false,
      disclaimer: `Syllabus source: ${extractReadableSourceLabel(record.sources[0] || { title: 'Official Board Curriculum' })}, checked on ${new Date(record.retrievedAt).toLocaleDateString()}. AI-generated practice, verified curriculum.`,
    });
  } catch (err) {
    handleResearchError(res, err);
  }
});

// 3. Get all syllabus records in catalog (admin / diagnostic overview)
researchRouter.get('/catalog', (req, res) => {
  const boardFilter = typeof req.query.board === 'string' ? req.query.board.trim() : '';
  const gradeFilter = req.query.grade || req.query.class ? Number(req.query.grade ?? req.query.class) : 0;
  let catalog = getAllSyllabusRecords();
  if (boardFilter) {
    catalog = catalog.filter((c) => c.board === boardFilter || c.boardCode === boardFilter);
  }
  if (gradeFilter >= 6 && gradeFilter <= 12) {
    catalog = catalog.filter((c) => c.class === gradeFilter);
  }
  res.json({
    ok: true,
    catalog,
    count: catalog.length,
    timestamp: new Date().toISOString(),
  });
});

// 4. Get current research queue
researchRouter.get('/queue', (_req, res) => {
  const queue = getResearchQueue();
  res.json({
    ok: true,
    queue,
    count: queue.length,
    timestamp: new Date().toISOString(),
  });
});

// 5. Add to research queue (students or admin can enqueue missing subjects)
researchRouter.post(
  '/queue',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    const { board, class: rawClass, grade: rawGrade, group, subject } = req.body || {};
    const grade = Number(rawClass ?? rawGrade);
    const cleanBoard = String(board ?? '').trim();
    const cleanSubject = String(subject ?? '').trim();

    if (!cleanBoard || !grade || !cleanSubject) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          errorId: `EDM-VAL-${Date.now().toString(36).toUpperCase()}`,
          message: 'board, class, and subject are required to add to queue.',
          fix: 'Provide valid board, class, and subject fields.',
        },
      });
      return;
    }

    const item = enqueueSyllabusRequest(
      cleanBoard,
      grade,
      String(group ?? 'Science'),
      cleanSubject,
      req.user?.uid,
    );

    res.json({
      ok: true,
      item,
      message: 'Syllabus is being prepared',
    });
  },
);

// 6. Admin-only: Trigger live board research with search grounding
researchRouter.post(
  '/run',
  verifyFirebaseToken,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { board, class: rawClass, grade: rawGrade, group, subject, force } = req.body || {};
      const grade = Number(rawClass ?? rawGrade);
      const cleanBoard = String(board ?? '').trim();
      const cleanSubject = String(subject ?? '').trim();

      if (!cleanBoard || !grade || !cleanSubject) {
        res.status(400).json({
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            errorId: `EDM-VAL-${Date.now().toString(36).toUpperCase()}`,
            message: 'board, class, and subject are required to run curriculum research.',
            fix: 'Provide valid board, class, and subject fields.',
          },
        });
        return;
      }

      const record = await researchBoardSyllabus(
        cleanBoard,
        grade,
        String(group ?? 'Science'),
        cleanSubject,
        Boolean(force),
      );

      res.json({
        ok: true,
        syllabus: record,
        disclaimer: `Syllabus source: ${extractReadableSourceLabel(record.sources[0])}, checked on ${new Date(record.retrievedAt).toLocaleDateString()}. AI-generated practice, not approved by any board.`,
      });
    } catch (err) {
      handleResearchError(res, err);
    }
  },
);

// 7. Admin-only: Process next queue item
researchRouter.post(
  '/process-queue',
  verifyFirebaseToken,
  requireAdmin,
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const processed = await processNextQueueItem();
      res.json({
        ok: true,
        processed,
        queue: getResearchQueue(),
      });
    } catch (err) {
      handleResearchError(res, err);
    }
  },
);

// 8. Admin-only: Batch research all or selected boards/classes/subjects (with live Search Grounding + catalog fallback)
researchRouter.post(
  '/batch',
  verifyFirebaseToken,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { boards, grades, subjects, useLiveGrounding, force } = req.body || {};
      const result = await researchBatchSyllabi({
        boards: Array.isArray(boards) ? boards.map(String) : undefined,
        grades: Array.isArray(grades) ? grades.map(Number) : undefined,
        subjects: Array.isArray(subjects) ? subjects.map(String) : undefined,
        useLiveGrounding: Boolean(useLiveGrounding),
        force: Boolean(force),
      });

      res.json({
        ok: true,
        count: result.records.length,
        liveGroundedCount: result.liveGroundedCount,
        catalogBackedCount: result.catalogBackedCount,
        records: result.records,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      handleResearchError(res, err);
    }
  },
);
