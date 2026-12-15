import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { VoltRunCanvas, type VoltRunQuestion } from '../components/journey/VoltRunCanvas';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { SyllabusSourceBadge } from '../components/shared/SyllabusSourceBadge';
import { VoltySvg } from '../components/volty/VoltySvg';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import {
  clearInProgressLevel,
  enqueuePendingRewardFinish,
  getLocalIsoDate,
  loadInProgressLevel,
  saveInProgressLevel,
  saveJourneyLevelTransaction,
  type InProgressLevelState,
} from '../services/journeyProgressService';
import { isSoundEnabled, playLevelComplete, setSoundEnabled } from '../services/soundEffects';
import { fetchSyllabusFromAdminDb } from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

interface AnswerRecord {
  questionId: string;
  isCorrect: boolean;
  selectedIndex?: number;
  numericAnswer?: number;
  correctIndex?: number;
  correctNumeric?: { value: number; tolerance: number; unit: string };
  explanation: string;
}

interface FinishSummary {
  scorePct: number;
  rating: string;
  passed: boolean;
  correct: number;
  total: number;
  stars: number;
  xpEarned: number;
  coinsEarned: number;
  unlockedNextLevel: boolean;
  newlyUnlockedAchievements?: string[];
  pendingSync?: boolean;
  review: Array<{
    questionId: string;
    stem: string;
    options: string[];
    correctIndex: number;
    selectedIndex?: number;
    numericAnswer?: number;
    correctNumeric?: { value: number; tolerance: number; unit: string };
    isCorrect: boolean;
    explanation: string;
    topic: string;
  }>;
}

