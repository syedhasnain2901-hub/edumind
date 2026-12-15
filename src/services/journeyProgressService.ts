import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';

const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export interface LevelResultRecord {
  levelNumber: number;
  scorePct: number;
  stars: number;
  xpEarned: number;
  passed: boolean;
  updatedAt: string;
}

export interface SubjectJourneyProgress {
  id: string;
  uid: string;
  subject: string;
  boardCode: string;
  grade: string;
  currentLevel: number;
  completedLevels: number;
  xp: number;
  stars: number;
  dailyGoalMinutes: number;
  minutesToday: number;
  lastActiveDay: string;
  levelResults: Record<string, LevelResultRecord>;
}

export interface InProgressLevelState {
  sessionId: string;
  boardCode: string;
  grade: string;
  subject: string;
  levelNumber: number;
  isBoss: boolean;
  objective: string;
  questions: Array<{
    id: string;
    type: 'mcq' | 'tf' | 'numeric';
    stem: string;
    options: string[];
    numeric?: { unit?: string };
    topic: string;
    difficulty: number;
    bloom: string;
    hintsCount: number;
  }>;
  currentIndex: number;
  correctCount: number;
  orbCoins: number;
  combo: number;
  bossHp: number;
  maxBossHp: number;
  hintsUsedCount: number;
  answersHistory: Array<{
    questionId: string;
    isCorrect: boolean;
    selectedIndex?: number;
    numericAnswer?: number;
    correctIndex?: number;
    correctNumeric?: { value: number; tolerance: number; unit: string };
    explanation: string;
  }>;
  savedAt: string;
}

