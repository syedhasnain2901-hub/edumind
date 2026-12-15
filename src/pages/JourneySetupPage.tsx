import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { ProgressSteps } from '../components/shared/ProgressSteps';
import { VoltySvg } from '../components/volty/VoltySvg';
import { canonicalizeSubjectName, PAKISTANI_BOARDS_REGISTRY } from '../../shared/pakistaniSyllabusCatalog';
import {
  CORE_SUBJECTS,
  DAILY_GOAL_MINUTES,
  DAILY_GOAL_OPTIONS,
  GRADES,
  type GradeOption,
} from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import { saveRecommendedStartLevel } from '../services/journeyProgressService';
import { fetchBoardsFromAdminDb, fetchSyllabusFromAdminDb } from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';

interface BoardOption {
  code: string;
  name: string;
  province: string;
}

interface SkillCheckQuestion {
  id: string;
  type: 'mcq' | 'tf' | 'numeric';
  stem: string;
  options: string[];
  numeric?: { unit?: string };
  topic: string;
  difficulty: number;
}

export function JourneySetupPage() {
  const { user, profile, saveProfile } = useAuth();
  const { uiLanguage } = useLanguage();
  const { journeySetupDraft, setJourneySetupDraft, pushToast, recordError } = useAppStore();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [boards, setBoards] = useState<BoardOption[]>(
    PAKISTANI_BOARDS_REGISTRY.map((b) => ({ code: b.code, name: b.officialName, province: b.province })),
  );
  const [boardCode, setBoardCode] = useState<string>(
    journeySetupDraft.boardCode || profile?.board || 'FBISE',
  );
  const [grade, setGrade] = useState<GradeOption>(
    journeySetupDraft.grade || (profile?.grade as GradeOption) || '9',
  );
  const [subject, setSubject] = useState<string>(() => {
    const raw = canonicalizeSubjectName(journeySetupDraft.subject || profile?.subjects?.[0] || 'Physics');
    return (CORE_SUBJECTS as readonly string[]).includes(raw) ? raw : 'Physics';
  });
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<number>(
    profile?.dailyGoalMinutes || DAILY_GOAL_MINUTES,
  );
  const [activeSyllabusPayload, setActiveSyllabusPayload] = useState<unknown>(null);

  const [checkingSyllabus, setCheckingSyllabus] = useState(false);
  const [syllabusError, setSyllabusError] = useState<AppErrorInfo | null>(null);

  // Skill check state (Step 3 & 4)
  const [skillSessionId, setSkillSessionId] = useState<string>('');
  const [skillQuestions, setSkillQuestions] = useState<SkillCheckQuestion[]>([]);
  const [skillIndex, setSkillIndex] = useState(0);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [numericAns, setNumericAns] = useState('');
  const [skillLoading, setSkillLoading] = useState(false);
  const [skillSubmitting, setSkillSubmitting] = useState(false);
  const [skillError, setSkillError] = useState<AppErrorInfo | null>(null);
  const [skillFeedback, setSkillFeedback] = useState<{
    isCorrect: boolean;
    explanation: string;
  } | null>(null);
  const [skillResult, setSkillResult] = useState<{
    scorePct: number;
    correct: number;
    total: number;
    recommendedStartLevel: number;
  } | null>(null);
  const [savingSetup, setSavingSetup] = useState(false);

  // Load boards directly from Firestore Admin DB first, falling back to full registry
  useEffect(() => {
    let cancelled = false;
    const loadBoards = async () => {
      try {
        const dbBoards = await fetchBoardsFromAdminDb();
        if (!cancelled && dbBoards.length > 0) {
          setBoards(dbBoards.map((b) => ({ code: b.code, name: b.officialName, province: b.province })));
        }
      } catch {
        // keep full PAKISTANI_BOARDS_REGISTRY default
      }
    };
    void loadBoards();
    return () => {
      cancelled = true;
    };
  }, []);

  const startSkillCheck = async (resolvedSyllabus?: unknown) => {
    setSkillLoading(true);
    setSkillError(null);
    setSkillFeedback(null);
    setSelectedOpt(null);
    setNumericAns('');
    setSkillIndex(0);

    try {
      const syllabusToSend = resolvedSyllabus ?? activeSyllabusPayload ?? (await fetchSyllabusFromAdminDb(boardCode, grade, subject).catch(() => undefined));
      const res = await apiFetch<{
        ok: boolean;
        sessionId: string;
        questions: SkillCheckQuestion[];
      }>(
        '/api/level/start',
        {
          method: 'POST',
          body: JSON.stringify({
            board: boardCode,
            class: Number(grade),
            subject,
            level: 0,
            mode: 'skill-check',
            ...(syllabusToSend ? { syllabus: syllabusToSend } : {}),
          }),
        },
        uiLanguage,
      );

      setSkillSessionId(res.sessionId);
      setSkillQuestions(res.questions || []);
    } catch (err) {
      const info =
        err instanceof ApiClientError
          ? err.info
          : buildAppError('E-BANK-002', uiLanguage);
      setSkillError(info);
      recordError(info);
    } finally {
      setSkillLoading(false);
    }
  };

  const handleCheckSyllabusAndProceed = async () => {
    setCheckingSyllabus(true);
    setSyllabusError(null);

    try {
      const syllabus = await fetchSyllabusFromAdminDb(boardCode, grade, subject);
      setActiveSyllabusPayload(syllabus);
      setJourneySetupDraft({
        boardCode,
        grade,
        subject,
        mode: 'chapter',
      });
      setStep(3);
      void startSkillCheck(syllabus);
    } catch {
      const err = buildAppError('E-BANK-001', uiLanguage);
      setSyllabusError(err);
    } finally {
      setCheckingSyllabus(false);
    }
  };

  const handleSubmitSkillAnswer = async () => {
    const q = skillQuestions[skillIndex];
    if (!q || !skillSessionId) return;
    if (q.type !== 'numeric' && selectedOpt === null) return;
    if (q.type === 'numeric' && !numericAns.trim()) return;

    setSkillSubmitting(true);
    setSkillError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        isCorrect: boolean;
        explanation: string;
      }>(
        '/api/level/answer',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId: skillSessionId,
            questionId: q.id,
            selectedIndex: q.type !== 'numeric' ? selectedOpt : undefined,
            numericAnswer: q.type === 'numeric' ? Number(numericAns) : undefined,
          }),
        },
        uiLanguage,
      );

      setSkillFeedback({
        isCorrect: res.isCorrect,
        explanation: res.explanation,
      });
    } catch (err) {
      const info =
        err instanceof ApiClientError ? err.info : buildAppError('E-GAME-002', uiLanguage);
      setSkillError(info);
    } finally {
      setSkillSubmitting(false);
    }
  };

  const handleNextSkillQuestion = async () => {
    setSkillFeedback(null);
    setSelectedOpt(null);
    setNumericAns('');

    if (skillIndex + 1 < skillQuestions.length) {
      setSkillIndex((prev) => prev + 1);
      return;
    }

    // Finish skill check
    setSkillSubmitting(true);
    try {
      const fin = await apiFetch<{
        ok: boolean;
        scorePct: number;
        correct: number;
        total: number;
        recommendedStartLevel: number;
      }>(
        '/api/level/finish',
        {
          method: 'POST',
          body: JSON.stringify({ sessionId: skillSessionId }),
        },
        uiLanguage,
      );
      setSkillResult({
        scorePct: fin.scorePct,
        correct: fin.correct,
        total: fin.total,
        recommendedStartLevel: fin.recommendedStartLevel || 1,
      });
      setStep(4);
    } catch {
      setSkillResult({
        scorePct: 0,
        correct: 0,
        total: skillQuestions.length || 5,
        recommendedStartLevel: 1,
      });
      setStep(4);
    } finally {
      setSkillSubmitting(false);
    }
  };

  const handleFinishSetup = async (chosenStartLevel: number) => {
    setSavingSetup(true);
    try {
      setJourneySetupDraft({
        boardCode,
        grade,
        subject,
        mode: 'chapter',
      });

      if (user?.uid) {
        await Promise.all([
          saveRecommendedStartLevel({
            uid: user.uid,
            boardCode,
            grade,
            subject,
            startLevel: chosenStartLevel,
            dailyGoalMinutes,
          }),
          saveProfile({
            board: boardCode,
            grade,
            dailyGoalMinutes,
          }).catch(() => undefined),
        ]);
      }

      pushToast(`Journey ready for ${subject} starting at Level ${chosenStartLevel}!`, 'success');
      navigate('/journey');
    } catch {
      pushToast('Could not save your Journey setup. Please try again.', 'error');
    } finally {
      setSavingSetup(false);
    }
  };

  const currentSkillQ = skillQuestions[skillIndex];

  return (
    <AppShell>
      <div className="max-w-3xl mx-auto w-full bg-surface-container border border-surface-variant rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col gap-xl">
        <div className="flex items-center justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-md text-on-surface">Journey Setup</h1>
            <p className="text-body-sm text-on-surface-variant">
              Pick your board, class, subject, and take a quick 5-question skill check.
            </p>
          </div>
          <span className="font-label text-label-lg text-primary tabular-nums shrink-0">
            Step {step} of 4
          </span>
        </div>

        <ProgressSteps currentStep={step} totalSteps={4} />

        {/* STEP 1: Board & Class */}
        {step === 1 && (
          <div className="flex flex-col gap-xl">
            <div className="flex flex-col gap-md">
              <h2 className="font-headline text-title-lg text-on-surface">
                1. Select Education Board
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm max-h-64 overflow-y-auto pr-xs">
                {boards.map((b) => (
                  <button
                    key={b.code}
                    type="button"
                    onClick={() => {
                      setBoardCode(b.code);
                      setSyllabusError(null);
                    }}
                    className={`min-h-[48px] rounded-lg border px-md py-sm text-left flex flex-col gap-0.5 transition-colors ${
                      boardCode === b.code
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
                    }`}
                  >
                    <span className="font-label text-label-lg">{b.name}</span>
                    <span className="text-body-sm opacity-80">
                      {b.code} · {b.province}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-md">
              <h2 className="font-headline text-title-lg text-on-surface">
                Select Class (Grade 6–12)
              </h2>
              <div className="grid grid-cols-4 sm:grid-cols-7 gap-sm">
                {GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setGrade(g);
                      setSyllabusError(null);
                    }}
                    className={`min-h-[44px] rounded-full font-headline text-title-md transition-colors ${
                      grade === g
                        ? 'bg-accent text-on-accent'
                        : 'border border-surface-variant bg-surface text-on-surface hover:border-primary'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Subject & Daily Goal + Syllabus Check */}
        {step === 2 && (
          <div className="flex flex-col gap-xl">
            <div className="flex flex-col gap-md">
              <h2 className="font-headline text-title-lg text-on-surface">
                2. Choose Subject
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
                {CORE_SUBJECTS.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => {
                      setSubject(subj);
                      setSyllabusError(null);
                    }}
                    className={`min-h-[48px] rounded-lg border px-md py-sm text-left font-label text-label-lg transition-colors ${
                      subject === subj
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-md">
              <h2 className="font-headline text-title-lg text-on-surface">
                Daily Practice Goal
              </h2>
              <div className="grid grid-cols-3 gap-sm">
                {DAILY_GOAL_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setDailyGoalMinutes(mins)}
                    className={`min-h-[48px] rounded-full border font-label text-label-lg tabular-nums transition-colors ${
                      dailyGoalMinutes === mins
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
                    }`}
                  >
                    {mins} min / day
                  </button>
                ))}
              </div>
            </div>

            {syllabusError && (
              <div className="flex flex-col gap-sm">
                <ErrorBox error={syllabusError} />
                <button
                  type="button"
                  onClick={() => setSyllabusError(null)}
                  className="self-start min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
                >
                  Choose another subject
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP 3: 5-Question Skill Check */}
        {step === 3 && (
          <div className="flex flex-col gap-lg">
            <div className="flex items-center justify-between gap-sm">
              <h2 className="font-headline text-title-lg text-on-surface">
                3. 5-Question Skill Check ({subject})
              </h2>
              <span className="rounded-full bg-primary/10 text-primary px-md py-xs font-label text-label-sm tabular-nums">
                {skillQuestions.length > 0 ? `${skillIndex + 1} / ${skillQuestions.length}` : '0 / 5'}
              </span>
            </div>

            {skillLoading && <Loader label="Preparing 5 mixed-difficulty syllabus questions..." />}

            {!skillLoading && skillError && (
              <div className="flex flex-col gap-sm">
                <ErrorBox
                  error={skillError}
                  onRetry={() => void startSkillCheck()}
                />
                <button
                  type="button"
                  onClick={() => void handleFinishSetup(1)}
                  className="self-start min-h-[44px] rounded-full border border-primary text-primary px-xl py-sm font-label text-label-lg"
                >
                  Start at Level 1 instead
                </button>
              </div>
            )}

            {!skillLoading && !skillError && currentSkillQ && (
              <div className="rounded-xl bg-surface border border-surface-variant p-lg flex flex-col gap-md">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Topic: {currentSkillQ.topic}
                </span>
                <p className="font-headline text-title-lg text-on-surface">
                  {currentSkillQ.stem}
                </p>

                {currentSkillQ.type === 'numeric' ? (
                  <input
                    type="number"
                    step="any"
                    value={numericAns}
                    disabled={Boolean(skillFeedback)}
                    onChange={(e) => setNumericAns(e.target.value)}
                    placeholder={`Enter answer${currentSkillQ.numeric?.unit ? ` (${currentSkillQ.numeric.unit})` : ''}`}
                    className="min-h-[44px] rounded-lg border border-surface-variant bg-surface-container px-md text-body-md text-on-surface"
                  />
                ) : (
                  <div className="flex flex-col gap-xs">
                    {currentSkillQ.options.map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={Boolean(skillFeedback)}
                        onClick={() => setSelectedOpt(idx)}
                        className={`min-h-[44px] rounded-lg border px-md py-sm text-left font-body text-body-md transition-colors ${
                          selectedOpt === idx
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-surface-variant bg-surface-container text-on-surface hover:border-primary'
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}. {opt}
                      </button>
                    ))}
                  </div>
                )}

                {skillFeedback && (
                  <div
                    className={`rounded-lg p-md border ${
                      skillFeedback.isCorrect
                        ? 'bg-accent/15 border-accent text-on-surface'
                        : 'bg-error/10 border-error/30 text-on-surface'
                    }`}
                  >
                    <p className="font-headline text-title-md">
                      {skillFeedback.isCorrect ? 'Correct!' : 'Good try!'}
                    </p>
                    <p className="text-body-sm text-on-surface-variant mt-1">
                      {skillFeedback.explanation}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-sm pt-xs">
                  <button
                    type="button"
                    onClick={() => void handleFinishSetup(1)}
                    className="min-h-[44px] font-label text-label-md text-on-surface-variant underline"
                  >
                    Skip & start at Level 1
                  </button>

                  {!skillFeedback ? (
                    <button
                      type="button"
                      disabled={
                        skillSubmitting ||
                        (currentSkillQ.type === 'numeric' ? !numericAns.trim() : selectedOpt === null)
                      }
                      onClick={() => void handleSubmitSkillAnswer()}
                      className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-50"
                    >
                      {skillSubmitting ? 'Checking...' : 'Check'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleNextSkillQuestion()}
                      className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
                    >
                      {skillIndex + 1 < skillQuestions.length ? 'Next question' : 'See recommendation'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 4: Skill Check Result & Starting Level Choice */}
        {step === 4 && (
          <div className="rounded-xl bg-primary text-on-primary p-xl flex flex-col items-center text-center gap-md">
            <VoltySvg mood="happy" size={76} />
            <span className="font-label text-label-sm text-secondary tracking-wider">
              SKILL CHECK COMPLETE
            </span>
            <h2 className="font-headline text-headline-md text-on-primary">
              Recommended Start: Level {skillResult?.recommendedStartLevel ?? 1}
            </h2>
            <p className="text-body-md text-on-dark-muted max-w-md tabular-nums">
              You scored {skillResult?.correct ?? 0} / {skillResult?.total ?? 5} ({skillResult?.scorePct ?? 0}%) on {subject} (Class {grade}).
              {(skillResult?.recommendedStartLevel ?? 1) > 1
                ? ' You can jump straight to your recommended level or start from Level 1.'
                : ' Starting from Level 1 builds a rock-solid foundation.'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-md pt-sm">
              {(skillResult?.recommendedStartLevel ?? 1) > 1 && (
                <button
                  type="button"
                  disabled={savingSetup}
                  onClick={() => void handleFinishSetup(1)}
                  className="min-h-[44px] rounded-full border border-secondary/50 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
                >
                  Start at Level 1
                </button>
              )}
              <button
                type="button"
                disabled={savingSetup}
                onClick={() => void handleFinishSetup(skillResult?.recommendedStartLevel ?? 1)}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-2xl py-sm font-label text-label-lg"
              >
                {savingSetup
                  ? 'Saving...'
                  : `Start at Level ${skillResult?.recommendedStartLevel ?? 1}`}
              </button>
            </div>
          </div>
        )}

        {/* Wizard Footer Navigation */}
        {step < 3 && (
          <footer className="flex items-center justify-between gap-md pt-sm">
            <button
              type="button"
              onClick={() => {
                if (step === 1) navigate('/journey');
                else setStep(1);
              }}
              className="min-h-[44px] rounded-full border border-surface-variant text-on-surface px-xl py-sm font-label text-label-lg"
            >
              Back
            </button>

            {step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                disabled={checkingSyllabus}
                onClick={() => void handleCheckSyllabusAndProceed()}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-50"
              >
                {checkingSyllabus ? 'Checking syllabus...' : 'Start Skill Check'}
              </button>
            )}
          </footer>
        )}
      </div>
    </AppShell>
  );
}