export function JourneyLevelPlayPage() {
  const { subject = 'Physics', level = '1' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const decodedSubject = decodeURIComponent(subject);
  const levelNumber = Math.max(1, Math.min(50, Number(level) || 1));
  const zone = Math.ceil(levelNumber / 10);

  const { user, profile, userStats, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const {
    journeySetupDraft,
    isOnline,
    pushToast,
    recordError,
    voltyOpen,
    setVoltyOpen,
    setVoltyJourneyContext,
  } = useAppStore();

  const boardCode = journeySetupDraft.boardCode || profile?.board || 'FBISE';
  const grade = journeySetupDraft.grade || profile?.grade || '9';

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  const [classicMode, setClassicMode] = useState<boolean>(
    searchParams.get('classic') === '1' || Boolean(prefersReducedMotion),
  );
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());

  // Session state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<AppErrorInfo | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [isBoss, setIsBoss] = useState(levelNumber % 10 === 0);
  const [objective, setObjective] = useState('');
  const [questions, setQuestions] = useState<VoltRunQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Gameplay counters
  const [correctCount, setCorrectCount] = useState(0);
  const [orbCoins, setOrbCoins] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bossHp, setBossHp] = useState(8);
  const [maxBossHp, setMaxBossHp] = useState(8);
  const [hintsUsedCount, setHintsUsedCount] = useState(0);
  const [answersHistory, setAnswersHistory] = useState<AnswerRecord[]>([]);
  const levelStartTimeRef = useRef<number>(Date.now());
  const questionTimerStartRef = useRef<number>(Date.now());

  // Classic mode selection state
  const [classicSelectedIdx, setClassicSelectedIdx] = useState<number | null>(null);
  const [classicNumericVal, setClassicNumericVal] = useState('');

  // Active question feedback, hints & Urdu
  const [submitting, setSubmitting] = useState(false);
  const [answerError, setAnswerError] = useState<{
    info: AppErrorInfo;
    pendingPayload: { selectedIndex?: number; numericAnswer?: number };
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    status: 'none' | 'correct' | 'wrong';
    correctIndex?: number;
    selectedIndex?: number;
    correctNumeric?: { value: number; tolerance: number; unit: string };
    explanation: string;
  }>({ status: 'none', explanation: '' });
  const [revealedHints, setRevealedHints] = useState<string[]>([]);
  const [hintLoading, setHintLoading] = useState(false);
  const [urduText, setUrduText] = useState<string | null>(null);
  const [urduLoading, setUrduLoading] = useState(false);
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());

  // Pause, FPS & Completion
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [lowFpsPrompt, setLowFpsPrompt] = useState<number | null>(null);
  const [measuredFps, setMeasuredFps] = useState<number>(60);
  const [summary, setSummary] = useState<FinishSummary | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [animatedXp, setAnimatedXp] = useState(0);
  const [animatedCoins, setAnimatedCoins] = useState(0);

  const paused = pauseMenuOpen || voltyOpen || !isOnline || Boolean(answerError);

  const currentQuestion = questions[currentIndex] || null;

  // Sync VOLTY Journey Helper context with current question
  useEffect(() => {
    if (!currentQuestion || summary) {
      setVoltyJourneyContext(null);
      return;
    }
    setVoltyJourneyContext({
      levelNumber,
      questionNumber: currentIndex + 1,
      questionStem: currentQuestion.stem,
      options: currentQuestion.options,
      topic: currentQuestion.topic,
      answered: feedback.status !== 'none',
      storedExplanation: feedback.status !== 'none' ? feedback.explanation : undefined,
      correctIndex: feedback.status !== 'none' ? feedback.correctIndex : undefined,
    });
  }, [currentIndex, currentQuestion, feedback, levelNumber, setVoltyJourneyContext, summary]);

  // Clear VOLTY journey context on unmount
  useEffect(() => {
    return () => {
      setVoltyJourneyContext(null);
    };
  }, [setVoltyJourneyContext]);

  // Load or resume level
  const startOrResumeLevel = useCallback(
    async (allowResume: boolean) => {
      setLoading(true);
      setLoadError(null);
      setSummary(null);
      setShowReview(false);
      setFeedback({ status: 'none', explanation: '' });
      setRevealedHints([]);
      setUrduText(null);
      setAnswerError(null);
      setClassicSelectedIdx(null);
      setClassicNumericVal('');
      levelStartTimeRef.current = Date.now();
      questionTimerStartRef.current = Date.now();

      if (allowResume && user?.uid) {
        const saved = loadInProgressLevel(user.uid, decodedSubject, levelNumber);
        if (saved && saved.currentIndex < saved.questions.length) {
          setSessionId(saved.sessionId);
          setIsBoss(saved.isBoss);
          setObjective(saved.objective);
          setQuestions(saved.questions);
          setCurrentIndex(saved.currentIndex);
          setCorrectCount(saved.correctCount);
          setOrbCoins(saved.orbCoins);
          setCombo(saved.combo);
          setBossHp(saved.bossHp);
          setMaxBossHp(saved.maxBossHp);
          setHintsUsedCount(saved.hintsUsedCount);
          setAnswersHistory(saved.answersHistory);
          setLoading(false);
          return;
        }
      }

      try {
        const adminSyllabus = await fetchSyllabusFromAdminDb(boardCode, grade, decodedSubject).catch(() => undefined);
        const res = await apiFetch<{
          ok: boolean;
          sessionId: string;
          levelNumber: number;
          isBoss: boolean;
          objective: string;
          questions: VoltRunQuestion[];
        }>(
          '/api/level/start',
          {
            method: 'POST',
            body: JSON.stringify({
              board: boardCode,
              class: Number(grade),
              subject: decodedSubject,
              level: levelNumber,
              ...(adminSyllabus ? { syllabus: adminSyllabus } : {}),
            }),
          },
          uiLanguage,
        );

        const qs = res.questions || [];
        setSessionId(res.sessionId);
        setIsBoss(Boolean(res.isBoss));
        setObjective(res.objective || `Level ${levelNumber} Practice`);
        setQuestions(qs);
        setCurrentIndex(0);
        setCorrectCount(0);
        setOrbCoins(0);
        setCombo(0);
        setBossHp(qs.length || 8);
        setMaxBossHp(qs.length || 8);
        setHintsUsedCount(0);
        setAnswersHistory([]);
      } catch (err) {
        let info = buildAppError('E-GAME-001', uiLanguage);
        if (err instanceof ApiClientError) {
          info = err.info.code === 'E-BANK-001' ? err.info : buildAppError('E-GAME-001', uiLanguage, err.info.message);
        }
        setLoadError(info);
        recordError(info);
      } finally {
        setLoading(false);
      }
    },
    [boardCode, decodedSubject, grade, levelNumber, recordError, uiLanguage, user?.uid],
  );

  useEffect(() => {
    const resumeFlag = searchParams.get('resume') === '1';
    void startOrResumeLevel(resumeFlag);
  }, [levelNumber, decodedSubject, startOrResumeLevel, searchParams]);

  // Persist local in-progress state helper
  const persistLocalProgress = useCallback(
    (nextState: Partial<InProgressLevelState>) => {
      if (!user?.uid || !sessionId || questions.length === 0) return;
      saveInProgressLevel(user.uid, {
        sessionId,
        boardCode,
        grade,
        subject: decodedSubject,
        levelNumber,
        isBoss,
        objective,
        questions,
        currentIndex: nextState.currentIndex ?? currentIndex,
        correctCount: nextState.correctCount ?? correctCount,
        orbCoins: nextState.orbCoins ?? orbCoins,
        combo: nextState.combo ?? combo,
        bossHp: nextState.bossHp ?? bossHp,
        maxBossHp,
        hintsUsedCount: nextState.hintsUsedCount ?? hintsUsedCount,
        answersHistory: nextState.answersHistory ?? answersHistory,
        savedAt: new Date().toISOString(),
      });
    },
    [
      answersHistory,
      boardCode,
      bossHp,
      combo,
      correctCount,
      currentIndex,
      decodedSubject,
      grade,
      hintsUsedCount,
      isBoss,
      levelNumber,
      maxBossHp,
      objective,
      orbCoins,
      questions,
      sessionId,
      user?.uid,
    ],
  );

  // Submit answer with 2 automatic retries -> E-GAME-002
  const submitAnswerToServer = useCallback(
    async (payload: { selectedIndex?: number; numericAnswer?: number }) => {
      if (!currentQuestion || !sessionId || submitting) return;
      setSubmitting(true);
      setAnswerError(null);

      let lastErr: unknown = null;
      let result: {
        ok: boolean;
        isCorrect: boolean;
        correctIndex: number;
        correctNumeric?: { value: number; tolerance: number; unit: string };
        explanation: string;
      } | null = null;

      const elapsedMs = Math.max(250, Date.now() - questionTimerStartRef.current);

      // Retry up to 2 extra times (3 attempts total)
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await apiFetch(
            '/api/level/answer',
            {
              method: 'POST',
              body: JSON.stringify({
                sessionId,
                questionId: currentQuestion.id,
                selectedIndex: payload.selectedIndex,
                numericAnswer: payload.numericAnswer,
                elapsedMs,
              }),
            },
            uiLanguage,
          );
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
      }

      if (!result) {
        const info = buildAppError(
          'E-GAME-002',
          uiLanguage,
          lastErr instanceof ApiClientError ? lastErr.info.message : undefined,
        );
        setAnswerError({ info, pendingPayload: payload });
        recordError(info);
        setSubmitting(false);
        return;
      }

      const nextCorrect = result.isCorrect ? correctCount + 1 : correctCount;
      const nextCombo = result.isCorrect ? combo + 1 : 0;
      const nextBossHp = isBoss
        ? result.isCorrect
          ? Math.max(0, bossHp - 1)
          : Math.min(maxBossHp, bossHp + 1)
        : bossHp;

      const record: AnswerRecord = {
        questionId: currentQuestion.id,
        isCorrect: result.isCorrect,
        selectedIndex: payload.selectedIndex,
        numericAnswer: payload.numericAnswer,
        correctIndex: result.correctIndex,
        correctNumeric: result.correctNumeric,
        explanation: result.explanation,
      };
      const nextHistory = [...answersHistory, record];

      setCorrectCount(nextCorrect);
      setCombo(nextCombo);
      setBossHp(nextBossHp);
      setAnswersHistory(nextHistory);
      setFeedback({
        status: result.isCorrect ? 'correct' : 'wrong',
        correctIndex: result.correctIndex,
        selectedIndex: payload.selectedIndex,
        correctNumeric: result.correctNumeric,
        explanation: result.explanation,
      });

      persistLocalProgress({
        correctCount: nextCorrect,
        combo: nextCombo,
        bossHp: nextBossHp,
        answersHistory: nextHistory,
      });

      setSubmitting(false);
    },
    [
      answersHistory,
      bossHp,
      combo,
      correctCount,
      currentQuestion,
      isBoss,
      maxBossHp,
      persistLocalProgress,
      recordError,
      sessionId,
      submitting,
      uiLanguage,
    ],
  );

  // Finish level & persist server-authoritative rewards + Firestore progress
  const finishLevel = useCallback(async () => {
    setSubmitting(true);
    const elapsedMinutes = Math.max(1, Math.round((Date.now() - levelStartTimeRef.current) / 60000));
    const localDate = getLocalIsoDate();
    const idempotencyKey = `ATT-${sessionId || `${levelNumber}-${levelStartTimeRef.current}`}`;

    try {
      const res = await apiFetch<{
        ok: boolean;
        scorePct: number;
        rating: string;
        passed: boolean;
        correct: number;
        total: number;
        stars: number;
        xpEarned: number;
        coinsEarned: number;
        unlockedNextLevel?: boolean;
        newlyUnlockedAchievements?: string[];
        review: FinishSummary['review'];
      }>(
        '/api/level/finish',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            idempotencyKey,
            localDate,
            elapsedMinutes,
          }),
        },
        uiLanguage,
      );

      let unlockedNextLevel = Boolean(res.unlockedNextLevel);
      if (user?.uid) {
        try {
          const txRes = await saveJourneyLevelTransaction({
            uid: user.uid,
            boardCode,
            grade,
            subject: decodedSubject,
            levelNumber,
            scorePct: res.scorePct,
            stars: res.stars,
            xpEarned: res.xpEarned,
            elapsedMinutes,
          });
          unlockedNextLevel = unlockedNextLevel || txRes.unlockedNextLevel;
        } catch {
          // Keep summary visible even if Firestore map update fails
        }
        await refreshUserStats();
        clearInProgressLevel(user.uid, decodedSubject, levelNumber);
      }

      playLevelComplete(res.passed);
      setSummary({
        ...res,
        unlockedNextLevel,
      });
    } catch {
      if (user?.uid && sessionId) {
        enqueuePendingRewardFinish({
          uid: user.uid,
          sessionId,
          idempotencyKey,
          localDate,
          elapsedMinutes,
          queuedAt: new Date().toISOString(),
        });
      }
      const rewardErr = buildAppError('E-REWARD-001', uiLanguage);
      recordError(rewardErr);
      pushToast(rewardErr.message, 'info');

      const scorePct = Math.round((correctCount / Math.max(1, questions.length)) * 100);
      const passed = scorePct >= 70;
      setSummary({
        scorePct,
        rating: scorePct >= 90 ? 'Excellent' : passed ? 'Passed' : 'Retry recommended',
        passed,
        correct: correctCount,
        total: questions.length,
        stars: scorePct >= 90 ? 3 : passed ? 2 : scorePct >= 50 ? 1 : 0,
        xpEarned: 0,
        coinsEarned: 0,
        unlockedNextLevel: passed && levelNumber < 50,
        pendingSync: true,
        review: [],
      });
    } finally {
      setSubmitting(false);
    }
  }, [
    boardCode,
    correctCount,
    decodedSubject,
    grade,
    levelNumber,
    pushToast,
    questions.length,
    recordError,
    refreshUserStats,
    sessionId,
    uiLanguage,
    user?.uid,
  ]);

  // Advance to next question or finish
  const handleContinueAfterFeedback = useCallback(() => {
    setFeedback({ status: 'none', explanation: '' });
    setRevealedHints([]);
    setUrduText(null);
    setClassicSelectedIdx(null);
    setClassicNumericVal('');

    if (currentIndex + 1 < questions.length) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      questionTimerStartRef.current = Date.now();
      persistLocalProgress({ currentIndex: nextIdx });
    } else {
      void finishLevel();
    }
  }, [currentIndex, finishLevel, persistLocalProgress, questions.length]);

  // XP & Coins count-up animation when summary appears
  useEffect(() => {
    if (!summary) {
      setAnimatedXp(0);
      setAnimatedCoins(0);
      return;
    }
    const start = performance.now();
    const duration = 850;
    let raf = 0;
    const stepAnim = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setAnimatedXp(Math.round(summary.xpEarned * eased));
      setAnimatedCoins(Math.round(summary.coinsEarned * eased));
      if (t < 1) raf = requestAnimationFrame(stepAnim);
    };
    raf = requestAnimationFrame(stepAnim);
    return () => cancelAnimationFrame(raf);
  }, [summary]);

  // Progressive Hint (-5 coins server-side)
  const handleRequestHint = async () => {
    if (!currentQuestion || !sessionId || hintLoading || revealedHints.length >= 3) return;

    setHintLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; hint: string; remainingCoins?: number }>(
        '/api/level/hint',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            questionId: currentQuestion.id,
            hintIndex: revealedHints.length,
          }),
        },
        uiLanguage,
      );
      setRevealedHints((prev) => [...prev, res.hint]);
      setHintsUsedCount((prev) => prev + 1);
      await refreshUserStats();
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.info.message
          : 'You need 5 coins for a hint. Complete a level to earn coins.';
      pushToast(msg, 'info');
    } finally {
      setHintLoading(false);
    }
  };

  // Explain in Urdu
  const handleExplainUrdu = async (stemText: string, explanationText: string) => {
    if (urduLoading) return;
    setUrduLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; urduExplanation: string }>(
        '/api/level/urdu-explain',
        {
          method: 'POST',
          body: JSON.stringify({
            stem: stemText,
            explanation: explanationText,
          }),
        },
        uiLanguage,
      );
      setUrduText(res.urduExplanation);
    } catch {
      pushToast('Could not translate explanation right now.', 'error');
    } finally {
      setUrduLoading(false);
    }
  };

  // Report wrong question
  const handleReportQuestion = async (questionId: string) => {
    try {
      await apiFetch(
        '/api/level/report',
        {
          method: 'POST',
          body: JSON.stringify({ questionId }),
        },
        uiLanguage,
      );
      setReportedIds((prev) => new Set(prev).add(questionId));
      pushToast('Question reported and hidden from future sessions.', 'info');
    } catch {
      pushToast('Could not submit report right now.', 'error');
    }
  };

  const handleToggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
  };

  const handleOpenVoltyHelper = () => {
    setVoltyOpen(true);
  };

  const progressPct =
    questions.length > 0
      ? Math.round(((currentIndex + (feedback.status !== 'none' || summary ? 1 : 0)) / questions.length) * 100)
      : 0;

  return (
    <AppShell hideVolty={false}>
      <div className="max-w-4xl mx-auto w-full flex flex-col gap-md">
        {/* Top Gameplay Bar */}
        <section className="flex flex-wrap items-center gap-sm">
          <Link
            to="/journey"
            aria-label="Back to Journey map"
            className="touch-target rounded-full bg-surface-container border border-surface-variant text-on-surface inline-flex items-center justify-center shrink-0 hover:border-primary"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              close
            </span>
          </Link>

          <div className="flex-1 min-w-[140px] flex flex-col gap-1">
            <div className="flex items-center justify-between text-label-sm font-label text-on-surface-variant">
              <span>
                {decodedSubject} · Level {levelNumber} {isBoss ? '(Boss)' : ''}
              </span>
              <span className="tabular-nums">
                {summary ? `${questions.length} / ${questions.length}` : `${currentIndex + 1} / ${questions.length || 8}`}
              </span>
            </div>
            <div className="w-full h-3 rounded-full bg-surface-variant overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-standard ease-standard"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {!loading && !loadError && !summary && (
            <div className="flex flex-wrap items-center gap-xs">
              <span className="min-h-[44px] inline-flex items-center rounded-full bg-surface-container border border-surface-variant px-md font-label text-label-sm tabular-nums">
                {userStats.coins} Coins
              </span>
              <button
                type="button"
                disabled={hintLoading || revealedHints.length >= 3 || !currentQuestion}
                onClick={() => void handleRequestHint()}
                className="min-h-[44px] rounded-full bg-surface-container border border-surface-variant text-on-surface px-md py-xs font-label text-label-sm hover:border-primary disabled:opacity-50"
              >
                {hintLoading ? 'Hint...' : `Hint (-5)`}
              </button>
              <button
                type="button"
                onClick={handleOpenVoltyHelper}
                className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-md py-xs font-label text-label-sm"
              >
                Ask VOLTY
              </button>
              <button
                type="button"
                onClick={() => setPauseMenuOpen(true)}
                aria-label="Pause game"
                className="touch-target rounded-full bg-primary text-on-primary inline-flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  pause
                </span>
              </button>
            </div>
          )}
        </section>

        {/* Connection Lost Auto-Pause Banner */}
        {!isOnline && !summary && (
          <div
            role="status"
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 p-md flex items-center justify-between gap-md"
          >
            <span className="font-label text-label-lg text-on-surface">
              Connection lost — Volt Run is paused. It will resume automatically once you are back online.
            </span>
          </div>
        )}

        {/* Low FPS Banner (< 30 fps for 5s) */}
        {lowFpsPrompt !== null && !classicMode && !summary && (
          <div className="rounded-xl border border-secondary bg-surface-container p-md flex flex-wrap items-center justify-between gap-sm">
            <span className="text-body-sm text-on-surface">
              Performance dropped ({lowFpsPrompt} FPS). Switch to Classic mode for instant response?
            </span>
            <div className="flex items-center gap-xs">
              <button
                type="button"
                onClick={() => setLowFpsPrompt(null)}
                className="min-h-[44px] rounded-full border border-surface-variant px-md text-label-sm font-label"
              >
                Keep Volt Run
              </button>
              <button
                type="button"
                onClick={() => {
                  setClassicMode(true);
                  setLowFpsPrompt(null);
                }}
                className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg text-label-sm font-label"
              >
                Switch to Classic mode
              </button>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && <Loader label={`Loading ${decodedSubject} Level ${levelNumber}...`} />}

        {/* Load Error State (E-GAME-001 or E-BANK-001) */}
        {!loading && loadError && (
          <div className="flex flex-col gap-md">
            <ErrorBox
              error={loadError}
              onRetry={loadError.code === 'E-BANK-001' ? undefined : () => void startOrResumeLevel(false)}
            />
            <div className="flex flex-wrap items-center gap-sm">
              {loadError.code === 'E-BANK-001' ? (
                <Link
                  to="/journey/setup"
                  className="min-h-[44px] inline-flex items-center rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
                >
                  Choose another subject
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setClassicMode(true);
                    void startOrResumeLevel(false);
                  }}
                  className="min-h-[44px] rounded-full border border-primary text-primary px-xl py-sm font-label text-label-lg"
                >
                  Try Classic mode
                </button>
              )}
              <Link
                to="/journey"
                className="min-h-[44px] inline-flex items-center rounded-full border border-surface-variant px-xl py-sm font-label text-label-lg text-on-surface"
              >
                Back to Journey
              </Link>
            </div>
          </div>
        )}

        {/* E-GAME-002 Answer Submission Error (keeps level & animation alive) */}
        {answerError && (
          <div className="flex flex-col gap-sm">
            <ErrorBox
              error={answerError.info}
              onRetry={() => void submitAnswerToServer(answerError.pendingPayload)}
              retryLabel="Reconnect & retry"
            />
          </div>
        )}

        {/* Progressive Hints Display */}
        {revealedHints.length > 0 && !summary && (
          <div className="rounded-xl bg-secondary/15 border border-secondary p-md flex flex-col gap-xs">
            <span className="font-label text-label-sm text-primary uppercase">
              Hints ({revealedHints.length} / 3)
            </span>
            {revealedHints.map((h, i) => (
              <p key={i} className="text-body-sm text-on-surface">
                {i + 1}. {h}
              </p>
            ))}
          </div>
        )}

        {/* ACTIVE GAMEPLAY: Volt Run Canvas OR Classic Mode */}
        {!loading && !loadError && !summary && currentQuestion && (
          <>
            {!classicMode ? (
              <VoltRunCanvas
                question={currentQuestion}
                questionIndex={currentIndex}
                totalQuestions={questions.length}
                zone={zone}
                isBoss={isBoss}
                bossHp={bossHp}
                maxBossHp={maxBossHp}
                combo={combo}
                orbCoins={orbCoins}
                paused={paused}
                submitting={submitting}
                feedbackState={{
                  status: feedback.status,
                  correctIndex: feedback.correctIndex,
                  selectedIndex: feedback.selectedIndex,
                }}
                onOrbCollected={() => setOrbCoins((prev) => prev + 1)}
                onSelectDoor={(idx) => void submitAnswerToServer({ selectedIndex: idx })}
                onSubmitNumeric={(val) => void submitAnswerToServer({ numericAnswer: val })}
                onTogglePause={() => setPauseMenuOpen((prev) => !prev)}
                onRequestHint={() => void handleRequestHint()}
                onLowFps={(avg) => setLowFpsPrompt(avg)}
                onFpsSample={(fps) => setMeasuredFps(fps)}
              />
            ) : (
              /* STEP 5: Classic Mode (Accessible, Reduced-Motion & Low-Spec Friendly) */
              <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
                <div className="flex items-center justify-between gap-sm">
                  <span className="rounded-full bg-primary text-on-primary px-md py-xs font-label text-label-sm tabular-nums">
                    Classic Mode · Q {currentIndex + 1} / {questions.length}
                  </span>
                  <span className="font-label text-label-sm text-on-surface-variant">
                    {currentQuestion.topic}
                  </span>
                </div>

                {isBoss && (
                  <div className="rounded-lg bg-primary text-on-primary p-sm flex items-center justify-between">
                    <span className="font-label text-label-sm text-secondary">BOSS CHALLENGE</span>
                    <span className="font-headline text-title-sm tabular-nums">
                      Boss HP: {bossHp} / {maxBossHp}
                    </span>
                  </div>
                )}

                <h2 className="font-headline text-headline-md text-on-surface">
                  {currentQuestion.stem}
                </h2>

                {currentQuestion.type === 'numeric' ? (
                  <div className="flex flex-wrap items-center gap-sm">
                    <input
                      type="number"
                      step="any"
                      disabled={feedback.status !== 'none'}
                      value={classicNumericVal}
                      onChange={(e) => setClassicNumericVal(e.target.value)}
                      placeholder={`Enter number${currentQuestion.numeric?.unit ? ` (${currentQuestion.numeric.unit})` : ''}`}
                      className="flex-1 min-w-[180px] min-h-[48px] rounded-lg border border-surface-variant bg-surface px-md text-body-md text-on-surface"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-sm">
                    {currentQuestion.options.map((opt, idx) => {
                      const selected = classicSelectedIdx === idx;
                      const isCorrectOpt = feedback.status !== 'none' && feedback.correctIndex === idx;
                      const isWrongOpt = feedback.status === 'wrong' && selected;
                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={feedback.status !== 'none'}
                          onClick={() => setClassicSelectedIdx(idx)}
                          className={`min-h-[48px] rounded-xl border px-lg py-sm text-left flex items-center gap-md transition-colors ${
                            isCorrectOpt
                              ? 'border-accent bg-accent text-on-accent font-semibold'
                              : isWrongOpt
                                ? 'border-error bg-error/10 text-error font-semibold'
                                : selected
                                  ? 'border-primary bg-primary text-on-primary'
                                  : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
                          }`}
                        >
                          <span className="w-8 h-8 rounded-full bg-surface-container text-primary font-headline text-label-md inline-flex items-center justify-center shrink-0">
                            {OPTION_LETTERS[idx] || idx + 1}
                          </span>
                          <span className="text-body-md">{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {feedback.status === 'none' && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      disabled={
                        submitting ||
                        (currentQuestion.type === 'numeric'
                          ? !classicNumericVal.trim()
                          : classicSelectedIdx === null)
                      }
                      onClick={() =>
                        void submitAnswerToServer(
                          currentQuestion.type === 'numeric'
                            ? { numericAnswer: Number(classicNumericVal) }
                            : { selectedIndex: classicSelectedIdx ?? 0 },
                        )
                      }
                      className="min-h-[48px] rounded-full bg-accent text-on-accent px-2xl py-sm font-label text-label-lg disabled:opacity-50"
                    >
                      {submitting ? 'Checking...' : 'Check'}
                    </button>
                  </div>
                )}
              </article>
            )}

            {/* Answer Feedback & Explanation Card */}
            {feedback.status !== 'none' && (
              <section
                aria-live="polite"
                className={`rounded-xl border p-lg shadow-sm flex flex-col gap-md ${
                  feedback.status === 'correct'
                    ? 'bg-accent/15 border-accent'
                    : 'bg-surface-container border-error/40'
                }`}
              >
                <div className="flex items-start gap-md">
                  <VoltySvg
                    mood={feedback.status === 'correct' ? 'happy' : 'sad'}
                    size={56}
                    className="shrink-0"
                  />
                  <div className="flex-1 flex flex-col gap-xs">
                    <h3 className="font-headline text-title-lg text-on-surface">
                      {feedback.status === 'correct'
                        ? 'Great job! Correct answer!'
                        : 'Not quite — review this step'}
                    </h3>
                    {feedback.status === 'wrong' && currentQuestion.type !== 'numeric' && feedback.correctIndex !== undefined && (
                      <p className="font-label text-label-md text-primary">
                        Correct option: {OPTION_LETTERS[feedback.correctIndex] || ''} —{' '}
                        {currentQuestion.options[feedback.correctIndex]}
                      </p>
                    )}
                    {feedback.status === 'wrong' && currentQuestion.type === 'numeric' && feedback.correctNumeric && (
                      <p className="font-label text-label-md text-primary">
                        Correct answer: {feedback.correctNumeric.value} {feedback.correctNumeric.unit}
                      </p>
                    )}
                    <p className="text-body-md text-on-surface">{feedback.explanation}</p>
                  </div>
                </div>

                {urduText && (
                  <div
                    dir="rtl"
                    lang="ur"
                    className="rounded-lg bg-surface border border-surface-variant p-md font-urdu text-urdu-md leading-[2.2] text-on-surface"
                  >
                    {urduText}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <div className="flex flex-wrap items-center gap-xs">
                    <button
                      type="button"
                      disabled={urduLoading}
                      onClick={() =>
                        void handleExplainUrdu(currentQuestion.stem, feedback.explanation)
                      }
                      className="min-h-[44px] rounded-full border border-surface-variant bg-surface px-md py-xs font-label text-label-sm text-on-surface hover:border-primary"
                    >
                      {urduLoading ? 'Translating...' : 'Explain in Urdu'}
                    </button>
                    <button
                      type="button"
                      disabled={reportedIds.has(currentQuestion.id)}
                      onClick={() => void handleReportQuestion(currentQuestion.id)}
                      className="min-h-[44px] rounded-full border border-surface-variant bg-surface px-md py-xs font-label text-label-sm text-on-surface-variant hover:border-error"
                    >
                      {reportedIds.has(currentQuestion.id) ? 'Reported' : 'Report question'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleContinueAfterFeedback}
                    className="min-h-[44px] rounded-full bg-primary text-on-primary px-2xl py-sm font-label text-label-lg"
                  >
                    {currentIndex + 1 < questions.length ? 'Continue' : 'Finish Level'}
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        {/* STEP 6: Level Complete Summary Screen */}
        {summary && (
          <section className="flex flex-col gap-lg">
            <article className="bg-primary text-on-primary rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col items-center text-center gap-md">
              <VoltySvg mood={summary.passed ? 'happy' : 'sad'} size={84} />
              <span className="font-label text-label-sm text-secondary tracking-wider">
                {decodedSubject.toUpperCase()} · LEVEL {levelNumber} COMPLETE
              </span>
              <h1 className="font-headline text-headline-lg text-on-primary">
                {summary.rating}
              </h1>

              {/* Stars Row */}
              <div className="flex items-center gap-sm text-headline-lg" aria-label={`${summary.stars} out of 3 stars`}>
                {[1, 2, 3].map((starIdx) => (
                  <span
                    key={starIdx}
                    className={starIdx <= summary.stars ? 'text-accent' : 'text-on-primary/25'}
                  >
                    ★
                  </span>
                ))}
              </div>

              {/* Score, XP & Coins Count-up */}
              <div className="grid grid-cols-3 gap-md w-full max-w-md pt-sm">
                <div className="rounded-xl bg-on-primary/10 p-md">
                  <p className="text-label-sm text-on-dark-muted">Score</p>
                  <p className="font-headline text-headline-md text-on-primary tabular-nums">
                    {summary.scorePct}%
                  </p>
                </div>
                <div className="rounded-xl bg-on-primary/10 p-md">
                  <p className="text-label-sm text-on-dark-muted">XP Earned</p>
                  <p className="font-headline text-headline-md text-accent tabular-nums">
                    +{animatedXp}
                  </p>
                </div>
                <div className="rounded-xl bg-on-primary/10 p-md">
                  <p className="text-label-sm text-on-dark-muted">Coins</p>
                  <p className="font-headline text-headline-md text-secondary tabular-nums">
                    +{animatedCoins}
                  </p>
                </div>
              </div>

              {summary.pendingSync && (
                <p className="rounded-full bg-on-primary/15 text-secondary px-md py-xs font-label text-label-sm">
                  E-REWARD-001: Saved locally — retrying reward sync automatically in background.
                </p>
              )}

              {summary.newlyUnlockedAchievements && summary.newlyUnlockedAchievements.length > 0 && (
                <p className="rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-sm">
                  New achievement unlocked: {summary.newlyUnlockedAchievements.join(', ')}
                </p>
              )}

              {summary.passed && levelNumber < 50 ? (
                <p className="rounded-full bg-accent text-on-accent px-lg py-xs font-label text-label-lg">
                  {summary.unlockedNextLevel
                    ? `Level ${levelNumber + 1} Unlocked!`
                    : `Level ${levelNumber + 1} Ready!`}
                </p>
              ) : !summary.passed ? (
                <p className="text-body-sm text-on-dark-muted max-w-md">
                  Score 70% or higher to unlock Level {Math.min(50, levelNumber + 1)}. Review the explanations below and try again!
                </p>
              ) : null}

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-center gap-sm pt-md">
                {summary.passed && levelNumber < 50 && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/journey/play/${encodeURIComponent(decodedSubject)}/${levelNumber + 1}?classic=${
                          classicMode ? '1' : '0'
                        }`,
                      )
                    }
                    className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
                  >
                    Next level
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void startOrResumeLevel(false)}
                  className="min-h-[44px] rounded-full border border-secondary/50 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
                >
                  Retry
                </button>
                {summary.review.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowReview((prev) => !prev)}
                    className="min-h-[44px] rounded-full border border-secondary/50 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
                  >
                    {showReview ? 'Hide review' : 'Review answers'}
                  </button>
                )}
                <Link
                  to="/journey"
                  className="min-h-[44px] inline-flex items-center rounded-full bg-surface text-on-surface px-xl py-sm font-label text-label-lg"
                >
                  Back to Journey
                </Link>
              </div>
            </article>

            {/* Review Answers Drawer */}
            {showReview && summary.review.length > 0 && (
              <div className="flex flex-col gap-md">
                {summary.review.map((item, idx) => (
                  <article
                    key={item.questionId}
                    className="bg-surface-container border border-surface-variant rounded-xl p-lg flex flex-col gap-sm"
                  >
                    <div className="flex items-center justify-between gap-sm">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        Q{idx + 1} · {item.topic}
                      </span>
                      <span
                        className={`rounded-full px-md py-0.5 font-label text-label-sm ${
                          item.isCorrect
                            ? 'bg-accent/25 text-on-surface'
                            : 'bg-error/15 text-error'
                        }`}
                      >
                        {item.isCorrect ? 'Correct' : 'Missed'}
                      </span>
                    </div>
                    <p className="font-headline text-title-md text-on-surface">{item.stem}</p>
                    <p className="text-body-sm text-primary font-semibold">
                      Correct answer:{' '}
                      {item.correctNumeric
                        ? `${item.correctNumeric.value} ${item.correctNumeric.unit}`
                        : item.options[item.correctIndex]}
                    </p>
                    <p className="text-body-sm text-on-surface-variant">{item.explanation}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Honesty & Syllabus Attribution Label */}
        <SyllabusSourceBadge boardCode={boardCode} grade={grade} subject={decodedSubject} />
      </div>

      {/* Pause Menu Modal */}
      {pauseMenuOpen && !summary && (
        <div
          className="fixed inset-0 z-50 bg-primary/60 flex items-center justify-center p-md"
          role="dialog"
          aria-modal="true"
          aria-label="Game paused"
        >
          <div className="w-full max-w-sm bg-surface-container border border-surface-variant rounded-xl p-xl shadow-xl flex flex-col gap-md">
            <h2 className="font-headline text-headline-md text-on-surface text-center">
              Paused
            </h2>
            {!classicMode && (
              <p className="text-center text-body-sm text-on-surface-variant tabular-nums">
                Volt Run · {measuredFps} FPS
              </p>
            )}
            <button
              type="button"
              onClick={() => setPauseMenuOpen(false)}
              className="min-h-[48px] rounded-full bg-accent text-on-accent font-label text-label-lg"
            >
              Resume
            </button>
            <button
              type="button"
              onClick={() => {
                setPauseMenuOpen(false);
                void startOrResumeLevel(false);
              }}
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface font-label text-label-lg hover:border-primary"
            >
              Restart level
            </button>
            <button
              type="button"
              onClick={handleToggleSound}
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface font-label text-label-lg hover:border-primary"
            >
              Sound FX: {soundOn ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => {
                setClassicMode((prev) => !prev);
                setPauseMenuOpen(false);
              }}
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface font-label text-label-lg hover:border-primary"
            >
              Classic mode: {classicMode ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/journey')}
              className="min-h-[44px] rounded-full border border-error/40 text-error font-label text-label-lg hover:bg-error/10"
            >
              Exit to Journey
            </button>
          </div>
        </div>
      )}
    </AppShell>
  );
}
