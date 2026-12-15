import { deleteUser, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';

import { PAKISTANI_BOARDS_REGISTRY } from '../../shared/pakistaniSyllabusCatalog';

export interface BoardRecord {
  id: string;
  code: string;
  name: string;
  province: string;
}

export interface DashboardMaterialSummary {
  id: string;
  title: string;
  subject: string;
  pageCount: number;
  pagesRead?: number;
  totalPages?: number;
  fileType?: string;
  status: string;
}

export interface DashboardPlanSummary {
  id: string;
  dailyHours: number;
  studyDays: string[];
  sessions: Array<{ subject?: string; title?: string; day?: string; durationMinutes?: number }>;
}

export interface DashboardProgressSummary {
  id: string;
  subject: string;
  boardCode: string;
  grade: string;
  currentLevel: number;
  completedLevels: number;
  xp: number;
  stars: number;
}

export interface DashboardAttemptSummary {
  id: string;
  quizId: string;
  score: number;
  total: number;
  weakTopics?: string[];
}

export interface DashboardReadSnapshot {
  materials: DashboardMaterialSummary[];
  plans: DashboardPlanSummary[];
  progress: DashboardProgressSummary[];
  attempts: DashboardAttemptSummary[];
}

export async function fetchBoardsFromFirestore(): Promise<BoardRecord[]> {
  const registryDefaults: BoardRecord[] = PAKISTANI_BOARDS_REGISTRY.map((b) => ({
    id: b.code,
    code: b.code,
    name: b.officialName,
    province: b.province,
  }));

  if (!auth.currentUser) {
    return registryDefaults;
  }

  try {
    const snap = await getDocs(query(collection(db, 'boards'), limit(60)));
    if (snap.empty) {
      return registryDefaults;
    }
    const merged = new Map<string, BoardRecord>(registryDefaults.map((b) => [b.code, b]));
    for (const d of snap.docs) {
      const data = d.data() as { code?: string; name?: string; officialName?: string; province?: string };
      const code = String(data.code || d.id);
      merged.set(code, {
        id: d.id,
        code,
        name: String(data.officialName || data.name || code),
        province: String(data.province || ''),
      });
    }
    return Array.from(merged.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'boards', auth);
  }
}

export async function fetchDashboardSnapshot(uid: string): Promise<DashboardReadSnapshot> {
  const [materialsSnap, plansSnap, progressSnap, attemptsSnap] = await Promise.all([
    getDocs(query(collection(db, 'materials'), where('uid', '==', uid), limit(10))).catch((error) =>
      handleFirestoreError(error, OperationType.LIST, 'materials', auth),
    ),
    getDocs(query(collection(db, 'plans'), where('uid', '==', uid), limit(3))).catch((error) =>
      handleFirestoreError(error, OperationType.LIST, 'plans', auth),
    ),
    getDocs(query(collection(db, 'progress'), where('uid', '==', uid), limit(10))).catch((error) =>
      handleFirestoreError(error, OperationType.LIST, 'progress', auth),
    ),
    getDocs(query(collection(db, 'attempts'), where('uid', '==', uid), limit(10))).catch((error) =>
      handleFirestoreError(error, OperationType.LIST, 'attempts', auth),
    ),
  ]);

  return {
    materials: materialsSnap.docs.map((d) => {
      const data = d.data() as Partial<DashboardMaterialSummary>;
      return {
        id: d.id,
        title: String(data.title || 'Untitled Material'),
        subject: String(data.subject || ''),
        pageCount: typeof data.pageCount === 'number' ? data.pageCount : 0,
        pagesRead: typeof data.pagesRead === 'number' ? data.pagesRead : undefined,
        totalPages: typeof data.totalPages === 'number' ? data.totalPages : undefined,
        fileType: typeof data.fileType === 'string' ? data.fileType : undefined,
        status: String(data.status || 'ready'),
      };
    }),
    plans: plansSnap.docs.map((d) => {
      const data = d.data() as Partial<DashboardPlanSummary>;
      return {
        id: d.id,
        dailyHours: typeof data.dailyHours === 'number' ? data.dailyHours : 0,
        studyDays: Array.isArray(data.studyDays) ? data.studyDays : [],
        sessions: Array.isArray(data.sessions) ? data.sessions : [],
      };
    }),
    progress: progressSnap.docs.map((d) => {
      const data = d.data() as Partial<DashboardProgressSummary>;
      return {
        id: d.id,
        subject: String(data.subject || ''),
        boardCode: String(data.boardCode || ''),
        grade: String(data.grade || ''),
        currentLevel: typeof data.currentLevel === 'number' ? data.currentLevel : 1,
        completedLevels: typeof data.completedLevels === 'number' ? data.completedLevels : 0,
        xp: typeof data.xp === 'number' ? data.xp : 0,
        stars: typeof data.stars === 'number' ? data.stars : 0,
      };
    }),
    attempts: attemptsSnap.docs.map((d) => {
      const data = d.data() as Partial<DashboardAttemptSummary>;
      return {
        id: d.id,
        quizId: String(data.quizId || ''),
        score: typeof data.score === 'number' ? data.score : 0,
        total: typeof data.total === 'number' ? data.total : 0,
        weakTopics: Array.isArray(data.weakTopics) ? data.weakTopics.map(String) : [],
      };
    }),
  };
}

const USER_EXPORT_COLLECTIONS = [
  'materials',
  'chunks',
  'notes',
  'quizzes',
  'attempts',
  'explanations',
  'plans',
  'chats',
  'progress',
  'errors',
] as const;

export async function exportAllUserData(uid: string): Promise<Record<string, unknown>> {
  const userSnap = await getDoc(doc(db, 'users', uid)).catch((error) =>
    handleFirestoreError(error, OperationType.GET, `users/${uid}`, auth),
  );

  const exportedCollections: Record<string, unknown[]> = {};
  for (const colName of USER_EXPORT_COLLECTIONS) {
    const snap = await getDocs(
      query(collection(db, colName), where('uid', '==', uid), limit(500)),
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, colName, auth));
    exportedCollections[colName] = snap.docs.map((d) => ({
      id: d.id,
      ...d.data(),
    }));
  }

  return {
    app: 'EduMind AI',
    exportedAt: new Date().toISOString(),
    uid,
    profile: userSnap.exists() ? { id: userSnap.id, ...userSnap.data() } : null,
    collections: exportedCollections,
  };
}

