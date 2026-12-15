import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { SyllabusSourceBadge } from '../components/shared/SyllabusSourceBadge';
import { VoltySvg } from '../components/volty/VoltySvg';
import { CORE_SUBJECTS } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import { enqueuePendingRewardFinish, getLocalIsoDate } from '../services/journeyProgressService';
import { fetchSyllabusFromAdminDb } from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';
import { canonicalizeSubjectName } from '../../shared/pakistaniSyllabusCatalog';

type QuickQuizStage = 'ready' | 'loading' | 'playing' | 'timesUp' | 'summary';

interface QuickQuizQuestion {
  id: string;
  type: 'mcq' | 'tf' | 'numeric';
  stem: string;
  options: string[];
  numeric?: { unit?: string };
  topic: string;
}

interface QuestionFeedback {
  isCorrect: boolean;
  timedOut: boolean;
  selectedIndex?: number;
  numericAnswer?: number;
  correctIndex: number;
  correctNumeric?: { value: number; tolerance: number; unit: string };
  explanation: string;
  questionXpPreview: number;
  speedBonus: boolean;
}

interface FinishSummary {
  scorePct: number;
  correct: number;
  total: number;
  xpEarned: number;
  rating: string;
  newlyUnlockedAchievements: string[];
  dailyCapReached: boolean;
  pendingSync?: boolean;
}

