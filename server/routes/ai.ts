import { Router, type Response } from 'express';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError, callGeminiJson, embedTexts } from '../gemini.ts';
import { requireAdmin, verifyFirebaseToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import { aiRateLimiter } from '../middleware/rateLimit.ts';
import { wrapUserData, type AiTaskName } from '../prompts/index.ts';
import {
  buildInsightCoachPayload,
  type InsightCoachOutput,
  type InsightWeakTopicMetric,
} from '../prompts/insights.ts';
import { callModule } from '../prompts/json.ts';
import type { NotesChunkPayload } from '../prompts/notesPrompts.ts';
import {
  buildPlannerTipPayload,
  type PlannerSessionSummary,
  type PlannerTipOutput,
} from '../prompts/planner.ts';
import {
  generateNotesFromChunks,
  runNotesMapPass,
  runNotesReducePass,
  type NotesDetail,
  type NotesLanguage,
  type RawNotesPayload,
  type ValidChunkMeta,
} from '../services/notesGenerator.ts';
import { explainConceptInUrdu } from '../services/urduService.ts';
import { generateQuizFromChunks, gradeShortAnswerWithDecisions, type QuizChunkInput } from '../services/quizGenerator.ts';
import { askVoltyStudyAssistant, askVoltyJourneyHelper, transcribeAudio } from '../services/voltyService.ts';

export const aiRouter = Router();

function handleRouteError(res: Response, err: unknown) {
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
  const errorId = `EDM-SRV-${Date.now().toString(36).toUpperCase()}`;
  res.status(500).json({
    ok: false,
    error: {
      code: 'SERVER_ERROR',
      errorId,
      message: 'Something went wrong on the server while handling your request.',
      fix: 'Please click Try again in a moment.',
    },
  });
}

function sendValidationError(res: Response, message: string, fix: string) {
  const errorId = `EDM-VAL-${Date.now().toString(36).toUpperCase()}`;
  res.status(400).json({
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      errorId,
      message,
      fix,
    },
  });
}

// Public health check (never exposes API keys or secrets)
aiRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'edumind-ai-server',
    model: SERVER_CONFIG.MODEL_NAME,
    embeddingModel: SERVER_CONFIG.EMBEDDING_MODEL,
    hasApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    timestamp: new Date().toISOString(),
  });
});

// Admin-only diagnostic status endpoint
aiRouter.get(
  '/debug/status',
  verifyFirebaseToken,
  requireAdmin,
  (req: AuthenticatedRequest, res) => {
    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      embeddingModel: SERVER_CONFIG.EMBEDDING_MODEL,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      rateLimitMaxPerMinute: SERVER_CONFIG.RATE_LIMIT_MAX,
      timeoutMs: SERVER_CONFIG.AI_TIMEOUT_MS,
      maxRequestBytes: SERVER_CONFIG.MAX_REQUEST_BYTES,
      firebaseProjectId: SERVER_CONFIG.FIREBASE_PROJECT_ID,
      firestoreDatabaseId: SERVER_CONFIG.FIRESTORE_DATABASE_ID,
      adminVerified: true,
      uid: req.user?.uid,
      timestamp: new Date().toISOString(),
    });
  },
);

async function handleAiEndpoint(
  task: AiTaskName,
  req: AuthenticatedRequest,
  res: Response,
  validate: (body: Record<string, unknown>) => string | null,
) {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const validationProblem = validate(body);
    if (validationProblem) {
      sendValidationError(res, validationProblem, 'Check your input fields and try again.');
      return;
    }
    const wrapped = wrapUserData(task, body);
    const data = await callGeminiJson<Record<string, unknown>>(task, wrapped);
    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
}

function parseDetail(val: unknown): NotesDetail {
  return val === 'detailed' ? 'detailed' : 'short';
}

function parseLanguage(val: unknown): NotesLanguage {
  if (val === 'ur' || val === 'both') return val;
  return 'en';
}