// Strict required deletion order before deleting the Firebase Auth user
const DELETE_ORDER = [
  'chunks',
  'materials',
  'notes',
  'quizzes',
  'attempts',
  'explanations',
  'plans',
  'chats',
  'progress',
  'errors',
] as const;

async function deleteAllOwnedDocsInCollection(colName: string, uid: string): Promise<void> {
  while (true) {
    const snap = await getDocs(
      query(collection(db, colName), where('uid', '==', uid), limit(400)),
    ).catch((error) => handleFirestoreError(error, OperationType.LIST, colName, auth));
    if (snap.empty) {
      break;
    }
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit().catch((error) =>
      handleFirestoreError(error, OperationType.DELETE, colName, auth),
    );
    if (snap.size < 400) {
      break;
    }
  }
}

export async function deleteAllUserDataAndAccount(currentUser: User): Promise<void> {
  const uid = currentUser.uid;

  for (const colName of DELETE_ORDER) {
    await deleteAllOwnedDocsInCollection(colName, uid);
  }

  // Delete users/{uid} (and any uid-scoped doc in users)
  const userDocRef = doc(db, 'users', uid);
  const userSnap = await getDoc(userDocRef).catch((error) =>
    handleFirestoreError(error, OperationType.GET, `users/${uid}`, auth),
  );
  if (userSnap.exists()) {
    await deleteDoc(userDocRef).catch((error) =>
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}`, auth),
    );
  }
  await deleteAllOwnedDocsInCollection('users', uid);

  // Clear local drafts before deleting Auth user
  try {
    localStorage.removeItem('edumind_foundation_drafts_v1');
  } catch {
    // ignore storage errors
  }

  // Finally delete the Firebase Auth user (may throw auth/requires-recent-login -> E-AUTH-004)
  await deleteUser(currentUser);
}
