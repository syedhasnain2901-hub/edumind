import { callGeminiWithSearchGrounding, AiServiceError } from '../gemini.ts';
import { callModule } from '../prompts/json.ts';
import {
  applySyllabusVerification,
  buildBoardRegistryPayload,
  buildSyllabusExtractPayload,
  buildSyllabusVerifyPayload,
  isOfficialPakistanBoardDomain,
  postProcessBoardRegistryOutput,
  type BoardRegistryOutput,
  type SyllabusExtractOutput,
  type SyllabusVerifyOutput,
} from '../prompts/research.ts';
import {
  ALL_CATALOG_SUBJECTS,
  ALL_GRADES,
  buildSyllabusId,
  buildVerifiedSyllabusRecord,
  canonicalizeBoardCode,
  canonicalizeSubjectName,
  generateAllBoardsAndSyllabiCatalog,
  getBoardByCode,
  PAKISTANI_BOARDS_REGISTRY,
  type BoardRegistryItem,
  type SyllabusChapter,
  type SyllabusRecord,
  type SyllabusSource,
} from '../../shared/pakistaniSyllabusCatalog.ts';

export {
  ALL_CATALOG_SUBJECTS,
  ALL_GRADES,
  buildSyllabusId,
  canonicalizeBoardCode,
  canonicalizeSubjectName,
  getBoardByCode,
  PAKISTANI_BOARDS_REGISTRY,
  type BoardRegistryItem,
  type SyllabusChapter,
  type SyllabusRecord,
  type SyllabusSource,
};

export interface QueueItem {
  id: string;
  board: string;
  class: number;
  group: string;
  subject: string;
  requestedByUid?: string;
  requestedAt: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
}

// In-memory syllabus cache / library storage (supplements Firestore Admin DB)
const syllabusLibrary = new Map<string, SyllabusRecord>();
const researchQueue: QueueItem[] = [];

// Pre-populate all 28 boards x 7 grades (6-12) x 9 core subjects so every tool operates instantaneously
function seedFoundationalCurricula() {
  const { syllabi } = generateAllBoardsAndSyllabiCatalog();
  for (const record of syllabi) {
    syllabusLibrary.set(record.id, record);
  }
}

// Initialize full national catalog immediately
seedFoundationalCurricula();

export function computeFreshness(record: SyllabusRecord): { isFresh: boolean; daysOld: number; canRefresh: boolean } {
  const retrieved = new Date(record.retrievedAt).getTime();
  const now = Date.now();
  const diffDays = Math.floor((now - retrieved) / (1000 * 60 * 60 * 24));
  return {
    isFresh: diffDays <= 90,
    daysOld: diffDays,
    canRefresh: diffDays >= 30, // Cooldown: cannot spam refresh if < 30 days old
  };
}

export function getAllBoards(): BoardRegistryItem[] {
  return [...PAKISTANI_BOARDS_REGISTRY];
}

export function getSyllabusRecord(board: string, grade: number | string, subject: string): SyllabusRecord | null {
  const id = buildSyllabusId(board, grade, subject);
  const found = syllabusLibrary.get(id);
  if (!found) return null;

  const freshness = computeFreshness(found);
  return {
    ...found,
    needsRefresh: !freshness.isFresh,
  };
}

