import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LevelIntroModal } from '../components/journey/LevelIntroModal';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { SyllabusSourceBadge } from '../components/shared/SyllabusSourceBadge';
import { VoltySvg } from '../components/volty/VoltySvg';
import { DAILY_GOAL_MINUTES, DAILY_GOAL_OPTIONS } from '../config/constants';
import { buildAppError } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  fetchSingleSubjectProgress,
  loadInProgressLevel,
  type SubjectJourneyProgress,
} from '../services/journeyProgressService';
import { useAppStore } from '../store/AppStoreContext';

const JOURNEY_SUBJECTS = [
  'Physics',
  'Mathematics',
  'Chemistry',
  'Biology',
  'Computer Science',
  'English',
] as const;

const ZONE_META: Record<1 | 2 | 3 | 4 | 5, { title: string; range: string }> = {
  1: { title: 'ZONE 1 · FOUNDATION', range: 'LEVELS 1–10' },
  2: { title: 'ZONE 2 · CONCEPTS', range: 'LEVELS 11–20' },
  3: { title: 'ZONE 3 · SKILL BUILDER', range: 'LEVELS 21–30' },
  4: { title: 'ZONE 4 · EXAM PRACTICE', range: 'LEVELS 31–40' },
  5: { title: 'ZONE 5 · ULTIMATE MASTERY', range: 'LEVELS 41–50' },
};

const ZIGZAG_ALIGNS = [
  'justify-start sm:pl-16',
  'justify-center sm:pl-24',
  'justify-start sm:pl-20',
  'justify-center',
  'justify-start sm:pl-16',
  'justify-center sm:pl-24',
  'justify-start sm:pl-20',
  'justify-center',
  'justify-center sm:pl-28',
  'justify-center',
];

