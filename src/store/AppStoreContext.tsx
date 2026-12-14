import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type {
  GradeOption,
  PreferredStudyTime,
  StudyLevelOption,
} from '../config/constants';
import type { AppErrorInfo } from '../config/errorCodes';
import type { ExplanationLanguagePref } from '../i18n/translations';
import { auth, db } from '../lib/firebase';
import type { VoltyMood } from '../components/volty/VoltyMachine';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'info' | 'error';
}

export interface OnboardingDraft {
  name: string;
  studyLevel: StudyLevelOption;
  subjects: string[];
  preferredLanguage: ExplanationLanguagePref;
  examDate: string;
  dailyStudyHours: number;
  preferredStudyTime: PreferredStudyTime;
  grade: GradeOption;
  board: string;
}

export interface JourneySetupDraft {
  boardCode: string;
  grade: GradeOption;
  subject: string;
  mode: 'topic' | 'chapter';
}

export interface PlannerDraft {
  dailyHours: number;
  studyDays: string[];
  subjects: Array<{ name: string; hours: number }>;
}

interface ComingSoonState {
  open: boolean;
  featureName?: string;
}

interface AppStoreContextValue {
  toasts: ToastItem[];
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: string) => void;
  comingSoon: ComingSoonState;
  openComingSoon: (featureName?: string) => void;
  closeComingSoon: () => void;
  recentErrors: AppErrorInfo[];
  recordError: (err: AppErrorInfo) => void;
  voltyOpen: boolean;
  setVoltyOpen: (open: boolean) => void;
  voltyMood: VoltyMood;
  setVoltyMood: (mood: VoltyMood) => void;
  voltyContextLabel: string;
  setVoltyContextLabel: (label: string) => void;
  voltyJourneyContext: {
    levelNumber: number;
    questionNumber: number;
    questionStem: string;
    options: string[];
    topic?: string;
    answered?: boolean;
    storedExplanation?: string;
    correctIndex?: number;
  } | null;
  setVoltyJourneyContext: (ctx: {
    levelNumber: number;
    questionNumber: number;
    questionStem: string;
    options: string[];
    topic?: string;
    answered?: boolean;
    storedExplanation?: string;
    correctIndex?: number;
  } | null) => void;
  onboardingDraft: OnboardingDraft;
  setOnboardingDraft: (draft: OnboardingDraft) => void;
  journeySetupDraft: JourneySetupDraft;
  setJourneySetupDraft: (draft: JourneySetupDraft) => void;
  plannerDraft: PlannerDraft;
  setPlannerDraft: (draft: PlannerDraft) => void;
  isOnline: boolean;
}

const AppStoreContext = createContext<AppStoreContextValue | null>(null);

const DRAFT_STORAGE_KEY = 'edumind_foundation_drafts_v1';

const DEFAULT_ONBOARDING: OnboardingDraft = {
  name: '',
  studyLevel: 'School',
  subjects: [],
  preferredLanguage: 'both',
  examDate: '',
  dailyStudyHours: 3,
  preferredStudyTime: 'Evening',
  grade: '9',
  board: '',
};

const DEFAULT_JOURNEY_SETUP: JourneySetupDraft = {
  boardCode: 'FBISE',
  grade: '9',
  subject: 'Physics',
  mode: 'chapter',
};

