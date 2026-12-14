import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  fetchDashboardSnapshot,
  type DashboardReadSnapshot,
} from '../services/userDataService';
import { useAppStore } from '../store/AppStoreContext';

const EMPTY_SNAPSHOT: DashboardReadSnapshot = {
  materials: [],
  plans: [],
  progress: [],
  attempts: [],
};

export function DashboardPage() {
  const { user, profile, userStats, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { isOnline, recordError } = useAppStore();

  const [snapshot, setSnapshot] = useState<DashboardReadSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AppErrorInfo | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    if (!isOnline) {
      const offlineErr = buildAppError('NETWORK_OFFLINE', uiLanguage);
      setError(offlineErr);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [data] = await Promise.all([
        fetchDashboardSnapshot(user.uid),
        refreshUserStats(),
      ]);
      setSnapshot(data);
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setLoading(false);
    }
  }, [isOnline, recordError, refreshUserStats, uiLanguage, user?.uid]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const trimmedName = profile?.displayName?.trim() || '';
  const greeting = trimmedName ? `Welcome back, ${trimmedName}` : 'Welcome back';

  const isEmptyDashboard =
    !loading &&
    !error &&
    snapshot.materials.length === 0 &&
    snapshot.plans.length === 0 &&
    snapshot.progress.length === 0;

  const activeProgress = snapshot.progress[0] || null;
  const activeMaterial =
    snapshot.materials.find((m) => m.id === profile?.activeMaterialId) ||
    snapshot.materials[0] ||
    null;
  const activePlan = snapshot.plans[0] || null;

  const completedLevels = activeProgress
    ? Math.max(0, Math.min(50, activeProgress.completedLevels))
    : 0;
  const currentLevel = activeProgress
    ? Math.max(1, Math.min(50, activeProgress.currentLevel))
    : 1;
  const progressPct = Math.round((completedLevels / 50) * 100);
  const previewStart = Math.max(1, Math.min(47, currentLevel));
  const previewNodes = [previewStart, previewStart + 1, previewStart + 2, previewStart + 3];

  const zoneLabel =
    currentLevel <= 10
      ? 'ZONE 1 · FOUNDATION'
      : currentLevel <= 20
        ? 'ZONE 2 · CORE PRACTICE'
        : currentLevel <= 30
          ? 'ZONE 3 · DEEP APPLICATION'
          : currentLevel <= 40
            ? 'ZONE 4 · EXAM CHALLENGE'
            : 'ZONE 5 · MASTERY';

  const avgQuizPct =
    snapshot.attempts.length > 0
      ? Math.round(
          snapshot.attempts.reduce((sum, item) => {
            const pct =
              item.total > 0
                ? item.score > item.total
                  ? Math.min(100, Math.round(item.score))
                  : (item.score / item.total) * 100
                : 0;
            return sum + pct;
          }, 0) / snapshot.attempts.length,
        )
      : 0;

  return (
    <AppShell>
      {/* Greeting + Primary "+ Upload new PDF" Button */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            {greeting}
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Upload a PDF or start your learning journey.
          </p>
        </div>

        <Link
          to="/notes"
          className="self-start sm:self-auto min-h-[44px] inline-flex items-center justify-center gap-xs whitespace-nowrap rounded-full bg-primary text-on-primary px-lg py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
        >
          <span>+ Upload new PDF</span>
        </Link>
      </section>

      {loading && <Loader label="Loading your study dashboard..." />}

      {!loading && error && <ErrorBox error={error} onRetry={() => void loadDashboard()} />}

      {/* Exact Stitch DashboardEmpty state when user has no material, no plan, and no journey progress */}
      {isEmptyDashboard && (
        <section className="flex-1 flex items-center justify-center py-xl">
          <div className="w-full max-w-2xl border-2 border-dashed border-secondary bg-surface-container rounded-xl p-2xl flex flex-col items-center justify-center text-center gap-lg shadow-sm">
            <div className="w-16 h-16 rounded-full bg-surface text-primary inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-headline-lg" aria-hidden="true">
                upload_file
              </span>
            </div>
            <div className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-md text-on-surface">
                Upload your first PDF to begin
              </h2>
              <p className="text-body-md text-on-surface-variant">
                Turn any chapter into clean notes, quizzes, and easy Urdu explanations.
              </p>
            </div>
            <Link
              to="/notes"
              className="min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full bg-primary text-on-primary px-xl py-md font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                upload_file
              </span>
              <span>Upload your first PDF</span>
            </Link>
          </div>
        </section>
      )}

      {/* Exact Stitch Dashboard populated state reading strictly from real Firestore data */}
      {!loading && !error && !isEmptyDashboard && (
        <>
          {/* Full-Width Indigo Journey Card */}
          <section className="fade-rise bg-primary text-on-primary rounded-xl p-xl shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-lg items-center">
            <div className="lg:col-span-6 flex flex-col gap-md">
              <div className="flex flex-wrap items-center gap-sm">
                <span className="font-label text-label-sm text-secondary tracking-wider">
                  JOURNEY
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-sm">
                <span className="font-label text-label-sm text-on-dark-muted tracking-wider">
                  {zoneLabel}
                  {activeProgress?.subject ? ` · ${activeProgress.subject.toUpperCase()}` : ''}
                </span>
              </div>
              <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-primary">
                {activeProgress ? 'Continue your journey' : 'Start your journey'}
              </h2>
              <div className="flex flex-col gap-xs max-w-sm">
                <div className="flex items-center justify-between text-label-sm text-on-dark-muted tabular-nums">
                  <span>{completedLevels} / 50 levels</span>
                  <span>{progressPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-on-primary/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-standard ease-standard"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <Link
                to={activeProgress ? '/journey' : '/journey/setup'}
                className="self-start min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
              >
                {activeProgress ? 'Continue journey' : 'Choose a subject'}
              </Link>
            </div>

            {/* Mini Zig-Zag Path + VOLTY */}
            <div className="lg:col-span-6 flex flex-wrap items-center justify-center gap-md py-sm">
              {previewNodes.map((lvl, idx) => {
                const isDone = lvl < currentLevel || completedLevels >= lvl;
                const isCurrent = lvl === currentLevel;
                const yOffset = idx % 2 === 0 ? '-translate-y-2' : 'translate-y-2';

                if (isCurrent) {
                  return (
                    <div
                      key={lvl}
                      className={`relative flex items-center justify-center ${yOffset}`}
                    >
                      <span
                        className="node-pulse absolute inset-0 rounded-full border-4 border-secondary pointer-events-none"
                        aria-hidden="true"
                      />
                      <Link
                        to={activeProgress ? '/journey' : '/journey/setup'}
                        className="relative w-14 h-14 rounded-full bg-secondary text-on-secondary border-2 border-accent font-headline text-title-lg flex items-center justify-center shadow-sm"
                        aria-label={`Level ${lvl}`}
                      >
                        {lvl}
                      </Link>
                    </div>
                  );
                }

                if (isDone) {
                  return (
                    <Link
                      key={lvl}
                      to="/journey"
                      className={`w-12 h-12 rounded-full bg-accent text-on-accent font-headline text-title-md flex items-center justify-center shadow-sm ${yOffset}`}
                      aria-label={`Level ${lvl} completed`}
                    >
                      {lvl}
                    </Link>
                  );
                }

                return (
                  <div
                    key={lvl}
                    className={`w-12 h-12 rounded-full bg-on-primary/10 border border-secondary/30 text-on-dark-muted flex items-center justify-center ${yOffset}`}
                    aria-label={`Level ${lvl} locked`}
                  >
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <rect
                        x="5"
                        y="11"
                        width="14"
                        height="10"
                        rx="2"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" strokeWidth="2" />
                    </svg>
                  </div>
                );
              })}

              <div className="flex items-center gap-xs pl-sm">
                <svg
                  className="volty-float w-12 h-12 shrink-0"
                  viewBox="0 0 80 80"
                  fill="none"
                  aria-hidden="true"
                >
                  <line
                    x1="40"
                    y1="15"
                    x2="40"
                    y2="9"
                    stroke="#AB97FF"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <circle cx="40" cy="7" r="4" fill="#B8EE45" />
                  <rect
                    x="20"
                    y="15"
                    width="40"
                    height="30"
                    rx="10"
                    fill="#FFFFFF"
                    stroke="#AB97FF"
                    strokeWidth="2.5"
                  />
                  <rect x="25" y="21" width="30" height="18" rx="6" fill="#2A2259" />
                  <ellipse className="volty-eye" cx="34" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
                  <ellipse className="volty-eye" cx="46" cy="28.5" rx="2.8" ry="3.8" fill="#B8EE45" />
                  <path
                    d="M35.5 34.5C37 36.2 43 36.2 44.5 34.5"
                    stroke="#B8EE45"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <rect
                    x="27"
                    y="47"
                    width="26"
                    height="20"
                    rx="8"
                    fill="#FFFFFF"
                    stroke="#AB97FF"
                    strokeWidth="2.5"
                  />
                  <circle cx="40" cy="57" r="3.5" fill="#AB97FF" />
                  <circle cx="19" cy="56" r="5" fill="#AB97FF" />
                  <circle cx="62" cy="44" r="5" fill="#AB97FF" />
                </svg>
                <span className="rounded-xl rounded-bl-sm bg-surface-container text-on-surface px-md py-xs font-label text-label-sm shadow-sm">
                  {activeProgress ? 'Keep going!' : 'Ready to begin?'}
                </span>
              </div>
            </div>
          </section>

          {/* Row of 3 Cards: Active Material + Today's Plan + Daily Challenge */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-stretch">
            {/* Active Material */}
            <article className="lg:col-span-5 bg-primary text-on-primary rounded-xl p-xl flex flex-col justify-between gap-lg shadow-sm">
              <div className="flex flex-col gap-md">
                <span className="font-label text-label-sm text-secondary tracking-wider">
                  ACTIVE MATERIAL
                </span>
                {activeMaterial ? (
                  <div className="flex items-start gap-md">
                    <span className="w-12 h-12 rounded-full bg-on-primary/10 text-accent inline-flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                        description
                      </span>
                    </span>
                    <div className="flex flex-col gap-xs min-w-0">
                      <p className="font-headline text-title-lg text-on-primary truncate">
                        {activeMaterial.title}
                      </p>
                      <p className="text-body-sm text-on-dark-muted">
                        {activeMaterial.subject ? `${activeMaterial.subject} · ` : ''}
                        {typeof activeMaterial.pagesRead === 'number' && typeof activeMaterial.totalPages === 'number'
                          ? `Pages read: ${activeMaterial.pagesRead} of ${activeMaterial.totalPages}`
                          : `${activeMaterial.pageCount} pages`}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-md">
                    <span className="w-12 h-12 rounded-full bg-on-primary/10 text-secondary inline-flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                        upload_file
                      </span>
                    </span>
                    <p className="font-headline text-title-lg text-on-primary text-balance">
                      No material yet. Upload a PDF to begin.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-sm">
                <Link
                  to="/notes"
                  className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
                >
                  {activeMaterial ? 'Make notes' : 'Upload PDF'}
                </Link>
                {activeMaterial && (
                  <Link
                    to="/quiz"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-lg py-sm font-label text-label-lg hover:bg-on-primary/10"
                  >
                    Take quiz
                  </Link>
                )}
              </div>
            </article>

            {/* Today's Plan */}
            <article className="lg:col-span-4 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col justify-between gap-md">
              <div className="flex items-center justify-between gap-sm">
                <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
                  TODAY&apos;S PLAN
                </h2>
                {activePlan && (
                  <Link
                    to="/planner"
                    className="font-label text-label-sm text-primary hover:underline"
                  >
                    Open planner
                  </Link>
                )}
              </div>

              {activePlan ? (
                <div className="flex-1 flex flex-col justify-between gap-md">
                  <div className="flex flex-col gap-sm">
                    {activePlan.sessions.slice(0, 3).map((session, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg bg-surface px-md py-sm flex items-center justify-between gap-sm"
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="font-label text-label-lg text-on-surface truncate">
                            {session.title || session.subject || 'Study session'}
                          </span>
                          {session.day && (
                            <span className="text-body-sm text-on-surface-variant">{session.day}</span>
                          )}
                        </div>
                        {typeof session.durationMinutes === 'number' && (
                          <span className="font-label text-label-sm text-primary tabular-nums shrink-0">
                            {session.durationMinutes} min
                          </span>
                        )}
                      </div>
                    ))}
                    {activePlan.sessions.length === 0 && (
                      <p className="text-body-sm text-on-surface-variant">
                        {activePlan.dailyHours} hrs/day across {activePlan.studyDays.length} days
                      </p>
                    )}
                  </div>
                  <Link
                    to="/planner"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface text-on-surface px-lg py-xs font-label text-label-lg hover:border-primary"
                  >
                    View Study Planner
                  </Link>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-sm py-md">
                  <span className="w-11 h-11 rounded-full bg-surface text-secondary inline-flex items-center justify-center">
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      event_note
                    </span>
                  </span>
                  <p className="text-body-sm text-on-surface-variant">No study sessions yet.</p>
                  <Link
                    to="/planner"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface text-on-surface px-lg py-xs font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary"
                  >
                    Create a plan
                  </Link>
                </div>
              )}
            </article>

            {/* Daily Challenge */}
            <article className="lg:col-span-3 bg-primary text-on-primary rounded-xl p-xl shadow-sm flex flex-col justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <h2 className="font-label text-label-sm text-secondary tracking-wider">
                  DAILY CHALLENGE
                </h2>
                <p className="font-headline text-title-md text-on-primary text-balance">
                  {userStats.levelsCompleted > 0
                    ? `${userStats.streak} day streak active`
                    : 'Ready when you are'}
                </p>
                <p className="text-body-sm text-on-dark-muted">
                  {userStats.levelsCompleted > 0
                    ? `${userStats.levelsCompleted} levels cleared · ${userStats.xp} XP earned.`
                    : "Complete a level to unlock today's challenge."}
                </p>
              </div>
              <Link
                to={userStats.levelsCompleted > 0 ? '/quick-quiz' : '/journey'}
                className="self-start min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
              >
                {userStats.levelsCompleted > 0 ? 'Quick Quiz' : 'Start'}
              </Link>
            </article>
          </section>

          {/* Row of 2 Cards: RECENT MATERIALS + QUIZ PROGRESS */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-stretch">
            {/* Recent Materials */}
            <article className="lg:col-span-6 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
              <div className="flex items-center justify-between gap-sm">
                <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
                  RECENT MATERIALS
                </h2>
                {snapshot.materials.length > 0 && (
                  <Link
                    to="/notes"
                    className="font-label text-label-sm text-primary hover:underline"
                  >
                    Open Notes Maker
                  </Link>
                )}
              </div>

              {snapshot.materials.length > 0 ? (
                <div className="flex flex-col gap-sm">
                  {snapshot.materials.slice(0, 3).map((mat) => (
                    <Link
                      key={mat.id}
                      to="/notes"
                      className="min-h-[48px] rounded-lg bg-surface border border-surface-variant px-md py-sm flex items-center justify-between gap-md hover:border-primary transition-colors"
                    >
                      <div className="flex items-center gap-sm min-w-0">
                        <span
                          className="material-symbols-outlined text-title-lg text-primary shrink-0"
                          aria-hidden="true"
                        >
                          description
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="font-label text-label-lg text-on-surface truncate">
                            {mat.title}
                          </span>
                          <span className="text-body-sm text-on-surface-variant truncate">
                            {mat.subject || 'Study PDF'}
                          </span>
                        </div>
                      </div>
                      <span className="font-label text-label-sm text-on-surface-variant tabular-nums shrink-0">
                        {mat.pageCount} pp
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-sm py-xl">
                  <span className="w-11 h-11 rounded-full bg-surface text-secondary inline-flex items-center justify-center">
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      folder_open
                    </span>
                  </span>
                  <p className="text-body-sm text-on-surface-variant">
                    Your uploaded PDFs will appear here.
                  </p>
                  <Link
                    to="/notes"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface px-lg py-xs font-label text-label-lg text-on-surface hover:border-primary"
                  >
                    Upload PDF
                  </Link>
                </div>
              )}
            </article>

            {/* Quiz Progress */}
            <article className="lg:col-span-6 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col justify-between gap-md">
              <div className="flex items-center justify-between gap-sm">
                <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
                  QUIZ PROGRESS
                </h2>
                {snapshot.attempts.length > 0 && (
                  <Link
                    to="/quiz"
                    className="font-label text-label-sm text-primary hover:underline"
                  >
                    Take another quiz
                  </Link>
                )}
              </div>

              {snapshot.attempts.length > 0 ? (
                <div className="flex flex-col gap-md">
                  <div className="flex items-baseline justify-between gap-md">
                    <span className="font-headline text-headline-md text-on-surface tabular-nums">
                      {avgQuizPct}% average
                    </span>
                    <span className="text-body-sm text-on-surface-variant tabular-nums">
                      {snapshot.attempts.length}{' '}
                      {snapshot.attempts.length === 1 ? 'quiz attempt' : 'quiz attempts'}
                    </span>
                  </div>
                  <div className="flex flex-col gap-sm">
                    {snapshot.attempts.slice(0, 3).map((attempt, index) => {
                      const isLegacyPct = attempt.score > attempt.total;
                      const pct =
                        attempt.total > 0
                          ? isLegacyPct
                            ? Math.min(100, Math.round(attempt.score))
                            : Math.round((attempt.score / attempt.total) * 100)
                          : 0;
                      const correctDisplay = isLegacyPct
                        ? Math.round((pct / 100) * attempt.total)
                        : attempt.score;
                      return (
                        <div key={attempt.id} className="flex flex-col gap-xs">
                          <div className="flex items-center justify-between text-body-sm">
                            <span className="font-label text-label-sm text-on-surface">
                              Attempt {index + 1}
                            </span>
                            <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                              {correctDisplay}/{attempt.total} ({pct}%)
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-surface overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-sm py-xl">
                  <span className="w-11 h-11 rounded-full bg-surface text-secondary inline-flex items-center justify-center">
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      bar_chart
                    </span>
                  </span>
                  <p className="text-body-sm text-on-surface-variant">
                    Take a quiz to see your progress.
                  </p>
                  <Link
                    to="/quiz"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface px-lg py-xs font-label text-label-lg text-on-surface hover:border-primary"
                  >
                    Open Quiz
                  </Link>
                </div>
              )}
            </article>
          </section>
        </>
      )}
    </AppShell>
  );
}
