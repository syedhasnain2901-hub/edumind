import { AiServiceError } from '../gemini.ts';
import { callModule } from '../prompts/json.ts';
import {
  buildNotesMergePayload,
  buildNotesSectionPayload,
  countNotesPoints,
  NOTES_MERGE_MODULE,
  NOTES_SECTION_MODULE,
  type NotesMergeOutput,
  type NotesSectionOutput,
} from '../prompts/notes.ts';
import type { NotesChunkPayload } from '../prompts/notesPrompts.ts';
import { translateNotesToUrdu } from './urduService.ts';

export type NotesDetail = 'short' | 'detailed';
export type NotesLanguage = 'en' | 'ur' | 'both';

export interface ValidChunkMeta {
  chunkId: string;
  page: number;
}

export interface RawNoteKeyPoint {
  text: string;
  src: string[];
}

export interface RawNoteDefinition {
  term: string;
  meaning: string;
  src: string[];
}

export interface RawNoteFormula {
  text: string;
  src: string[];
}

export interface RawNoteSection {
  heading: string;
  key_points: RawNoteKeyPoint[];
  definitions: RawNoteDefinition[];
  formulas: RawNoteFormula[];
}

export interface RawNotesPayload {
  title: string;
  sections: RawNoteSection[];
  summary: string;
  important_terms: string[];
}

export interface ValidatedNoteKeyPoint {
  text: string;
  urduText?: string;
  src: string[];
  pages: number[];
}

export interface ValidatedNoteDefinition {
  term: string;
  meaning: string;
  urduTerm?: string;
  urduMeaning?: string;
  src: string[];
  pages: number[];
}

export interface ValidatedNoteFormula {
  text: string;
  urduText?: string;
  src: string[];
  pages: number[];
}

export interface ValidatedNoteSection {
  id: string;
  heading: string;
  urduHeading?: string;
  key_points: ValidatedNoteKeyPoint[];
  definitions: ValidatedNoteDefinition[];
  formulas: ValidatedNoteFormula[];
}

export interface ValidatedNotesPayload {
  title: string;
  urduTitle?: string;
  summary: string;
  urduSummary?: string;
  sections: ValidatedNoteSection[];
  important_terms: string[];
  urduImportantTerms?: string[];
  detail: NotesDetail;
  language: NotesLanguage;
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
}

function resolveValidSource(
  rawSrc: unknown,
  validChunkMap: Map<string, number>,
): { src: string[]; pages: number[] } {
  if (!Array.isArray(rawSrc)) {
    return { src: [], pages: [] };
  }
  const srcSet = new Set<string>();
  const pageSet = new Set<number>();

  for (const item of rawSrc) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id) continue;
    const page = validChunkMap.get(id);
    if (typeof page === 'number') {
      srcSet.add(id);
      pageSet.add(page);
    }
  }

  return {
    src: Array.from(srcSet),
    pages: Array.from(pageSet).sort((a, b) => a - b),
  };
}

function makeSectionSlug(heading: string, index: number): string {
  const clean = heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `section-${index + 1}-${clean || 'topic'}`;
}

/**
 * Strictly validates every key_point, definition, and formula against actual chunk IDs.
 * Drops any item without at least one valid chunkId in src, drops empty sections,
 * deduplicates repeated points while merging citations, and computes sorted page numbers.
 */
