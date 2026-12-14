import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { MIN_RETRIEVAL_SIMILARITY } from '../config/constants';
import { auth, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { apiFetch } from './api';

export interface RetrievedChunk {
  chunkId: string;
  materialId: string;
  page: number;
  heading: string;
  text: string;
  score: number;
}

interface StoredChunkDoc {
  uid?: string;
  materialId?: string;
  page?: number;
  heading?: string;
  text?: string;
  embedding?: number[];
}

export function computeCosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function escapePromptTags(text: string): string {
  return text
    .replace(/<\/\s*(DATA|USER_DATA)\s*>/gi, '[$1-end]')
    .replace(/<\s*(DATA|USER_DATA)\b/gi, '[$1');
}

/**
 * Wraps retrieved uploaded-material chunks as strictly passive <DATA>,
 * guarding Notes Maker, Quiz, Urdu Explainer, and VOLTY against prompt injection.
 */
export function formatStudyDataPromptBlock(chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) {
    return '<DATA source="uploaded_study_material">\n(No matching passages found in your uploaded study materials.)\n</DATA>';
  }
  const formatted = chunks
    .map(
      (c, idx) =>
        `[Excerpt ${idx + 1} | Page ${c.page} | Heading: ${escapePromptTags(c.heading || 'General')}]\n${escapePromptTags(c.text)}`,
    )
    .join('\n\n');
  return `<DATA source="uploaded_study_material">\n${formatted}\n</DATA>`;
}

/**
 * Shared Retrieval Service:
 * Computes cosine similarity over ONLY the signed-in user's chunks for materialIds.
 * Returns empty [] if materialIds is empty or if best similarity < MIN_RETRIEVAL_SIMILARITY (0.65).
 */
export async function topK(
  searchQuery: string,
  materialIds: string[],
  k = 6,
  language: 'en' | 'ur' = 'en',
): Promise<RetrievedChunk[]> {
  const uid = auth.currentUser?.uid;
  const cleanQuery = searchQuery.trim();
  const cleanMaterialIds = Array.from(new Set(materialIds.map((id) => id.trim()).filter(Boolean)));

  if (!uid || !cleanQuery || cleanMaterialIds.length === 0 || k <= 0) {
    return [];
  }

  // Embed query via server (uses gemini-embedding-2, 512-dim RETRIEVAL_QUERY)
  const embedRes = await apiFetch<{ ok: true; embedding: number[] }>(
    '/api/materials/embed-query',
    {
      method: 'POST',
      body: JSON.stringify({ query: cleanQuery.slice(0, 2000) }),
    },
    language,
  );

  const queryEmbedding = embedRes.embedding;
  if (!Array.isArray(queryEmbedding) || queryEmbedding.length === 0) {
    return [];
  }

  // Fetch chunks scoped strictly to caller's uid and selected materialIds (batches of 10 for Firestore `in`)
  const candidates: RetrievedChunk[] = [];
  for (let i = 0; i < cleanMaterialIds.length; i += 10) {
    const idBatch = cleanMaterialIds.slice(i, i + 10);
    const snap = await getDocs(
      query(
        collection(db, 'chunks'),
        where('uid', '==', uid),
        where('materialId', 'in', idBatch),
        limit(500),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'chunks', auth));

    for (const d of snap.docs) {
      const data = d.data() as StoredChunkDoc;
      if (data.uid !== uid || !Array.isArray(data.embedding) || !data.text) continue;
      const score = computeCosineSimilarity(queryEmbedding, data.embedding);
      candidates.push({
        chunkId: d.id,
        materialId: String(data.materialId || ''),
        page: typeof data.page === 'number' ? data.page : 1,
        heading: String(data.heading || ''),
        text: String(data.text),
        score,
      });
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  candidates.sort((a, b) => b.score - a.score);

  if (candidates[0].score < MIN_RETRIEVAL_SIMILARITY) {
    return [];
  }

  return candidates.slice(0, k);
}