export function buildProgressDocId(uid: string, boardCode: string, grade: string, subject: string): string {
  const safe = `${uid}_${boardCode}_${grade}_${subject}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  return safe.slice(0, 120);
}

export function getLocalIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function fetchUserJourneyProgress(uid: string): Promise<SubjectJourneyProgress[]> {
  try {
    const snap = await getDocs(query(collection(db, 'progress'), where('uid', '==', uid), limit(30)));
    const today = getLocalIsoDate();
    return snap.docs.map((d) => {
      const data = d.data() as Partial<SubjectJourneyProgress>;
      return {
        id: d.id,
        uid: String(data.uid || uid),
        subject: String(data.subject || ''),
        boardCode: String(data.boardCode || 'FBISE'),
        grade: String(data.grade || '9'),
        currentLevel: typeof data.currentLevel === 'number' ? Math.max(1, Math.min(50, data.currentLevel)) : 1,
        completedLevels: typeof data.completedLevels === 'number' ? Math.max(0, Math.min(50, data.completedLevels)) : 0,
        xp: typeof data.xp === 'number' ? data.xp : 0,
        stars: typeof data.stars === 'number' ? data.stars : 0,
        dailyGoalMinutes: typeof data.dailyGoalMinutes === 'number' ? data.dailyGoalMinutes : 20,
        minutesToday:
          data.lastActiveDay === today && typeof data.minutesToday === 'number'
            ? data.minutesToday
            : 0,
        lastActiveDay: typeof data.lastActiveDay === 'string' ? data.lastActiveDay : '',
        levelResults:
          data.levelResults && typeof data.levelResults === 'object'
            ? (data.levelResults as Record<string, LevelResultRecord>)
            : {},
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'progress', auth);
  }
}

export async function fetchSingleSubjectProgress(
  uid: string,
  boardCode: string,
  grade: string,
  subject: string,
): Promise<SubjectJourneyProgress> {
  const docId = buildProgressDocId(uid, boardCode, grade, subject);
  const today = getLocalIsoDate();
  try {
    const snap = await getDoc(doc(db, 'progress', docId));
    if (snap.exists()) {
      const data = snap.data() as Partial<SubjectJourneyProgress>;
      return {
        id: snap.id,
        uid,
        subject: String(data.subject || subject),
        boardCode: String(data.boardCode || boardCode),
        grade: String(data.grade || grade),
        currentLevel: typeof data.currentLevel === 'number' ? Math.max(1, Math.min(50, data.currentLevel)) : 1,
        completedLevels: typeof data.completedLevels === 'number' ? Math.max(0, Math.min(50, data.completedLevels)) : 0,
        xp: typeof data.xp === 'number' ? data.xp : 0,
        stars: typeof data.stars === 'number' ? data.stars : 0,
        dailyGoalMinutes: typeof data.dailyGoalMinutes === 'number' ? data.dailyGoalMinutes : 20,
        minutesToday:
          data.lastActiveDay === today && typeof data.minutesToday === 'number'
            ? data.minutesToday
            : 0,
        lastActiveDay: typeof data.lastActiveDay === 'string' ? data.lastActiveDay : '',
        levelResults:
          data.levelResults && typeof data.levelResults === 'object'
            ? (data.levelResults as Record<string, LevelResultRecord>)
            : {},
      };
    }

    // Fallback: match by uid + subject in case boardCode alias differed
    const list = await fetchUserJourneyProgress(uid);
    const matched = list.find(
      (p) => p.subject.toLowerCase() === subject.toLowerCase() && p.grade === String(grade),
    );
    if (matched) return matched;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `progress/${docId}`, auth);
  }

  return {
    id: docId,
    uid,
    subject,
    boardCode,
    grade: String(grade),
    currentLevel: 1,
    completedLevels: 0,
    xp: 0,
    stars: 0,
    dailyGoalMinutes: 20,
    minutesToday: 0,
    lastActiveDay: '',
    levelResults: {},
  };
}

export async function saveRecommendedStartLevel(params: {
  uid: string;
  boardCode: string;
  grade: string;
  subject: string;
  startLevel: number;
  dailyGoalMinutes: number;
}): Promise<void> {
  const { uid, boardCode, grade, subject, startLevel, dailyGoalMinutes } = params;
  const docId = buildProgressDocId(uid, boardCode, grade, subject);
  const clampedStart = Math.max(1, Math.min(50, Math.round(startLevel)));
  const progressRef = doc(db, 'progress', docId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(progressRef);
      if (snap.exists()) {
        const existing = snap.data() as Partial<SubjectJourneyProgress>;
        const nextCurrent = Math.max(existing.currentLevel ?? 1, clampedStart);
        tx.update(progressRef, {
          boardCode,
          grade: String(grade),
          subject,
          currentLevel: nextCurrent,
          dailyGoalMinutes,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(progressRef, {
          uid,
          subject,
          boardCode,
          grade: String(grade),
          currentLevel: clampedStart,
          completedLevels: Math.max(0, clampedStart - 1),
          xp: 0,
          stars: 0,
          dailyGoalMinutes,
          minutesToday: 0,
          lastActiveDay: getLocalIsoDate(),
          levelResults: {},
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `progress/${docId}`, auth);
  }
}

export async function saveJourneyLevelTransaction(params: {
  uid: string;
  boardCode: string;
  grade: string;
  subject: string;
  levelNumber: number;
  scorePct: number;
  stars: number;
  xpEarned: number;
  elapsedMinutes?: number;
}): Promise<{ unlockedNextLevel: boolean; newCurrentLevel: number }> {
  const {
    uid,
    boardCode,
    grade,
    subject,
    levelNumber,
    scorePct,
    stars,
    xpEarned,
    elapsedMinutes = 3,
  } = params;

  const progressDocId = buildProgressDocId(uid, boardCode, grade, subject);
  const progressRef = doc(db, 'progress', progressDocId);
  const today = getLocalIsoDate();

  let unlockedNextLevel = false;
  let newCurrentLevel = levelNumber;

  try {
    await runTransaction(db, async (tx) => {
      const progressSnap = await tx.get(progressRef);

      const prevProgress: Partial<SubjectJourneyProgress> = progressSnap.exists()
        ? (progressSnap.data() as Partial<SubjectJourneyProgress>)
        : {};
      const prevResults: Record<string, LevelResultRecord> =
        prevProgress.levelResults && typeof prevProgress.levelResults === 'object'
          ? { ...prevProgress.levelResults }
          : {};

      const passed = scorePct >= 70;
      const levelKey = String(levelNumber);
      const prevLevelRec = prevResults[levelKey];
      const bestStarsForLevel = Math.max(prevLevelRec?.stars ?? 0, stars);
      const bestScoreForLevel = Math.max(prevLevelRec?.scorePct ?? 0, scorePct);
      const starDelta = Math.max(0, bestStarsForLevel - (prevLevelRec?.stars ?? 0));

      prevResults[levelKey] = {
        levelNumber,
        scorePct: bestScoreForLevel,
        stars: bestStarsForLevel,
        xpEarned: Math.max(prevLevelRec?.xpEarned ?? 0, xpEarned),
        passed: Boolean(prevLevelRec?.passed || passed),
        updatedAt: new Date().toISOString(),
      };

      const prevCurrent = typeof prevProgress.currentLevel === 'number' ? prevProgress.currentLevel : 1;
      newCurrentLevel = passed ? Math.min(50, Math.max(prevCurrent, levelNumber + 1)) : prevCurrent;
      unlockedNextLevel = passed && levelNumber < 50 && newCurrentLevel > prevCurrent;

      const passedCount = Object.values(prevResults).filter((r) => r.passed).length;
      const nextCompletedLevels = Math.max(
        typeof prevProgress.completedLevels === 'number' ? prevProgress.completedLevels : 0,
        passedCount,
      );

      const prevMinutes =
        prevProgress.lastActiveDay === today && typeof prevProgress.minutesToday === 'number'
          ? prevProgress.minutesToday
          : 0;

      const progressPayload = {
        uid,
        subject,
        boardCode,
        grade: String(grade),
        currentLevel: newCurrentLevel,
        completedLevels: Math.min(50, nextCompletedLevels),
        xp: (typeof prevProgress.xp === 'number' ? prevProgress.xp : 0) + xpEarned,
        stars: (typeof prevProgress.stars === 'number' ? prevProgress.stars : 0) + starDelta,
        dailyGoalMinutes:
          typeof prevProgress.dailyGoalMinutes === 'number' ? prevProgress.dailyGoalMinutes : 20,
        minutesToday: prevMinutes + Math.max(1, Math.round(elapsedMinutes)),
        lastActiveDay: today,
        levelResults: prevResults,
        updatedAt: serverTimestamp(),
      };

      if (progressSnap.exists()) {
        tx.update(progressRef, progressPayload);
      } else {
        tx.set(progressRef, {
          ...progressPayload,
          createdAt: serverTimestamp(),
        });
      }
    });

    return { unlockedNextLevel, newCurrentLevel };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `progress/${progressDocId}`, auth);
  }
}

export interface PendingRewardFinishItem {
  uid: string;
  sessionId: string;
  idempotencyKey: string;
  localDate: string;
  elapsedMinutes: number;
  queuedAt: string;
}

const PENDING_REWARDS_STORAGE_KEY = 'edumind_pending_rewards_v1';

export function getPendingRewardFinishes(uid?: string): PendingRewardFinishItem[] {
  try {
    const raw = localStorage.getItem(PENDING_REWARDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingRewardFinishItem =>
        Boolean(item && typeof item.idempotencyKey === 'string' && (!uid || item.uid === uid)),
    );
  } catch {
    return [];
  }
}

export function enqueuePendingRewardFinish(item: PendingRewardFinishItem): void {
  try {
    const all = getPendingRewardFinishes();
    if (all.some((existing) => existing.idempotencyKey === item.idempotencyKey)) return;
    all.push(item);
    localStorage.setItem(PENDING_REWARDS_STORAGE_KEY, JSON.stringify(all.slice(-20)));
  } catch {
    // ignore storage errors
  }
}

export function removePendingRewardFinish(idempotencyKey: string): void {
  try {
    const remaining = getPendingRewardFinishes().filter(
      (item) => item.idempotencyKey !== idempotencyKey,
    );
    localStorage.setItem(PENDING_REWARDS_STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // ignore
  }
}

export async function flushPendingRewardFinishes(uid: string): Promise<number> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

  const queue = getPendingRewardFinishes(uid);
  if (queue.length === 0) return 0;

  let syncedCount = 0;
  const token = await user.getIdToken();

  for (const item of queue) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/level/finish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sessionId: item.sessionId,
          idempotencyKey: item.idempotencyKey,
          localDate: item.localDate,
          elapsedMinutes: item.elapsedMinutes,
        }),
      });

      if (res.ok) {
        removePendingRewardFinish(item.idempotencyKey);
        syncedCount += 1;
      } else if (res.status === 400 || res.status === 403 || res.status === 404) {
        // Session expired or invalid; clear stale queue entry
        removePendingRewardFinish(item.idempotencyKey);
      }
    } catch {
      // Keep queued for next retry cycle (E-REWARD-001)
    }
  }

  return syncedCount;
}

function getInProgressStorageKey(uid: string, subject: string, levelNumber: number): string {
  return `edumind_voltrun_progress_${uid}_${subject.toLowerCase()}_L${levelNumber}`;
}

export function saveInProgressLevel(uid: string, state: InProgressLevelState): void {
  try {
    const key = getInProgressStorageKey(uid, state.subject, state.levelNumber);
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function loadInProgressLevel(
  uid: string,
  subject: string,
  levelNumber: number,
): InProgressLevelState | null {
  try {
    const key = getInProgressStorageKey(uid, subject, levelNumber);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InProgressLevelState;
    if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearInProgressLevel(uid: string, subject: string, levelNumber: number): void {
  try {
    const key = getInProgressStorageKey(uid, subject, levelNumber);
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}
