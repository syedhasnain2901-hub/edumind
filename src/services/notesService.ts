import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { buildAppError } from '../config/errorCodes';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { ApiClientError, apiFetch } from './api';

export type NotesDetail = 'short' | 'detailed';
export type NotesLanguage = 'en' | 'ur' | 'both';

export interface NoteKeyPoint {
  text: string;
  urduText?: string;
  src: string[];
  pages: number[];
}

export interface NoteDefinition {
  term: string;
  meaning: string;
  urduTerm?: string;
  urduMeaning?: string;
  src: string[];
  pages: number[];
}

export interface NoteFormula {
  text: string;
  urduText?: string;
  src: string[];
  pages: number[];
}

export interface NoteSection {
  id: string;
  heading: string;
  urduHeading?: string;
  key_points: NoteKeyPoint[];
  definitions: NoteDefinition[];
  formulas: NoteFormula[];
}

export interface GeneratedNotes {
  id?: string;
  materialId: string;
  materialTitle: string;
  title: string;
  urduTitle?: string;
  summary: string;
  urduSummary?: string;
  sections: NoteSection[];
  important_terms: string[];
  urduImportantTerms?: string[];
  detail: NotesDetail;
  language: NotesLanguage;
  savedAtMs?: number;
}

export interface MaterialChunkForNotes {
  chunkId: string;
  page: number;
  heading: string;
  text: string;
}

export interface NotesGenerationProgress {
  step: 1 | 2 | 3;
  stageLabel: string;
  currentGroup: number;
  totalGroups: number;
}

interface RawMapSection {
  heading: string;
  key_points: Array<{ text: string; src: string[] }>;
  definitions: Array<{ term: string; meaning: string; src: string[] }>;
  formulas: Array<{ text: string; src: string[] }>;
}

interface RawMapPayload {
  title: string;
  sections: RawMapSection[];
  summary: string;
  important_terms: string[];
}

interface MapEnvelope {
  ok: boolean;
  data: RawMapPayload;
}

interface MergeEnvelope {
  ok: boolean;
  data: {
    title: string;
    urduTitle?: string;
    summary: string;
    urduSummary?: string;
    sections: NoteSection[];
    important_terms: string[];
    urduImportantTerms?: string[];
    detail: NotesDetail;
    language: NotesLanguage;
  };
}

export async function fetchMaterialChunksForNotes(
  uid: string,
  materialId: string,
): Promise<MaterialChunkForNotes[]> {
  const snap = await getDocs(
    query(
      collection(db, 'chunks'),
      where('uid', '==', uid),
      where('materialId', '==', materialId),
      limit(600),
    ),
  ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'chunks', auth));

  const chunks: MaterialChunkForNotes[] = snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      chunkId: d.id,
      page: typeof data.page === 'number' ? data.page : 1,
      heading: typeof data.heading === 'string' ? data.heading : '',
      text: typeof data.text === 'string' ? data.text : '',
    };
  });

  chunks.sort((a, b) => a.page - b.page || a.chunkId.localeCompare(b.chunkId));
  return chunks;
}

