import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { PDFDocument } from 'pdf-lib';
import { MAX_FILE_BYTES, MAX_MATERIALS, MAX_PAGES } from '../config/constants';
import { buildAppError } from '../config/errorCodes';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { ApiClientError } from './api';

export type MaterialFileType = 'pdf' | 'docx' | 'pptx' | 'txt';
export type UploadPipelineStage = 'Uploading' | 'Reading' | 'Splitting' | 'Indexing' | 'Ready';

export interface MaterialRecord {
  id: string;
  uid: string;
  title: string;
  subject: string;
  fileName: string;
  fileType: MaterialFileType;
  fileHash: string;
  fileSizeBytes: number;
  pageCount: number;
  totalPages: number;
  pagesRead: number;
  lastProcessedPage: number;
  unreadablePages: number[];
  chunkCount: number;
  status: 'processing' | 'ready' | 'error';
  errorCode?: string;
  createdAtMs?: number;
}

export interface MaterialUploadProgress {
  materialId: string;
  stage: UploadPipelineStage;
  pagesRead: number;
  totalPages: number;
  lastProcessedPage: number;
  unreadablePages: number[];
  chunkCount: number;
}

interface InspectResponseData {
  fileType: MaterialFileType;
  totalPages: number;
  fileHash: string;
  fileSizeBytes: number;
}

interface ProcessRangeResponseData {
  startPage: number;
  endPage: number;
  pagesReadCount: number;
  unreadablePages: number[];
  chunks: Array<{
    page: number;
    heading: string;
    text: string;
    embedding: number[];
  }>;
}

const BATCH_SIZE_PAGES = 5;
const NETLIFY_SAFE_BYTES = 4 * 1024 * 1024;
const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

function getExtFileType(fileName: string): MaterialFileType | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

function makeMaterialId(): string {
  return `mat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function makeChunkId(materialId: string, page: number, index: number): string {
  return `${materialId}_p${page}_${index}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function computeFileSha256(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function fetchUserMaterials(uid: string): Promise<MaterialRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'materials'), where('uid', '==', uid), limit(25)),
  ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'materials', auth));

  const list: MaterialRecord[] = snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    const createdAt = data.createdAt as { toMillis?: () => number } | undefined;
    return {
      id: d.id,
      uid: String(data.uid || uid),
      title: String(data.title || 'Untitled Material'),
      subject: String(data.subject || 'General'),
      fileName: String(data.fileName || ''),
      fileType: (data.fileType as MaterialFileType) || 'pdf',
      fileHash: String(data.fileHash || ''),
      fileSizeBytes: Number(data.fileSizeBytes || 0),
      pageCount: Number(data.pageCount || data.totalPages || 1),
      totalPages: Number(data.totalPages || data.pageCount || 1),
      pagesRead: Number(data.pagesRead || 0),
      lastProcessedPage: Number(data.lastProcessedPage || 0),
      unreadablePages: Array.isArray(data.unreadablePages)
        ? (data.unreadablePages as number[])
        : [],
      chunkCount: Number(data.chunkCount || 0),
      status: (data.status as MaterialRecord['status']) || 'ready',
      errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
      createdAtMs: typeof createdAt?.toMillis === 'function' ? createdAt.toMillis() : 0,
    };
  });

  list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  return list;
}

async function callBinaryMaterialApi<T>(
  url: string,
  bytes: Uint8Array,
  headersRecord: Record<string, string>,
  language: 'en' | 'ur',
): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiClientError(buildAppError('NETWORK_OFFLINE', language));
  }
  const user = auth.currentUser;
  if (!user) {
    throw new ApiClientError(buildAppError('AUTH_REQUIRED', language));
  }
  const token = await user.getIdToken();

  const targetUrl =
    url.startsWith('http://') || url.startsWith('https://')
      ? url
      : `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;

  let response: Response;
  try {
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);
    response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
        ...headersRecord,
      },
      body: new Blob([bodyCopy]),
    });
  } catch {
    throw new ApiClientError(buildAppError('E-UPLOAD-006', language));
  }

  interface BinaryApiResponse {
    ok?: boolean;
    data?: T;
    error?: { code?: string; message?: string; errorId?: string };
  }

  const text = await response.text();
  const isHtml = text.trim().startsWith('<') || text.includes('<!DOCTYPE') || text.includes('<html');
  if (isHtml) {
    throw new ApiClientError(
      buildAppError(
        'E-SERVER-001',
        language,
        'The backend API server could not be reached for document processing.',
        typeof window !== 'undefined' ? window.location.pathname : '/notes',
      ),
    );
  }
  let parsed: BinaryApiResponse | null = null;
  try {
    parsed = text ? (JSON.parse(text) as BinaryApiResponse) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok || !parsed?.ok || !parsed.data) {
    const rawCode = parsed?.error?.code;
    const code =
      rawCode && (rawCode.startsWith('E-UPLOAD-') || rawCode === 'AUTH_REQUIRED' || rawCode === 'RATE_LIMITED' || rawCode === 'AI_TIMEOUT' || rawCode === 'AI_KEY_MISSING')
        ? (rawCode as Parameters<typeof buildAppError>[0])
        : response.status === 413
          ? 'E-UPLOAD-002'
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'E-UPLOAD-006';

    throw new ApiClientError(
      buildAppError(
        code,
        language,
        parsed?.error?.message,
        typeof window !== 'undefined' ? window.location.pathname : '/notes',
        parsed?.error?.errorId,
      ),
    );
  }

  return parsed.data;
}

export async function setActiveMaterialForUser(uid: string, materialId: string): Promise<void> {
  await updateDoc(doc(db, 'users', uid), {
    activeMaterialId: materialId,
    updatedAt: serverTimestamp(),
  }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`, auth));
}

