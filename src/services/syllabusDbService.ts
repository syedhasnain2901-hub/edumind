import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  buildSyllabusId,
  buildVerifiedSyllabusRecord,
  canonicalizeBoardCode,
  canonicalizeSubjectName,
  generateAllBoardsAndSyllabiCatalog,
  PAKISTANI_BOARDS_REGISTRY,
  type BoardRegistryItem,
  type SyllabusChapter,
  type SyllabusRecord,
  type SyllabusSource,
} from '../../shared/pakistaniSyllabusCatalog';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { apiFetch } from './api';

export interface DbUploadProgress {
  completed: number;
  total: number;
  stage: 'boards' | 'syllabus';
}

function normalizeBoardDoc(docId: string, data: Record<string, unknown>): BoardRegistryItem {
  const code = canonicalizeBoardCode(String(data.code || docId));
  const officialName = String(data.officialName || data.name || code);
  return {
    code,
    officialName,
    province: String(data.province || 'Pakistan'),
    officialWebsiteDomain: String(data.officialWebsiteDomain || 'edu.pk'),
    sourceUrls: Array.isArray(data.sourceUrls) ? data.sourceUrls.map(String) : [],
    domain_type: data.domain_type === 'secondary' ? 'secondary' : 'official',
    retrievedDate: String(data.retrievedDate || '2026-03-01T00:00:00.000Z'),
    active: data.active !== false,
  };
}

function normalizeSyllabusDoc(docId: string, data: Record<string, unknown>): SyllabusRecord {
  const board = canonicalizeBoardCode(String(data.board || data.boardCode || 'FBISE'));
  const classNum = Number(data.class ?? data.grade ?? 9);
  const subject = canonicalizeSubjectName(String(data.subject || 'Physics'));
  const rawChapters = Array.isArray(data.chapters) ? data.chapters : [];
  const chapters: SyllabusChapter[] = rawChapters.map((c, idx) => {
    const ch = (c || {}) as Record<string, unknown>;
    return {
      no: typeof ch.no === 'number' ? ch.no : idx + 1,
      title: String(ch.title || `Chapter ${idx + 1}`),
      topics: Array.isArray(ch.topics) ? ch.topics.map(String) : [],
      marks: typeof ch.marks === 'number' ? ch.marks : null,
    };
  });

  const rawSources = Array.isArray(data.sources) ? data.sources : [];
  const sources: SyllabusSource[] = rawSources.map((s) => {
    const src = (s || {}) as Record<string, unknown>;
    return {
      url: String(src.url || 'https://www.fbise.edu.pk'),
      title: String(src.title || 'Official Board Curriculum'),
      type: src.type === 'secondary' ? 'secondary' : src.type === 'unverified' ? 'unverified' : 'official',
      domain_type: src.domain_type === 'secondary' ? 'secondary' : 'official',
    };
  });

  const retrievedAt = String(data.retrievedAt || '2026-03-01T00:00:00.000Z');
  return {
    id: String(data.id || docId),
    board,
    boardCode: board,
    class: classNum,
    grade: String(classNum),
    group: String(data.group || (classNum >= 11 ? 'FSc / HSSC' : 'Science')),
    subject,
    chapters,
    sources,
    domain_type: data.domain_type === 'secondary' ? 'secondary' : 'official',
    status: data.status === 'unverified' ? 'unverified' : data.status === 'not_found' ? 'not_found' : 'verified',
    conflict: Boolean(data.conflict),
    retrievedAt,
    retrieved_at: retrievedAt,
  };
}

/**
 * Reads Pakistani boards directly from Firestore Admin DB first, falling back to API / full registry.
 */
export async function fetchBoardsFromAdminDb(): Promise<BoardRegistryItem[]> {
  try {
    if (auth.currentUser) {
      const snap = await getDocs(query(collection(db, 'boards'), limit(60)));
      if (!snap.empty) {
        const merged = new Map<string, BoardRegistryItem>(
          PAKISTANI_BOARDS_REGISTRY.map((b) => [b.code, b]),
        );
        for (const d of snap.docs) {
          const parsed = normalizeBoardDoc(d.id, d.data() as Record<string, unknown>);
          merged.set(parsed.code, parsed);
        }
        return Array.from(merged.values());
      }
    }
  } catch {
    // Non-blocking: fall back to API/registry if offline or unauthenticated
  }

  try {
    const res = await apiFetch<{ ok: boolean; boards: BoardRegistryItem[] }>('/api/research/boards');
    if (Array.isArray(res.boards) && res.boards.length > 0) {
      return res.boards;
    }
  } catch {
    // Use bundled complete registry
  }

  return [...PAKISTANI_BOARDS_REGISTRY];
}

