import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { EmptyState } from '../components/shared/EmptyState';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import { getLocalIsoDate } from '../services/journeyProgressService';
import { useAppStore } from '../store/AppStoreContext';

type RewardsTab = 'achievements' | 'leaderboard' | 'streak';
type LeaderboardScope = 'friends' | 'class' | 'board';

interface ServerBadgeItem {
  code: string;
  title: string;
  rule: string;
  unlocked: boolean;
  unlockedAt: string | null;
}

interface RewardsSummaryResponse {
  ok: boolean;
  xp: number;
  coins: number;
  streak: number;
  bestStreak: number;
  dailyXpUsedToday: number;
  dailyXpCap: number;
  minutesToday: number;
  dailyGoalMinutes: number;
  leaderboardOptIn: boolean;
  friendCode: string;
  badges: ServerBadgeItem[];
  unlockedCount: number;
}

interface LeaderboardRow {
  displayName: string;
  xp: number;
  isSelf: boolean;
}

interface FriendsStatusResponse {
  ok: boolean;
  friendCode: string;
  incoming: Array<{ requestId: string; displayName: string; createdAt: string }>;
  outgoing: Array<{ requestId: string; displayName: string; createdAt: string }>;
  acceptedCount: number;
}

const FALLBACK_BADGES: ServerBadgeItem[] = [
  { code: 'first_level', title: 'First Level', rule: 'Pass any Journey level with 70% or higher.', unlocked: false, unlockedAt: null },
  { code: 'streak_3', title: '3-Day Streak', rule: 'Complete a level or quiz on 3 consecutive local days.', unlocked: false, unlockedAt: null },
  { code: 'perfect_score', title: 'Perfect Score', rule: 'Score 100% in any Journey level or Quick Quiz.', unlocked: false, unlockedAt: null },
  { code: 'zone_1', title: 'Zone 1 Cleared', rule: 'Pass all Levels 1 to 10 in any subject.', unlocked: false, unlockedAt: null },
  { code: 'quick_thinker', title: 'Quick Thinker', rule: 'Pass a Quick Quiz (70%+) averaging under 10s per question.', unlocked: false, unlockedAt: null },
  { code: 'hint_free', title: 'Hint-free Level', rule: 'Pass a Journey level using 0 hints.', unlocked: false, unlockedAt: null },
  { code: 'streak_7', title: '7-Day Streak', rule: 'Complete a level or quiz on 7 consecutive local days.', unlocked: false, unlockedAt: null },
  { code: 'zone_5', title: 'Zone 5 Master', rule: 'Pass all Levels 41 to 50 in any subject.', unlocked: false, unlockedAt: null },
];

