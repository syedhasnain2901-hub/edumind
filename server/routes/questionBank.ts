import { Router, type Response } from 'express';
import { AiServiceError } from '../gemini.ts';
import { verifyFirebaseToken, requireAdmin, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  generateLevelQuestionBank,
  generateQuickQuizBank,
  generateSkillCheckBank,
  getSubjectCoverageStatus,
  reportQuestion,
  sanitizeQuestionForClient,
  selectAttemptQuestions,
  type QuestionItem,
} from '../services/questionBankEngine.ts';
import {
  REWARD_RULES,
  finalizeSessionRewards,
  findForgedRewardFields,
  spendUserCoinsForHint,
} from '../services/rewardsEngine.ts';
import { explainConceptInUrdu } from '../services/urduService.ts';

export const questionBankRouter = Router();

interface ActiveAnswerRecord {
  isCorrect: boolean;
  elapsedMs: number;
  timedOut: boolean;
  selectedIndex?: number;
  numericAnswer?: number;
}

interface ActiveLevelSession {
  uid: string;
  board: string;
  class: number;
  subject: string;
  level: number;
  mode: 'journey' | 'quick-quiz' | 'skill-check';
  questionTimeLimitMs: number;
  isBoss: boolean;
  isSkillCheck: boolean;
  questions: QuestionItem[];
  startedAt: number;
  questionShownAt: Map<string, number>;
  hintsUsedCount: number;
  answers: Map<string, ActiveAnswerRecord>;
}

// In-memory answer keys store for session scoring
const activeLevelSessions = new Map<string, ActiveLevelSession>();

function handleBankError(res: Response, err: unknown) {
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
  const errorId = `EDM-BNK-${Date.now().toString(36).toUpperCase()}`;
  res.status(500).json({
    ok: false,
    error: {
      code: 'E-BANK-002',
      errorId,
      message: err instanceof Error ? err.message : 'Question bank generation encountered an unexpected error.',
      fix: 'Click Try again or check the syllabus verification status.',
    },
  });
}

function sendValidationError(res: Response, status: number, message: string, fix: string) {
  res.status(status).json({
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      errorId: `EDM-VAL-${Date.now().toString(36).toUpperCase()}`,
      message,
      fix,
    },
  });
}