function sanitizeChunkInputs(raw: unknown): NotesChunkPayload[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      chunkId: typeof item.chunkId === 'string' ? item.chunkId.trim().slice(0, 128) : '',
      page: typeof item.page === 'number' && Number.isFinite(item.page) ? Math.max(1, Math.min(100, Math.round(item.page))) : 1,
      heading: typeof item.heading === 'string' ? item.heading.slice(0, 200) : '',
      text: typeof item.text === 'string' ? item.text.slice(0, 6000) : '',
    }))
    .filter((c) => c.chunkId.length > 0 && c.text.trim().length > 0);
}

// Notes Maker Map Pass (1 page group)
aiRouter.post('/ai/notes/map', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const chunks = sanitizeChunkInputs(body.chunks).slice(0, 25);
    if (chunks.length === 0) {
      sendValidationError(
        res,
        'At least one readable study chunk is required for notes map generation.',
        'Select a processed study material and try again.',
      );
      return;
    }
    const materialTitle = typeof body.materialTitle === 'string' ? body.materialTitle.slice(0, 160) : 'Study Material';
    const detail = parseDetail(body.detail);
    const groupIndex = typeof body.groupIndex === 'number' ? Math.max(1, Math.round(body.groupIndex)) : 1;
    const totalGroups = typeof body.totalGroups === 'number' ? Math.max(groupIndex, Math.round(body.totalGroups)) : 1;

    const data = await runNotesMapPass({
      chunks,
      materialTitle,
      detail,
      groupIndex,
      totalGroups,
    });

    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Notes Maker Reduce / Merge Pass (+ optional shared Urdu service translation)
aiRouter.post('/ai/notes/merge', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const mapOutputs = Array.isArray(body.mapOutputs) ? (body.mapOutputs as RawNotesPayload[]).slice(0, 40) : [];
    const validChunks: ValidChunkMeta[] = Array.isArray(body.validChunks)
      ? body.validChunks
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c) => ({
            chunkId: typeof c.chunkId === 'string' ? c.chunkId.trim() : '',
            page: typeof c.page === 'number' ? Math.max(1, Math.min(100, Math.round(c.page))) : 1,
          }))
          .filter((c) => c.chunkId.length > 0)
      : [];

    if (validChunks.length === 0) {
      sendValidationError(
        res,
        'Valid source chunk metadata is required to ground notes.',
        'Select a ready study material and try again.',
      );
      return;
    }

    const materialTitle = typeof body.materialTitle === 'string' ? body.materialTitle.slice(0, 160) : 'Study Material';
    const detail = parseDetail(body.detail);
    const language = parseLanguage(body.language);

    const data = await runNotesReducePass({
      mapOutputs,
      validChunks,
      materialTitle,
      detail,
      language,
    });

    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Full Notes Maker Map-Reduce endpoint