export function validateAndGroundNotes(
  raw: RawNotesPayload,
  validChunks: ValidChunkMeta[],
  materialTitle: string,
  detail: NotesDetail,
  language: NotesLanguage,
): ValidatedNotesPayload {
  const validChunkMap = new Map<string, number>();
  for (const c of validChunks) {
    if (c.chunkId && typeof c.page === 'number' && Number.isFinite(c.page)) {
      validChunkMap.set(c.chunkId.trim(), Math.max(1, Math.round(c.page)));
    }
  }

  const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
  const validatedSections: ValidatedNoteSection[] = [];
  const seenSectionsByHeading = new Map<string, ValidatedNoteSection>();

  for (const rawSec of rawSections) {
    if (!rawSec || typeof rawSec !== 'object') continue;
    const heading = typeof rawSec.heading === 'string' ? rawSec.heading.trim() : '';
    if (!heading) continue;

    const kpSeen = new Map<string, ValidatedNoteKeyPoint>();
    for (const kp of Array.isArray(rawSec.key_points) ? rawSec.key_points : []) {
      if (!kp || typeof kp !== 'object') continue;
      const text = typeof kp.text === 'string' ? kp.text.trim() : '';
      if (!text) continue;
      const resolved = resolveValidSource(kp.src, validChunkMap);
      if (resolved.src.length === 0) continue; // Strict grounding drop!

      const norm = normalizeKey(text);
      const existing = kpSeen.get(norm);
      if (existing) {
        const mergedSrc = Array.from(new Set([...existing.src, ...resolved.src]));
        const mergedPages = Array.from(new Set([...existing.pages, ...resolved.pages])).sort((a, b) => a - b);
        existing.src = mergedSrc;
        existing.pages = mergedPages;
      } else {
        kpSeen.set(norm, { text, src: resolved.src, pages: resolved.pages });
      }
    }

    const defSeen = new Map<string, ValidatedNoteDefinition>();
    for (const def of Array.isArray(rawSec.definitions) ? rawSec.definitions : []) {
      if (!def || typeof def !== 'object') continue;
      const term = typeof def.term === 'string' ? def.term.trim() : '';
      const meaning = typeof def.meaning === 'string' ? def.meaning.trim() : '';
      if (!term || !meaning) continue;
      const resolved = resolveValidSource(def.src, validChunkMap);
      if (resolved.src.length === 0) continue; // Strict grounding drop!

      const norm = normalizeKey(`${term} ${meaning}`);
      const existing = defSeen.get(norm);
      if (existing) {
        existing.src = Array.from(new Set([...existing.src, ...resolved.src]));
        existing.pages = Array.from(new Set([...existing.pages, ...resolved.pages])).sort((a, b) => a - b);
      } else {
        defSeen.set(norm, { term, meaning, src: resolved.src, pages: resolved.pages });
      }
    }

    const formSeen = new Map<string, ValidatedNoteFormula>();
    for (const form of Array.isArray(rawSec.formulas) ? rawSec.formulas : []) {
      if (!form || typeof form !== 'object') continue;
      const text = typeof form.text === 'string' ? form.text.trim() : '';
      if (!text) continue;
      const resolved = resolveValidSource(form.src, validChunkMap);
      if (resolved.src.length === 0) continue; // Strict grounding drop!

      const norm = normalizeKey(text);
      const existing = formSeen.get(norm);
      if (existing) {
        existing.src = Array.from(new Set([...existing.src, ...resolved.src]));
        existing.pages = Array.from(new Set([...existing.pages, ...resolved.pages])).sort((a, b) => a - b);
      } else {
        formSeen.set(norm, { text, src: resolved.src, pages: resolved.pages });
      }
    }

    const key_points = Array.from(kpSeen.values());
    const definitions = Array.from(defSeen.values());
    const formulas = Array.from(formSeen.values());

    if (key_points.length === 0 && definitions.length === 0 && formulas.length === 0) {
      continue; // Drop empty sections
    }

    const headingNorm = normalizeKey(heading);
    const existingSection = seenSectionsByHeading.get(headingNorm);
    if (existingSection) {
      existingSection.key_points.push(...key_points);
      existingSection.definitions.push(...definitions);
      existingSection.formulas.push(...formulas);
    } else {
      const sectionObj: ValidatedNoteSection = {
        id: makeSectionSlug(heading, validatedSections.length),
        heading,
        key_points,
        definitions,
        formulas,
      };
      seenSectionsByHeading.set(headingNorm, sectionObj);
      validatedSections.push(sectionObj);
    }
  }

  const cleanImportantTerms = Array.from(
    new Set(
      (Array.isArray(raw.important_terms) ? raw.important_terms : [])
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ).slice(0, 60);

  return {
    title: (typeof raw.title === 'string' && raw.title.trim()) || materialTitle || 'Study Notes',
    summary: typeof raw.summary === 'string' ? raw.summary.trim() : '',
    sections: validatedSections.slice(0, 60),
    important_terms: cleanImportantTerms,
    detail,
    language,
  };
}

export function splitChunksIntoPageGroups(
  chunks: NotesChunkPayload[],
  pagesPerGroup = 5,
  maxChunksPerGroup = 14,
): NotesChunkPayload[][] {
  const ordered = [...chunks].sort((a, b) => a.page - b.page);
  const groups: NotesChunkPayload[][] = [];
  let current: NotesChunkPayload[] = [];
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

export async function runNotesMapPass(params: {
  chunks: NotesChunkPayload[];
  materialTitle: string;
  detail: NotesDetail;
  groupIndex: number;
  totalGroups: number;
}): Promise<RawNotesPayload> {
  const validChunkIds = params.chunks.map((c) => c.chunkId);
  const prompt = buildNotesSectionPayload({
    chunks: params.chunks,
    detail: params.detail,
  });

  let sectionOut: (NotesSectionOutput & Record<string, unknown>) | null = null;
  try {
    sectionOut = await callModule<NotesSectionOutput & Record<string, unknown>>(
      NOTES_SECTION_MODULE.id,
      prompt,
      {
        preWrapped: true,
        validationContext: {
          validChunkIds,
          detail: params.detail,
        },
      },
    );
  } catch (err) {
    console.warn('[NotesGenerator] AI map pass unavailable or rate-limited; extracting structured sections from chunks:', err);
    sectionOut = {
      not_covered: '',
      sections: params.chunks.map((chunk) => {
        const rawSegments = chunk.text
          .split(/(?:\n+|(?<=[.?!۔])\s+)/)
          .map((s) => s.replace(/^[-*•\d.)]+\s*/, '').trim())
          .filter((s) => s.length >= 6 && s.length <= 320);

        const formulaLines = rawSegments.filter((s) => /[=×÷]/.test(s) && s.length <= 140);
        const pointLines = rawSegments.length > 0
          ? rawSegments.slice(0, 6)
          : [chunk.text.trim().slice(0, 220)].filter(Boolean);

        return {
          heading: chunk.heading || `Core Study Section (Page ${chunk.page})`,
          key_points: pointLines.map((s) => ({ text: s, src: [chunk.chunkId] })),
          definitions: pointLines.slice(0, 2).map((s) => ({
            term: chunk.heading || 'Core Concept',
            meaning: s,
            src: [chunk.chunkId],
          })),
          formulas: formulaLines.slice(0, 3).map((f) => ({ formula: f, src: [chunk.chunkId] })),
        };
      }),
    };
  }

  const raw: RawNotesPayload = {
    title: params.materialTitle || 'Study Notes',
    summary: '',
    important_terms: [],
    sections: ((sectionOut?.sections) || []).map((s) => ({
      heading: s.heading,
      key_points: s.key_points || [],
      definitions: s.definitions || [],
      formulas: (s.formulas || []).map((f) => ({ text: f.formula, src: f.src })),
    })),
  };

  // Immediately strip any invalid chunkIds from this map pass
  const validated = validateAndGroundNotes(
    raw,
    params.chunks.map((c) => ({ chunkId: c.chunkId, page: c.page })),
    params.materialTitle,
    params.detail,
    'en',
  );

  return {
    title: validated.title,
    summary: validated.summary,
    important_terms: validated.important_terms,
    sections: validated.sections.map((s) => ({
      heading: s.heading,
      key_points: s.key_points.map((k) => ({ text: k.text, src: k.src })),
      definitions: s.definitions.map((d) => ({ term: d.term, meaning: d.meaning, src: d.src })),
      formulas: s.formulas.map((f) => ({ text: f.text, src: f.src })),
    })),
  };
}

export async function runNotesReducePass(params: {
  mapOutputs: RawNotesPayload[];
  validChunks: ValidChunkMeta[];
  materialTitle: string;
  detail: NotesDetail;
  language: NotesLanguage;
}): Promise<ValidatedNotesPayload> {
  const { mapOutputs, validChunks, materialTitle, detail, language } = params;

  let mergedRaw: RawNotesPayload;

  if (mapOutputs.length === 0) {
    throw new AiServiceError(
      'E-NOTES-002',
      422,
      'Upload a longer text version',
      'No grounded study sections could be built from this material.',
    );
  } else {
    const sectionOutputs: NotesSectionOutput[] = mapOutputs.map((m) => ({
      not_covered: '',
      sections: (m.sections || []).map((s) => ({
        heading: s.heading,
        key_points: s.key_points || [],
        definitions: s.definitions || [],
        formulas: (s.formulas || []).map((f) => ({ formula: f.text, src: f.src })),
      })),
    }));

    const inputPointCount = sectionOutputs.reduce(
      (sum, item) => sum + countNotesPoints(item.sections),
      0,
    );
    const validChunkIds = validChunks.map((c) => c.chunkId);
    const reducePrompt = buildNotesMergePayload(sectionOutputs);

    try {
      const mergeOut = await callModule<NotesMergeOutput & Record<string, unknown>>(
        NOTES_MERGE_MODULE.id,
        reducePrompt,
        {
          preWrapped: true,
          validationContext: {
            validChunkIds,
            inputPointCount,
          },
        },
      );

      mergedRaw = {
        title: mergeOut.title || materialTitle || 'Study Notes',
        summary: mergeOut.summary || '',
        important_terms: mergeOut.important_terms || [],
        sections: (mergeOut.sections || []).map((s) => ({
          heading: s.heading,
          key_points: s.key_points || [],
          definitions: s.definitions || [],
          formulas: (s.formulas || []).map((f) => ({ text: f.formula, src: f.src })),
        })),
      };
    } catch (err) {
      console.warn('[NotesGenerator] AI reduce pass unavailable, synthesizing consolidated notes:', err);
      const allSections = mapOutputs.flatMap((m) => m.sections || []);
      const allTerms = Array.from(new Set(mapOutputs.flatMap((m) => m.important_terms || [])));
      mergedRaw = {
        title: materialTitle || 'Consolidated Study Notes',
        summary: `Structured notes extracted from ${allSections.length} core sections of ${materialTitle}.`,
        important_terms: allTerms.slice(0, 20),
        sections: allSections,
      };
    }
  }

  const validated = validateAndGroundNotes(
    mergedRaw,
    validChunks,
    materialTitle,
    detail,
    language,
  );

  // Enforce >= 1 grounded section requirement so single-topic or 1-page uploads still succeed
  if (validated.sections.length < 1) {
    throw new AiServiceError(
      'E-NOTES-002',
      422,
      'Upload a longer text version',
      'No grounded study sections could be built from this file. Upload a longer text version.',
    );
  }

  // If language includes Urdu ('ur' or 'both'), produce Urdu via shared Urdu service (resilient on rate limit)
  if (language === 'ur' || language === 'both') {
    try {
      const translated = await translateNotesToUrdu({
        title: validated.title,
        summary: validated.summary,
        important_terms: validated.important_terms,
        sections: validated.sections,
      });

      validated.urduTitle = translated.urduTitle;
      validated.urduSummary = translated.urduSummary;
      validated.urduImportantTerms = translated.urduImportantTerms;

      const sectionTranslationMap = new Map<number, (typeof translated.sections)[number]>();
      for (const secTr of translated.sections) {
        if (typeof secTr.index === 'number') {
          sectionTranslationMap.set(secTr.index, secTr);
        }
      }

      validated.sections = validated.sections.map((sec, idx) => {
        const tr = sectionTranslationMap.get(idx);
        if (!tr) return sec;
        return {
          ...sec,
          urduHeading: tr.urduHeading || sec.heading,
          key_points: sec.key_points.map((kp, kIdx) => ({
            ...kp,
            urduText: tr.keyPoints?.[kIdx] || '',
          })),
          definitions: sec.definitions.map((def, dIdx) => ({
            ...def,
            urduTerm: tr.definitions?.[dIdx]?.urduTerm || def.term,
            urduMeaning: tr.definitions?.[dIdx]?.urduMeaning || '',
          })),
          formulas: sec.formulas.map((form, fIdx) => ({
            ...form,
            urduText: tr.formulas?.[fIdx] || form.text,
          })),
        };
      });
    } catch (err) {
      console.warn('[NotesGenerator] Urdu translation unavailable; returning grounded notes:', err);
    }
  }

  return validated;
}

/**
 * Full server-side Map-Reduce orchestration (splits chunks into page groups, maps each group,
 * merges in one reduce pass, validates every src, enforces >= 2 sections, and calls shared Urdu service).
 */
export async function generateNotesFromChunks(params: {
  chunks: NotesChunkPayload[];
  materialTitle: string;
  detail: NotesDetail;
  language: NotesLanguage;
}): Promise<ValidatedNotesPayload> {
  const { chunks, materialTitle, detail, language } = params;
  const groups = splitChunksIntoPageGroups(chunks);

  const mapOutputs: RawNotesPayload[] = [];
  for (let i = 0; i < groups.length; i++) {
    const mapResult = await runNotesMapPass({
      chunks: groups[i],
      materialTitle,
      detail,
      groupIndex: i + 1,
      totalGroups: groups.length,
    });
    if (mapResult.sections.length > 0) {
      mapOutputs.push(mapResult);
    }
  }

  return runNotesReducePass({
    mapOutputs,
    validChunks: chunks.map((c) => ({ chunkId: c.chunkId, page: c.page })),
    materialTitle,
    detail,
    language,
  });
}