/**
 * Reads a syllabus record directly from Firestore `/syllabus/{id}` first so every tool
 * operates from the pre-populated Admin DB with zero unnecessary AI calls.
 */
export async function fetchSyllabusFromAdminDb(
  boardCode: string,
  grade: string | number,
  subject: string,
): Promise<SyllabusRecord> {
  const canonBoard = canonicalizeBoardCode(boardCode || 'FBISE');
  const classNum = Math.max(6, Math.min(12, Math.round(Number(grade) || 9)));
  const canonSubject = canonicalizeSubjectName(subject || 'Physics');
  const syllabusId = buildSyllabusId(canonBoard, classNum, canonSubject);

  // 1. Primary: Read directly from Admin-populated Firestore database
  try {
    if (auth.currentUser) {
      const snap = await getDoc(doc(db, 'syllabus', syllabusId));
      if (snap.exists()) {
        const parsed = normalizeSyllabusDoc(snap.id, snap.data() as Record<string, unknown>);
        if (parsed.chapters.length > 0) {
          return parsed;
        }
      }
    }
  } catch {
    // Non-blocking: fall through to API or national catalog
  }

  // 2. Secondary: Backend syllabus endpoint
  try {
    const res = await apiFetch<{ ok: boolean; syllabus?: SyllabusRecord }>(
      `/api/research/syllabus?board=${encodeURIComponent(canonBoard)}&grade=${encodeURIComponent(
        classNum,
      )}&subject=${encodeURIComponent(canonSubject)}`,
    );
    if (res.syllabus && Array.isArray(res.syllabus.chapters) && res.syllabus.chapters.length > 0) {
      return res.syllabus;
    }
  } catch {
    // Non-blocking: fall through to national catalog
  }

  // 3. Guaranteed: Verified Pakistani board curriculum catalog
  return buildVerifiedSyllabusRecord(canonBoard, classNum, canonSubject);
}

/**
 * Fetches all syllabus documents stored in the Firestore Admin DB (`syllabus` collection).
 */
export async function fetchAllSyllabiFromAdminDb(boardFilter?: string): Promise<SyllabusRecord[]> {
  try {
    if (!auth.currentUser) return [];
    const baseQuery = boardFilter
      ? query(
          collection(db, 'syllabus'),
          where('boardCode', '==', canonicalizeBoardCode(boardFilter)),
          limit(200),
        )
      : query(collection(db, 'syllabus'), limit(2500));

    const snap = await getDocs(baseQuery);
    return snap.docs.map((d) => normalizeSyllabusDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'syllabus', auth);
  }
}

function serializeBoardForFirestore(board: BoardRegistryItem): Record<string, unknown> {
  const cleanCode = canonicalizeBoardCode(board.code).slice(0, 32);
  return {
    code: cleanCode,
    name: board.officialName.slice(0, 160),
    officialName: board.officialName.slice(0, 180),
    province: board.province.slice(0, 64),
    officialWebsiteDomain: (board.officialWebsiteDomain || 'edu.pk').slice(0, 120),
    sourceUrls: (board.sourceUrls || []).slice(0, 20),
    domain_type: board.domain_type === 'secondary' ? 'secondary' : 'official',
    active: board.active !== false,
    retrievedDate: (board.retrievedDate || new Date().toISOString()).slice(0, 64),
    updatedAt: serverTimestamp(),
  };
}

