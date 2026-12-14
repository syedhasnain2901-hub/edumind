import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { EmptyState } from '../components/shared/EmptyState';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { VoltySvg } from '../components/volty/VoltySvg';
import { buildAppError, type AppErrorInfo } from '../config/errors';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { ApiClientError, apiFetch } from '../services/api';
import { useAppStore } from '../store/AppStoreContext';

type InsightsTab = 'journey' | 'uploads';

interface ComputedTopicInsight {
  topic: string;
  source: 'journey' | 'uploads';
  attempts: number;
  correct: number;
  eligible: boolean;
  smoothedAccuracy: number | null;
  strengthPct: number | null;
  isWeak: boolean;
  intervalDays: number;
  nextReviewAt: string;
  subject?: string;
  board?: string;
  grade?: string;
  materialId?: string;
  materialTitle?: string;
}

interface InsightsResponse {
  ok: boolean;
  minAttemptsRequired: number;
  weakThreshold: number;
  spacedRepetitionDays: number[];
  journeyTopics: ComputedTopicInsight[];
  uploadTopics: ComputedTopicInsight[];
}

export function ProgressInsightsPage() {
  const { user, userStats, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { recordError } = useAppStore();

  const [tab, setTab] = useState<InsightsTab>('journey');
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);
  const [journeyTopics, setJourneyTopics] = useState<ComputedTopicInsight[]>([]);
  const [uploadTopics, setUploadTopics] = useState<ComputedTopicInsight[]>([]);
  const [spacedDays, setSpacedDays] = useState<number[]>([1, 3, 7, 14]);
  const [minAttempts, setMinAttempts] = useState<number>(5);

  const loadInsights = useCallback(async () => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorInfo(null);
    try {
      const [res] = await Promise.all([
        apiFetch<InsightsResponse>('/api/rewards/insights', {}, uiLanguage),
        refreshUserStats(),
      ]);
      setJourneyTopics(Array.isArray(res.journeyTopics) ? res.journeyTopics : []);
      setUploadTopics(Array.isArray(res.uploadTopics) ? res.uploadTopics : []);
      if (Array.isArray(res.spacedRepetitionDays) && res.spacedRepetitionDays.length > 0) {
        setSpacedDays(res.spacedRepetitionDays);
      }
      if (typeof res.minAttemptsRequired === 'number') {
        setMinAttempts(res.minAttemptsRequired);
      }
    } catch (err) {
      const info = err instanceof ApiClientError ? err.info : buildAppError('E-NET-001', uiLanguage);
      setErrorInfo(info);
      recordError(info);
    } finally {
      setLoading(false);
    }
  }, [recordError, refreshUserStats, uiLanguage, user?.uid]);

  useEffect(() => {
    void loadInsights();
  }, [loadInsights]);

  const activeList = tab === 'journey' ? journeyTopics : uploadTopics;
  const eligibleTopics = useMemo(
    () => activeList.filter((t) => t.eligible),
    [activeList],
  );
  const baselineTopics = useMemo(
    () => activeList.filter((t) => !t.eligible),
    [activeList],
  );
  const weakTopics = useMemo(
    () => eligibleTopics.filter((t) => t.isWeak),
    [eligibleTopics],
  );

  const [coachMessageByTab, setCoachMessageByTab] = useState<Partial<Record<InsightsTab, string>>>({});

  useEffect(() => {
    let cancelled = false;
    async function loadCoachAdvice() {
      if (!user?.uid || weakTopics.length === 0) return;
      try {
        const res = await apiFetch<{
          ok: boolean;
          data?: { message: string; focus: string[] };
        }>(
          '/api/ai/insights/coach',
          {
            method: 'POST',
            body: JSON.stringify({
              weakTopics: weakTopics.slice(0, 5).map((w) => ({
                topic: w.topic,
                accuracyPct: w.strengthPct ?? 0,
                attempts: w.attempts,
              })),
              overallAccuracyPct: userStats.accuracyPct,
            }),
          },
          uiLanguage,
        );
        if (!cancelled && res.data?.message) {
          setCoachMessageByTab((prev) => ({ ...prev, [tab]: res.data!.message }));
        }
      } catch {
        // Keep deterministic recommendation fallback if coach request fails
      }
    }
    void loadCoachAdvice();
    return () => {
      cancelled = true;
    };
  }, [tab, uiLanguage, user?.uid, userStats.accuracyPct, weakTopics]);

  const voltyRecommendation = useMemo(() => {
    if (weakTopics.length > 0) {
      if (coachMessageByTab[tab]) {
        return coachMessageByTab[tab]!;
      }
      const names = weakTopics
        .slice(0, 2)
        .map((w) => w.topic)
        .join(' and ');
      return `Focus next on ${names}. Revisit weak topics on a ${spacedDays.join(', ')} day spaced-repetition schedule to strengthen recall.`;
    }
    if (eligibleTopics.length > 0) {
      return `All measured topics in ${tab === 'journey' ? 'Journey topics' : 'My uploads'} are at 60%+ smoothed strength! Keep practicing on the ${spacedDays.join(', ')} day intervals.`;
    }
    if (baselineTopics.length > 0) {
      return `Practice each topic at least ${minAttempts} times so smoothed strength ((correct + 2) / (attempts + 4)) can be reliably measured.`;
    }
    return tab === 'journey'
      ? 'Play a Journey level or Quick Quiz to measure your syllabus topic strength.'
      : 'Complete a Quiz from your uploaded PDF notes to track strengths on your own material.';
  }, [baselineTopics.length, coachMessageByTab, eligibleTopics.length, minAttempts, spacedDays, tab, weakTopics]);

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            PROGRESS &amp; INSIGHTS
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Syllabus topics and your uploaded-material quizzes stay strictly separated.
          </p>
        </div>

        <nav
          aria-label="Insights source tabs"
          className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant p-xs self-start sm:self-auto"
        >
          {(
            [
              { id: 'journey', label: 'Journey topics' },
              { id: 'uploads', label: 'My uploads' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-lg transition-colors ${
                tab === item.id
                  ? 'bg-accent text-on-accent'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </section>

      {loading && <Loader label="Loading your study insights..." />}

      {errorInfo && <ErrorBox error={errorInfo} onRetry={() => void loadInsights()} />}

      {/* Three Stat Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-lg">
        <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-xs">
          <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
            ACCURACY
          </span>
          <span className="font-headline text-display-lg-mobile text-on-surface tabular-nums">
            {userStats.accuracyPct}%
          </span>
        </article>

        <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-xs">
          <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
            LEVELS COMPLETED
          </span>
          <span className="font-headline text-display-lg-mobile text-on-surface tabular-nums">
            {userStats.levelsCompleted}
          </span>
        </article>

        <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-xs">
          <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
            HINTS USED
          </span>
          <span className="font-headline text-display-lg-mobile text-on-surface tabular-nums">
            {userStats.hintsUsed}
          </span>
        </article>
      </section>

      {/* Topic Strength + Recommendations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-stretch">
        <article className="lg:col-span-7 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider uppercase">
              {tab === 'journey' ? 'JOURNEY TOPICS STRENGTH' : 'MY UPLOADS TOPICS STRENGTH'}
            </h2>
            <span className="font-label text-label-sm text-on-surface-variant">
              Measured after {minAttempts}+ attempts
            </span>
          </div>

          {activeList.length === 0 ? (
            <EmptyState
              icon="bar_chart"
              title={
                tab === 'journey'
                  ? 'No Journey topics practiced yet'
                  : 'No uploaded-material topics practiced yet'
              }
              description={
                tab === 'journey'
                  ? 'Finish a Journey level or Quick Quiz to measure your syllabus topic strength.'
                  : 'Generate and finish a Quiz from your uploaded PDF material to track topics here.'
              }
              actionLabel={tab === 'journey' ? 'Open Journey' : 'Open Quiz'}
              actionTo={tab === 'journey' ? '/journey' : '/quiz'}
            />
          ) : (
            <div className="flex flex-col gap-md">
              {eligibleTopics.length > 0 && (
                <div className="flex flex-col gap-md">
                  {eligibleTopics.map((item) => {
                    const pct = item.strengthPct ?? 0;
                    const practicePath =
                      tab === 'journey'
                        ? '/journey'
                        : item.materialId
                          ? `/quiz?materialId=${encodeURIComponent(item.materialId)}`
                          : '/quiz';
                    return (
                      <div
                        key={item.topic}
                        className="rounded-xl bg-surface border border-surface-variant p-md flex flex-col gap-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-sm">
                          <div className="flex flex-col">
                            <div className="flex items-center gap-xs">
                              <span className="font-label text-label-lg text-on-surface">
                                {item.topic}
                              </span>
                              {item.isWeak && (
                                <span className="rounded-full bg-error/15 text-error px-sm py-0.5 font-label text-[11px] font-semibold">
                                  Weak
                                </span>
                              )}
                            </div>
                            <span className="text-body-sm text-on-surface-variant tabular-nums">
                              {item.attempts} attempts ({item.correct}/{item.attempts} correct) · Review in {item.intervalDays}{' '}
                              {item.intervalDays === 1 ? 'day' : 'days'} ({new Date(item.nextReviewAt).toLocaleDateString()})
                            </span>
                          </div>

                          <div className="flex items-center gap-sm">
                            <span
                              className={`font-headline text-title-md tabular-nums ${
                                item.isWeak ? 'text-error' : 'text-primary'
                              }`}
                            >
                              {pct}%
                            </span>
                            {item.isWeak && (
                              <Link
                                to={practicePath}
                                className="min-h-[36px] inline-flex items-center rounded-full bg-primary text-on-primary px-md font-label text-label-sm"
                              >
                                Practice now
                              </Link>
                            )}
                          </div>
                        </div>

                        <div className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.isWeak ? 'bg-error' : 'bg-primary'
                            }`}
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {baselineTopics.length > 0 && (
                <div className="pt-sm border-t border-surface-variant flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
                    BUILDING BASELINE (NEEDS {minAttempts} ATTEMPTS FOR STRENGTH SCORE)
                  </span>
                  <div className="flex flex-wrap gap-xs">
                    {baselineTopics.map((item) => (
                      <span
                        key={item.topic}
                        className="rounded-full bg-surface border border-surface-variant text-on-surface-variant px-md py-xs font-label text-label-sm tabular-nums"
                      >
                        {item.topic} · {item.attempts}/{minAttempts} attempts
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </article>

        <article className="lg:col-span-5 bg-primary text-on-primary rounded-xl p-xl shadow-sm flex flex-col justify-between gap-lg">
          <div className="flex flex-col gap-md">
            <h2 className="font-label text-label-sm text-secondary tracking-wider">
              VOLTY RECOMMENDS
            </h2>

            <div className="flex items-center gap-md">
              <VoltySvg mood="talk" size={76} className="shrink-0" />
              <div className="rounded-xl rounded-bl-sm bg-on-primary/10 px-md py-sm">
                <p className="text-body-sm text-on-primary">{voltyRecommendation}</p>
              </div>
            </div>

            {weakTopics.length > 0 && (
              <div className="rounded-xl bg-on-primary/10 p-md flex flex-col gap-xs">
                <span className="font-label text-label-sm text-secondary tracking-wider">
                  WEAK TOPICS TO REVISE ({weakTopics.length})
                </span>
                {weakTopics.map((wt) => (
                  <div
                    key={wt.topic}
                    className="flex items-center justify-between gap-sm text-body-sm text-on-primary"
                  >
                    <span className="truncate">
                      {wt.topic} ({wt.attempts} attempts · {wt.strengthPct}%)
                    </span>
                    <span className="font-label text-label-sm text-accent shrink-0">
                      {wt.intervalDays}d retry
                    </span>
                  </div>
                ))}
              </div>
            )}

            <p className="text-body-sm text-on-dark-muted">
              Spaced-repetition retry intervals: {spacedDays.join(', ')} days.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-sm">
            <Link
              to="/planner"
              onClick={() => {
                const payload = weakTopics.map((w) => w.topic);
                try {
                  localStorage.setItem('edumind_planner_preload', JSON.stringify(payload));
                } catch {
                  // ignore storage errors
                }
              }}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
            >
              Create revision plan
            </Link>
            <Link
              to={tab === 'journey' ? '/journey' : '/quiz'}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-xl py-sm font-label text-label-lg hover:bg-on-primary/10"
            >
              Practice now
            </Link>
          </div>
        </article>
      </section>
    </AppShell>
  );
}