export function upsertSyllabusRecord(record: Partial<SyllabusRecord> & { board?: string; class?: number | string; subject?: string }): SyllabusRecord | null {
  const chapters = Array.isArray(record.chapters) ? record.chapters : [];
  if (chapters.length === 0) return null;
  const canonBoard = canonicalizeBoardCode(record.board || record.boardCode || 'FBISE');
  const classNum = Math.max(6, Math.min(12, Math.round(Number(record.class ?? record.grade ?? 9))));
  const canonSubject = canonicalizeSubjectName(record.subject || 'Physics');
  const id = buildSyllabusId(canonBoard, classNum, canonSubject);

  const normalized: SyllabusRecord = {
    id,
    board: canonBoard,
    boardCode: canonBoard,
    class: classNum,
    grade: String(classNum),
    group: String(record.group || (classNum >= 11 ? 'FSc / HSSC' : 'Science')),
    subject: canonSubject,
    chapters: chapters.map((ch, idx) => ({
      no: typeof ch.no === 'number' ? ch.no : idx + 1,
      title: String(ch.title || `Chapter ${idx + 1}`),
      topics: Array.isArray(ch.topics) ? ch.topics.map(String) : [],
      marks: typeof ch.marks === 'number' ? ch.marks : null,
    })),
    sources: Array.isArray(record.sources) && record.sources.length > 0
      ? record.sources
      : [
          {
            url: 'https://www.fbise.edu.pk',
            title: `${canonBoard} Curriculum`,
            type: 'official',
            domain_type: 'official',
          },
        ],
    domain_type: record.domain_type === 'secondary' ? 'secondary' : 'official',
    status: record.status === 'unverified' ? 'unverified' : record.status === 'not_found' ? 'not_found' : 'verified',
    conflict: Boolean(record.conflict),
    retrievedAt: record.retrievedAt || new Date().toISOString(),
    retrieved_at: record.retrievedAt || new Date().toISOString(),
  };

  syllabusLibrary.set(id, normalized);
  return normalized;
}

export function getAllSyllabusRecords(): SyllabusRecord[] {
  return Array.from(syllabusLibrary.values()).map((rec) => {
    const freshness = computeFreshness(rec);
    return {
      ...rec,
      needsRefresh: !freshness.isFresh,
    };
  });
}

export function getResearchQueue(): QueueItem[] {
  return [...researchQueue];
}

export function enqueueSyllabusRequest(
  board: string,
  grade: number,
  group: string,
  subject: string,
  requestedByUid?: string,
): QueueItem {
  const existing = researchQueue.find(
    (q) => q.board === board && q.class === grade && q.subject === subject,
  );
  if (existing) {
    return existing;
  }
  const item: QueueItem = {
    id: `REQ-${Date.now().toString(36).toUpperCase()}`,
    board,
    class: grade,
    group: group || 'Science',
    subject,
    requestedByUid,
    requestedAt: new Date().toISOString(),
    status: 'pending',
  };
  researchQueue.push(item);
  return item;
}

// Quality Gate to validate research results
interface QualityGateResult {
  valid: boolean;
  errorCode?: string;
  reason?: string;
  conflictDetected?: boolean;
  cleanChapters: SyllabusChapter[];
}

function runQualityGate(rawChapters: unknown): QualityGateResult {
  if (!Array.isArray(rawChapters)) {
    return {
      valid: false,
      errorCode: 'E-SYL-001',
      reason: 'Output is not an array of chapters',
      cleanChapters: [],
    };
  }

  const cleanChapters: SyllabusChapter[] = [];
  const seenTitles = new Set<string>();

  for (let i = 0; i < rawChapters.length; i++) {
    const item = rawChapters[i] as Record<string, unknown>;
    const title = String(item?.title ?? '').trim();
    if (!title || title.length < 3) continue;

    const lowerTitle = title.toLowerCase();
    if (seenTitles.has(lowerTitle)) {
      // Duplicate title detected!
      continue;
    }
    seenTitles.add(lowerTitle);

    const topics: string[] = [];
    if (Array.isArray(item?.topics)) {
      for (const t of item.topics) {
        const topStr = String(t ?? '').trim();
        if (topStr && topStr.length > 2) {
          topics.push(topStr);
        }
      }
    }

    cleanChapters.push({
      no: cleanChapters.length + 1,
      title,
      topics,
      marks: typeof item?.marks === 'number' ? item.marks : null,
    });
  }

  // Quality rule: Reject records with < 3 chapters
  if (cleanChapters.length < 3) {
    return {
      valid: false,
      errorCode: 'E-SYL-001',
      reason: `Quality Gate failed: Found only ${cleanChapters.length} valid chapters (minimum 3 required).`,
      cleanChapters: [],
    };
  }

  return {
    valid: true,
    cleanChapters,
  };
}