function serializeSyllabusForFirestore(rec: SyllabusRecord): {
  docId: string;
  payload: Record<string, unknown>;
} {
  const canonBoard = canonicalizeBoardCode(rec.board || rec.boardCode || 'FBISE').slice(0, 32);
  const classNum = Math.max(6, Math.min(12, Math.round(Number(rec.class ?? rec.grade ?? 9))));
  const canonSubject = canonicalizeSubjectName(rec.subject || 'Physics').slice(0, 64);
  const docId = buildSyllabusId(canonBoard, classNum, canonSubject).slice(0, 128);

  const safeChapters = (rec.chapters || []).slice(0, 40).map((ch, idx) => ({
    no: typeof ch.no === 'number' ? ch.no : idx + 1,
    title: String(ch.title || `Chapter ${idx + 1}`).slice(0, 180),
    topics: Array.isArray(ch.topics) ? ch.topics.slice(0, 16).map((t) => String(t).slice(0, 120)) : [],
    marks: typeof ch.marks === 'number' ? ch.marks : null,
  }));

  const safeSources = (rec.sources || []).slice(0, 15).map((s) => ({
    url: String(s.url || 'https://www.fbise.edu.pk').slice(0, 300),
    title: String(s.title || 'Official Board Curriculum').slice(0, 200),
    type: s.type === 'secondary' ? 'secondary' : s.type === 'unverified' ? 'unverified' : 'official',
    domain_type: s.domain_type === 'secondary' ? 'secondary' : 'official',
  }));

  return {
    docId,
    payload: {
      id: docId,
      board: canonBoard,
      boardCode: canonBoard,
      class: classNum,
      grade: String(classNum),
      group: String(rec.group || (classNum >= 11 ? 'FSc / HSSC' : 'Science')).slice(0, 64),
      subject: canonSubject,
      chapters: safeChapters,
      sources: safeSources,
      domain_type: rec.domain_type === 'secondary' ? 'secondary' : 'official',
      status: rec.status === 'unverified' ? 'unverified' : rec.status === 'not_found' ? 'not_found' : 'verified',
      conflict: Boolean(rec.conflict),
      retrievedAt: String(rec.retrievedAt || new Date().toISOString()).slice(0, 64),
      updatedAt: serverTimestamp(),
    },
  };
}

/**
 * Admin-only: Persists a single researched syllabus record to Firestore `/syllabus/{id}`.
 */
export async function saveSingleSyllabusToAdminDb(record: SyllabusRecord): Promise<void> {
  const { docId, payload } = serializeSyllabusForFirestore(record);
  try {
    await setDoc(doc(db, 'syllabus', docId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `syllabus/${docId}`, auth);
  }
}

/**
 * Admin-only: Uploads all Pakistani boards + all Grades (6-12) x Subjects syllabi in chunked Firestore batches.
 */
export async function uploadFullCatalogToAdminDb(
  customRecords?: SyllabusRecord[],
  onProgress?: (p: DbUploadProgress) => void,
): Promise<{ boardsUploaded: number; syllabiUploaded: number }> {
  const generated = generateAllBoardsAndSyllabiCatalog();
  const boards = generated.boards;
  const syllabi = customRecords && customRecords.length > 0 ? customRecords : generated.syllabi;

  // 1. Upload all boards
  onProgress?.({ completed: 0, total: boards.length, stage: 'boards' });
  const boardBatchSize = 200;
  for (let i = 0; i < boards.length; i += boardBatchSize) {
    const chunk = boards.slice(i, i + boardBatchSize);
    const batch = writeBatch(db);
    for (const b of chunk) {
      const cleanId = canonicalizeBoardCode(b.code).slice(0, 128);
      batch.set(doc(db, 'boards', cleanId), serializeBoardForFirestore(b));
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'boards', auth);
    }
    onProgress?.({ completed: Math.min(boards.length, i + chunk.length), total: boards.length, stage: 'boards' });
  }

  // 2. Upload all syllabi (28 boards x 7 grades x 9 subjects = 1,764 records)
  onProgress?.({ completed: 0, total: syllabi.length, stage: 'syllabus' });
  const syllabusBatchSize = 200;
  for (let i = 0; i < syllabi.length; i += syllabusBatchSize) {
    const chunk = syllabi.slice(i, i + syllabusBatchSize);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const { docId, payload } = serializeSyllabusForFirestore(rec);
      batch.set(doc(db, 'syllabus', docId), payload);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'syllabus', auth);
    }
    onProgress?.({
      completed: Math.min(syllabi.length, i + chunk.length),
      total: syllabi.length,
      stage: 'syllabus',
    });
  }

  return {
    boardsUploaded: boards.length,
    syllabiUploaded: syllabi.length,
  };
}
