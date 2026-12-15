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

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'with',
  'what', 'how', 'why', 'when', 'where', 'who', 'are', 'was', 'were', 'be', 'by', 'from', 'this',
  'that', 'these', 'those', 'explain', 'define', 'tell', 'me', 'about', 'can', 'you', 'please',
]);

function extractSearchTerms(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff\s]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(raw));
}

function computeLexicalOverlapScore(searchQuery: string, heading: string, text: string): number {
  const terms = extractSearchTerms(searchQuery);
  if (terms.length === 0) return 0.42; // Broad prompts like "summarize" or "main points"

  const lowerHeading = heading.toLowerCase();
  const lowerBody = text.toLowerCase();
  let matched = 0;
  let headingBonus = 0;

  for (const term of terms) {
    if (lowerBody.includes(term) || lowerHeading.includes(term)) {
      matched += 1;
      if (lowerHeading.includes(term)) {
        headingBonus += 0.1;
      }
    }
  }

  if (matched === 0) return 0;
  const coverage = matched / terms.length;
  return Math.min(0.92, 0.35 + coverage * 0.45 + Math.min(0.15, headingBonus));
}

/**
 * Shared Retrieval Service:
 * Computes hybrid cosine + lexical similarity over ONLY the signed-in user's chunks for materialIds.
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

  // Embed query via server (uses gemini-embedding-2, 512-dim RETRIEVAL_QUERY), falling back cleanly to lexical matching if unavailable
  let queryEmbedding: number[] = [];
  try {
    const embedRes = await apiFetch<{ ok: true; embedding: number[] }>(
      '/api/materials/embed-query',
      {
        method: 'POST',
        body: JSON.stringify({ query: cleanQuery.slice(0, 2000) }),
      },
      language,
    );
    if (Array.isArray(embedRes.embedding)) {
      queryEmbedding = embedRes.embedding;
    }
  } catch {
    queryEmbedding = [];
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
      if (data.uid !== uid || !data.text) continue;
      const chunkText = String(data.text);
      const chunkHeading = String(data.heading || '');
      const hasValidEmbedding =
        queryEmbedding.length > 0 &&
        Array.isArray(data.embedding) &&
        data.embedding.length === queryEmbedding.length;
      const cosineScore = hasValidEmbedding
        ? computeCosineSimilarity(queryEmbedding, data.embedding as number[])
        : 0;
      const lexicalScore = computeLexicalOverlapScore(cleanQuery, chunkHeading, chunkText);
      const hybridScore =
        cosineScore > 0 && lexicalScore > 0
          ? Math.min(0.99, Math.max(cosineScore, lexicalScore) + 0.08)
          : Math.max(cosineScore, lexicalScore);

      candidates.push({
        chunkId: d.id,
        materialId: String(data.materialId || ''),
        page: typeof data.page === 'number' ? data.page : 1,
        heading: chunkHeading,
        text: chunkText,
        score: hybridScore,
      });
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  candidates.sort((a, b) => b.score - a.score);

  const calibratedThreshold = Math.min(MIN_RETRIEVAL_SIMILARITY, 0.35);
  const matching = candidates.filter((c) => c.score >= calibratedThreshold);
  if (matching.length === 0) {
    return [];
  }

  return matching.slice(0, k);
}
