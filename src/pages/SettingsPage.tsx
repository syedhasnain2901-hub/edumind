import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Modal } from '../components/shared/Modal';
import {
  DAILY_GOAL_OPTIONS,
  GRADES,
  STUDY_LEVELS,
  type DailyGoalOption,
  type GradeOption,
  type StudyLevelOption,
} from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { ExplanationLanguagePref } from '../i18n/translations';
import { auth } from '../lib/firebase';
import { apiFetch } from '../services/api';
import {
  deleteAllUserDataAndAccount,
  exportAllUserData,
  fetchBoardsFromFirestore,
  type BoardRecord,
} from '../services/userDataService';
import { useAppStore } from '../store/AppStoreContext';

function normalizeStudyLevel(val: string | undefined): StudyLevelOption {
  if (val === 'College' || val === 'University' || val === 'Competitive exam') {
    return val;
  }
  if (val === 'Exam Prep') return 'Competitive exam';
  return 'School';
}

function normalizeGoalMinutes(val: number | undefined): DailyGoalOption {
  if (val === 10 || val === 20 || val === 30) {
    return val;
  }
  return 20;
}

export function SettingsPage() {
  const {
    user,
    profile,
    saveProfile,
    logout,
    reauthenticateForDelete,
    mapAuthError,
  } = useAuth();
  const { preference, setPreference, uiLanguage } = useLanguage();
  const { pushToast, isOnline, recordError } = useAppStore();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [studyLevel, setStudyLevel] = useState<StudyLevelOption>(
    normalizeStudyLevel(profile?.studyLevel),
  );
  const [board, setBoard] = useState<string>(profile?.board ?? '');
  const [grade, setGrade] = useState<string>(profile?.grade ?? '');
  const [langPref, setLangPref] = useState<ExplanationLanguagePref>(
    profile?.preferredLanguage || preference,
  );
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<DailyGoalOption>(
    normalizeGoalMinutes(profile?.dailyGoalMinutes),
  );
  const [reminders, setReminders] = useState<boolean>(profile?.remindersEnabled ?? true);
  const [leaderboardOptIn, setLeaderboardOptIn] = useState<boolean>(
    profile?.leaderboardOptIn ?? false,
  );

  const [boards, setBoards] = useState<BoardRecord[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(true);
  const [boardsError, setBoardsError] = useState(false);

  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);
  const [error, setError] = useState<AppErrorInfo | null>(null);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName ?? '');
    setStudyLevel(normalizeStudyLevel(profile.studyLevel));
    setBoard(profile.board ?? '');
    setGrade(profile.grade ?? '');
    setLangPref(profile.preferredLanguage || preference);
    setDailyGoalMinutes(normalizeGoalMinutes(profile.dailyGoalMinutes));
    setReminders(profile.remindersEnabled ?? true);
    setLeaderboardOptIn(profile.leaderboardOptIn ?? false);
  }, [preference, profile]);

  const loadBoards = useCallback(async () => {
    if (!isOnline) {
      setBoardsLoading(false);
      return;
    }
    setBoardsLoading(true);
    setBoardsError(false);
    try {
      let items = await fetchBoardsFromFirestore().catch(() => [] as BoardRecord[]);
      if (items.length === 0) {
        const res = await apiFetch<{
          ok: boolean;
          boards: Array<{ code: string; officialName: string; province: string }>;
        }>('/api/research/boards', {}, uiLanguage);
        if (Array.isArray(res.boards)) {
          items = res.boards.map((b) => ({
            id: b.code,
            code: b.code,
            name: b.officialName,
            province: b.province,
          }));
        }
      }
      setBoards(items);
    } catch {
      setBoards([]);
      setBoardsError(true);
    } finally {
      setBoardsLoading(false);
    }
  }, [isOnline, uiLanguage]);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      const offlineErr = buildAppError('NETWORK_OFFLINE', uiLanguage);
      setError(offlineErr);
      return;
    }
    setSaving(true);
    setPreference(langPref);
    try {
      const validGrade = GRADES.includes(grade as GradeOption) ? (grade as GradeOption) : undefined;
      await saveProfile({
        displayName: displayName.trim().slice(0, 80),
        studyLevel,
        ...(boards.length > 0 ? { board: board.trim().slice(0, 64) } : {}),
        ...(boards.length > 0 && validGrade ? { grade: validGrade } : {}),
        preferredLanguage: langPref,
        dailyGoalMinutes,
        remindersEnabled: reminders,
        leaderboardOptIn,
      });
      pushToast('Settings saved!');
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    setError(null);
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    if (!user?.uid) {
      setError(buildAppError('AUTH_REQUIRED', uiLanguage));
      return;
    }
    setExporting(true);
    try {
      const data = await exportAllUserData(user.uid);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      anchor.href = url;
      anchor.download = `edumind-my-data-${dateStr}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      pushToast('Your study data has been exported.');
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setExporting(false);
    }
  };

  const runDeleteAccount = async () => {
    setError(null);
    setNeedsRecentLogin(false);
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    const current = auth.currentUser;
    if (!current) {
      setError(buildAppError('AUTH_REQUIRED', uiLanguage));
      return;
    }
    setDeleting(true);
    try {
      await deleteAllUserDataAndAccount(current);
      pushToast('Account and all data deleted.');
      navigate('/', { replace: true });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/requires-recent-login') {
        const mapped = buildAppError('E-AUTH-004', uiLanguage);
        setError(mapped);
        setNeedsRecentLogin(true);
        recordError(mapped);
      } else if (code.startsWith('auth/')) {
        const mapped = mapAuthError(err, uiLanguage);
        setError(mapped);
        recordError(mapped);
      } else {
        const mapped = buildAppError('PERMISSION_DENIED', uiLanguage);
        setError(mapped);
        recordError(mapped);
      }
    } finally {
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  };

  const usesPasswordProvider = Boolean(
    user?.providerData.some((p) => p.providerId === 'password'),
  );

  const handleRetryDeleteAfterReauth = async (password?: string) => {
    setError(null);
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    setDeleting(true);
    try {
      await reauthenticateForDelete(password);
      setReauthOpen(false);
      setReauthPassword('');
      const current = auth.currentUser;
      if (!current) {
        throw new Error('Not authenticated');
      }
      await deleteAllUserDataAndAccount(current);
      pushToast('Account and all data deleted.');
      navigate('/', { replace: true });
    } catch (err) {
      const mapped = mapAuthError(err, uiLanguage);
      setError(mapped);
      recordError(mapped);
    } finally {
      setDeleting(false);
    }
  };

  const handleReauthTrigger = () => {
    if (usesPasswordProvider) {
      setReauthPassword('');
      setReauthOpen(true);
      return;
    }
    void handleRetryDeleteAfterReauth();
  };

  const handleLogout = async () => {
    await logout();
    pushToast('Signed out.');
    navigate('/', { replace: true });
  };

  return (
    <AppShell>
      <div className="max-w-4xl flex flex-col gap-xl">
        <section className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            Settings
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Manage your student profile, study goal, and privacy controls.
          </p>
        </section>

        {error && (
          <ErrorBox
            error={error}
            onRetry={needsRecentLogin ? handleReauthTrigger : undefined}
            retryLabel={needsRecentLogin ? 'Log in again & retry delete' : undefined}
          />
        )}

        <form onSubmit={handleSave} className="flex flex-col gap-lg">
          {/* Student Profile */}
          <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
            <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
              STUDENT PROFILE
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">Your name</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={80}
                  placeholder="Enter your name"
                  className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">Email</span>
                <input
                  type="email"
                  value={user?.email || ''}
                  readOnly
                  className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface/70 px-md py-sm text-body-md text-on-surface-variant"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-md">
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">Study level</span>
                <select
                  value={studyLevel}
                  onChange={(e) => setStudyLevel(e.target.value as StudyLevelOption)}
                  className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
                >
                  {STUDY_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-col gap-xs">
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-lg text-on-surface">Education board</span>
                  <select
                    value={boards.length > 0 ? board : ''}
                    onChange={(e) => setBoard(e.target.value)}
                    disabled={boardsLoading || boards.length === 0}
                    className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface disabled:opacity-70 focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
                  >
                    {boardsLoading ? (
                      <option value="">Loading boards...</option>
                    ) : boards.length === 0 ? (
                      <option value="">Boards are being prepared</option>
                    ) : (
                      <>
                        <option value="">Select board</option>
                        {boards.map((b) => (
                          <option key={b.id} value={b.code}>
                            {b.name}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </label>
                {!boardsLoading && boards.length === 0 && (
                  <div className="flex items-center justify-between gap-xs">
                    <span className="text-body-sm text-on-surface-variant">
                      {boardsError ? 'Could not load boards.' : 'Boards are being prepared'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadBoards()}
                      className="min-h-[36px] text-label-sm font-label text-primary hover:underline"
                    >
                      Refresh
                    </button>
                  </div>
                )}
              </div>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">Class (Grade)</span>
                <select
                  value={boards.length > 0 ? grade : ''}
                  onChange={(e) => setGrade(e.target.value)}
                  disabled={boardsLoading || boards.length === 0}
                  className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface disabled:opacity-70 focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
                >
                  {boards.length === 0 ? (
                    <option value="">Boards are being prepared</option>
                  ) : (
                    <>
                      <option value="">Select class</option>
                      {GRADES.map((g) => (
                        <option key={g} value={g}>
                          Class {g}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </label>
            </div>
          </section>

          {/* Study Preferences */}
          <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
            <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
              STUDY PREFERENCES
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md items-start">
              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">
                  Explanation language
                </span>
                <select
                  value={langPref}
                  onChange={(e) => setLangPref(e.target.value as ExplanationLanguagePref)}
                  className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
                >
                  <option value="en">English only</option>
                  <option value="ur">Urdu only (RTL)</option>
                  <option value="both">Both (English + Urdu)</option>
                </select>
              </label>

              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">Daily goal</span>
                <div className="grid grid-cols-3 gap-sm" role="radiogroup" aria-label="Daily goal">
                  {DAILY_GOAL_OPTIONS.map((mins) => {
                    const selected = dailyGoalMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setDailyGoalMinutes(mins)}
                        className={`min-h-[44px] rounded-full border px-sm py-xs font-label text-label-lg tabular-nums transition-colors ${
                          selected
                            ? 'bg-primary text-on-primary border-primary'
                            : 'bg-surface text-on-surface border-surface-variant hover:border-primary'
                        }`}
                      >
                        {mins} min
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-sm">
              <label className="min-h-[48px] flex items-center justify-between gap-md rounded-lg bg-surface p-md cursor-pointer">
                <div className="flex flex-col">
                  <span className="font-label text-label-lg text-on-surface">
                    Daily study reminders
                  </span>
                  <span className="text-body-sm text-on-surface-variant">
                    Get a gentle reminder for today&apos;s study plan.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={reminders}
                  onChange={(e) => setReminders(e.target.checked)}
                  className="w-5 h-5 rounded-sm border-surface-variant text-primary focus:ring-secondary shrink-0"
                />
              </label>

              <label className="min-h-[48px] flex items-center justify-between gap-md rounded-lg bg-surface p-md cursor-pointer">
                <div className="flex flex-col">
                  <span className="font-label text-label-lg text-on-surface">
                    Leaderboard opt-in (default off)
                  </span>
                  <span className="text-body-sm text-on-surface-variant">
                    Off by default for student safety. Only an alias and class are shared if enabled.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={leaderboardOptIn}
                  onChange={(e) => setLeaderboardOptIn(e.target.checked)}
                  className="w-5 h-5 rounded-sm border-surface-variant text-primary focus:ring-secondary shrink-0"
                />
              </label>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-md">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save settings'}
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full border border-surface-variant bg-surface-container text-on-surface px-lg py-sm font-label text-label-lg hover:border-primary"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                logout
              </span>
              <span>Log out</span>
            </button>
          </div>
        </form>

        {/* Privacy, Export & Account Deletion */}
        <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
          <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
            DATA &amp; ACCOUNT
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Download a copy of all your study records as JSON, or permanently delete your account
            and all saved data.
          </p>

          <div className="flex flex-wrap items-center gap-md pt-xs">
            <button
              type="button"
              onClick={() => void handleExportData()}
              disabled={exporting}
              className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full border border-surface-variant bg-surface text-on-surface px-lg py-sm font-label text-label-lg hover:border-primary disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                download
              </span>
              <span>{exporting ? 'Preparing export...' : 'Export my data'}</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleting}
              className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full border border-error/40 bg-error/10 text-error px-lg py-sm font-label text-label-lg hover:bg-error hover:text-on-error transition-colors disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                delete_forever
              </span>
              <span>{deleting ? 'Deleting account...' : 'Delete my account and all data'}</span>
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete account and all data?"
        message="This permanently removes your uploaded materials, notes, quizzes, study plans, Journey progress, stats, and account. This cannot be undone."
        confirmLabel={deleting ? 'Deleting...' : 'Yes, delete everything'}
        onCancel={() => {
          if (!deleting) setConfirmDeleteOpen(false);
        }}
        onConfirm={() => void runDeleteAccount()}
      />

      <Modal
        open={reauthOpen}
        onClose={() => {
          if (!deleting) setReauthOpen(false);
        }}
        title="Confirm your password to delete"
      >
        <p className="text-body-sm text-on-surface-variant">
          For your security, please re-enter your password so we can finish deleting your account.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRetryDeleteAfterReauth(reauthPassword);
          }}
          className="flex flex-col gap-md"
        >
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-lg text-on-surface">Current password</span>
            <input
              type="password"
              required
              minLength={8}
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              placeholder="Enter your password"
              className="min-h-[44px] w-full rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
            />
          </label>
          <div className="flex items-center justify-end gap-sm">
            <button
              type="button"
              onClick={() => setReauthOpen(false)}
              disabled={deleting}
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface px-lg py-sm font-label text-label-lg text-on-surface hover:border-primary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deleting}
              className="min-h-[44px] rounded-full bg-error text-on-error px-lg py-sm font-label text-label-lg disabled:opacity-60"
            >
              {deleting ? 'Deleting...' : 'Confirm & delete'}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