const QUESTION_SECONDS = 15;
const QUESTION_COUNT = 10;
const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function QuickQuizPage() {
  const { user, profile, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { journeySetupDraft, pushToast, recordError } = useAppStore();

  const boardCode = journeySetupDraft.boardCode || profile?.board || 'FBISE';
  const grade = journeySetupDraft.grade || profile?.grade || '9';
  const [subject, setSubject] = useState<string>(() => {
    const raw = canonicalizeSubjectName(journeySetupDraft.subject || profile?.subjects?.[0] || 'Physics');
    return (CORE_SUBJECTS as readonly string[]).includes(raw) ? raw : 'Physics';
  });

  const [stage, setStage] = useState<QuickQuizStage>('ready');
  const [isSyllabusLocked, setIsSyllabusLocked] = useState(false);
  const [sessionId, setSessionId] = useState('');
  const [questions, setQuestions] = useState<QuickQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(QUESTION_SECONDS);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<QuestionFeedback | null>(null);
  const [numericInput, setNumericInput] = useState('');
  const [correctCount, setCorrectCount] = useState(0);
  const [summary, setSummary] = useState<FinishSummary | null>(null);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);

  const quizStartTimeRef = useRef<number>(Date.now());
  const questionStartTimeRef = useRef<number>(Date.now());
  const timeoutSubmittedRef = useRef<boolean>(false);

  const finalizeQuickQuiz = useCallback(
    async (sid: string, localCorrect: number, totalCount: number) => {
      const elapsedMinutes = Math.max(
        1,
        Math.round((Date.now() - quizStartTimeRef.current) / 60_000),
      );
      const localDate = getLocalIsoDate();
      const idempotencyKey = `ATT-${sid}`;

      try {
        const res = await apiFetch<{
          ok: boolean;
          scorePct: number;
          correct: number;
          total: number;
          xpEarned: number;
          rating: string;
          newlyUnlockedAchievements?: string[];
          rewardBreakdown?: { dailyCapReached?: boolean };
        }>(
          '/api/level/finish',
          {
            method: 'POST',
            body: JSON.stringify({
              sessionId: sid,
              idempotencyKey,
              localDate,
              elapsedMinutes,
            }),
          },
          uiLanguage,
        );

        await refreshUserStats();
        setSummary({
          scorePct: res.scorePct,
          correct: res.correct,
          total: res.total,
          xpEarned: res.xpEarned,
          rating: res.rating,
          newlyUnlockedAchievements: res.newlyUnlockedAchievements || [],
          dailyCapReached: Boolean(res.rewardBreakdown?.dailyCapReached),
        });
      } catch {
        if (user?.uid && sid) {
          enqueuePendingRewardFinish({
            uid: user.uid,
            sessionId: sid,
            idempotencyKey,
            localDate,
            elapsedMinutes,
            queuedAt: new Date().toISOString(),
          });
        }
        const rewardErr = buildAppError('E-REWARD-001', uiLanguage);
        recordError(rewardErr);
        pushToast(rewardErr.message, 'info');

        const safeTotal = Math.max(1, totalCount);
        setSummary({
          scorePct: Math.round((localCorrect / safeTotal) * 100),
          correct: localCorrect,
          total: safeTotal,
          xpEarned: 0,
          rating: 'Completed',
          newlyUnlockedAchievements: [],
          dailyCapReached: false,
          pendingSync: true,
        });
      }
      setStage('summary');
    },
    [pushToast, recordError, refreshUserStats, uiLanguage, user?.uid],
  );

  const handleTimeUpForQuestion = useCallback(async () => {
    const currentQ = questions[currentIndex];
    if (!currentQ || !sessionId || timeoutSubmittedRef.current || feedback) return;

    timeoutSubmittedRef.current = true;
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        isCorrect: boolean;
        timedOut: boolean;
        correctIndex: number;
        correctNumeric?: { value: number; tolerance: number; unit: string };
        explanation: string;
      }>(
        '/api/level/answer',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            questionId: currentQ.id,
            timedOut: true,
            elapsedMs: QUESTION_SECONDS * 1000,
          }),
        },
        uiLanguage,
      );

      setFeedback({
        isCorrect: false,
        timedOut: true,
        correctIndex: res.correctIndex,
        correctNumeric: res.correctNumeric,
        explanation: res.explanation || 'Time ran out for this question.',
        questionXpPreview: 0,
        speedBonus: false,
      });
    } catch {
      setFeedback({
        isCorrect: false,
        timedOut: true,
        correctIndex: 0,
        explanation: 'Time ran out for this question.',
        questionXpPreview: 0,
        speedBonus: false,
      });
    } finally {
      setSubmitting(false);
      setStage('timesUp');
    }
  }, [currentIndex, feedback, questions, sessionId, uiLanguage]);

  // 15-second per-question countdown timer
  useEffect(() => {
    if (stage !== 'playing' || feedback) return;
    if (secondsLeft <= 0) {
      void handleTimeUpForQuestion();
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [feedback, handleTimeUpForQuestion, secondsLeft, stage]);

  const handleStartQuickQuiz = async () => {
    if (isSyllabusLocked) {
      pushToast(`Syllabus for ${subject} (${boardCode} Class ${grade}) is still being prepared.`, 'error');
      return;
    }
    setErrorInfo(null);
    setStage('loading');
    setFeedback(null);
    setNumericInput('');
    timeoutSubmittedRef.current = false;

    try {
      const adminSyllabus = await fetchSyllabusFromAdminDb(boardCode, grade, subject).catch(() => undefined);
      const res = await apiFetch<{
        ok: boolean;
        sessionId: string;
        questions: QuickQuizQuestion[];
      }>(
        '/api/level/start',
        {
          method: 'POST',
          body: JSON.stringify({
            board: boardCode,
            class: Number(grade),
            subject,
            mode: 'quick-quiz',
            ...(adminSyllabus ? { syllabus: adminSyllabus } : {}),
          }),
        },
        uiLanguage,
      );
      if (!res.questions || res.questions.length === 0) {
        throw buildAppError('E-BANK-002', uiLanguage);
      }

      quizStartTimeRef.current = Date.now();
      questionStartTimeRef.current = Date.now();
      setSessionId(res.sessionId);
      setQuestions(res.questions.slice(0, QUESTION_COUNT));
      setCurrentIndex(0);
      setCorrectCount(0);
      setSecondsLeft(QUESTION_SECONDS);
      setSummary(null);
      setStage('playing');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorInfo(err.info);
      } else {
        setErrorInfo(buildAppError('E-BANK-002', uiLanguage));
      }
      setStage('ready');
    }
  };

  const submitAnswer = async (selectedIndex?: number, numericAnswer?: number) => {
    if (submitting || stage !== 'playing' || feedback) return;
    const currentQ = questions[currentIndex];
    if (!currentQ) return;

    const elapsedMs = Math.max(250, Date.now() - questionStartTimeRef.current);
    setSubmitting(true);

    try {
      const res = await apiFetch<{
        ok: boolean;
        isCorrect: boolean;
        correctIndex: number;
        correctNumeric?: { value: number; tolerance: number; unit: string };
        explanation: string;
        questionXpPreview?: number;
        speedBonus?: boolean;
      }>(
        '/api/level/answer',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            questionId: currentQ.id,
            selectedIndex,
            numericAnswer,
            elapsedMs,
          }),
        },
        uiLanguage,
      );

      if (res.isCorrect) {
        setCorrectCount((prev) => prev + 1);
      }

      setFeedback({
        isCorrect: res.isCorrect,
        timedOut: false,
        selectedIndex,
        numericAnswer,
        correctIndex: res.correctIndex,
        correctNumeric: res.correctNumeric,
        explanation: res.explanation,
        questionXpPreview: res.questionXpPreview || 0,
        speedBonus: Boolean(res.speedBonus),
      });
    } catch {
      setFeedback({
        isCorrect: false,
        timedOut: false,
        selectedIndex,
        numericAnswer,
        correctIndex: 0,
        explanation: 'Could not verify answer right now.',
        questionXpPreview: 0,
        speedBonus: false,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleNumericSubmit = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(numericInput);
    if (!Number.isFinite(num)) return;
    void submitAnswer(undefined, num);
  };

  const handleAdvanceQuestion = () => {
    setFeedback(null);
    setNumericInput('');
    timeoutSubmittedRef.current = false;

    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((prev) => prev + 1);
      setSecondsLeft(QUESTION_SECONDS);
      questionStartTimeRef.current = Date.now();
      setStage('playing');
    } else {
      void finalizeQuickQuiz(sessionId, correctCount, questions.length);
    }
  };

  const currentQuestion = questions[currentIndex];
  const progressRatio = Math.max(0, Math.min(1, secondsLeft / QUESTION_SECONDS));
  const ringOffset = RING_CIRCUMFERENCE * (1 - progressRatio);

  return (
    <AppShell>
      <div className="max-w-3xl mx-auto w-full flex flex-col gap-lg">
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md">
          <div>
            <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              QUICK QUIZ
            </h1>
            <p className="text-body-sm text-on-surface-variant">
              10 syllabus questions · 15 seconds each · {boardCode} Class {grade}
            </p>
          </div>

          <select
            aria-label="Quick Quiz subject"
            value={subject}
            disabled={stage === 'playing' || stage === 'timesUp' || stage === 'loading'}
            onChange={(e) => {
              setIsSyllabusLocked(false);
              setSubject(e.target.value);
              setStage('ready');
            }}
            className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-lg text-on-surface focus:border-primary focus:outline-none disabled:opacity-60"
          >
            {CORE_SUBJECTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </section>

        <SyllabusSourceBadge
          boardCode={boardCode}
          grade={grade}
          subject={subject}
          onStatusChange={(locked) => setIsSyllabusLocked(locked)}
        />

        {errorInfo && (
          <ErrorBox
            error={errorInfo}
            onRetry={() => void handleStartQuickQuiz()}
          />
        )}

        <article className="bg-primary text-on-primary rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col items-center text-center gap-md">
          {stage === 'loading' && (
            <Loader label={`Preparing 10 timed questions for ${subject}...`} />
          )}

          {stage === 'ready' && (
            <>
              <VoltySvg mood="idle" size={80} />
              <span className="rounded-full bg-accent text-on-accent px-md py-xs font-label text-label-sm tabular-nums">
                10 Questions · 15s Each
              </span>
              <h2 className="font-headline text-headline-md text-on-primary">
                Ready for a {subject} Quick Quiz?
              </h2>
              <p className="text-body-sm text-on-dark-muted max-w-md">
                Answer 10 questions from your verified {boardCode} Class {grade} syllabus. Answering under 7.5 seconds earns a speed bonus!
              </p>
              <button
                type="button"
                disabled={isSyllabusLocked}
                onClick={() => void handleStartQuickQuiz()}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-50"
              >
                Start Quick Quiz
              </button>
            </>
          )}

          {(stage === 'playing' || stage === 'timesUp') && currentQuestion && (
            <div className="w-full flex flex-col gap-lg text-left">
              <div className="flex items-center justify-between gap-md">
                <div className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-secondary uppercase tracking-wider tabular-nums">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                  <span className="text-body-sm text-on-dark-muted">
                    {currentQuestion.topic}
                  </span>
                </div>

                {/* Animated SVG Countdown Ring (15s per question) */}
                <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
                    <circle
                      cx="30"
                      cy="30"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="rgba(255,255,255,0.2)"
                      strokeWidth="5"
                    />
                    <circle
                      cx="30"
                      cy="30"
                      r={RING_RADIUS}
                      fill="none"
                      stroke={stage === 'timesUp' || secondsLeft <= 4 ? '#EF4444' : '#B8EE45'}
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-300 ease-linear"
                    />
                  </svg>
                  <span
                    className={`absolute font-headline text-title-sm tabular-nums ${
                      stage === 'timesUp' || secondsLeft <= 4 ? 'text-error' : 'text-on-primary'
                    }`}
                  >
                    {secondsLeft}s
                  </span>
                </div>
              </div>

              <h2 className="font-headline text-headline-md text-on-primary text-balance">
                {currentQuestion.stem}
              </h2>

              {currentQuestion.type === 'numeric' ? (
                <form onSubmit={handleNumericSubmit} className="flex flex-col sm:flex-row gap-sm">
                  <input
                    type="number"
                    step="any"
                    required
                    disabled={Boolean(feedback) || stage === 'timesUp'}
                    value={numericInput}
                    onChange={(e) => setNumericInput(e.target.value)}
                    placeholder={`Enter numeric value${currentQuestion.numeric?.unit ? ` (${currentQuestion.numeric.unit})` : ''}`}
                    className="flex-1 min-h-[44px] rounded-lg border border-secondary/40 bg-surface px-md py-sm text-on-surface focus:outline-none disabled:opacity-70"
                  />
                  {!feedback && stage === 'playing' && (
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-60"
                    >
                      {submitting ? 'Checking...' : 'Submit'}
                    </button>
                  )}
                </form>
              ) : (
                <div className="flex flex-col gap-sm">
                  {currentQuestion.options.map((opt, idx) => {
                    const isCorrectOpt = Boolean(feedback && feedback.correctIndex === idx);
                    const isWrongSelected = Boolean(
                      feedback && !feedback.isCorrect && feedback.selectedIndex === idx,
                    );
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={submitting || Boolean(feedback) || stage === 'timesUp'}
                        onClick={() => void submitAnswer(idx)}
                        className={`min-h-[44px] w-full text-left rounded-lg border px-md py-sm font-body text-body-md transition-colors ${
                          isCorrectOpt
                            ? 'border-accent bg-accent text-on-accent font-semibold'
                            : isWrongSelected
                              ? 'border-error bg-error/25 text-on-primary font-semibold'
                              : 'border-secondary/35 bg-on-primary/10 hover:bg-on-primary/20 text-on-primary disabled:opacity-80'
                        }`}
                      >
                        <span className="font-label mr-sm">
                          {OPTION_LETTERS[idx] || idx + 1}.
                        </span>
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Feedback / TimesUp Card: VOLTY mood + correct option + explanation */}
              {feedback && (
                <div
                  aria-live="polite"
                  className={`rounded-xl border p-lg flex flex-col gap-md ${
                    feedback.isCorrect
                      ? 'border-accent bg-accent/15'
                      : 'border-error/60 bg-on-primary/10'
                  }`}
                >
                  <div className="flex items-start gap-md">
                    <VoltySvg
                      mood={feedback.isCorrect ? 'happy' : 'sad'}
                      size={56}
                      className="shrink-0"
                    />
                    <div className="flex-1 flex flex-col gap-xs">
                      <h3 className="font-headline text-title-lg text-on-primary">
                        {feedback.timedOut
                          ? "Time's up — marked wrong"
                          : feedback.isCorrect
                            ? `Correct! (+${feedback.questionXpPreview} XP${feedback.speedBonus ? ' incl. Speed Bonus' : ''})`
                            : 'Incorrect'}
                      </h3>

                      {!feedback.isCorrect && currentQuestion.type !== 'numeric' && (
                        <p className="font-label text-label-md text-accent">
                          Correct option: {OPTION_LETTERS[feedback.correctIndex] || ''} —{' '}
                          {currentQuestion.options[feedback.correctIndex]}
                        </p>
                      )}
                      {!feedback.isCorrect &&
                        currentQuestion.type === 'numeric' &&
                        feedback.correctNumeric && (
                          <p className="font-label text-label-md text-accent">
                            Correct answer: {feedback.correctNumeric.value}{' '}
                            {feedback.correctNumeric.unit}
                          </p>
                        )}

                      <p className="text-body-sm text-on-dark-muted">{feedback.explanation}</p>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleAdvanceQuestion}
                      className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
                    >
                      {currentIndex + 1 < questions.length ? 'Next question' : 'View summary'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {stage === 'summary' && summary && (
            <>
              <VoltySvg mood={summary.scorePct >= 70 ? 'happy' : 'sad'} size={84} />
              <span className="rounded-full bg-accent text-on-accent px-md py-xs font-label text-label-sm tabular-nums">
                Score: {summary.correct} / {summary.total} · +{summary.xpEarned} XP
              </span>
              <h2 className="font-headline text-headline-md text-on-primary">
                Quick Quiz Summary: {summary.scorePct}%
              </h2>
              <p className="text-body-sm text-on-dark-muted">
                {summary.rating} · Server XP awarded: +{summary.xpEarned} XP
              </p>

              {summary.dailyCapReached && (
                <p className="text-body-sm text-secondary">
                  Daily cap of 1,500 XP reached — extra answers keep building your insights and streak!
                </p>
              )}

              {summary.pendingSync && (
                <p className="text-body-sm text-secondary">
                  E-REWARD-001: Saved locally and retrying sync automatically in the background.
                </p>
              )}

              {summary.newlyUnlockedAchievements.length > 0 && (
                <p className="rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-sm">
                  Achievement unlocked: {summary.newlyUnlockedAchievements.join(', ')}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-center gap-sm pt-xs">
                <button
                  type="button"
                  onClick={() => void handleStartQuickQuiz()}
                  className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
                >
                  Play again
                </button>
                <Link
                  to="/rewards"
                  className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
                >
                  View Rewards
                </Link>
                <Link
                  to="/journey"
                  className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
                >
                  Back to Journey
                </Link>
              </div>
            </>
          )}
        </article>

        <p className="text-body-sm text-on-surface-variant text-center">
          Practice questions are AI-generated and not officially approved by any board. Verify with your textbook.
        </p>
      </div>
    </AppShell>
  );
}