export function splitChunksByPageGroups(
  chunks: MaterialChunkForNotes[],
  pagesPerGroup = 5,
  maxChunksPerGroup = 14,
): MaterialChunkForNotes[][] {
  const ordered = [...chunks].sort((a, b) => a.page - b.page);
  const groups: MaterialChunkForNotes[][] = [];
  let current: MaterialChunkForNotes[] = [];
  let groupStartPage = ordered[0]?.page ?? 1;

  for (const chunk of ordered) {
    const exceedsPageWindow = chunk.page - groupStartPage >= pagesPerGroup;
    const exceedsChunkCap = current.length >= maxChunksPerGroup;
    if (current.length > 0 && (exceedsPageWindow || exceedsChunkCap)) {
      groups.push(current);
      current = [];
      groupStartPage = chunk.page;
    }
    if (current.length === 0) {
      groupStartPage = chunk.page;
    }
    current.push(chunk);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

function resolveValidSrcPages(
  src: unknown,
  validChunkMap: Map<string, number>,
): { src: string[]; pages: number[] } {
  if (!Array.isArray(src)) return { src: [], pages: [] };
  const validIds: string[] = [];
  const pageSet = new Set<number>();
  for (const rawId of src) {
    if (typeof rawId !== 'string') continue;
    const id = rawId.trim();
    const page = validChunkMap.get(id);
    if (typeof page === 'number') {
      if (!validIds.includes(id)) validIds.push(id);
      pageSet.add(page);
    }
  }
  return {
    src: validIds,
    pages: Array.from(pageSet).sort((a, b) => a - b),
  };
}

function reverifyGeneratedNotes(
  notes: MergeEnvelope['data'],
  validChunkMap: Map<string, number>,
  materialId: string,
  materialTitle: string,
): GeneratedNotes {
  const sections: NoteSection[] = [];
  for (const sec of Array.isArray(notes.sections) ? notes.sections : []) {
    const key_points: NoteKeyPoint[] = [];
    for (const kp of Array.isArray(sec.key_points) ? sec.key_points : []) {
      const resolved = resolveValidSrcPages(kp.src, validChunkMap);
      if (resolved.src.length === 0 || !kp.text?.trim()) continue;
      key_points.push({
        text: kp.text.trim(),
        urduText: kp.urduText?.trim() || undefined,
        src: resolved.src,
        pages: resolved.pages,
      });
    }

    const definitions: NoteDefinition[] = [];
    for (const def of Array.isArray(sec.definitions) ? sec.definitions : []) {
      const resolved = resolveValidSrcPages(def.src, validChunkMap);
      if (resolved.src.length === 0 || !def.term?.trim() || !def.meaning?.trim()) continue;
      definitions.push({
        term: def.term.trim(),
        meaning: def.meaning.trim(),
        urduTerm: def.urduTerm?.trim() || undefined,
        urduMeaning: def.urduMeaning?.trim() || undefined,
        src: resolved.src,
        pages: resolved.pages,
      });
    }

    const formulas: NoteFormula[] = [];
    for (const form of Array.isArray(sec.formulas) ? sec.formulas : []) {
      const resolved = resolveValidSrcPages(form.src, validChunkMap);
      if (resolved.src.length === 0 || !form.text?.trim()) continue;
      formulas.push({
        text: form.text.trim(),
        urduText: form.urduText?.trim() || undefined,
        src: resolved.src,
        pages: resolved.pages,
      });
    }

    if (key_points.length === 0 && definitions.length === 0 && formulas.length === 0) {
      continue;
    }

    sections.push({
      id: sec.id || `section-${sections.length + 1}`,
      heading: sec.heading.trim(),
      urduHeading: sec.urduHeading?.trim() || undefined,
      key_points,
      definitions,
      formulas,
    });
  }

  return {
    materialId,
    materialTitle,
    title: notes.title || materialTitle,
    urduTitle: notes.urduTitle || undefined,
    summary: notes.summary || '',
    urduSummary: notes.urduSummary || undefined,
    sections,
    important_terms: Array.isArray(notes.important_terms) ? notes.important_terms : [],
    urduImportantTerms: Array.isArray(notes.urduImportantTerms) ? notes.urduImportantTerms : undefined,
    detail: notes.detail,
    language: notes.language,
  };
}

export async function generateNotesForMaterial(params: {
  uid: string;
  materialId: string;
  materialTitle: string;
  detail: NotesDetail;
  language: NotesLanguage;
  uiLanguage: 'en' | 'ur';
  onProgress: (progress: NotesGenerationProgress) => void;
}): Promise<GeneratedNotes> {
  const { uid, materialId, materialTitle, detail, language, uiLanguage, onProgress } = params;

  onProgress({
    step: 1,
    stageLabel: 'Reading material chunks...',
    currentGroup: 0,
    totalGroups: 1,
  });

  const chunks = await fetchMaterialChunksForNotes(uid, materialId);
  if (chunks.length === 0) {
    throw new ApiClientError(buildAppError('E-NOTES-002', uiLanguage));
  }

  const validChunkMap = new Map<string, number>();
  for (const c of chunks) {
    validChunkMap.set(c.chunkId, c.page);
  }

  const groups = splitChunksByPageGroups(chunks);
  const mapOutputs: RawMapPayload[] = [];

  try {
    for (let i = 0; i < groups.length; i++) {
      onProgress({
        step: 2,
        stageLabel:
          groups.length > 1
            ? `Finding key ideas (part ${i + 1} of ${groups.length})...`
            : 'Finding key ideas...',
        currentGroup: i + 1,
        totalGroups: groups.length,
      });

      const mapRes = await apiFetch<MapEnvelope>(
        '/api/ai/notes/map',
        {
          method: 'POST',
          body: JSON.stringify({
            chunks: groups[i],
            materialTitle,
            detail,
            groupIndex: i + 1,
            totalGroups: groups.length,
          }),
        },
        uiLanguage,
      );

      if (mapRes.data && Array.isArray(mapRes.data.sections) && mapRes.data.sections.length > 0) {
        mapOutputs.push(mapRes.data);
      }
    }

    onProgress({
      step: 3,
      stageLabel:
        language === 'ur' || language === 'both'
          ? 'Writing notes and translating via Urdu service...'
          : 'Writing and formatting notes...',
      currentGroup: groups.length,
      totalGroups: groups.length,
    });

    const mergeRes = await apiFetch<MergeEnvelope>(
      '/api/ai/notes/merge',
      {
        method: 'POST',
        body: JSON.stringify({
          mapOutputs,
          validChunks: chunks.map((c) => ({ chunkId: c.chunkId, page: c.page })),
          materialTitle,
          detail,
          language,
        }),
      },
      uiLanguage,
    );

    const verified = reverifyGeneratedNotes(mergeRes.data, validChunkMap, materialId, materialTitle);
    if (verified.sections.length < 2) {
      throw new ApiClientError(buildAppError('E-NOTES-002', uiLanguage));
    }

    return verified;
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (
        err.info.code === 'E-NOTES-002' ||
        err.info.code === 'E-AI-003' ||
        err.info.code === 'AUTH_REQUIRED' ||
        err.info.code === 'E-AUTH-001' ||
        err.info.code === 'E-NET-001' ||
        err.info.code === 'E-AI-001' ||
        err.info.code === 'AI_TIMEOUT' ||
        err.info.code === 'E-SERVER-001'
      ) {
        throw err;
      }
      throw new ApiClientError(buildAppError('E-NOTES-001', uiLanguage, err.info.message));
    }
    throw new ApiClientError(buildAppError('E-NOTES-001', uiLanguage));
  }
}

export async function saveNotesToFirestore(
  uid: string,
  notes: GeneratedNotes,
): Promise<GeneratedNotes> {
  const noteId = notes.id || `note_${notes.materialId}`;
  const noteRef = doc(db, 'notes', noteId);

  const flatBullets = notes.sections
    .flatMap((s) => s.key_points.map((kp) => kp.text))
    .slice(0, 40);

  const flatKeyTerms = notes.sections
    .flatMap((s) =>
      s.definitions.map((d) => ({
        term: d.term.slice(0, 120),
        definition: d.meaning.slice(0, 500),
      })),
    )
    .slice(0, 40);

  const sanitizedSections = notes.sections.slice(0, 60).map((s) => ({
    id: s.id,
    heading: s.heading,
    ...(s.urduHeading ? { urduHeading: s.urduHeading } : {}),
    key_points: s.key_points.map((kp) => ({
      text: kp.text,
      ...(kp.urduText ? { urduText: kp.urduText } : {}),
      src: kp.src,
      pages: kp.pages,
    })),
    definitions: s.definitions.map((d) => ({
      term: d.term,
      meaning: d.meaning,
      ...(d.urduTerm ? { urduTerm: d.urduTerm } : {}),
      ...(d.urduMeaning ? { urduMeaning: d.urduMeaning } : {}),
      src: d.src,
      pages: d.pages,
    })),
    formulas: s.formulas.map((f) => ({
      text: f.text,
      ...(f.urduText ? { urduText: f.urduText } : {}),
      src: f.src,
      pages: f.pages,
    })),
  }));

  const payload = {
    uid,
    materialId: notes.materialId,
    materialTitle: notes.materialTitle.slice(0, 160),
    title: notes.title.slice(0, 240),
    urduTitle: (notes.urduTitle || '').slice(0, 360),
    depth: notes.detail,
    language: notes.language,
    summary: notes.summary.slice(0, 6000),
    urduSummary: (notes.urduSummary || '').slice(0, 6000),
    sections: sanitizedSections,
    importantTerms: notes.important_terms.slice(0, 80),
    urduImportantTerms: (notes.urduImportantTerms || []).slice(0, 80),
    bulletPoints: flatBullets,
    keyTerms: flatKeyTerms,
  };

  const existing = await getDoc(noteRef).catch((err) =>
    handleFirestoreError(err, OperationType.GET, `notes/${noteId}`, auth),
  );

  if (existing.exists()) {
    await updateDoc(noteRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `notes/${noteId}`, auth));
  } else {
    await setDoc(noteRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `notes/${noteId}`, auth));
  }

  return {
    ...notes,
    id: noteId,
    savedAtMs: Date.now(),
  };
}