// 1. Start level / Quick Quiz / Skill Check
questionBankRouter.post(
  '/start',
  verifyFirebaseToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user?.uid;
      if (!uid) {
        sendValidationError(res, 401, 'Sign in required.', 'Sign in and try again.');
        return;
      }

      const forged = findForgedRewardFields(req.body);
      if (forged.length > 0) {
        sendValidationError(
          res,
          400,
          `Client-supplied reward fields (${forged.join(', ')}) are rejected.`,
          'Start the level normally without overriding score or reward values.',
        );
        return;
      }

      const { board, class: rawClass, grade: rawGrade, subject, level: rawLevel, mode, syllabus: clientSyllabus } = req.body || {};
      const cleanBoard = String(board ?? 'FBISE').trim();
      const classNo = Number(rawClass ?? rawGrade ?? 9);
      const cleanSubject = String(subject ?? 'Physics').trim();
      const levelNumber = Number(rawLevel ?? 1);
      const customSyllabus =
        clientSyllabus &&
        typeof clientSyllabus === 'object' &&
        Array.isArray(clientSyllabus.chapters) &&
        clientSyllabus.chapters.length > 0
          ? clientSyllabus
          : undefined;

      const resolvedMode: 'journey' | 'quick-quiz' | 'skill-check' =
        mode === 'quick-quiz'
          ? 'quick-quiz'
          : mode === 'skill-check' || levelNumber === 0
            ? 'skill-check'
            : 'journey';

      const isSkillCheck = resolvedMode === 'skill-check';
      const isQuickQuiz = resolvedMode === 'quick-quiz';

      const bankRecord = isQuickQuiz
        ? await generateQuickQuizBank(cleanBoard, classNo, cleanSubject, customSyllabus)
        : isSkillCheck
          ? await generateSkillCheckBank(cleanBoard, classNo, cleanSubject, customSyllabus)
          : await generateLevelQuestionBank(cleanBoard, classNo, cleanSubject, levelNumber, false, undefined, customSyllabus);

      const targetCount = isQuickQuiz
        ? REWARD_RULES.QUICK_QUIZ_QUESTION_COUNT
        : isSkillCheck
          ? 5
          : 8;

      const attemptQuestions = selectAttemptQuestions(bankRecord, targetCount);
      const isBoss = resolvedMode === 'journey' && (bankRecord.isBoss ?? levelNumber % 10 === 0);
      const questionTimeLimitMs = isQuickQuiz
        ? REWARD_RULES.QUICK_QUIZ_TIME_LIMIT_MS
        : REWARD_RULES.JOURNEY_QUESTION_TIME_LIMIT_MS;

      const now = Date.now();
      const questionShownAt = new Map<string, number>();
      if (attemptQuestions[0]) {
        questionShownAt.set(attemptQuestions[0].id, now);
      }

      const sessionId = `SES-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;
      activeLevelSessions.set(sessionId, {
        uid,
        board: bankRecord.board,
        class: classNo,
        subject: cleanSubject,
        level: resolvedMode === 'journey' ? levelNumber : 0,
        mode: resolvedMode,
        questionTimeLimitMs,
        isBoss,
        isSkillCheck,
        questions: attemptQuestions,
        startedAt: now,
        questionShownAt,
        hintsUsedCount: 0,
        answers: new Map(),
      });

      const sanitizedQuestions = attemptQuestions.map((q) => sanitizeQuestionForClient(q, 0));

      res.json({
        ok: true,
        sessionId,
        mode: resolvedMode,
        levelNumber: resolvedMode === 'journey' ? levelNumber : 0,
        isBoss,
        isSkillCheck,
        timeLimitMs: questionTimeLimitMs,
        objective: bankRecord.objective,
        questions: sanitizedQuestions,
        total: sanitizedQuestions.length,
      });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 2. Request progressive hint (POST /api/level/hint): spends 5 coins server-side & returns hint
questionBankRouter.post(
  '/hint',
  verifyFirebaseToken,
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user?.uid;
      if (!uid) {
        sendValidationError(res, 401, 'Sign in required.', 'Sign in and try again.');
        return;
      }

      const { sessionId, questionId, hintIndex } = req.body || {};
      const session = activeLevelSessions.get(sessionId);

      if (!session || session.uid !== uid) {
        sendValidationError(res, 400, 'Session not found or expired.', 'Restart the level from Journey.');
        return;
      }

      const question = session.questions.find((q) => q.id === questionId);
      if (!question) {
        sendValidationError(res, 404, 'Question not found in session.', 'Restart the level.');
        return;
      }

      const spendResult = spendUserCoinsForHint(uid, REWARD_RULES.HINT_COST_COINS);
      if (!spendResult.ok) {
        res.status(400).json({
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            errorId: `EDM-COIN-${Date.now().toString(36).toUpperCase()}`,
            message: 'You need 5 coins for a hint. Complete a level to earn coins.',
            fix: 'Answer questions and pass levels to earn coins.',
          },
        });
        return;
      }

      session.hintsUsedCount += 1;

      const hIdx = Math.max(0, Math.min(2, Number(hintIndex ?? 0)));
      const hints = Array.isArray(question.hints) ? question.hints : [];
      const hintText = hints[hIdx] || 'Focus on the core definition in the chapter topic.';

      res.json({
        ok: true,
        hint: hintText,
        hintIndex: hIdx,
        totalHints: hints.length,
        hasMoreHints: hIdx + 1 < hints.length,
        remainingCoins: spendResult.remainingCoins,
        hintsUsedCount: session.hintsUsedCount,
      });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 3. Answer question (POST /api/level/answer): server checks correctness, speed bonus, combo, and timeout
questionBankRouter.post(
  '/answer',
  verifyFirebaseToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user?.uid;
      if (!uid) {
        sendValidationError(res, 401, 'Sign in required.', 'Sign in and try again.');
        return;
      }

      const forged = findForgedRewardFields(req.body);
      if (forged.length > 0) {
        sendValidationError(
          res,
          400,
          `Client-supplied reward fields (${forged.join(', ')}) are not accepted.`,
          'Submit your selected option or numeric answer only.',
        );
        return;
      }

      const {
        sessionId,
        questionId,
        selectedIndex,
        numericAnswer,
        timedOut,
        elapsedMs: clientElapsedMs,
        requestHint,
        hintIndex,
      } = req.body || {};
      const session = activeLevelSessions.get(sessionId);

      if (!session || session.uid !== uid) {
        sendValidationError(res, 400, 'Session not found or expired.', 'Restart the level from Journey.');
        return;
      }

      const qIdx = session.questions.findIndex((q) => q.id === questionId);
      const question = qIdx >= 0 ? session.questions[qIdx] : undefined;
      if (!question) {
        sendValidationError(res, 404, 'Question not found in session.', 'Restart the level.');
        return;
      }

      // Compute authoritative response elapsed time
      const now = Date.now();
      const shownAt = session.questionShownAt.get(questionId) ?? session.startedAt;
      const serverElapsed = Math.max(0, now - shownAt);
      const parsedClientElapsed =
        typeof clientElapsedMs === 'number' && Number.isFinite(clientElapsedMs) && clientElapsedMs >= 0
          ? clientElapsedMs
          : 0;
      const isTimedOut = Boolean(timedOut);

      // Anti-cheat: never let a slow user forge a smaller elapsedMs than actual server time
      const effectiveElapsedMs = isTimedOut
        ? session.questionTimeLimitMs
        : Math.max(serverElapsed, parsedClientElapsed);

      let isCorrect = false;
      if (!isTimedOut) {
        if (question.type === 'numeric') {
          const val = Number(numericAnswer);
          const target = question.numeric?.value ?? 0;
          const tol = question.numeric?.tolerance ?? 0.05;
          isCorrect =
            Number.isFinite(val) && Math.abs(val - target) <= Math.max(0.0001, Math.abs(target * tol));
        } else {
          isCorrect = Number.isInteger(Number(selectedIndex)) && Number(selectedIndex) === question.correct;
        }
      }

      session.answers.set(questionId, {
        isCorrect,
        elapsedMs: effectiveElapsedMs,
        timedOut: isTimedOut,
        selectedIndex: !isTimedOut && question.type !== 'numeric' ? Number(selectedIndex) : undefined,
        numericAnswer: !isTimedOut && question.type === 'numeric' ? Number(numericAnswer) : undefined,
      });

      // Start clock for the next question in sequence
      const nextQuestion = session.questions[qIdx + 1];
      if (nextQuestion && !session.questionShownAt.has(nextQuestion.id)) {
        session.questionShownAt.set(nextQuestion.id, now);
      }

      // Calculate current combo step up to this question for UI feedback
      let comboCount = 0;
      for (const qItem of session.questions) {
        const rec = session.answers.get(qItem.id);
        if (!rec) break;
        comboCount = rec.isCorrect ? comboCount + 1 : 0;
        if (qItem.id === questionId) break;
      }

      const speedBonus = isCorrect && effectiveElapsedMs < session.questionTimeLimitMs / 2;
      const questionXpPreview = isCorrect
        ? REWARD_RULES.XP_PER_CORRECT +
          (speedBonus ? REWARD_RULES.XP_SPEED_BONUS : 0) +
          Math.min(REWARD_RULES.XP_COMBO_CAP, comboCount * REWARD_RULES.XP_PER_COMBO_STEP)
        : 0;

      let hintText: string | undefined = undefined;
      if (requestHint) {
        const hIdx = Number(hintIndex ?? 0);
        if (question.hints && question.hints[hIdx]) {
          hintText = question.hints[hIdx];
        }
      }

      res.json({
        ok: true,
        isCorrect,
        timedOut: isTimedOut,
        correctIndex: question.correct,
        correctNumeric: question.type === 'numeric' ? question.numeric : undefined,
        explanation: question.explanation,
        hint: hintText,
        speedBonus,
        comboCount,
        questionXpPreview,
      });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 4. Finish level / Quick Quiz (POST /api/level/finish): server-authoritative rewards + idempotency
questionBankRouter.post(
  '/finish',
  verifyFirebaseToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user?.uid;
      if (!uid) {
        sendValidationError(res, 401, 'Sign in required.', 'Sign in and try again.');
        return;
      }

      // STRICT ANTI-CHEAT: Reject any client-forged reward, score, or pass values
      const forged = findForgedRewardFields(req.body);
      if (forged.length > 0) {
        sendValidationError(
          res,
          400,
          `Forged reward payload rejected (${forged.join(', ')}). XP, coins, scores, and achievements are calculated strictly on the server.`,
          'Submit only your active sessionId to finish.',
        );
        return;
      }

      const { sessionId, idempotencyKey, localDate, elapsedMinutes } = req.body || {};
      if (!sessionId || typeof sessionId !== 'string') {
        sendValidationError(
          res,
          400,
          'A valid server sessionId is required to finish.',
          'Restart the level or Quick Quiz.',
        );
        return;
      }

      const session = activeLevelSessions.get(sessionId);
      if (!session) {
        sendValidationError(
          res,
          404,
          'Level session not found or expired.',
          'Start the level again from Journey.',
        );
        return;
      }

      if (session.uid !== uid) {
        sendValidationError(
          res,
          403,
          'You cannot finish a session belonging to another student.',
          'Sign into your own account and start your level.',
        );
        return;
      }

      const answersForEngine = session.questions.map((q) => {
        const recorded = session.answers.get(q.id);
        return {
          isCorrect: recorded?.isCorrect ?? false,
          elapsedMs: recorded?.elapsedMs ?? session.questionTimeLimitMs,
          allowedTimeMs: session.questionTimeLimitMs,
        };
      });

      const topicOutcomes = session.questions.map((q) => ({
        topic: q.topic || session.subject,
        isCorrect: session.answers.get(q.id)?.isCorrect ?? false,
      }));

      const cleanIdempotencyKey =
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
          ? idempotencyKey.trim().slice(0, 128)
          : `ATT-${sessionId}`;

      const computedMinutes =
        typeof elapsedMinutes === 'number' && Number.isFinite(elapsedMinutes) && elapsedMinutes > 0
          ? elapsedMinutes
          : Math.max(1, Math.round((Date.now() - session.startedAt) / 60_000));

      const finalized = finalizeSessionRewards({
        uid,
        idempotencyKey: cleanIdempotencyKey,
        mode: session.mode,
        board: session.board,
        grade: session.class,
        subject: session.subject,
        levelNumber: session.level,
        answers: answersForEngine,
        topicOutcomes,
        hintsUsedCount: session.hintsUsedCount,
        localDate: typeof localDate === 'string' ? localDate : undefined,
        elapsedMinutes: computedMinutes,
      });

      const { rewards } = finalized;
      const rating =
        rewards.scorePct >= 90
          ? 'Excellent'
          : rewards.scorePct >= 70
            ? 'Passed'
            : 'Retry recommended';

      let recommendedStartLevel = 1;
      if (session.isSkillCheck) {
        if (rewards.scorePct >= 80) recommendedStartLevel = 11;
        else if (rewards.scorePct >= 60) recommendedStartLevel = 6;
        else recommendedStartLevel = 1;
      }

      const review = session.questions.map((q) => {
        const ans = session.answers.get(q.id);
        return {
          questionId: q.id,
          stem: q.stem,
          options: q.options,
          correctIndex: q.correct,
          selectedIndex: ans?.selectedIndex,
          numericAnswer: ans?.numericAnswer,
          correctNumeric: q.numeric,
          isCorrect: ans?.isCorrect ?? false,
          timedOut: ans?.timedOut ?? false,
          explanation: q.explanation,
          topic: q.topic,
        };
      });

      res.json({
        ok: true,
        alreadyAwarded: finalized.alreadyAwarded,
        idempotencyKey: finalized.idempotencyKey,
        scorePct: rewards.scorePct,
        rating,
        passed: rewards.passed,
        correct: rewards.correctCount,
        total: rewards.totalCount,
        stars: finalized.stars,
        xpEarned: rewards.xpAwarded,
        coinsEarned: rewards.coinsAwarded,
        rewardBreakdown: rewards,
        newlyUnlockedAchievements: finalized.newlyUnlockedAchievements,
        streak: finalized.streak,
        unlockedNextLevel: finalized.unlockedNextLevel,
        userTotals: finalized.userTotals,
        recommendedStartLevel,
        review,
        message: rewards.passed
          ? session.mode === 'quick-quiz'
            ? 'Quick Quiz complete!'
            : 'Level passed!'
          : 'Keep practicing — 70% unlocks the next level.',
      });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 5. Explain question in Urdu
questionBankRouter.post(
  '/urdu-explain',
  verifyFirebaseToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { explanation, stem } = req.body || {};
      const textToExplain = String(explanation || stem || '').trim();
      if (!textToExplain) {
        res.status(400).json({ ok: false, error: { message: 'Text required' } });
        return;
      }
      const urduResult = await explainConceptInUrdu({ topic: textToExplain, level: 'simple' });
      res.json({ ok: true, urduExplanation: urduResult.explanation.join('\n') });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 6. Report wrong question
questionBankRouter.post(
  '/report',
  verifyFirebaseToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { questionId } = req.body || {};
      if (questionId) {
        reportQuestion(questionId);
      }
      res.json({ ok: true, message: 'Question reported and hidden from student view.' });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);

// 7. Admin endpoint: get subject coverage stats
questionBankRouter.get(
  '/coverage',
  verifyFirebaseToken,
  requireAdmin,
  (req: AuthenticatedRequest, res: Response) => {
    const board = String(req.query.board ?? 'BISE_LAHORE');
    const classNo = Number(req.query.class ?? req.query.grade ?? 9);
    const subject = String(req.query.subject ?? 'Physics');

    const coverage = getSubjectCoverageStatus(board, classNo, subject);
    res.json({ ok: true, coverage });
  },
);

// 8. Admin endpoint: force-regenerate a specific level question bank
questionBankRouter.post(
  '/regenerate',
  verifyFirebaseToken,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { board, class: rawClass, grade: rawGrade, subject, level: rawLevel } = req.body || {};
      const cleanBoard = String(board ?? 'BISE_LAHORE').trim();
      const classNo = Number(rawClass ?? rawGrade ?? 9);
      const cleanSubject = String(subject ?? 'Physics').trim();
      const levelNumber = Math.max(1, Math.min(50, Number(rawLevel ?? 1)));

      const record = await generateLevelQuestionBank(cleanBoard, classNo, cleanSubject, levelNumber, true);
      const coverage = getSubjectCoverageStatus(cleanBoard, classNo, cleanSubject);
      res.json({
        ok: true,
        levelNumber: record.levelNumber,
        validationPassRate: record.validationPassRate,
        questionCount: record.questions.length,
        coverage,
      });
    } catch (err) {
      handleBankError(res, err);
    }
  },
);
