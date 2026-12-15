import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  ADMIN_EMAILS,
  DAILY_GOAL_MINUTES,
  type GradeOption,
  type PreferredStudyTime,
  type StudyLevelOption,
} from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import type { ExplanationLanguagePref } from '../i18n/translations';
import { auth, db, googleProvider } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import {
  flushPendingRewardFinishes,
  getLocalIsoDate,
} from '../services/journeyProgressService';

export interface UserProfile {
  uid: string;
  displayName: string;
  grade?: GradeOption;
  board?: string;
  studyLevel?: StudyLevelOption | 'School (Class 9–12)' | 'Exam Prep';
  subjects?: string[];
  preferredLanguage: ExplanationLanguagePref;
  examDate?: string;
  dailyGoalMinutes?: number;
  dailyStudyHours?: number;
  preferredStudyTime?: PreferredStudyTime;
  remindersEnabled?: boolean;
  leaderboardOptIn?: boolean;
  onboardingStep?: number;
  onboardingCompleted: boolean;
  activeMaterialId?: string;
  role: 'student';
}

export interface UserStats {
  xp: number;
  streak: number;
  bestStreak: number;
  coins: number;
  accuracyPct: number;
  levelsCompleted: number;
  hintsUsed: number;
  dailyXpUsedToday: number;
  dailyXpCap: number;
  minutesToday: number;
  dailyGoalMinutes: number;
  friendCode: string;
  leaderboardOptIn: boolean;
}

export const EMPTY_USER_STATS: UserStats = {
  xp: 0,
  streak: 0,
  bestStreak: 0,
  coins: 0,
  accuracyPct: 0,
  levelsCompleted: 0,
  hintsUsed: 0,
  dailyXpUsedToday: 0,
  dailyXpCap: 1500,
  minutesToday: 0,
  dailyGoalMinutes: DAILY_GOAL_MINUTES,
  friendCode: '',
  leaderboardOptIn: false,
};

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  profileLoaded: boolean;
  userStats: UserStats;
  authReady: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<UserProfile | null>;
  signInWithEmail: (email: string, password: string) => Promise<UserProfile | null>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<UserProfile | null>;
  resetPassword: (email: string) => Promise<void>;
  reauthenticateForDelete: (password?: string) => Promise<void>;
  logout: () => Promise<void>;
  saveProfile: (partial: Partial<Omit<UserProfile, 'uid' | 'role'>>) => Promise<void>;
  refreshUserStats: () => Promise<void>;
  mapAuthError: (err: unknown, lang?: 'en' | 'ur') => AppErrorInfo;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const DRAFT_STORAGE_KEY = 'edumind_foundation_drafts_v1';
const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

function extractAuthCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code || '');
  }
  return '';
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function ensureOnline(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const err = new Error('Offline') as Error & { code: string };
    err.code = 'auth/network-request-failed';
    throw err;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [userStats, setUserStats] = useState<UserStats>(EMPTY_USER_STATS);
  const [authReady, setAuthReady] = useState(false);

  const syncProfileToRewardsServer = useCallback(
    async (firebaseUser: User, prof: Partial<UserProfile>) => {
      try {
        const token = await firebaseUser.getIdToken();
        await fetch(`${API_BASE_URL}/api/rewards/profile-sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            displayName: prof.displayName,
            board: prof.board,
            grade: prof.grade,
            leaderboardOptIn: prof.leaderboardOptIn,
            dailyGoalMinutes: prof.dailyGoalMinutes,
          }),
        });
      } catch {
        // Best-effort sync; retries on next save or session load
      }
    },
    [],
  );

  const loadUserStats = useCallback(async (uid: string) => {
    try {
      const current = auth.currentUser;
      if (!current || current.uid !== uid) return;
      await flushPendingRewardFinishes(uid).catch(() => 0);
      const token = await current.getIdToken();
      const localDate = getLocalIsoDate();
      const res = await fetch(`${API_BASE_URL}/api/rewards/summary?localDate=${encodeURIComponent(localDate)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return;
      const d = (await res.json()) as Partial<UserStats> & { ok?: boolean };
      if (!d.ok) return;
      setUserStats({
        xp: typeof d.xp === 'number' ? d.xp : 0,
        streak: typeof d.streak === 'number' ? d.streak : 0,
        bestStreak: typeof d.bestStreak === 'number' ? d.bestStreak : 0,
        coins: typeof d.coins === 'number' ? d.coins : 0,
        accuracyPct: typeof d.accuracyPct === 'number' ? d.accuracyPct : 0,
        levelsCompleted: typeof d.levelsCompleted === 'number' ? d.levelsCompleted : 0,
        hintsUsed: typeof d.hintsUsed === 'number' ? d.hintsUsed : 0,
        dailyXpUsedToday: typeof d.dailyXpUsedToday === 'number' ? d.dailyXpUsedToday : 0,
        dailyXpCap: typeof d.dailyXpCap === 'number' ? d.dailyXpCap : 1500,
        minutesToday: typeof d.minutesToday === 'number' ? d.minutesToday : 0,
        dailyGoalMinutes:
          typeof d.dailyGoalMinutes === 'number' ? d.dailyGoalMinutes : DAILY_GOAL_MINUTES,
        friendCode: typeof d.friendCode === 'string' ? d.friendCode : '',
        leaderboardOptIn: Boolean(d.leaderboardOptIn),
      });
    } catch {
      // keep existing stats if temporarily offline
    }
  }, []);

  const loadOrCreateProfile = useCallback(
    async (firebaseUser: User, preferredDisplayName?: string): Promise<UserProfile | null> => {
      const userRef = doc(db, 'users', firebaseUser.uid);
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          setProfileLoaded(true);
          void syncProfileToRewardsServer(firebaseUser, data);
          return data;
        }

        const initialName =
          preferredDisplayName?.trim().slice(0, 80) ||
          firebaseUser.displayName?.trim().slice(0, 80) ||
          '';

        const newProfile: UserProfile = {
          uid: firebaseUser.uid,
          displayName: initialName,
          preferredLanguage: 'both',
          dailyGoalMinutes: DAILY_GOAL_MINUTES,
          dailyStudyHours: 3,
          remindersEnabled: true,
          leaderboardOptIn: false,
          onboardingStep: 1,
          onboardingCompleted: false,
          role: 'student',
        };

        await setDoc(userRef, {
          ...newProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setProfile(newProfile);
        setProfileLoaded(true);
        void syncProfileToRewardsServer(firebaseUser, newProfile);
        return newProfile;
      } catch (error) {
        setProfileLoaded(false);
        handleFirestoreError(error, OperationType.GET, `users/${firebaseUser.uid}`, auth);
      }
    },
    [syncProfileToRewardsServer],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await loadOrCreateProfile(nextUser);
          await loadUserStats(nextUser.uid);
        } catch {
          setProfileLoaded(false);
        }
      } else {
        setProfile(null);
        setProfileLoaded(false);
        setUserStats(EMPTY_USER_STATS);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadOrCreateProfile, loadUserStats]);

  useEffect(() => {
    if (!user?.uid) return;
    const handleOnline = () => {
      void loadUserStats(user.uid);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [loadUserStats, user?.uid]);

  const mapAuthError = useCallback((err: unknown, lang: 'en' | 'ur' = 'en'): AppErrorInfo => {
    const code = extractAuthCode(err);
    if (code === 'auth/popup-blocked') {
      return buildAppError('E-AUTH-001', lang);
    }
    if (code === 'auth/unauthorized-domain') {
      return buildAppError('E-AUTH-002', lang);
    }
    if (code === 'auth/account-exists-with-different-credential') {
      return buildAppError('E-AUTH-003', lang);
    }
    if (code === 'auth/requires-recent-login') {
      return buildAppError('E-AUTH-004', lang);
    }
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      return buildAppError('E-AUTH-005', lang);
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return buildAppError('AUTH_POPUP_CLOSED', lang);
    }
    if (code === 'auth/network-request-failed' || code === 'OFFLINE') {
      return buildAppError('NETWORK_OFFLINE', lang);
    }
    if (code === 'auth/too-many-requests') {
      return buildAppError('RATE_LIMITED', lang);
    }
    if (code === 'auth/invalid-email') {
      return buildAppError(
        'VALIDATION_ERROR',
        lang,
        lang === 'ur' ? 'براہ کرم درست ای میل ایڈریس درج کریں۔' : 'Please enter a valid email address.',
      );
    }
    if (
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/user-not-found'
    ) {
      return buildAppError(
        'AUTH_FAILED',
        lang,
        lang === 'ur'
          ? 'ای میل یا پاس ورڈ درست نہیں ہے۔'
          : 'The email or password you entered does not match an account.',
      );
    }
    if (code === 'auth/email-already-in-use') {
      return buildAppError(
        'AUTH_FAILED',
        lang,
        lang === 'ur'
          ? 'اس ای میل پر پہلے سے اکاؤنٹ موجود ہے۔ لاگ ان کریں۔'
          : 'An account already exists with this email. Try logging in instead.',
      );
    }
    return buildAppError('AUTH_FAILED', lang);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<UserProfile | null> => {
    ensureOnline();
    const cred = await signInWithPopup(auth, googleProvider);
    const loaded = await loadOrCreateProfile(cred.user);
    await loadUserStats(cred.user.uid);
    return loaded;
  }, [loadOrCreateProfile, loadUserStats]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<UserProfile | null> => {
      ensureOnline();
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const loaded = await loadOrCreateProfile(cred.user);
      await loadUserStats(cred.user.uid);
      return loaded;
    },
    [loadOrCreateProfile, loadUserStats],
  );

  const signUpWithEmail = useCallback(
    async (name: string, email: string, password: string): Promise<UserProfile | null> => {
      ensureOnline();
      const cleanName = name.trim().slice(0, 80);
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName });
      }
      try {
        await sendEmailVerification(cred.user);
      } catch {
        // Best-effort verification email
      }
      const loaded = await loadOrCreateProfile(cred.user, cleanName);
      setUserStats(EMPTY_USER_STATS);
      return loaded;
    },
    [loadOrCreateProfile],
  );

  const resetPassword = useCallback(async (email: string) => {
    ensureOnline();
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const reauthenticateForDelete = useCallback(async (password?: string) => {
    ensureOnline();
    const current = auth.currentUser;
    if (!current) {
      throw new Error('Not authenticated');
    }
    const usesPassword = current.providerData.some((p) => p.providerId === 'password');
    if (usesPassword && password && current.email) {
      const credential = EmailAuthProvider.credential(current.email, password);
      await reauthenticateWithCredential(current, credential);
      return;
    }
    await reauthenticateWithPopup(current, googleProvider);
  }, []);

  const logout = useCallback(async () => {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore storage error
    }
    setProfile(null);
    setProfileLoaded(false);
    setUserStats(EMPTY_USER_STATS);
    await signOut(auth);
  }, []);

  const saveProfile = useCallback(
    async (partial: Partial<Omit<UserProfile, 'uid' | 'role'>>) => {
      ensureOnline();
      const current = auth.currentUser;
      if (!current) {
        throw new Error('Not authenticated');
      }
      const userRef = doc(db, 'users', current.uid);
      const cleanPartial = stripUndefined(partial as Record<string, unknown>);

      const nextProfile: UserProfile = {
        uid: current.uid,
        displayName:
          partial.displayName !== undefined
            ? partial.displayName
            : (profile?.displayName ?? current.displayName ?? ''),
        preferredLanguage: partial.preferredLanguage ?? profile?.preferredLanguage ?? 'both',
        onboardingCompleted: partial.onboardingCompleted ?? profile?.onboardingCompleted ?? false,
        onboardingStep: partial.onboardingStep ?? profile?.onboardingStep ?? 1,
        leaderboardOptIn: partial.leaderboardOptIn ?? profile?.leaderboardOptIn ?? false,
        role: 'student',
        ...(partial.grade ?? profile?.grade ? { grade: partial.grade ?? profile?.grade } : {}),
        ...(partial.board !== undefined || profile?.board
          ? { board: partial.board ?? profile?.board }
          : {}),
        ...(partial.studyLevel ?? profile?.studyLevel
          ? { studyLevel: partial.studyLevel ?? profile?.studyLevel }
          : {}),
        ...(partial.subjects ?? profile?.subjects
          ? { subjects: partial.subjects ?? profile?.subjects }
          : {}),
        ...(partial.examDate !== undefined || profile?.examDate !== undefined
          ? { examDate: partial.examDate ?? profile?.examDate }
          : {}),
        ...(partial.dailyGoalMinutes ?? profile?.dailyGoalMinutes
          ? { dailyGoalMinutes: partial.dailyGoalMinutes ?? profile?.dailyGoalMinutes }
          : {}),
        ...(partial.dailyStudyHours ?? profile?.dailyStudyHours
          ? { dailyStudyHours: partial.dailyStudyHours ?? profile?.dailyStudyHours }
          : {}),
        ...(partial.preferredStudyTime ?? profile?.preferredStudyTime
          ? { preferredStudyTime: partial.preferredStudyTime ?? profile?.preferredStudyTime }
          : {}),
        ...(typeof (partial.remindersEnabled ?? profile?.remindersEnabled) === 'boolean'
          ? { remindersEnabled: partial.remindersEnabled ?? profile?.remindersEnabled }
          : {}),
        ...(partial.activeMaterialId !== undefined || profile?.activeMaterialId !== undefined
          ? { activeMaterialId: partial.activeMaterialId ?? profile?.activeMaterialId ?? '' }
          : {}),
      };

      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          await updateDoc(userRef, {
            ...cleanPartial,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(userRef, {
            ...stripUndefined(nextProfile as unknown as Record<string, unknown>),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        setProfile(nextProfile);
        setProfileLoaded(true);
        await syncProfileToRewardsServer(current, nextProfile);
        await loadUserStats(current.uid);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${current.uid}`, auth);
      }
    },
    [loadUserStats, profile, syncProfileToRewardsServer],
  );

  const refreshUserStats = useCallback(async () => {
    if (!auth.currentUser) return;
    await loadUserStats(auth.currentUser.uid);
  }, [loadUserStats]);

  const userEmail = user?.email?.toLowerCase();
  const isAdmin =
    Boolean(user?.emailVerified) &&
    Boolean(userEmail && ADMIN_EMAILS.some((adm) => adm.toLowerCase() === userEmail));

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        profileLoaded,
        userStats,
        authReady,
        isAdmin,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
        reauthenticateForDelete,
        logout,
        saveProfile,
        refreshUserStats,
        mapAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}

export function useOptionalAuth() {
  return useContext(AuthContext);
}