export async function loadSavedNotesForMaterial(
  uid: string,
  materialId: string,
): Promise<GeneratedNotes | null> {
  const snap = await getDocs(
    query(
      collection(db, 'notes'),
      where('uid', '==', uid),
      where('materialId', '==', materialId),
      limit(5),
    ),
  ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'notes', auth));

  if (snap.empty) return null;

  const sorted = [...snap.docs].sort((a, b) => {
    const am = (a.data().updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0;
    const bm = (b.data().updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0;
    return bm - am;
  });

  const d = sorted[0];
  const data = d.data() as Record<string, unknown>;
  const sections = Array.isArray(data.sections) ? (data.sections as NoteSection[]) : [];
  if (sections.length === 0) return null;

  const updatedAt = data.updatedAt as { toMillis?: () => number } | undefined;

  return {
    id: d.id,
    materialId: String(data.materialId || materialId),
    materialTitle: String(data.materialTitle || data.title || ''),
    title: String(data.title || 'Study Notes'),
    urduTitle: typeof data.urduTitle === 'string' && data.urduTitle ? data.urduTitle : undefined,
    summary: String(data.summary || ''),
    urduSummary: typeof data.urduSummary === 'string' && data.urduSummary ? data.urduSummary : undefined,
    sections,
    important_terms: Array.isArray(data.importantTerms)
      ? (data.importantTerms as string[])
      : [],
    urduImportantTerms:
      Array.isArray(data.urduImportantTerms) && data.urduImportantTerms.length > 0
        ? (data.urduImportantTerms as string[])
        : undefined,
    detail: data.depth === 'detailed' ? 'detailed' : 'short',
    language:
      data.language === 'ur' || data.language === 'both' ? data.language : 'en',
    savedAtMs: typeof updatedAt?.toMillis === 'function' ? updatedAt.toMillis() : undefined,
  };
}