export function RewardsPage() {
  const { user, profile, userStats, saveProfile, refreshUserStats } = useAuth();
  const { uiLanguage } = useLanguage();
  const { pushToast, recordError } = useAppStore();

  const [tab, setTab] = useState<RewardsTab>('achievements');
  const [scope, setScope] = useState<LeaderboardScope>('class');
  const [loading, setLoading] = useState(true);

  const [summaryData, setSummaryData] = useState<RewardsSummaryResponse | null>(null);
  const [optedIn, setOptedIn] = useState<boolean>(Boolean(profile?.leaderboardOptIn));
  const [togglingOptIn, setTogglingOptIn] = useState(false);

  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<AppErrorInfo | null>(null);
  const [leaderboardRows, setLeaderboardRows] = useState<LeaderboardRow[]>([]);

  const [friendsData, setFriendsData] = useState<FriendsStatusResponse | null>(null);
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const loadSummaryAndFriends = useCallback(async () => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const localDate = getLocalIsoDate();
      const [sumRes, frRes] = await Promise.all([
        apiFetch<RewardsSummaryResponse>(
          `/api/rewards/summary?localDate=${encodeURIComponent(localDate)}`,
          {},
          uiLanguage,
        ),
        apiFetch<FriendsStatusResponse>('/api/rewards/friends', {}, uiLanguage),
        refreshUserStats(),
      ]);
      setSummaryData(sumRes);
      setOptedIn(Boolean(sumRes.leaderboardOptIn));
      setFriendsData(frRes);
    } catch {
      // Keep safe defaults
    } finally {
      setLoading(false);
    }
  }, [refreshUserStats, uiLanguage, user?.uid]);

  const loadLeaderboard = useCallback(
    async (targetScope: LeaderboardScope) => {
      if (!user?.uid) return;
      setLeaderboardLoading(true);
      setLeaderboardError(null);
      try {
        const res = await apiFetch<{
          ok: boolean;
          optedIn: boolean;
          scope: LeaderboardScope;
          rows: LeaderboardRow[];
        }>(`/api/rewards/leaderboard?scope=${encodeURIComponent(targetScope)}`, {}, uiLanguage);

        setOptedIn(Boolean(res.optedIn));
        setLeaderboardRows(Array.isArray(res.rows) ? res.rows : []);
      } catch (err) {
        const info = buildAppError(
          'E-REWARD-002',
          uiLanguage,
          err instanceof ApiClientError ? err.info.message : undefined,
        );
        setLeaderboardError(info);
        recordError(info);
        setLeaderboardRows([]);
      } finally {
        setLeaderboardLoading(false);
      }
    },
    [recordError, uiLanguage, user?.uid],
  );

  useEffect(() => {
    void loadSummaryAndFriends();
  }, [loadSummaryAndFriends]);

  useEffect(() => {
    if (tab === 'leaderboard') {
      void loadLeaderboard(scope);
    }
  }, [loadLeaderboard, scope, tab]);

  const handleToggleOptIn = async (nextVal: boolean) => {
    if (togglingOptIn) return;
    setTogglingOptIn(true);
    try {
      await apiFetch(
        '/api/rewards/opt-in',
        {
          method: 'POST',
          body: JSON.stringify({
            optIn: nextVal,
            displayName: profile?.displayName || user?.displayName || 'Student',
            board: profile?.board || '',
            grade: profile?.grade || '',
          }),
        },
        uiLanguage,
      );
      setOptedIn(nextVal);
      await saveProfile({ leaderboardOptIn: nextVal }).catch(() => undefined);
      pushToast(
        nextVal
          ? 'Leaderboard sharing enabled (display name and XP only).'
          : 'Leaderboard sharing turned off.',
        'info',
      );
      await loadLeaderboard(scope);
    } catch {
      pushToast('Could not update leaderboard preference.', 'error');
    } finally {
      setTogglingOptIn(false);
    }
  };

  const handleCopyFriendCode = async (code: string) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      pushToast('Friend code copied!', 'success');
    } catch {
      pushToast(`Your friend code is ${code}`, 'info');
    }
  };

  const handleSendFriendRequest = async (e: FormEvent) => {
    e.preventDefault();
    const clean = friendCodeInput.trim().toUpperCase();
    if (!clean || sendingRequest) return;
    setSendingRequest(true);
    try {
      const res = await apiFetch<{ ok: boolean; targetDisplayName?: string }>(
        '/api/rewards/friends/request',
        {
          method: 'POST',
          body: JSON.stringify({ friendCode: clean }),
        },
        uiLanguage,
      );
      setFriendCodeInput('');
      pushToast(
        `Friend request sent to ${res.targetDisplayName || 'student'}! Rankings appear once accepted.`,
        'success',
      );
      const frRes = await apiFetch<FriendsStatusResponse>('/api/rewards/friends', {}, uiLanguage);
      setFriendsData(frRes);
    } catch (err) {
      pushToast(
        err instanceof ApiClientError ? err.info.message : 'Could not send friend request.',
        'error',
      );
    } finally {
      setSendingRequest(false);
    }
  };

  const handleRespondFriend = async (requestId: string, decision: 'accept' | 'decline') => {
    setRespondingId(requestId);
    try {
      await apiFetch(
        '/api/rewards/friends/respond',
        {
          method: 'POST',
          body: JSON.stringify({ requestId, decision }),
        },
        uiLanguage,
      );
      pushToast(decision === 'accept' ? 'Friend added!' : 'Friend request declined.', 'info');
      const frRes = await apiFetch<FriendsStatusResponse>('/api/rewards/friends', {}, uiLanguage);
      setFriendsData(frRes);
      await loadLeaderboard(scope);
    } catch {
      pushToast('Could not update friend request.', 'error');
    } finally {
      setRespondingId(null);
    }
  };

  const badges = summaryData?.badges?.length ? summaryData.badges : FALLBACK_BADGES;
  const unlockedCount = badges.filter((b) => b.unlocked).length;
  const currentStreak = summaryData?.streak ?? userStats.streak;
  const bestStreak = summaryData?.bestStreak ?? userStats.bestStreak ?? currentStreak;
  const minutesToday = summaryData?.minutesToday ?? userStats.minutesToday ?? 0;
  const dailyGoalMinutes =
    summaryData?.dailyGoalMinutes ?? profile?.dailyGoalMinutes ?? userStats.dailyGoalMinutes ?? 20;
  const dailyXpUsedToday = summaryData?.dailyXpUsedToday ?? userStats.dailyXpUsedToday ?? 0;
  const dailyXpCap = summaryData?.dailyXpCap ?? 1500;
  const friendCode = friendsData?.friendCode || summaryData?.friendCode || userStats.friendCode || '';

  const goalPct = Math.min(100, Math.round((minutesToday / Math.max(1, dailyGoalMinutes)) * 100));
  const ringCircumference = 251.3;
  const ringDashOffset = ringCircumference * (1 - goalPct / 100);
  const xpCapPct = Math.min(100, Math.round((dailyXpUsedToday / Math.max(1, dailyXpCap)) * 100));

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
        <div className="flex flex-wrap items-center gap-md">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            REWARDS
          </h1>
          <span className="rounded-full bg-surface-container border border-surface-variant px-md py-xs font-label text-label-sm text-on-surface-variant tabular-nums">
            {unlockedCount} / {badges.length} unlocked
          </span>
          <span className="rounded-full bg-primary text-on-primary px-md py-xs font-label text-label-sm tabular-nums">
            {userStats.xp} XP · {userStats.coins} Coins
          </span>
        </div>

        <nav
          aria-label="Rewards tabs"
          className="inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant p-xs self-start sm:self-auto"
        >
          {(
            [
              { id: 'achievements', label: 'Achievements' },
              { id: 'leaderboard', label: 'Leaderboard' },
              { id: 'streak', label: 'Streak' },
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

      {loading && <Loader label="Loading rewards..." />}

      {!loading && tab === 'achievements' && (
        <section
          aria-label="Achievements grid"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-md"
        >
          {badges.map((badge) => (
            <article
              key={badge.code}
              className={`rounded-xl p-lg flex flex-col justify-between gap-md border transition-colors ${
                badge.unlocked
                  ? 'bg-primary text-on-primary border-accent shadow-sm'
                  : 'bg-surface-container border-surface-variant text-on-surface-variant'
              }`}
            >
              <div className="flex items-start justify-between gap-sm">
                <div
                  className={`w-12 h-12 rounded-full inline-flex items-center justify-center shrink-0 ${
                    badge.unlocked
                      ? 'bg-accent text-on-accent'
                      : 'bg-surface text-on-surface-variant'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {badge.unlocked ? 'verified' : 'lock'}
                  </span>
                </div>
                <span
                  className={`rounded-full px-sm py-0.5 font-label text-label-sm ${
                    badge.unlocked
                      ? 'bg-accent/20 text-accent'
                      : 'bg-surface text-on-surface-variant'
                  }`}
                >
                  {badge.unlocked ? 'Unlocked' : 'Locked'}
                </span>
              </div>

              <div className="flex flex-col gap-xs">
                <h2
                  className={`font-headline text-title-lg ${
                    badge.unlocked ? 'text-on-primary' : 'text-on-surface'
                  }`}
                >
                  {badge.title}
                </h2>
                <p
                  className={`text-body-sm ${
                    badge.unlocked ? 'text-on-dark-muted' : 'text-on-surface-variant'
                  }`}
                >
                  Rule: {badge.rule}
                </p>
                {badge.unlockedAt && (
                  <p className="text-[11px] font-label text-secondary pt-xs">
                    Unlocked {new Date(badge.unlockedAt).toLocaleDateString()}
                  </p>
                )}
              </div>
            </article>
          ))}
        </section>
      )}

      {!loading && tab === 'leaderboard' && (
        <section className="flex flex-col gap-lg">
          {/* Privacy Opt-In Banner + Scope Selector */}
          <div className="bg-surface-container border border-surface-variant rounded-xl p-lg flex flex-col md:flex-row md:items-center justify-between gap-md">
            <label className="flex items-center gap-md cursor-pointer">
              <input
                type="checkbox"
                checked={optedIn}
                disabled={togglingOptIn}
                onChange={(e) => void handleToggleOptIn(e.target.checked)}
                className="w-5 h-5 rounded-sm border-surface-variant text-primary focus:ring-secondary shrink-0"
              />
              <div className="flex flex-col">
                <span className="font-label text-label-lg text-on-surface">
                  Join opt-in leaderboard (off by default)
                </span>
                <span className="text-body-sm text-on-surface-variant">
                  Only your display name and XP are shared. No photos, emails, or personal details appear.
                </span>
              </div>
            </label>

            <div
              role="tablist"
              aria-label="Leaderboard scopes"
              className="inline-flex items-center gap-xs rounded-full bg-surface border border-surface-variant p-xs self-start md:self-auto"
            >
              {(
                [
                  { id: 'friends', label: 'Friends' },
                  { id: 'class', label: 'Class' },
                  { id: 'board', label: 'Board' },
                ] as const
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  role="tab"
                  aria-selected={scope === sc.id}
                  onClick={() => setScope(sc.id)}
                  className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-sm transition-colors ${
                    scope === sc.id
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Friends Management Panel (shown in Friends scope) */}
          {scope === 'friends' && (
            <div className="bg-surface-container border border-surface-variant rounded-xl p-lg flex flex-col gap-md">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-md">
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
                    YOUR FRIEND CODE
                  </span>
                  <div className="flex items-center gap-sm">
                    <span className="font-headline text-title-lg text-primary tracking-wider tabular-nums">
                      {friendCode || 'Generating...'}
                    </span>
                    {friendCode && (
                      <button
                        type="button"
                        onClick={() => void handleCopyFriendCode(friendCode)}
                        className="min-h-[36px] rounded-full border border-surface-variant bg-surface px-md text-label-sm font-label text-on-surface hover:border-primary"
                      >
                        Copy code
                      </button>
                    )}
                  </div>
                </div>

                <form onSubmit={handleSendFriendRequest} className="flex items-center gap-xs">
                  <input
                    type="text"
                    value={friendCodeInput}
                    onChange={(e) => setFriendCodeInput(e.target.value)}
                    placeholder="Enter friend code (e.g. EM-AB12CD)"
                    className="min-h-[44px] rounded-full border border-surface-variant bg-surface px-md text-body-sm text-on-surface uppercase focus:border-primary focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingRequest || !friendCodeInput.trim()}
                    className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg font-label text-label-sm disabled:opacity-50"
                  >
                    {sendingRequest ? 'Sending...' : 'Add Friend'}
                  </button>
                </form>
              </div>

              {friendsData && friendsData.incoming.length > 0 && (
                <div className="border-t border-surface-variant pt-md flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    PENDING FRIEND REQUESTS (BOTH SIDES MUST ACCEPT)
                  </span>
                  {friendsData.incoming.map((req) => (
                    <div
                      key={req.requestId}
                      className="rounded-lg bg-surface border border-surface-variant px-md py-sm flex items-center justify-between gap-sm"
                    >
                      <span className="font-label text-label-md text-on-surface">
                        {req.displayName} wants to connect
                      </span>
                      <div className="flex items-center gap-xs">
                        <button
                          type="button"
                          disabled={respondingId === req.requestId}
                          onClick={() => void handleRespondFriend(req.requestId, 'accept')}
                          className="min-h-[40px] rounded-full bg-accent text-on-accent px-md font-label text-label-sm"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={respondingId === req.requestId}
                          onClick={() => void handleRespondFriend(req.requestId, 'decline')}
                          className="min-h-[40px] rounded-full border border-surface-variant px-md font-label text-label-sm text-on-surface-variant"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {friendsData && friendsData.outgoing.length > 0 && (
                <p className="text-body-sm text-on-surface-variant">
                  Sent requests awaiting acceptance:{' '}
                  {friendsData.outgoing.map((o) => o.displayName).join(', ')}
                </p>
              )}
            </div>
          )}

          {leaderboardError && (
            <ErrorBox
              error={leaderboardError}
              onRetry={() => void loadLeaderboard(scope)}
              retryLabel="Try again"
            />
          )}

          {!leaderboardError && leaderboardLoading && <Loader label="Loading rankings..." />}

          {!leaderboardError && !leaderboardLoading && !optedIn && (
            <EmptyState
              icon="visibility_off"
              title="Leaderboard is turned off"
              description="Student leaderboards stay off by default for privacy. Enable opt-in above to share only your display name and XP."
              actionLabel="Open Journey"
              actionTo="/journey"
            />
          )}

          {!leaderboardError && !leaderboardLoading && optedIn && leaderboardRows.length === 0 && (
            <EmptyState
              icon="emoji_events"
              title="No rankings yet"
              description={
                scope === 'friends'
                  ? 'Add a friend using their friend code and both accept to compare XP.'
                  : scope === 'class'
                    ? 'No opted-in students found in your board and class yet.'
                    : 'No opted-in students found in your board yet.'
              }
              actionLabel="Open Journey"
              actionTo="/journey"
            />
          )}

          {!leaderboardError && !leaderboardLoading && optedIn && leaderboardRows.length > 0 && (
            <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-sm">
              {leaderboardRows.map((row, idx) => (
                <div
                  key={`${row.displayName}-${idx}`}
                  className={`rounded-lg border px-md py-sm flex items-center justify-between gap-md ${
                    row.isSelf
                      ? 'bg-primary/5 border-primary'
                      : 'bg-surface border-surface-variant'
                  }`}
                >
                  <div className="flex items-center gap-md">
                    <span className="w-8 h-8 rounded-full bg-primary text-on-primary font-headline text-title-md inline-flex items-center justify-center tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="font-label text-label-lg text-on-surface">
                      {row.displayName} {row.isSelf ? '(You)' : ''}
                    </span>
                  </div>
                  <span className="rounded-full bg-accent text-on-accent px-md py-xs font-label text-label-sm tabular-nums">
                    {row.xp} XP
                  </span>
                </div>
              ))}
            </section>
          )}
        </section>
      )}

      {!loading && tab === 'streak' && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-lg">
          <article className="bg-primary text-on-primary rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <span className="font-label text-label-sm text-secondary tracking-wider">
              CURRENT STREAK
            </span>
            <p className="font-headline text-display-lg-mobile text-on-primary tabular-nums">
              {currentStreak} {currentStreak === 1 ? 'day' : 'days'}
            </p>
            <p className="text-body-sm text-on-dark-muted">
              Complete 1 Journey level or quiz per local day to grow your streak. Best streak: {bestStreak} {bestStreak === 1 ? 'day' : 'days'}.
            </p>
          </article>

          <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
              DAILY GOAL RING
            </span>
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
                  {minutesToday} / {dailyGoalMinutes}m
                </span>
              </div>
              <p className="text-body-sm text-on-surface-variant">
                {goalPct >= 100
                  ? 'Daily goal reached today!'
                  : `${Math.max(0, dailyGoalMinutes - minutesToday)} min left to reach today's goal.`}
              </p>
            </div>
          </article>

          <article className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
            <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
              DAILY XP CAP
            </span>
            <p className="font-headline text-headline-md text-on-surface tabular-nums">
              {dailyXpUsedToday} / {dailyXpCap} XP
            </p>
            <div className="w-full h-3 rounded-full bg-surface overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${xpCapPct}%` }}
              />
            </div>
            <p className="text-body-sm text-on-surface-variant">
              Up to 1,500 XP can be earned per local day to encourage balanced study habits.
            </p>
          </article>
        </section>
      )}
    </AppShell>
  );
}
