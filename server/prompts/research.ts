import { Type, type Schema } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

// M13: BOARD_REGISTRY
export const BOARD_REGISTRY_TASK =
  'Task: Using only the search results provided, list the education boards in Pakistan that conduct secondary and intermediate examinations. For each board give its name exactly as written on its official website, its province or region, its official website domain, and the source URL where you found this. Do not use memory for names. If a board is not confirmed by a search result, do not list it.';

export const BOARD_REGISTRY_INSTRUCTION = `${COMMON_RULES} ${BOARD_REGISTRY_TASK}`;

export const BOARD_REGISTRY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    boards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          region: { type: Type.STRING },
          domain: { type: Type.STRING },
          source_url: { type: Type.STRING },
          domain_type: { type: Type.STRING, enum: ['official', 'secondary'] },
        },
        required: ['name', 'region', 'domain', 'source_url', 'domain_type'],
      },
    },
    not_found: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['boards', 'not_found'],
};

export interface BoardRegistryEntry {
  name: string;
  region: string;
  domain: string;
  source_url: string;
  domain_type: 'official' | 'secondary';
}

export interface BoardRegistryOutput {
  boards: BoardRegistryEntry[];
  not_found: string[];
}

export interface BoardRegistryValidationContext {
  groundingUrls?: string[];
  requireGroundingMatch?: boolean;
}

// M14: SYLLABUS_EXTRACT
export const SYLLABUS_EXTRACT_TASK =
  "Task: Extract the chapters or units and their topics for the given board, class, group and subject ONLY from the provided source text. Copy chapter titles exactly as written. Do not add, merge, translate or reorder chapters. If marks or periods are given, include them; otherwise use null. If the source does not contain this subject, return an empty chapters list and set status to 'not_found'.";

export const SYLLABUS_EXTRACT_INSTRUCTION = `${COMMON_RULES} ${SYLLABUS_EXTRACT_TASK}`;

export const SYLLABUS_EXTRACT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    status: { type: Type.STRING, enum: ['found', 'not_found'] },
    chapters: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          no: { type: Type.INTEGER },
          title: { type: Type.STRING },
          topics: { type: Type.ARRAY, items: { type: Type.STRING } },
          marks: { type: Type.INTEGER, nullable: true },
        },
        required: ['no', 'title', 'topics', 'marks'],
      },
    },
  },
  required: ['status', 'chapters'],
};

export interface ExtractedChapter {
  no: number;
  title: string;
  topics: string[];
  marks: number | null;
}

export interface SyllabusExtractOutput {
  status: 'found' | 'not_found';
  chapters: ExtractedChapter[];
}

// M15: SYLLABUS_VERIFY
export const SYLLABUS_VERIFY_TASK =
  'Task: For each chapter title and topic, check whether it appears in the source text (same words or a clear spelling or numbering variant). List the chapters or topics that do not appear.';

export const SYLLABUS_VERIFY_INSTRUCTION = `${COMMON_RULES} ${SYLLABUS_VERIFY_TASK}`;

export const SYLLABUS_VERIFY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    missing: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          no: { type: Type.INTEGER },
          item: { type: Type.STRING },
        },
        required: ['no', 'item'],
      },
    },
    all_present: { type: Type.BOOLEAN },
  },
  required: ['missing', 'all_present'],
};

export interface SyllabusVerifyMissingItem {
  no: number;
  item: string;
}

export interface SyllabusVerifyOutput {
  missing: SyllabusVerifyMissingItem[];
  all_present: boolean;
}

const OFFICIAL_BOARD_DOMAIN_PATTERNS = [
  /\.gov\.pk$/i,
  /\.edu\.pk$/i,
  /^fbise\.edu\.pk$/i,
  /^biselahore\.com$/i,
  /^bisemirpurkhas\.com$/i,
  /^ajkbise\.net$/i,
  /^aku\.edu$/i,
  /^examinationboard\.aku\.edu$/i,
  /^nbf\.org\.pk$/i,
  /^(?:www\.)?bise[a-z0-9-]*\.(?:edu\.pk|com|net|org\.pk)$/i,
  /^(?:www\.)?bse[a-z0-9-]*\.(?:edu\.pk|com)$/i,
  /^(?:www\.)?biek\.(?:edu\.pk|com)$/i,
  /^(?:www\.)?bbise[a-z0-9-]*\.(?:edu\.pk|com)$/i,
  /^(?:www\.)?(?:pctb|stbb|kptbb|btbb|ncc)\./i,
];