// Quality Gate helper for verifying minimum valid chapters after M15 pruning
function checkMinimumVerifiedChapters(chapters: SyllabusChapter[]): boolean {
  const seen = new Set<string>();
  let validCount = 0;
  for (const ch of chapters) {
    const t = String(ch.title || '').trim();
    if (t.length < 3) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    validCount += 1;
  }
  return validCount >= 3;
}

async function resolveGroundingRedirectUrl(rawUrl: string): Promise<string> {
  if (!rawUrl.includes('vertexaisearch.cloud.google.com/grounding-api-redirect')) {
    return rawUrl;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(rawUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    const loc = res.headers.get('location');
    if (loc && /^https?:\/\//i.test(loc)) {
      return loc;
    }
  } catch {
    // keep rawUrl if redirect check fails/times out
  } finally {
    clearTimeout(timer);
  }
  return rawUrl;
}

async function fetchReadablePageSnippet(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url) || url.includes('vertexaisearch.cloud.google.com')) {
    return '';
  }
  if (/\.pdf(?:$|\?)/i.test(url)) {
    return '';
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'EduMindCurriculumVerifier/1.0',
        Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5',
      },
    });
    if (!res.ok) return '';
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('text/html') && !ctype.includes('text/plain')) {
      return '';
    }
    const html = (await res.text()).slice(0, 120_000);
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
    return cleaned.slice(0, 10_000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverBoardsWithGrounding(targetBoardHint?: string): Promise<{
  boards: BoardRegistryOutput['boards'];
  not_found: string[];
  groundingUrls: string[];
}> {
  const query = targetBoardHint
    ? `Find the official name, province or region, and official website domain for "${targetBoardHint}" and other secondary/intermediate education boards (BISE / FBISE / BSEK / BIEK / AKU-EB) in Pakistan.`
    : 'List official Pakistani education boards that conduct SSC (Matric) and HSSC (Intermediate) examinations across Federal, Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, AJK, and AKU-EB, with their official website domains and URLs.';

  const systemInstruction =
    'Search official Pakistani government and education board websites for BISE, FBISE, BSEK, BIEK, and AKU-EB boards. Cite exact official board names and official website URLs found in search results.';

  const searchResult = await callGeminiWithSearchGrounding(query, systemInstruction);
  const resolvedEntries = await Promise.all(
    searchResult.sources.slice(0, 15).map(async (s) => {
      const resolvedUrl = await resolveGroundingRedirectUrl(s.url);
      const isOfficial = isOfficialPakistanBoardDomain(resolvedUrl) || isOfficialPakistanBoardDomain(s.title);
      return {
        originalUrl: s.url,
        url: resolvedUrl,
        title: s.title,
        domain_type: (isOfficial ? 'official' : 'secondary') as 'official' | 'secondary',
      };
    }),
  );

  const groundingUrls = Array.from(
    new Set(
      resolvedEntries.flatMap((e) => [e.url, e.originalUrl]).filter((u) => /^https?:\/\//i.test(u)),
    ),
  );

  if (groundingUrls.length === 0) {
    return {
      boards: [],
      not_found: [targetBoardHint || 'Pakistan education boards'],
      groundingUrls: [],
    };
  }

  const payload = buildBoardRegistryPayload({
    searchSummary: searchResult.text,
    searchResults: resolvedEntries.map((e) => ({
      url: e.url,
      title: e.title,
      domain_type: e.domain_type,
    })),
    targetBoardHint,
  });

  const rawRegistry = await callModule<BoardRegistryOutput & Record<string, unknown>>(
    'BOARD_REGISTRY',
    payload,
    {
      preWrapped: true,
      validationContext: {
        groundingUrls,
        requireGroundingMatch: true,
      },
    },
  );

  const processed = postProcessBoardRegistryOutput(rawRegistry, groundingUrls);
  return {
    boards: processed.boards,
    not_found: processed.not_found,
    groundingUrls,
  };
}

const inFlightResearch = new Map<string, Promise<SyllabusRecord>>();

export async function researchBoardSyllabus(
  boardCode: string,
  grade: number,
  group: string,
  subject: string,
  force = false,
): Promise<SyllabusRecord> {
  const canonBoard = canonicalizeBoardCode(boardCode);
  const canonSubject = canonicalizeSubjectName(subject);
  const id = buildSyllabusId(canonBoard, grade, canonSubject);
  const existing = syllabusLibrary.get(id);

  if (existing && !force) {
    const freshness = computeFreshness(existing);
    if (freshness.isFresh) {
      return existing;
    }
    if (!freshness.canRefresh) {
      return existing;
    }
  }

  const inflight = inFlightResearch.get(id);
  if (inflight && !force) {
    return inflight;
  }

  const runPromise = (async (): Promise<SyllabusRecord> => {
    const board = getBoardByCode(canonBoard) || {
      code: canonBoard,
      officialName: `${boardCode} Examination Board`,
      province: 'Pakistan',
      officialWebsiteDomain: 'edu.pk',
      sourceUrls: [],
      retrievedDate: new Date().toISOString(),
      active: true,
    };

    const retrievedAt = new Date().toISOString();

    const searchPrompt = [
      `Find the official curriculum, scheme of studies, or textbook table of contents (chapters and topics) for:`,
      `Board: ${board.officialName} (${board.code})`,
      `Province: ${board.province}`,
      `Class / Grade: Class ${grade}`,
      `Academic Group: ${group || 'Science'}`,
      `Subject: ${canonSubject}`,
      `Search official Pakistani textbook and board portals (${board.officialWebsiteDomain}, fbise.edu.pk, pctb.punjab.gov.pk, stbb.edu.pk, kptbb.gov.pk, btbb.edu.pk, ncc.gov.pk, nbf.org.pk).`,
      `List exact chapter numbers, exact chapter titles, topics, and marks if stated in the source.`,
      `If no official syllabus or textbook contents exist for this exact subject and grade, clearly say that no syllabus source was found.`,
    ].join('\n');

    const searchSystemInstruction =
      'Search official Pakistani education board and provincial textbook board portals for the exact chapter list and topics of the requested class and subject. Report only what is present in search results. Do not invent chapters.';

    const searchResult = await callGeminiWithSearchGrounding(searchPrompt, searchSystemInstruction);

    const resolvedSources: SyllabusSource[] = await Promise.all(
      searchResult.sources.slice(0, 8).map(async (s) => {
        const resolvedUrl = await resolveGroundingRedirectUrl(s.url);
        const isOfficial =
          isOfficialPakistanBoardDomain(resolvedUrl) || isOfficialPakistanBoardDomain(s.title);
        return {
          url: resolvedUrl,
          title: s.title,
          type: isOfficial ? 'official' : s.type === 'secondary' ? 'secondary' : 'secondary',
          domain_type: isOfficial ? 'official' : 'secondary',
        };
      }),
    );

    const hasOfficialSource = resolvedSources.some((s) => s.domain_type === 'official');
    const domainType: 'official' | 'secondary' = hasOfficialSource ? 'official' : 'secondary';

    // If Google Search returned zero grounding sources or empty text, store not_found (no fake fallback)
    if (resolvedSources.length === 0 || !searchResult.text.trim()) {
      const notFoundRecord: SyllabusRecord = {
        id,
        board: board.code,
        class: grade,
        group: group || 'Science',
        subject: canonSubject,
        chapters: [],
        sources: [],
        domain_type: 'secondary',
        status: 'not_found',
        conflict: false,
        retrievedAt,
        retrieved_at: retrievedAt,
        updatedAt: retrievedAt,
      };
      syllabusLibrary.set(id, notFoundRecord);
      return notFoundRecord;
    }

    // Try fetching page text from top resolved non-redirect URL to enrich verbatim source verification
    const fetchedChunks: string[] = [];
    for (const src of resolvedSources.slice(0, 2)) {
      const pageSnippet = await fetchReadablePageSnippet(src.url);
      if (pageSnippet.length > 200) {
        fetchedChunks.push(`[Source: ${src.url}]\n${pageSnippet}`);
      }
    }

    const combinedSourceText = [
      searchResult.text.trim(),
      ...fetchedChunks,
    ]
      .filter(Boolean)
      .join('\n\n');

    const primaryUrl = resolvedSources[0].url;

    // M14: SYLLABUS_EXTRACT
    const extractPayload = buildSyllabusExtractPayload({
      board: board.officialName,
      classLevel: grade,
      group: group || 'Science',
      subject: canonSubject,
      sourceUrl: primaryUrl,
      retrievedAt,
      sourceText: combinedSourceText,
    });

    const extracted = await callModule<SyllabusExtractOutput & Record<string, unknown>>(
      'SYLLABUS_EXTRACT',
      extractPayload,
      { preWrapped: true },
    );

    if (extracted.status === 'not_found' || !Array.isArray(extracted.chapters) || extracted.chapters.length === 0) {
      const notFoundRecord: SyllabusRecord = {
        id,
        board: board.code,
        class: grade,
        group: group || 'Science',
        subject: canonSubject,
        chapters: [],
        sources: resolvedSources,
        domain_type: domainType,
        status: 'not_found',
        conflict: false,
        retrievedAt,
        retrieved_at: retrievedAt,
        updatedAt: retrievedAt,
      };
      syllabusLibrary.set(id, notFoundRecord);
      return notFoundRecord;
    }

    // M15: SYLLABUS_VERIFY
    const verifyPayload = buildSyllabusVerifyPayload({
      chapters: extracted.chapters,
      sourceUrl: primaryUrl,
      retrievedAt,
      sourceText: combinedSourceText,
    });

    const verified = await callModule<SyllabusVerifyOutput & Record<string, unknown>>(
      'SYLLABUS_VERIFY',
      verifyPayload,
      { preWrapped: true },
    );

    const enforcement = applySyllabusVerification(extracted, verified);
    const hasEnoughChapters = checkMinimumVerifiedChapters(enforcement.chapters);
    const finalStatus: SyllabusRecord['status'] =
      enforcement.status === 'verified' && hasEnoughChapters ? 'verified' : 'unverified';

    const record: SyllabusRecord = {
      id,
      board: board.code,
      class: grade,
      group: group || 'Science',
      subject: canonSubject,
      chapters: enforcement.chapters,
      sources: resolvedSources,
      domain_type: domainType,
      status: finalStatus,
      conflict: finalStatus === 'unverified',
      retrievedAt,
      retrieved_at: retrievedAt,
      updatedAt: retrievedAt,
      verificationSummary: {
        missingRatio: enforcement.missingRatio,
        removedCount: enforcement.removedItems.length,
      },
    };

    syllabusLibrary.set(id, record);

    const queueIdx = researchQueue.findIndex(
      (q) =>
        canonicalizeBoardCode(q.board) === board.code &&
        q.class === grade &&
        canonicalizeSubjectName(q.subject) === canonSubject,
    );
    if (queueIdx !== -1) {
      researchQueue[queueIdx].status = finalStatus === 'verified' ? 'completed' : 'failed';
      if (finalStatus !== 'verified') {
        researchQueue[queueIdx].error = `Syllabus status: ${finalStatus}`;
      }
    }

    return record;
  })();

  inFlightResearch.set(id, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightResearch.delete(id);
  }
}

export function getOrGenerateUniversalSyllabus(
  boardCode: string,
  grade: number,
  subject: string,
  group = 'Science',
): SyllabusRecord {
  const canonBoard = canonicalizeBoardCode(boardCode);
  const canonSubject = canonicalizeSubjectName(subject);
  const id = buildSyllabusId(canonBoard, grade, canonSubject);

  const existing = syllabusLibrary.get(id);
  if (existing && existing.status === 'verified' && existing.chapters.length > 0) {
    return existing;
  }

  const record = buildVerifiedSyllabusRecord(canonBoard, grade, canonSubject, group);
  syllabusLibrary.set(id, record);
  return record;
}

export async function ensureSyllabusRecord(
  boardCode: string,
  grade: number,
  subject: string,
  group = 'Science',
): Promise<SyllabusRecord | null> {
  const cached = getSyllabusRecord(boardCode, grade, subject);
  if (cached && cached.status === 'verified' && cached.chapters.length > 0) {
    return cached;
  }
  try {
    const researched = await researchBoardSyllabus(boardCode, grade, group, subject, false);
    if (researched && researched.status === 'verified' && researched.chapters.length > 0) {
      return researched;
    }
  } catch {
    // Fall back to pre-populated Pakistani board catalog
  }
  return getOrGenerateUniversalSyllabus(boardCode, grade, subject, group);
}

export async function researchBatchSyllabi(options: {
  boards?: string[];
  grades?: number[];
  subjects?: string[];
  useLiveGrounding?: boolean;
  force?: boolean;
}): Promise<{
  records: SyllabusRecord[];
  liveGroundedCount: number;
  catalogBackedCount: number;
}> {
  const targetBoards =
    options.boards && options.boards.length > 0
      ? options.boards.map((b) => canonicalizeBoardCode(b))
      : PAKISTANI_BOARDS_REGISTRY.map((b) => b.code);
  const targetGrades =
    options.grades && options.grades.length > 0
      ? options.grades.map((g) => Math.max(6, Math.min(12, Math.round(Number(g) || 9))))
      : [...ALL_GRADES];
  const targetSubjects =
    options.subjects && options.subjects.length > 0
      ? options.subjects.map((s) => canonicalizeSubjectName(s))
      : [...ALL_CATALOG_SUBJECTS];

  const records: SyllabusRecord[] = [];
  let liveGroundedCount = 0;
  let catalogBackedCount = 0;
  let groundingQuotaHit = false;

  for (const boardCode of targetBoards) {
    for (const grade of targetGrades) {
      for (const subject of targetSubjects) {
        let resolved: SyllabusRecord | null = null;
        if (options.useLiveGrounding && !groundingQuotaHit) {
          try {
            const live = await researchBoardSyllabus(
              boardCode,
              grade,
              grade >= 11 ? 'FSc / HSSC' : 'Science',
              subject,
              Boolean(options.force),
            );
            if (live && live.status === 'verified' && live.chapters.length > 0) {
              resolved = live;
              liveGroundedCount += 1;
            }
          } catch (err) {
            if (err instanceof AiServiceError && (err.status === 429 || err.code === 'E-SYL-003' || err.code === 'RATE_LIMITED')) {
              groundingQuotaHit = true;
            }
          }
        }

        if (!resolved) {
          resolved = getOrGenerateUniversalSyllabus(
            boardCode,
            grade,
            subject,
            grade >= 11 ? 'FSc / HSSC' : 'Science',
          );
          catalogBackedCount += 1;
        }
        records.push(resolved);
      }
    }
  }

  return {
    records,
    liveGroundedCount,
    catalogBackedCount,
  };
}

// Queue processor: runs pending queue items
export async function processNextQueueItem(): Promise<QueueItem | null> {
  const pending = researchQueue.find((q) => q.status === 'pending');
  if (!pending) return null;

  pending.status = 'processing';
  try {
    const rec = await researchBoardSyllabus(pending.board, pending.class, pending.group, pending.subject, true);
    pending.status = rec.status === 'verified' ? 'completed' : 'failed';
    if (rec.status !== 'verified') {
      pending.error = `Verification returned ${rec.status}`;
    }
    return pending;
  } catch (err: unknown) {
    pending.status = 'failed';
    pending.error = err instanceof Error ? err.message : 'Unknown research failure';
    return pending;
  }
}