export async function uploadAndIndexMaterial(params: {
  file: File;
  subject: string;
  title?: string;
  language: 'en' | 'ur';
  existingMaterials: MaterialRecord[];
  resumeMaterial?: MaterialRecord | null;
  onProgress: (progress: MaterialUploadProgress) => void;
}): Promise<MaterialRecord> {
  const { file, subject, title, language, existingMaterials, resumeMaterial, onProgress } = params;
  const user = auth.currentUser;
  if (!user) {
    throw new ApiClientError(buildAppError('AUTH_REQUIRED', language));
  }
  const uid = user.uid;

  // Step 1 pre-flight validation BEFORE any AI call
  const extType = getExtFileType(file.name);
  if (!extType) {
    throw new ApiClientError(buildAppError('E-UPLOAD-001', language));
  }
  if (file.size === 0) {
    throw new ApiClientError(buildAppError('E-UPLOAD-004', language));
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new ApiClientError(buildAppError('E-UPLOAD-002', language));
  }

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const fileHash = await computeFileSha256(file);

  // Check duplicates / resumable existing material by SHA-256
  const matchingByHash = existingMaterials.find((m) => m.fileHash === fileHash);
  if (matchingByHash && matchingByHash.status === 'ready') {
    throw new ApiClientError(buildAppError('E-UPLOAD-005', language));
  }

  const targetResume = resumeMaterial || (matchingByHash && matchingByHash.status !== 'ready' ? matchingByHash : null);

  if (!targetResume && existingMaterials.length >= MAX_MATERIALS) {
    throw new ApiClientError(buildAppError('E-UPLOAD-007', language));
  }

  onProgress({
    materialId: targetResume?.id || '',
    stage: 'Uploading',
    pagesRead: targetResume?.pagesRead || 0,
    totalPages: targetResume?.totalPages || 1,
    lastProcessedPage: targetResume?.lastProcessedPage || 0,
    unreadablePages: targetResume?.unreadablePages || [],
    chunkCount: targetResume?.chunkCount || 0,
  });

  // Pre-AI inspection: if file <= 4 MB use server inspect; for larger PDF/TXT inspect client-side so Netlify 6 MB limit is never hit
  let inspected: InspectResponseData;
  if (fileBytes.length <= NETLIFY_SAFE_BYTES) {
    inspected = await callBinaryMaterialApi<InspectResponseData>(
      '/api/materials/inspect',
      fileBytes,
      { 'x-file-name': encodeURIComponent(file.name) },
      language,
    );
  } else if (extType === 'pdf') {
    let totalPages = 0;
    try {
      const docCheck = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
      if (docCheck.isEncrypted) {
        throw new ApiClientError(buildAppError('E-UPLOAD-003', language));
      }
      totalPages = docCheck.getPageCount();
    } catch (err) {
      if (err instanceof ApiClientError) throw err;
      throw new ApiClientError(buildAppError('E-UPLOAD-004', language));
    }
    if (totalPages < 1) {
      throw new ApiClientError(buildAppError('E-UPLOAD-004', language));
    }
    inspected = {
      fileType: 'pdf',
      totalPages,
      fileHash,
      fileSizeBytes: fileBytes.length,
    };
  } else if (extType === 'txt') {
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(fileBytes).trim();
    if (!decoded) {
      throw new ApiClientError(buildAppError('E-UPLOAD-004', language));
    }
    inspected = {
      fileType: 'txt',
      totalPages: Math.max(1, Math.ceil(decoded.length / 2200)),
      fileHash,
      fileSizeBytes: fileBytes.length,
    };
  } else {
    inspected = await callBinaryMaterialApi<InspectResponseData>(
      '/api/materials/inspect',
      fileBytes,
      { 'x-file-name': encodeURIComponent(file.name) },
      language,
    );
  }

  if (inspected.totalPages > MAX_PAGES) {
    throw new ApiClientError(buildAppError('E-UPLOAD-002', language));
  }

  const materialId = targetResume?.id || makeMaterialId();
  const cleanTitle = (title || file.name.replace(/\.[^.]+$/, '') || 'Study Material')
    .trim()
    .slice(0, 160);
  const cleanSubject = (subject || 'General').trim().slice(0, 64);

  let pagesRead = targetResume?.pagesRead || 0;
  let lastProcessedPage = targetResume?.lastProcessedPage || 0;
  let chunkCount = targetResume?.chunkCount || 0;
  const unreadableSet = new Set<number>(targetResume?.unreadablePages || []);

  const matRef = doc(db, 'materials', materialId);
  if (!targetResume) {
    await setDoc(matRef, {
      uid,
      title: cleanTitle,
      subject: cleanSubject,
      fileName: file.name.slice(0, 180),
      fileType: inspected.fileType,
      fileHash: inspected.fileHash,
      fileSizeBytes: inspected.fileSizeBytes,
      pageCount: inspected.totalPages,
      totalPages: inspected.totalPages,
      pagesRead: 0,
      lastProcessedPage: 0,
      unreadablePages: [],
      chunkCount: 0,
      status: 'processing',
      errorCode: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `materials/${materialId}`, auth));
  } else {
    await updateDoc(matRef, {
      status: 'processing',
      errorCode: '',
      updatedAt: serverTimestamp(),
    }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `materials/${materialId}`, auth));
  }

  // Optional client-side PDF slicer so each 5-page batch sends only those pages
  let loadedPdf: PDFDocument | null = null;
  if (inspected.fileType === 'pdf') {
    try {
      loadedPdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
    } catch {
      loadedPdf = null;
    }
  }

  const totalPages = inspected.totalPages;
  let nextPage = lastProcessedPage + 1;

  try {
    while (nextPage <= totalPages) {
      let endPage = Math.min(totalPages, nextPage + BATCH_SIZE_PAGES - 1);

      onProgress({
        materialId,
        stage: 'Reading',
        pagesRead,
        totalPages,
        lastProcessedPage,
        unreadablePages: Array.from(unreadableSet).sort((a, b) => a - b),
        chunkCount,
      });

      let payloadBytes: Uint8Array = fileBytes;
      let alreadySliced = false;
      if (loadedPdf) {
        while (true) {
          const subPdf = await PDFDocument.create();
          const indices = Array.from({ length: endPage - nextPage + 1 }, (_, i) => nextPage - 1 + i);
          const copied = await subPdf.copyPages(loadedPdf, indices);
          copied.forEach((p) => subPdf.addPage(p));
          payloadBytes = await subPdf.save();
          alreadySliced = true;
          if (payloadBytes.length <= NETLIFY_SAFE_BYTES || endPage === nextPage) {
            break;
          }
          endPage = Math.max(nextPage, nextPage + Math.floor((endPage - nextPage) / 2));
        }
      }

      const rangeRes = await callBinaryMaterialApi<ProcessRangeResponseData>(
        '/api/materials/process-range',
        payloadBytes,
        {
          'x-file-name': encodeURIComponent(file.name),
          'x-start-page': String(nextPage),
          'x-end-page': String(endPage),
          'x-already-sliced': alreadySliced ? 'true' : 'false',
        },
        language,
      );

      onProgress({
        materialId,
        stage: 'Splitting',
        pagesRead,
        totalPages,
        lastProcessedPage,
        unreadablePages: Array.from(unreadableSet).sort((a, b) => a - b),
        chunkCount,
      });

      pagesRead += rangeRes.pagesReadCount;
      for (const up of rangeRes.unreadablePages) {
        unreadableSet.add(up);
      }
      lastProcessedPage = endPage;

      onProgress({
        materialId,
        stage: 'Indexing',
        pagesRead,
        totalPages,
        lastProcessedPage,
        unreadablePages: Array.from(unreadableSet).sort((a, b) => a - b),
        chunkCount,
      });

      // Persist extracted chunks (< 8 KB each) to Firestore in batches of 300
      const validChunks = rangeRes.chunks.filter((c) => c.text.trim().length > 0);
      for (let i = 0; i < validChunks.length; i += 300) {
        const slice = validChunks.slice(i, i + 300);
        const batch = writeBatch(db);
        slice.forEach((c, idx) => {
          const chunkId = makeChunkId(materialId, c.page, chunkCount + i + idx);
          const safeText = c.text.slice(0, 6000);
          batch.set(doc(db, 'chunks', chunkId), {
            uid,
            materialId,
            page: Math.max(1, Math.min(100, c.page)),
            heading: (c.heading || '').slice(0, 200),
            text: safeText,
            embedding: Array.isArray(c.embedding) ? c.embedding.slice(0, 1536) : [],
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit().catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, 'chunks', auth),
        );
      }

      chunkCount += validChunks.length;
      const unreadableList = Array.from(unreadableSet).sort((a, b) => a - b);

      // Save checkpoint on material document so E-UPLOAD-006 resumes from lastProcessedPage
      await updateDoc(matRef, {
        pagesRead,
        lastProcessedPage,
        unreadablePages: unreadableList,
        chunkCount,
        updatedAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, `materials/${materialId}`, auth),
      );

      nextPage = endPage + 1;
    }

    const finalUnreadable = Array.from(unreadableSet).sort((a, b) => a - b);
    if (pagesRead === 0 || chunkCount === 0) {
      await updateDoc(matRef, {
        status: 'error',
        errorCode: 'E-UPLOAD-004',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      throw new ApiClientError(buildAppError('E-UPLOAD-004', language));
    }

    await updateDoc(matRef, {
      status: 'ready',
      errorCode: '',
      pagesRead,
      lastProcessedPage: totalPages,
      unreadablePages: finalUnreadable,
      chunkCount,
      updatedAt: serverTimestamp(),
    }).catch((err) =>
      handleFirestoreError(err, OperationType.UPDATE, `materials/${materialId}`, auth),
    );

    await setActiveMaterialForUser(uid, materialId);

    onProgress({
      materialId,
      stage: 'Ready',
      pagesRead,
      totalPages,
      lastProcessedPage: totalPages,
      unreadablePages: finalUnreadable,
      chunkCount,
    });

    return {
      id: materialId,
      uid,
      title: cleanTitle,
      subject: cleanSubject,
      fileName: file.name.slice(0, 180),
      fileType: inspected.fileType,
      fileHash: inspected.fileHash,
      fileSizeBytes: inspected.fileSizeBytes,
      pageCount: totalPages,
      totalPages,
      pagesRead,
      lastProcessedPage: totalPages,
      unreadablePages: finalUnreadable,
      chunkCount,
      status: 'ready',
      createdAtMs: Date.now(),
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.info.code === 'E-UPLOAD-004') {
      throw err;
    }
    // Persist checkpoint error so Try again resumes from lastProcessedPage
    await updateDoc(matRef, {
      status: 'error',
      errorCode: 'E-UPLOAD-006',
      pagesRead,
      lastProcessedPage,
      unreadablePages: Array.from(unreadableSet).sort((a, b) => a - b),
      chunkCount,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    if (err instanceof ApiClientError) {
      if (
        err.info.code === 'AI_TIMEOUT' ||
        err.info.code === 'E-AI-002' ||
        err.info.code === 'E-AI-003' ||
        err.info.code === 'AI_EMBED_FAILED' ||
        err.info.code === 'E-NET-001'
      ) {
        throw new ApiClientError(buildAppError('E-UPLOAD-006', language));
      }
      throw err;
    }
    throw new ApiClientError(buildAppError('E-UPLOAD-006', language));
  }
}

async function deleteWhereMaterial(colName: string, uid: string, materialId: string): Promise<void> {
  while (true) {
    const snap = await getDocs(
      query(
        collection(db, colName),
        where('uid', '==', uid),
        where('materialId', '==', materialId),
        limit(400),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, colName, auth));

    if (snap.empty) break;

    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.DELETE, colName, auth),
    );
    if (snap.size < 400) break;
  }
}

/**
 * Deletes chunks first, optional related notes/quizzes if chosen, then the material doc.
 */
export async function deleteMaterialCascade(params: {
  uid: string;
  materialId: string;
  deleteNotesAndQuizzes: boolean;
  nextActiveMaterialId: string;
}): Promise<void> {
  const { uid, materialId, deleteNotesAndQuizzes, nextActiveMaterialId } = params;

  // 1. Delete chunks first (parent material must still exist or owner match applies)
  await deleteWhereMaterial('chunks', uid, materialId);

  // 2. Optionally delete notes and quizzes created from this material
  if (deleteNotesAndQuizzes) {
    await deleteWhereMaterial('notes', uid, materialId);
    await deleteWhereMaterial('quizzes', uid, materialId);
  }

  // 3. Delete material document
  await deleteDoc(doc(db, 'materials', materialId)).catch((err) =>
    handleFirestoreError(err, OperationType.DELETE, `materials/${materialId}`, auth),
  );

  // 4. Update activeMaterialId cleanly
  await setActiveMaterialForUser(uid, nextActiveMaterialId);
}