function extractCleanHostname(input: string): string {
  const trimmed = String(input || '').trim().toLowerCase();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return trimmed
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split('/')[0]
      .trim()
      .toLowerCase();
  }
}

export function isOfficialPakistanBoardDomain(domainOrUrl: string): boolean {
  const host = extractCleanHostname(domainOrUrl);
  if (!host) return false;
  if (
    host.includes('ilmkidunya') ||
    host.includes('taleemcity') ||
    host.includes('wikipedia') ||
    host.includes('parho') ||
    host.includes('topstudyworld') ||
    host.includes('sabaq') ||
    host.includes('youtube') ||
    host.includes('facebook')
  ) {
    return false;
  }
  return OFFICIAL_BOARD_DOMAIN_PATTERNS.some((pattern) => pattern.test(host));
}

function normalizeUrlForComparison(url: string): string {
  try {
    const u = new URL(url.trim());
    const pathname = u.pathname.replace(/\/+$/, '') || '';
    return `${u.protocol}//${u.hostname.replace(/^www\./, '').toLowerCase()}${pathname}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

export function doesUrlMatchGrounding(sourceUrl: string, groundingUrls: string[]): boolean {
  if (!sourceUrl || groundingUrls.length === 0) return false;
  const trimmed = sourceUrl.trim();
  const normSource = normalizeUrlForComparison(trimmed);
  const sourceHost = extractCleanHostname(trimmed);

  for (const rawG of groundingUrls) {
    const g = String(rawG || '').trim();
    if (!g) continue;
    if (g === trimmed) return true;
    const normG = normalizeUrlForComparison(g);
    if (normG === normSource) return true;
    // Also match if grounding URL is exact host root vs deep page or vice-versa when host matches a direct non-redirect URL
    const gHost = extractCleanHostname(g);
    if (
      gHost &&
      sourceHost &&
      !gHost.includes('vertexaisearch.cloud.google.com') &&
      gHost === sourceHost &&
      (normSource.startsWith(normG) || normG.startsWith(normSource))
    ) {
      return true;
    }
  }
  return false;
}

export function validateBoardRegistryOutput(
  data: unknown,
  context?: BoardRegistryValidationContext,
): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    return 'BOARD_REGISTRY output must be an object';
  }
  if (!Array.isArray(record.boards)) {
    return 'boards must be an array';
  }
  if (!Array.isArray(record.not_found)) {
    return 'not_found must be an array';
  }
  for (const nf of record.not_found) {
    if (typeof nf !== 'string') {
      return 'not_found items must be strings';
    }
  }

  const groundingUrls = (context?.groundingUrls || []).filter((u) => typeof u === 'string' && u.trim().length > 0);

  for (let i = 0; i < record.boards.length; i++) {
    const b = record.boards[i] as Record<string, unknown>;
    if (!b || typeof b !== 'object') return `boards[${i}] must be an object`;
    if (typeof b.name !== 'string' || !b.name.trim()) return `boards[${i}].name must be non-empty`;
    if (typeof b.region !== 'string' || !b.region.trim()) return `boards[${i}].region must be non-empty`;
    if (typeof b.domain !== 'string' || !b.domain.trim()) return `boards[${i}].domain must be non-empty`;
    if (typeof b.source_url !== 'string' || !/^https?:\/\//i.test(b.source_url.trim())) {
      return `boards[${i}].source_url must be a valid http(s) URL`;
    }
    if (b.domain_type !== 'official' && b.domain_type !== 'secondary') {
      return `boards[${i}].domain_type must be "official" or "secondary"`;
    }
    if (b.domain_type === 'official' && !isOfficialPakistanBoardDomain(String(b.domain))) {
      return `boards[${i}].domain_type cannot be "official" for non-government/board domain "${String(b.domain)}"`;
    }
    if (groundingUrls.length > 0 && context?.requireGroundingMatch !== false) {
      if (!doesUrlMatchGrounding(String(b.source_url), groundingUrls)) {
        return `boards[${i}].source_url "${String(b.source_url)}" does not appear in search grounding results`;
      }
    }
  }

  return null;
}

export function postProcessBoardRegistryOutput(
  output: BoardRegistryOutput,
  groundingUrls?: string[],
): BoardRegistryOutput {
  const seenNames = new Set<string>();
  const cleanBoards: BoardRegistryEntry[] = [];
  const urls = (groundingUrls || []).filter(Boolean);

  for (const b of output.boards || []) {
    if (urls.length > 0 && !doesUrlMatchGrounding(b.source_url, urls)) {
      continue;
    }
    const normName = b.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!normName || seenNames.has(normName)) {
      continue;
    }
    seenNames.add(normName);

    const officialDomain = isOfficialPakistanBoardDomain(b.domain);
    cleanBoards.push({
      name: b.name.trim(),
      region: b.region.trim(),
      domain: extractCleanHostname(b.domain) || b.domain.trim(),
      source_url: b.source_url.trim(),
      domain_type: officialDomain ? 'official' : 'secondary',
    });
  }

  return {
    boards: cleanBoards,
    not_found: Array.from(new Set((output.not_found || []).map((s) => s.trim()).filter(Boolean))),
  };
}

export function validateSyllabusExtractOutput(data: unknown): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    return 'SYLLABUS_EXTRACT output must be an object';
  }
  if (record.status !== 'found' && record.status !== 'not_found') {
    return 'status must be "found" or "not_found"';
  }
  if (!Array.isArray(record.chapters)) {
    return 'chapters must be an array';
  }
  if (record.status === 'not_found' && record.chapters.length > 0) {
    return 'chapters must be empty when status is "not_found"';
  }
  if (record.status === 'found' && record.chapters.length === 0) {
    return 'chapters cannot be empty when status is "found"';
  }

  for (let i = 0; i < record.chapters.length; i++) {
    const ch = record.chapters[i] as Record<string, unknown>;
    if (!ch || typeof ch !== 'object') return `chapters[${i}] must be an object`;
    if (typeof ch.no !== 'number' || !Number.isInteger(ch.no) || ch.no < 1) {
      return `chapters[${i}].no must be a positive integer`;
    }
    if (typeof ch.title !== 'string' || !ch.title.trim()) {
      return `chapters[${i}].title must be non-empty`;
    }
    if (!Array.isArray(ch.topics)) {
      return `chapters[${i}].topics must be an array`;
    }
    for (const t of ch.topics) {
      if (typeof t !== 'string' || !t.trim()) {
        return `chapters[${i}].topics must contain non-empty strings`;
      }
    }
    if (ch.marks !== null && (typeof ch.marks !== 'number' || !Number.isFinite(ch.marks) || ch.marks < 0)) {
      return `chapters[${i}].marks must be null or a non-negative number`;
    }
  }

  return null;
}

export function validateSyllabusVerifyOutput(data: unknown): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    return 'SYLLABUS_VERIFY output must be an object';
  }
  if (!Array.isArray(record.missing)) {
    return 'missing must be an array';
  }
  if (typeof record.all_present !== 'boolean') {
    return 'all_present must be a boolean';
  }
  for (let i = 0; i < record.missing.length; i++) {
    const m = record.missing[i] as Record<string, unknown>;
    if (!m || typeof m !== 'object') return `missing[${i}] must be an object`;
    if (typeof m.no !== 'number' || !Number.isInteger(m.no)) {
      return `missing[${i}].no must be an integer`;
    }
    if (typeof m.item !== 'string' || !m.item.trim()) {
      return `missing[${i}].item must be non-empty`;
    }
  }
  if (record.all_present && record.missing.length > 0) {
    return 'all_present cannot be true when missing is non-empty';
  }
  return null;
}

function normalizeMatchText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
}

export function applySyllabusVerification(
  extracted: SyllabusExtractOutput,
  verify: SyllabusVerifyOutput,
): {
  status: 'verified' | 'unverified' | 'not_found';
  chapters: ExtractedChapter[];
  missingRatio: number;
  removedItems: string[];
} {
  if (extracted.status === 'not_found' || extracted.chapters.length === 0) {
    return { status: 'not_found', chapters: [], missingRatio: 1, removedItems: [] };
  }

  let totalItems = 0;
  for (const ch of extracted.chapters) {
    totalItems += 1 + ch.topics.length;
  }

  const missingByNo = new Map<number, Set<string>>();
  const globalMissing = new Set<string>();
  for (const m of verify.missing || []) {
    const norm = normalizeMatchText(m.item);
    if (!norm) continue;
    const set = missingByNo.get(m.no) || new Set<string>();
    set.add(norm);
    missingByNo.set(m.no, set);
    globalMissing.add(norm);
  }

  const removedItems: string[] = [];
  const filteredChapters: ExtractedChapter[] = [];

  for (const ch of extracted.chapters) {
    const chMissingSet = missingByNo.get(ch.no);
    const normTitle = normalizeMatchText(ch.title);

    if ((chMissingSet && chMissingSet.has(normTitle)) || globalMissing.has(normTitle)) {
      removedItems.push(ch.title);
      continue;
    }

    const keptTopics: string[] = [];
    for (const t of ch.topics) {
      const normTopic = normalizeMatchText(t);
      if ((chMissingSet && chMissingSet.has(normTopic)) || globalMissing.has(normTopic)) {
        removedItems.push(t);
      } else {
        keptTopics.push(t.trim());
      }
    }

    filteredChapters.push({
      no: ch.no,
      title: ch.title.trim(),
      topics: keptTopics,
      marks: ch.marks ?? null,
    });
  }

  const missingRatio = totalItems > 0 ? removedItems.length / totalItems : 1;
  const status: 'verified' | 'unverified' | 'not_found' =
    filteredChapters.length < 3 || missingRatio > 0.2 ? 'unverified' : 'verified';

  return {
    status,
    chapters: filteredChapters,
    missingRatio: Number(missingRatio.toFixed(3)),
    removedItems,
  };
}

export function buildBoardRegistryPayload(params: {
  searchSummary: string;
  searchResults: Array<{ url: string; title: string; domain_type?: string }>;
  targetBoardHint?: string;
}): string {
  return [
    params.targetBoardHint
      ? `Target board focus: ${params.targetBoardHint} (list all confirmed Pakistani secondary/intermediate education boards found in the search results below).`
      : 'List all Pakistani secondary and intermediate education boards confirmed in the search results below.',
    wrapData('search_summary', params.searchSummary),
    wrapData('grounding_results', JSON.stringify(params.searchResults, null, 2)),
  ].join('\n\n');
}

export function buildSyllabusExtractPayload(params: {
  board: string;
  classLevel: number;
  group: string;
  subject: string;
  sourceUrl: string;
  retrievedAt: string;
  sourceText: string;
}): string {
  return [
    `Board: ${params.board}`,
    `Class: ${params.classLevel}`,
    `Group: ${params.group}`,
    `Subject: ${params.subject}`,
    wrapData('syllabus_source', params.sourceText, {
      url: params.sourceUrl,
      retrievedAt: params.retrievedAt,
    }),
  ].join('\n\n');
}

export function buildSyllabusVerifyPayload(params: {
  chapters: ExtractedChapter[];
  sourceUrl: string;
  retrievedAt: string;
  sourceText: string;
}): string {
  return [
    wrapData('extracted_chapters', JSON.stringify(params.chapters, null, 2)),
    wrapData('syllabus_source', params.sourceText, {
      url: params.sourceUrl,
      retrievedAt: params.retrievedAt,
    }),
  ].join('\n\n');
}

export const BOARD_REGISTRY_MODULE: PromptModule<BoardRegistryValidationContext> = {
  id: 'BOARD_REGISTRY',
  version: '1.0.0',
  temperature: 0.1,
  tier: 'strong',
  maxOutputTokens: 4096,
  schema: BOARD_REGISTRY_SCHEMA,
  instruction: BOARD_REGISTRY_INSTRUCTION,
  validate: validateBoardRegistryOutput,
};

export const SYLLABUS_EXTRACT_MODULE: PromptModule = {
  id: 'SYLLABUS_EXTRACT',
  version: '1.0.0',
  temperature: 0.1,
  tier: 'strong',
  maxOutputTokens: 4096,
  schema: SYLLABUS_EXTRACT_SCHEMA,
  instruction: SYLLABUS_EXTRACT_INSTRUCTION,
  validate: validateSyllabusExtractOutput,
};

export const SYLLABUS_VERIFY_MODULE: PromptModule = {
  id: 'SYLLABUS_VERIFY',
  version: '1.0.0',
  temperature: 0,
  tier: 'strong',
  maxOutputTokens: 2048,
  schema: SYLLABUS_VERIFY_SCHEMA,
  instruction: SYLLABUS_VERIFY_INSTRUCTION,
  validate: validateSyllabusVerifyOutput,
};