export function JourneyHomePage() {
  const { user, profile, userStats, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { journeySetupDraft, setJourneySetupDraft, pushToast } = useAppStore();
  const navigate = useNavigate();

  const boardCode = journeySetupDraft.boardCode || profile?.board || 'FBISE';
  const grade = journeySetupDraft.grade || profile?.grade || '9';

  const [selectedSubject, setSelectedSubject] = useState<string>(
    journeySetupDraft.subject || 'Physics',
  );
  const [selectedZone, setSelectedZone] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [goalMinutes, setGoalMinutes] = useState<number>(
    profile?.dailyGoalMinutes || DAILY_GOAL_MINUTES,
  );
  const [isSyllabusLocked, setIsSyllabusLocked] = useState(false);
  const [subjectProgress, setSubjectProgress] = useState<SubjectJourneyProgress | null>(null);
  const [introLevel, setIntroLevel] = useState<number | null>(null);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  const loadProgress = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const [prog] = await Promise.all([
        fetchSingleSubjectProgress(user.uid, boardCode, grade, selectedSubject),
        refreshUserStats(),
      ]);
      setSubjectProgress(prog);
      const activeZone = Math.min(
        5,
        Math.max(1, Math.ceil((prog.currentLevel || 1) / 10)),
      ) as 1 | 2 | 3 | 4 | 5;
      setSelectedZone(activeZone);
    } catch {
      // keep existing state
    }
  }, [boardCode, grade, refreshUserStats, selectedSubject, user?.uid]);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  const handleSubjectSelect = (subj: string) => {
    setIsSyllabusLocked(false);
    setSelectedSubject(subj);
    setJourneySetupDraft({
      ...journeySetupDraft,
      boardCode,
      grade,
      subject: subj,
    });
  };

  const currentLevel = subjectProgress?.currentLevel ?? 1;
  const completedLevels = subjectProgress?.completedLevels ?? 0;
  const subjectStars = subjectProgress?.stars ?? 0;
  const progressPct = Math.round((completedLevels / 50) * 100);
  const minutesToday = Math.max(userStats.minutesToday || 0, subjectProgress?.minutesToday ?? 0);
  const goalPct = Math.min(100, Math.round((minutesToday / Math.max(1, goalMinutes)) * 100));
  const ringCircumference = 251.3;
  const ringDashOffset = ringCircumference * (1 - goalPct / 100);

  const zoneStartLevel = (selectedZone - 1) * 10 + 1;
  const zoneLevels = Array.from({ length: 10 }, (_, idx) => zoneStartLevel + idx);

  const handleOpenLevel = (lvl: number, isUnlocked: boolean) => {
    if (isSyllabusLocked) {
      pushToast(
        `Syllabus for ${selectedSubject} (${boardCode} Class ${grade}) is not verified yet.`,
        'error',
      );
      return;
    }
    if (!isUnlocked) {
      pushToast(`Complete Level ${lvl - 1} with 70% or higher to unlock Level ${lvl}.`, 'info');
      return;
    }
    setIntroLevel(lvl);
  };

  const hasSavedRunForIntro =
    introLevel !== null && user?.uid
      ? Boolean(loadInProgressLevel(user.uid, selectedSubject, introLevel))
      : false;

  return (
    <AppShell>
      {/* 1. Header Row */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            JOURNEY · VOLT RUN
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            50 syllabus levels across 5 zones. Score 70% or higher to unlock the next level.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          <div className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-md py-xs shadow-sm">
            <span className="font-label text-label-lg text-on-surface tabular-nums">
              {userStats.streak} Streak
            </span>
          </div>
          <div className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-md py-xs shadow-sm">
            <span className="font-label text-label-lg text-on-surface tabular-nums">
              {userStats.xp} XP
            </span>
          </div>
          <div className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-md py-xs shadow-sm">
            <span className="font-label text-label-lg text-on-surface tabular-nums">
              {userStats.coins} Coins
            </span>
          </div>
          <div className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-md py-xs shadow-sm">
            <span className="font-label text-label-lg text-on-surface tabular-nums">
              {subjectStars} Stars
            </span>
          </div>
          <div className="inline-flex items-center gap-xs rounded-full bg-primary text-on-primary px-md py-xs shadow-sm">
            <span className="font-label text-label-lg tabular-nums">Lvl {currentLevel}</span>
          </div>
        </div>
      </section>

      {/* 2. Context Row: Board & Class Chips + Subject Tabs */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-md">
        <div className="flex flex-wrap items-center gap-sm">
          <Link
            to="/journey/setup"
            className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-secondary text-on-secondary px-md py-xs font-label text-label-lg"
          >
            <span>Board: {boardCode}</span>
          </Link>
          <Link
            to="/journey/setup"
            className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant text-on-surface px-md py-xs font-label text-label-lg hover:border-primary"
          >
            <span>Class {grade}</span>
          </Link>
          <Link
            to="/journey/setup"
            className="min-h-[44px] inline-flex items-center gap-xs rounded-full border border-primary/30 text-primary px-md py-xs font-label text-label-sm hover:bg-primary/5"
          >
            <span>Skill Check / Change</span>
          </Link>
        </div>

        <div role="tablist" aria-label="Subjects" className="flex flex-wrap items-center gap-xs">
          {JOURNEY_SUBJECTS.map((subj) => {
            const active = selectedSubject === subj;
            return (
              <button
                key={subj}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSubjectSelect(subj)}
                className={`min-h-[44px] rounded-full px-md py-xs font-label text-label-lg transition-colors ${
                  active
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-container border border-surface-variant text-on-surface hover:border-primary'
                }`}
              >
                {subj}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2.5 Syllabus Source & Freshness Attestation */}
      <section className="flex flex-col gap-sm">
        <SyllabusSourceBadge
          boardCode={boardCode}
          grade={grade}
          subject={selectedSubject}
          onStatusChange={(locked) => setIsSyllabusLocked(locked)}
        />
        {isSyllabusLocked && (
          <div className="flex flex-col gap-sm">
            <ErrorBox error={buildAppError('E-BANK-001', uiLanguage)} />
            <div className="flex flex-wrap gap-sm">
              <button
                type="button"
                onClick={() => navigate('/journey/setup')}
                className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
              >
                Choose another subject
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3. Indigo Progress Card + 5 Zone Tabs */}
      <section className="bg-primary text-on-primary rounded-xl p-xl shadow-sm flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-md">
          <div className="flex items-baseline gap-md">
            <span className="font-headline text-headline-md text-on-primary tabular-nums">
              {completedLevels} / 50 levels
            </span>
            <span className="font-label text-label-sm text-secondary tabular-nums">
              {progressPct}% complete
            </span>
          </div>
          <div role="tablist" aria-label="Zones" className="flex flex-wrap items-center gap-xs">
            {([1, 2, 3, 4, 5] as const).map((z) => {
              const zoneFirstLvl = (z - 1) * 10 + 1;
              const zoneUnlocked = currentLevel >= zoneFirstLvl;
              const isActive = selectedZone === z;
              return (
                <button
                  key={z}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setSelectedZone(z)}
                  className={`min-h-[44px] inline-flex items-center gap-xs rounded-full px-md py-xs font-label text-label-sm transition-colors ${
                    isActive
                      ? 'bg-accent text-on-accent'
                      : zoneUnlocked
                        ? 'bg-on-primary/15 text-on-primary hover:bg-on-primary/25'
                        : 'bg-on-primary/10 text-on-dark-muted hover:bg-on-primary/15'
                  }`}
                >
                  {!zoneUnlocked && (
                    <span className="material-symbols-outlined text-body-sm" aria-hidden="true">
                      lock
                    </span>
                  )}
                  <span>Z{z}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div
          className="w-full h-3 rounded-full bg-on-primary/15 overflow-hidden"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-accent transition-all duration-standard ease-standard"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </section>

      {/* 4. Two Columns: Zone Zig-Zag Path + Right Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
        <article className="lg:col-span-8 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
          <div className="flex items-center justify-between gap-sm flex-wrap">
            <h2 className="font-headline text-title-lg text-on-surface">
              {ZONE_META[selectedZone].title} · {ZONE_META[selectedZone].range}
            </h2>
            <span className="font-label text-label-sm text-on-surface-variant">
              10 levels · Boss on Level {selectedZone * 10}
            </span>
          </div>

          <div className="py-md px-sm sm:px-xl flex flex-col gap-lg">
            {zoneLevels.map((lvl, idx) => {
              const align = ZIGZAG_ALIGNS[idx] || 'justify-center';
              const res = subjectProgress?.levelResults?.[String(lvl)];
              const isDone = Boolean(res?.passed) || lvl < currentLevel;
              const isCurrent = lvl === currentLevel;
              const isUnlocked = !isSyllabusLocked && (isDone || isCurrent);
              const isBoss = lvl % 10 === 0;
              const earnedStars = res?.stars ?? (isDone ? 2 : 0);

              if (isCurrent) {
                return (
                  <div key={lvl} className={`flex flex-wrap items-center ${align} gap-md sm:gap-lg`}>
                    <div className="node-pop relative flex flex-col items-center gap-xs">
                      <div className="relative flex items-center justify-center w-[76px] h-[76px]">
                        <span
                          className="pulse-ring absolute inset-0 rounded-full border-4 border-secondary pointer-events-none"
                          aria-hidden="true"
                        />
                        <button
                          type="button"
                          onClick={() => handleOpenLevel(lvl, !isSyllabusLocked)}
                          aria-label={`Level ${lvl} current${isBoss ? ' Boss' : ''}`}
                          className={`relative w-[76px] h-[76px] rounded-full border-4 font-headline text-headline-md flex flex-col items-center justify-center shadow-sm transition-transform ${
                            isSyllabusLocked
                              ? 'bg-surface border-surface-variant text-on-surface-variant opacity-75 cursor-not-allowed'
                              : 'bg-secondary text-on-secondary border-primary hover:scale-105 active:scale-95'
                          }`}
                        >
                          <span>{lvl}</span>
                          {isBoss && (
                            <span className="text-[10px] font-label leading-none uppercase">BOSS</span>
                          )}
                        </button>
                      </div>
                      <span className="font-label text-label-sm text-primary">
                        Level {lvl} {isBoss ? '· Boss' : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-sm">
                      <VoltySvg mood="wave" size={64} />
                      <div className="rounded-xl rounded-bl-sm bg-primary text-on-primary px-md py-sm shadow-sm">
                        <p className="font-label text-label-lg text-on-primary">
                          Ready for Level {lvl}?
                        </p>
                      </div>
                    </div>
                  </div>
                );
              }

              if (isDone) {
                return (
                  <div key={lvl} className={`flex ${align}`}>
                    <div className="node-pop flex flex-col items-center gap-xs">
                      <button
                        type="button"
                        onClick={() => handleOpenLevel(lvl, true)}
                        aria-label={`Level ${lvl} completed (${earnedStars} stars) — replay`}
                        className="w-[72px] h-[72px] rounded-full bg-accent text-on-accent border-4 border-primary font-headline text-headline-md flex flex-col items-center justify-center shadow-sm hover:scale-105 active:scale-95 transition-transform"
                      >
                        <span>{lvl}</span>
                        <span className="text-[11px] leading-none" aria-hidden="true">
                          {'★'.repeat(Math.max(1, earnedStars))}
                        </span>
                      </button>
                      <span className="font-label text-label-sm text-on-surface">
                        Level {lvl} {res?.scorePct ? `· ${res.scorePct}%` : '· Done'}
                      </span>
                    </div>
                  </div>
                );
              }

              return (
                <div key={lvl} className={`flex ${align}`}>
                  <div className="node-pop flex flex-col items-center gap-xs">
                    <button
                      type="button"
                      onClick={() => handleOpenLevel(lvl, false)}
                      aria-label={`Level ${lvl} locked`}
                      className="w-[72px] h-[72px] rounded-full bg-surface border border-surface-variant text-on-surface-variant flex flex-col items-center justify-center hover:border-primary"
                    >
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        lock
                      </span>
                      {isBoss && (
                        <span className="text-[10px] font-label leading-none">BOSS</span>
                      )}
                    </button>
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Level {lvl} {isBoss ? '· Boss' : ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <footer className="border-t border-surface-variant pt-md flex flex-col gap-xs">
            <p className="font-headline text-title-md text-on-surface">
              Subject: {selectedSubject} ({boardCode} · Class {grade})
            </p>
            <p className="text-body-sm text-on-surface-variant">
              AI-generated practice, not approved by any board. Verify formulas and definitions with your board textbook.
            </p>
          </footer>
        </article>

        <div className="lg:col-span-4 flex flex-col gap-lg">
          <article className="bg-primary text-on-primary rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <h2 className="font-label text-label-sm text-secondary tracking-wider">
              DAILY CHALLENGE
            </h2>
            <p className="font-headline text-title-lg text-on-primary">10 quick questions</p>
            <p className="text-body-sm text-on-dark-muted">
              {completedLevels > 0
                ? 'Your daily challenge is unlocked! Test your speed in Quick Quiz.'
                : "Complete Level 1 to unlock today's challenge."}
            </p>
            <button
              type="button"
              onClick={() => navigate('/quick-quiz')}
              className="min-h-[44px] self-start inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
            >
              Quick Quiz
            </button>
          </article>

          <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
              DAILY GOAL
            </h2>
            <div className="flex items-center gap-lg">
              <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
                  <circle cx="50" cy="50" r="40" fill="none" stroke="#E2E2E9" strokeWidth="10" />
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    stroke="#B8EE45"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                  />
                </svg>
                <span className="absolute font-label text-label-sm text-on-surface tabular-nums text-center">
                  {minutesToday} / {goalMinutes} min
                </span>
              </div>
              <div className="flex flex-col gap-sm">
                <p className="text-body-sm text-on-surface-variant">Daily target</p>
                <div className="flex flex-wrap items-center gap-xs">
                  {DAILY_GOAL_OPTIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setGoalMinutes(mins)}
                      className={`min-h-[44px] rounded-full px-md py-xs font-label text-label-sm ${
                        goalMinutes === mins
                          ? 'bg-primary text-on-primary'
                          : 'border border-surface-variant bg-surface text-on-surface'
                      }`}
                    >
                      {mins}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </article>

          <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <div className="flex items-center justify-between gap-sm">
              <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
                REWARDS & RANKINGS
              </h2>
              <Link to="/rewards" className="font-label text-label-sm text-primary underline">
                View board
              </Link>
            </div>
            <div className="flex flex-col gap-sm">
              <div className="rounded-lg bg-surface p-md flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Total XP</span>
                <span className="font-headline text-title-md text-on-surface tabular-nums">
                  {userStats.xp} XP
                </span>
              </div>
              <div className="rounded-lg bg-surface p-md flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Accuracy</span>
                <span className="font-headline text-title-md text-on-surface tabular-nums">
                  {userStats.accuracyPct}%
                </span>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* Level Intro Modal */}
      {introLevel !== null && (
        <LevelIntroModal
          open
          boardCode={boardCode}
          grade={grade}
          subject={selectedSubject}
          levelNumber={introLevel}
          hasInProgress={hasSavedRunForIntro}
          initialClassicMode={Boolean(prefersReducedMotion)}
          onClose={() => setIntroLevel(null)}
          onPlay={({ classicMode, resumeSaved }) => {
            const target = introLevel;
            setIntroLevel(null);
            navigate(
              `/journey/play/${encodeURIComponent(selectedSubject)}/${target}?classic=${
                classicMode ? '1' : '0'
              }&resume=${resumeSaved ? '1' : '0'}`,
            );
          }}
        />
      )}
    </AppShell>
  );
}
