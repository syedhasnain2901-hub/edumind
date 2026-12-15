import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { collection, getDocs, limit, query, where, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { AppShell } from '../components/layout/AppShell';
import { EmptyState } from '../components/shared/EmptyState';
import { Loader } from '../components/shared/Loader';
import { ErrorBox } from '../components/shared/ErrorBox';
import { buildAppError, type AppErrorInfo } from '../config/errors';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../lib/firebase';
import { ApiClientError, apiFetch } from '../services/api';
import { getLocalIsoDate } from '../services/journeyProgressService';
import { fetchUserMaterials, type MaterialRecord } from '../services/materialService';
import { useAppStore } from '../store/AppStoreContext';

type QuizViewState = 'setupEmpty' | 'setup' | 'loading' | 'question' | 'result';

interface QuizQuestionItem {
  type: 'mcq' | 'short';
  stem: string;
  options: string[];
  correct: number;
  model_answer: string;
  key_points: string[];
  explanation: string;
  topic: string;
  difficulty: number;
  evidence: string[];
  page: number;
}

interface QuestionAttemptState {
  selectedOption?: number;
  shortAnswerText?: string;
  isSubmitted: boolean;
  isCorrect?: boolean;
  gradingResult?: {
    score: number;
    confidence: number;
    needsReview: boolean;
  };
}

export function QuizPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const requestedMaterialId = searchParams.get('materialId') || '';
  const { user, profile, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { recordError } = useAppStore();

  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>(requestedMaterialId);
  const [viewState, setViewState] = useState<QuizViewState>('setupEmpty');
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [questionType, setQuestionType] = useState<'mcq' | 'short' | 'mixed'>('mcq');

  const [questions, setQuestions] = useState<QuizQuestionItem[]>([]);
  const [quizRunId, setQuizRunId] = useState<string>(() => Date.now().toString(36));
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [attemptsMap, setAttemptsMap] = useState<Record<number, QuestionAttemptState>>({});
  const [isGrading, setIsGrading] = useState<boolean>(false);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!user?.uid) return;
      try {
        const list = await fetchUserMaterials(user.uid);
        if (cancelled) return;
        const ready = list.filter((m) => m.status === 'ready');
        setMaterials(ready);
        if (ready.length > 0) {
          const matched =
            ready.find((m) => m.id === requestedMaterialId) ||
            ready.find((m) => m.id === profile?.activeMaterialId) ||
            ready[0];
          setSelectedMaterialId(matched.id);
          setViewState('setup');

          const savedKey = `edumind_quiz_state_${matched.id}`;
          const cached = localStorage.getItem(savedKey);
          if (cached) {
            try {
              const parsed = JSON.parse(cached) as {
                questions: QuizQuestionItem[];
                currentIndex: number;
                attemptsMap: Record<number, QuestionAttemptState>;
              };
              if (Array.isArray(parsed.questions) && parsed.questions.length > 0) {
                setQuestions(parsed.questions);
                setCurrentIndex(parsed.currentIndex || 0);
                setAttemptsMap(parsed.attemptsMap || {});
                setViewState('question');
              }
            } catch {
              // ignore cache parse error
            }
          }
        } else {
          setViewState('setupEmpty');
        }
      } catch {
        setViewState('setupEmpty');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [profile?.activeMaterialId, requestedMaterialId, user?.uid]);

  useEffect(() => {
    if (viewState === 'question' && questions.length > 0 && selectedMaterialId) {
      const savedKey = `edumind_quiz_state_${selectedMaterialId}`;
      localStorage.setItem(
        savedKey,
        JSON.stringify({
          questions,
          currentIndex,
          attemptsMap,
        }),
      );
    }
  }, [viewState, questions, currentIndex, attemptsMap, selectedMaterialId]);

  const handleStartQuiz = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !selectedMaterialId) return;
    setErrorInfo(null);
    setViewState('loading');

    try {
      const chunkSnap = await getDocs(
        query(
          collection(db, 'chunks'),
          where('uid', '==', user.uid),
          where('materialId', '==', selectedMaterialId),
          limit(500),
        ),
      );
      const rawChunks = chunkSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            chunkId: d.id,
            page: Number(data.page || 1),
            heading: String(data.heading || ''),
            text: String(data.text || ''),
          };
        })
        .filter((c) => c.text.trim().length > 0);

      if (rawChunks.length === 0) {
        throw new ApiClientError(buildAppError('E-QUIZ-002', uiLanguage));
      }

      const selectedMat = materials.find((m) => m.id === selectedMaterialId);
      const data = await apiFetch<{ ok: boolean; data?: { questions?: QuizQuestionItem[] } }>(
        '/api/ai/quiz/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            chunks: rawChunks,
            materialTitle: selectedMat?.title || 'Study Material',
            count: questionCount,
            difficulty,
            questionType,
          }),
        },
        uiLanguage,
      );

      if (!data.data?.questions) {
        throw new ApiClientError(buildAppError('E-QUIZ-002', uiLanguage));
      }

      const generatedQuestions = data.data.questions;
      setQuizRunId(Date.now().toString(36));
      setQuestions(generatedQuestions);
      setCurrentIndex(0);
      setAttemptsMap({});
      setViewState('question');
    } catch (err: unknown) {
      const appErr =
        err instanceof ApiClientError
          ? err.info
          : err && typeof err === 'object' && 'code' in err
            ? (err as AppErrorInfo)
            : buildAppError('E-QUIZ-002', uiLanguage);
      setErrorInfo(appErr);
      recordError(appErr);
      setViewState('setup');
    }
  };

  const handleSelectOption = (optionIndex: number) => {
    const currentAttempt = attemptsMap[currentIndex] || { isSubmitted: false };
    if (currentAttempt.isSubmitted) return;
    setAttemptsMap({
      ...attemptsMap,
      [currentIndex]: {
        ...currentAttempt,
        selectedOption: optionIndex,
      },
    });
  };

  const handleShortAnswerChange = (text: string) => {
    const currentAttempt = attemptsMap[currentIndex] || { isSubmitted: false };
    if (currentAttempt.isSubmitted) return;
    setAttemptsMap({
      ...attemptsMap,
      [currentIndex]: {
        ...currentAttempt,
        shortAnswerText: text,
      },
    });
  };

  const handleSubmitAnswer = async () => {
    const q = questions[currentIndex];
    const currentAttempt = attemptsMap[currentIndex];
    if (!currentAttempt || currentAttempt.isSubmitted) return;

    if (q.type === 'mcq') {
      if (currentAttempt.selectedOption === undefined) return;
      const isCorrect = currentAttempt.selectedOption === q.correct;
      const updated = {
        ...attemptsMap,
        [currentIndex]: {
          ...currentAttempt,
          isSubmitted: true,
          isCorrect,
        },
      };
      setAttemptsMap(updated);
      checkQuizCompletion(updated);
    } else {
      if (!currentAttempt.shortAnswerText || currentAttempt.shortAnswerText.trim().length === 0) return;
      setIsGrading(true);
      setErrorInfo(null);

      try {
        const data = await apiFetch<{
          ok: boolean;
          data?: { score: number; confidence: number; needsReview: boolean };
        }>(
          '/api/ai/quiz/grade-short',
          {
            method: 'POST',
            body: JSON.stringify({
              stem: q.stem,
              modelAnswer: q.model_answer,
              keyPoints: q.key_points,
              studentAnswer: currentAttempt.shortAnswerText,
            }),
          },
          uiLanguage,
        );
        if (!data.data) {
          throw new ApiClientError(buildAppError('E-QUIZ-003', uiLanguage));
        }

        const gradingResult = data.data;
        const isCorrect = gradingResult.score >= 0.6 || gradingResult.needsReview;

        const updated = {
          ...attemptsMap,
          [currentIndex]: {
            ...currentAttempt,
            isSubmitted: true,
            isCorrect,
            gradingResult,
          },
        };
        setAttemptsMap(updated);
        setIsGrading(false);
        checkQuizCompletion(updated);
      } catch (err: unknown) {
        setIsGrading(false);
        const appErr =
          err instanceof ApiClientError
            ? err.info
            : err && typeof err === 'object' && 'code' in err
              ? (err as AppErrorInfo)
              : buildAppError('E-QUIZ-003', uiLanguage);
        setErrorInfo(appErr);
        recordError(appErr);
      }
    }
  };

  const checkQuizCompletion = (updatedMap: Record<number, QuestionAttemptState>) => {
    const allAnswered = questions.every((_, idx) => updatedMap[idx]?.isSubmitted);
    if (allAnswered) {
      void saveQuizAttempt(updatedMap);
    }
  };

  const saveQuizAttempt = async (finalMap: Record<number, QuestionAttemptState>) => {
    if (!user || !selectedMaterialId) return;
    let correctCount = 0;
    const weakTopicsSet = new Set<string>();

    questions.forEach((q, idx) => {
      const att = finalMap[idx];
      if (att?.isCorrect) {
        correctCount++;
      } else {
        if (q.topic) weakTopicsSet.add(q.topic);
      }
    });

    const scorePct = Math.round((correctCount / Math.max(1, questions.length)) * 100);
    const weakTopics = Array.from(weakTopicsSet);

    const answersPayload = questions.map((q, idx) => ({
      topic: q.topic || 'General',
      isCorrect: Boolean(finalMap[idx]?.isCorrect),
    }));
    const selectedMat = materials.find((m) => m.id === selectedMaterialId);

    try {
      await setDoc(doc(collection(db, 'attempts')), {
        uid: user.uid,
        quizId: `Q_${selectedMaterialId}`,
        materialId: selectedMaterialId,
        score: correctCount,
        scorePct,
        total: questions.length,
        correctCount,
        weakTopics,
        answers: answersPayload,
        createdAt: serverTimestamp(),
      });
      localStorage.removeItem(`edumind_quiz_state_${selectedMaterialId}`);
    } catch {
      // non-blocking
    }

    try {
      await apiFetch(
        '/api/rewards/insights/upload-attempt',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: `UP-${selectedMaterialId}-${quizRunId}`,
            materialId: selectedMaterialId,
            materialTitle: selectedMat?.title || 'Study Material',
            localDate: getLocalIsoDate(),
            elapsedMinutes: Math.max(1, Math.round(questions.length * 0.5)),
            answers: answersPayload,
          }),
        },
        uiLanguage,
      );
      await refreshUserStats();
    } catch {
      // non-blocking
    }

    setViewState('result');
  };

  const handleNextQuestion = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex(currentIndex + 1);
    } else {
      setViewState('result');
    }
  };

  const handleRetryQuiz = () => {
    localStorage.removeItem(`edumind_quiz_state_${selectedMaterialId}`);
    setQuestions([]);
    setCurrentIndex(0);
    setAttemptsMap({});
    setViewState('setup');
  };

  const handlePracticeJourney = () => {
    navigate('/journey');
  };

  const handleAddToPlan = (weakTopics: string[]) => {
    localStorage.setItem('edumind_planner_preload', JSON.stringify(weakTopics));
    navigate('/planner');
  };

  const totalQ = questions.length;
  const correctCount = questions.filter((_, idx) => attemptsMap[idx]?.isCorrect).length;
  const scorePct = totalQ > 0 ? Math.round((correctCount / totalQ) * 100) : 0;
  const weakTopicsList = Array.from(
    new Set(
      questions
        .filter((_, idx) => !attemptsMap[idx]?.isCorrect)
        .map((q) => q.topic)
        .filter(Boolean),
    ),
  );

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md mb-xl">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            QUIZ
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Practice questions generated exclusively from your uploaded study material.
          </p>
        </div>
      </section>

      {errorInfo && <div className="mb-lg"><ErrorBox error={errorInfo} onRetry={() => setErrorInfo(null)} /></div>}

      {viewState === 'setupEmpty' && (
        <EmptyState
          icon="upload_file"
          title="No study material yet"
          description="Upload a PDF in Notes Maker first to generate a quiz from your chapters."
          actionLabel="Go to Notes Maker"
          actionTo="/notes"
        />
      )}

      {viewState === 'setup' && (
        <form onSubmit={handleStartQuiz} className="max-w-2xl bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
          {materials.length > 0 && (
            <div className="flex flex-col gap-xs">
              <label htmlFor="quiz-material-select" className="font-label text-label-lg text-on-surface">
                Study material
              </label>
              <select
                id="quiz-material-select"
                value={selectedMaterialId}
                onChange={(e) => {
                  setSelectedMaterialId(e.target.value);
                  setQuestions([]);
                  setAttemptsMap({});
                  setCurrentIndex(0);
                }}
                className="min-h-[44px] rounded-full border border-surface-variant bg-surface px-md py-xs font-body text-body-md text-on-surface focus:border-primary focus:outline-none"
              >
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.pagesRead} pp, {m.chunkCount} chunks)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-lg text-on-surface">Number of questions</span>
            <div className="flex flex-wrap gap-sm">
              {[5, 10, 15].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setQuestionCount(cnt)}
                  className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-lg ${
                    questionCount === cnt
                      ? 'bg-primary text-on-primary'
                      : 'border border-surface-variant bg-surface text-on-surface'
                  }`}
                >
                  {cnt} questions
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-lg text-on-surface">Difficulty</span>
            <div className="flex flex-wrap gap-sm">
              {(['easy', 'medium', 'hard'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-lg capitalize ${
                    difficulty === d
                      ? 'bg-primary text-on-primary'
                      : 'border border-surface-variant bg-surface text-on-surface'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-lg text-on-surface">Question type</span>
            <div className="flex flex-wrap gap-sm">
              {(['mcq', 'short', 'mixed'] as const).map((qt) => (
                <button
                  key={qt}
                  type="button"
                  onClick={() => setQuestionType(qt)}
                  className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-lg uppercase ${
                    questionType === qt
                      ? 'bg-secondary text-on-secondary'
                      : 'border border-surface-variant bg-surface text-on-surface'
                  }`}
                >
                  {qt}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="min-h-[44px] self-start rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg hover:scale-105 transition-transform"
          >
            Generate quiz
          </button>
        </form>
      )}

      {viewState === 'loading' && (
        <div className="bg-surface-container border border-surface-variant rounded-xl p-2xl shadow-sm text-center">
          <Loader label="Generating stratified questions from your material and running ML verification gate..." />
        </div>
      )}

      {viewState === 'question' && questions.length > 0 && (() => {
        const q = questions[currentIndex];
        const attempt = attemptsMap[currentIndex] || { isSubmitted: false };
        const isLast = currentIndex === questions.length - 1;

        return (
          <div className="max-w-3xl bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
            <div className="flex items-center justify-between text-body-sm text-on-surface-variant">
              <span className="font-label text-label-lg text-primary">
                Question {currentIndex + 1} of {questions.length}
              </span>
              <span className="rounded-full bg-secondary/20 text-on-surface px-md py-xs text-label-sm">
                Topic: {q.topic} (p. {q.page})
              </span>
            </div>

            <h2 className="font-headline text-headline-md text-on-surface text-balance">
              {q.stem}
            </h2>

            {q.type === 'mcq' ? (
              <div className="flex flex-col gap-sm">
                {q.options.map((opt, oIdx) => {
                  const isSelected = attempt.selectedOption === oIdx;
                  const isCorrectTarget = attempt.isSubmitted && oIdx === q.correct;
                  const isWrongTarget = attempt.isSubmitted && isSelected && !attempt.isCorrect;

                  let btnStyle = 'border-surface-variant bg-surface text-on-surface';
                  if (attempt.isSubmitted) {
                    if (isCorrectTarget) btnStyle = 'bg-accent/40 border-accent text-on-surface font-bold';
                    else if (isWrongTarget) btnStyle = 'bg-error/20 border-error text-error';
                  } else if (isSelected) {
                    btnStyle = 'bg-primary text-on-primary border-primary';
                  }

                  return (
                    <button
                      key={oIdx}
                      type="button"
                      disabled={attempt.isSubmitted}
                      onClick={() => handleSelectOption(oIdx)}
                      className={`min-h-[44px] w-full text-left rounded-lg border p-md font-body text-body-md transition-colors ${btnStyle}`}
                    >
                      <span className="font-label mr-sm">{String.fromCharCode(65 + oIdx)}.</span> {opt}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-md">
                <textarea
                  rows={4}
                  disabled={attempt.isSubmitted}
                  value={attempt.shortAnswerText || ''}
                  onChange={(e) => handleShortAnswerChange(e.target.value)}
                  placeholder="Type your answer here in your own words..."
                  className="w-full rounded-lg border border-surface-variant bg-surface p-md text-body-md text-on-surface focus:border-primary focus:outline-none"
                />
                {attempt.isSubmitted && (
                  <div className="rounded-lg bg-surface p-md border border-surface-variant flex flex-col gap-sm">
                    <p className="font-label text-label-lg text-primary">Model Answer & Key Points:</p>
                    <p className="text-body-md text-on-surface">{q.model_answer}</p>
                    <ul className="list-disc list-inside text-body-sm text-on-surface-variant">
                      {q.key_points.map((kp, kpIdx) => (
                        <li key={kpIdx}>{kp}</li>
                      ))}
                    </ul>
                    {attempt.gradingResult && (
                      <div className="flex items-center gap-md pt-xs">
                        <span className="font-label text-label-sm text-on-surface">
                          Score: {Math.round(attempt.gradingResult.score * 100)}% (Confidence: {Math.round(attempt.gradingResult.confidence * 100)}%)
                        </span>
                        {attempt.gradingResult.needsReview && (
                          <span className="rounded-full bg-secondary/30 text-on-secondary px-sm py-xs text-label-sm">
                            Needs your review
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {attempt.isSubmitted && (
              <div className="rounded-lg bg-surface p-md border border-surface-variant flex flex-col gap-xs">
                <span className="font-label text-label-lg text-primary">Explanation</span>
                <p className="text-body-md text-on-surface-variant">{q.explanation}</p>
              </div>
            )}

            <div className="flex items-center justify-between pt-md border-t border-surface-variant">
              <div className="flex items-center gap-sm">
                {currentIndex > 0 && (
                  <button
                    type="button"
                    onClick={() => setCurrentIndex(currentIndex - 1)}
                    className="min-h-[44px] rounded-full border border-surface-variant px-lg py-sm font-label text-label-md text-on-surface"
                  >
                    Previous
                  </button>
                )}
              </div>

              {!attempt.isSubmitted ? (
                <button
                  type="button"
                  disabled={
                    isGrading ||
                    (q.type === 'mcq' && attempt.selectedOption === undefined) ||
                    (q.type === 'short' && (!attempt.shortAnswerText || attempt.shortAnswerText.trim().length === 0))
                  }
                  onClick={() => void handleSubmitAnswer()}
                  className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-50"
                >
                  {isGrading ? 'Grading with AI...' : 'Submit answer'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleNextQuestion}
                  className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
                >
                  {isLast ? 'View results' : 'Next question'}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {viewState === 'result' && (
        <div className="max-w-3xl bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-xl">
          <div className="flex flex-col items-center justify-center gap-md text-center">
            <div className="w-32 h-32 rounded-full border-8 border-accent flex flex-col items-center justify-center bg-primary text-on-primary shadow-md">
              <span className="font-headline text-display-lg-mobile">{scorePct}%</span>
              <span className="font-label text-label-sm text-secondary">{correctCount} / {totalQ} correct</span>
            </div>
            <h2 className="font-headline text-headline-lg text-on-surface">QUIZ COMPLETED</h2>
            <p className="text-body-md text-on-surface-variant max-w-prose">
              Attempt successfully saved to your study records. Review your answers and weak topics below.
            </p>
          </div>

          {weakTopicsList.length > 0 && (
            <div className="flex flex-col gap-sm rounded-lg bg-surface p-lg border border-surface-variant">
              <h3 className="font-headline text-title-lg text-on-surface">Weak topics to review</h3>
              <div className="flex flex-wrap gap-sm">
                {weakTopicsList.map((wt, wtIdx) => (
                  <span key={wtIdx} className="rounded-full bg-error/10 text-error px-md py-xs font-label text-label-sm border border-error/30">
                    {wt}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-md pt-md border-t border-surface-variant">
            <button
              type="button"
              onClick={handleRetryQuiz}
              className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
            >
              Retry quiz
            </button>
            <button
              type="button"
              onClick={handlePracticeJourney}
              className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-xl py-sm font-label text-label-lg"
            >
              Practice weak topics in Journey
            </button>
            <button
              type="button"
              onClick={() => handleAddToPlan(weakTopicsList)}
              className="min-h-[44px] rounded-full border border-primary text-primary px-xl py-sm font-label text-label-lg hover:bg-primary/10"
            >
              Add weak topics to my plan
            </button>
          </div>
        </div>
      )}

      <p className="text-body-sm text-on-surface-variant text-center mt-2xl">
        AI can make mistakes. Verify with your textbook.
      </p>
    </AppShell>
  );
}