aiRouter.post('/ai/notes', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const chunks = sanitizeChunkInputs(body.chunks).slice(0, 400);
    if (chunks.length === 0) {
      sendValidationError(
        res,
        'Study material chunks are required to generate notes.',
        'Select a processed study material and try again.',
      );
      return;
    }
    const materialTitle = typeof body.materialTitle === 'string' ? body.materialTitle.slice(0, 160) : 'Study Material';
    const detail = parseDetail(body.detail);
    const language = parseLanguage(body.language);

    const data = await generateNotesFromChunks({
      chunks,
      materialTitle,
      detail,
      language,
    });

    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/quiz/generate', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawChunks = Array.isArray(body.chunks) ? body.chunks : [];
    const chunks: QuizChunkInput[] = rawChunks
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c) => ({
        chunkId: typeof c.chunkId === 'string' ? c.chunkId.trim() : '',
        page: typeof c.page === 'number' ? Math.max(1, Math.round(c.page)) : 1,
        heading: typeof c.heading === 'string' ? c.heading.slice(0, 200) : '',
        text: typeof c.text === 'string' ? c.text.slice(0, 6000) : '',
      }))
      .filter((c) => c.chunkId.length > 0 && c.text.trim().length > 0);

    if (chunks.length === 0) {
      sendValidationError(res, 'Study material chunks are required to generate a quiz.', 'Select a ready study material and try again.');
      return;
    }

    const materialTitle = typeof body.materialTitle === 'string' ? body.materialTitle.slice(0, 160) : 'Study Material';
    const count = typeof body.count === 'number' ? Math.max(3, Math.min(20, Math.round(body.count))) : 10;
    const difficulty = body.difficulty === 'easy' || body.difficulty === 'hard' ? body.difficulty : 'medium';
    const questionType = body.questionType === 'short' || body.questionType === 'mixed' ? body.questionType : 'mcq';

    const data = await generateQuizFromChunks({
      chunks,
      materialTitle,
      count,
      difficulty,
      questionType,
    });

    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/quiz/grade-short', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const stem = typeof body.stem === 'string' ? body.stem.slice(0, 1000) : '';
    const modelAnswer = typeof body.modelAnswer === 'string' ? body.modelAnswer.slice(0, 1000) : '';
    const keyPoints = Array.isArray(body.keyPoints) ? body.keyPoints.map(String).slice(0, 10) : [];
    const studentAnswer = typeof body.studentAnswer === 'string' ? body.studentAnswer.slice(0, 2000) : '';

    if (!stem || !modelAnswer) {
      sendValidationError(res, 'Question stem and model answer are required for grading.', 'Provide valid question parameters.');
      return;
    }

    const data = await gradeShortAnswerWithDecisions({
      stem,
      modelAnswer,
      keyPoints,
      studentAnswer,
    });

    res.json({
      ok: true,
      model: 'gemini-decision-1',
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Shared Urdu Explainer endpoint backed by server/services/urduService.ts
aiRouter.post('/ai/urdu', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.topic !== 'string' || body.topic.trim().length < 2) {
      sendValidationError(res, 'Enter a topic or sentence to explain in Urdu.', 'Check your input and try again.');
      return;
    }
    const data = await explainConceptInUrdu({
      topic: body.topic.trim().slice(0, 2000),
      level: body.level === 'very_simple' ? 'very_simple' : 'simple',
      includeExample: body.includeExample !== false,
      contextText: typeof body.contextText === 'string' ? body.contextText.slice(0, 4000) : undefined,
    });
    res.json({
      ok: true,
      model: SERVER_CONFIG.MODEL_NAME,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/planner', verifyFirebaseToken, aiRateLimiter, (req, res) =>
  handleAiEndpoint('planner', req, res, (body) => {
    if (!Array.isArray(body.subjects) || body.subjects.length === 0) {
      return 'Add at least one subject before generating a plan.';
    }
    return null;
  }),
);

aiRouter.post('/ai/planner/tip', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawSessions = Array.isArray(body.todaySessions) ? body.todaySessions : [];
    const todaySessions: PlannerSessionSummary[] = rawSessions
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .slice(0, 20)
      .map((s) => ({
        subject: typeof s.subject === 'string' ? s.subject.trim().slice(0, 80) : 'Study',
        minutes:
          typeof s.minutes === 'number' && Number.isFinite(s.minutes)
            ? Math.max(10, Math.min(240, Math.round(s.minutes)))
            : 45,
        type: s.type === 'revision' ? 'revision' : 'study',
      }));

    if (todaySessions.length === 0) {
      sendValidationError(res, 'At least one study session is needed for a planner tip.', 'Generate your timetable first.');
      return;
    }

    const daysToNextExam =
      typeof body.daysToNextExam === 'number' && Number.isFinite(body.daysToNextExam)
        ? Math.max(0, Math.round(body.daysToNextExam))
        : null;

    const data = await callModule<PlannerTipOutput & Record<string, unknown>>(
      'PLANNER_TIP',
      buildPlannerTipPayload({ todaySessions, daysToNextExam }),
      { preWrapped: true },
    );

    res.json({
      ok: true,
      data: {
        tip: data.tip,
        promptVersion: data.promptVersion,
      },
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/insights/coach', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawWeak = Array.isArray(body.weakTopics) ? body.weakTopics : [];
    const weakTopics: InsightWeakTopicMetric[] = rawWeak
      .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
      .slice(0, 10)
      .map((w) => ({
        topic: typeof w.topic === 'string' ? w.topic.trim().slice(0, 120) : '',
        accuracyPct:
          typeof w.accuracyPct === 'number' && Number.isFinite(w.accuracyPct)
            ? Math.max(0, Math.min(100, Math.round(w.accuracyPct)))
            : 0,
        attempts:
          typeof w.attempts === 'number' && Number.isFinite(w.attempts)
            ? Math.max(0, Math.round(w.attempts))
            : 0,
      }))
      .filter((w) => w.topic.length > 0);

    if (weakTopics.length === 0) {
      sendValidationError(res, 'Provide at least one measured weak topic for coaching advice.', 'Complete a quiz or Journey level first.');
      return;
    }

    const overallAccuracyPct =
      typeof body.overallAccuracyPct === 'number' && Number.isFinite(body.overallAccuracyPct)
        ? Math.max(0, Math.min(100, Math.round(body.overallAccuracyPct)))
        : undefined;

    const data = await callModule<InsightCoachOutput & Record<string, unknown>>(
      'INSIGHT_COACH',
      buildInsightCoachPayload({ weakTopics, overallAccuracyPct }),
      {
        preWrapped: true,
        validationContext: {
          allowedTopics: weakTopics.map((w) => w.topic),
        },
      },
    );

    res.json({
      ok: true,
      data: {
        message: data.message,
        focus: data.focus,
        promptVersion: data.promptVersion,
      },
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/volty/study-assistant', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      sendValidationError(res, 'Type a question for VOLTY first.', 'Check your input.');
      return;
    }
    const history = Array.isArray(body.history) ? body.history : [];
    const chunks = Array.isArray(body.chunks) ? body.chunks : [];
    const language = body.language === 'ur' ? 'ur' : 'en';
    const bestSimilarity =
      typeof body.bestSimilarity === 'number' && Number.isFinite(body.bestSimilarity)
        ? body.bestSimilarity
        : undefined;

    const data = await askVoltyStudyAssistant({
      message,
      history,
      chunks,
      language,
      bestSimilarity,
    });

    res.json({
      ok: true,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/volty/journey-helper', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? (body.action as never) : 'message';
    const questionStem = typeof body.questionStem === 'string' ? body.questionStem : '';
    const options = Array.isArray(body.options) ? body.options.map(String) : [];
    const topic = typeof body.topic === 'string' ? body.topic : undefined;
    const storedExplanation = typeof body.storedExplanation === 'string' ? body.storedExplanation : '';
    const answered = body.answered === true;
    const correctIndex = typeof body.correctIndex === 'number' ? body.correctIndex : undefined;
    const hintLevel = typeof body.hintLevel === 'number' ? (body.hintLevel as 1 | 2 | 3) : 1;
    const message = typeof body.message === 'string' ? body.message : undefined;
    const language = body.language === 'ur' ? 'ur' : 'en';

    const data = await askVoltyJourneyHelper({
      action,
      hintLevel,
      questionStem,
      options,
      topic,
      storedExplanation,
      answered,
      correctIndex,
      message,
      language,
    });

    res.json({
      ok: true,
      data,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/volty/transcribe', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';

    if (!audioBase64) {
      sendValidationError(res, 'Audio data is required for transcription.', 'Record audio and retry.');
      return;
    }

    const text = await transcribeAudio(audioBase64, mimeType);
    res.json({
      ok: true,
      text,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

aiRouter.post('/ai/research', verifyFirebaseToken, aiRateLimiter, (req, res) =>
  handleAiEndpoint('research', req, res, (body) => {
    if (typeof body.boardCode !== 'string' || typeof body.subject !== 'string') {
      return 'Select a board, grade, and subject first.';
    }
    return null;
  }),
);

aiRouter.post('/ai/embed', verifyFirebaseToken, aiRateLimiter, async (req, res) => {
  try {
    const body = (req.body || {}) as { texts?: unknown };
    if (!Array.isArray(body.texts) || body.texts.length === 0 || body.texts.length > 50) {
      sendValidationError(
        res,
        'Provide between 1 and 50 text passages to embed.',
        'Split large documents into smaller batches and retry.',
      );
      return;
    }
    const texts = body.texts.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    const embeddings = await embedTexts(texts);
    res.json({
      ok: true,
      model: SERVER_CONFIG.EMBEDDING_MODEL,
      embeddings,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});