const DEFAULT_PLANNER_DRAFT: PlannerDraft = {
  dailyHours: 2,
  studyDays: ['M', 'T', 'W', 'T2', 'F'],
  subjects: [],
};

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [comingSoon, setComingSoon] = useState<ComingSoonState>({ open: false });
  const [recentErrors, setRecentErrors] = useState<AppErrorInfo[]>([]);
  const [voltyOpen, setVoltyOpen] = useState(false);
  const [voltyMood, setVoltyMood] = useState<VoltyMood>('idle');
  const [voltyContextLabel, setVoltyContextLabel] = useState('');
  const [voltyJourneyContext, setVoltyJourneyContext] = useState<{
    levelNumber: number;
    questionNumber: number;
    questionStem: string;
    options: string[];
    topic?: string;
    answered?: boolean;
    storedExplanation?: string;
    correctIndex?: number;
  } | null>(null);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const [onboardingDraft, setOnboardingDraftState] = useState<OnboardingDraft>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { onboardingDraft?: Partial<OnboardingDraft> };
        if (parsed.onboardingDraft && typeof parsed.onboardingDraft === 'object') {
          return {
            ...DEFAULT_ONBOARDING,
            ...parsed.onboardingDraft,
            subjects: Array.isArray(parsed.onboardingDraft.subjects)
              ? parsed.onboardingDraft.subjects
              : [],
          };
        }
      }
    } catch {
      // ignore storage error
    }
    return DEFAULT_ONBOARDING;
  });

  const [journeySetupDraft, setJourneySetupDraftState] = useState<JourneySetupDraft>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { journeySetupDraft?: Partial<JourneySetupDraft> };
        if (parsed.journeySetupDraft && typeof parsed.journeySetupDraft === 'object') {
          return {
            ...DEFAULT_JOURNEY_SETUP,
            ...parsed.journeySetupDraft,
          };
        }
      }
    } catch {
      // ignore storage error
    }
    return DEFAULT_JOURNEY_SETUP;
  });

  const [plannerDraft, setPlannerDraftState] = useState<PlannerDraft>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { plannerDraft?: Partial<PlannerDraft> };
        if (parsed.plannerDraft && typeof parsed.plannerDraft === 'object') {
          return {
            ...DEFAULT_PLANNER_DRAFT,
            ...parsed.plannerDraft,
            studyDays: Array.isArray(parsed.plannerDraft.studyDays)
              ? parsed.plannerDraft.studyDays
              : DEFAULT_PLANNER_DRAFT.studyDays,
            subjects: Array.isArray(parsed.plannerDraft.subjects)
              ? parsed.plannerDraft.subjects
              : DEFAULT_PLANNER_DRAFT.subjects,
          };
        }
      }
    } catch {
      // ignore storage error
    }
    return DEFAULT_PLANNER_DRAFT;
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({ onboardingDraft, journeySetupDraft, plannerDraft }),
      );
    } catch {
      // ignore storage quota
    }
  }, [onboardingDraft, journeySetupDraft, plannerDraft]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const openComingSoon = useCallback((featureName?: string) => {
    setComingSoon({ open: true, featureName });
  }, []);

  const closeComingSoon = useCallback(() => {
    setComingSoon({ open: false });
  }, []);

  const recordError = useCallback(
    (err: AppErrorInfo) => {
      setRecentErrors((prev) => [err, ...prev].slice(0, 20));
      const uid = auth.currentUser?.uid;
      if (uid && isOnline) {
        const cleanRoute = (err.route || '/').split('?')[0].slice(0, 120) || '/';
        void addDoc(collection(db, 'errors'), {
          uid,
          errorId: err.errorId.slice(0, 64),
          code: err.code.slice(0, 64),
          route: cleanRoute,
          createdAt: serverTimestamp(),
        }).catch(() => {
          // Error logging must never crash the error boundary/display
        });
      }
    },
    [isOnline],
  );

  return (
    <AppStoreContext.Provider
      value={{
        toasts,
        pushToast,
        dismissToast,
        comingSoon,
        openComingSoon,
        closeComingSoon,
        recentErrors,
        recordError,
        voltyOpen,
        setVoltyOpen,
        voltyMood,
        setVoltyMood,
        voltyContextLabel,
        setVoltyContextLabel,
        voltyJourneyContext,
        setVoltyJourneyContext,
        onboardingDraft,
        setOnboardingDraft: setOnboardingDraftState,
        journeySetupDraft,
        setJourneySetupDraft: setJourneySetupDraftState,
        plannerDraft,
        setPlannerDraft: setPlannerDraftState,
        isOnline,
      }}
    >
      {children}
    </AppStoreContext.Provider>
  );
}

export function useAppStore() {
  const ctx = useContext(AppStoreContext);
  if (!ctx) {
    throw new Error('useAppStore must be used within AppStoreProvider');
  }
  return ctx;
}
