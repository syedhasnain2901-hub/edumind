import { Type, type Schema } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

export const NOTES_SECTION_TASK =
  'Task: Make study notes ONLY from the provided chunks. Do not add facts, examples, numbers or formulas that are not in them. Every key point, definition and formula must list the ids of the chunks that support it. If the chunks do not support a point, leave it out. In short mode write at most 5 key points per section; in detailed mode write all important points. Use the headings that appear in the material when possible.';

export const NOTES_SECTION_INSTRUCTION = `${COMMON_RULES} ${NOTES_SECTION_TASK}`;

export const NOTES_MERGE_TASK =
  'Task: Merge the given note sections into one ordered set. Remove duplicate points and definitions, keep the earliest wording, keep all src ids, and keep the order of the source material. Do not add any new point. Write a summary of at most 80 words using only the given points, and list up to 12 important terms taken from the given definitions.';

export const NOTES_MERGE_INSTRUCTION = `${COMMON_RULES} ${NOTES_MERGE_TASK}`;

const NOTE_SECTIONS_SCHEMA: Schema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      heading: { type: Type.STRING },
      key_points: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            text: { type: Type.STRING },
            src: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['text', 'src'],
        },
      },
      definitions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            term: { type: Type.STRING },
            meaning: { type: Type.STRING },
            src: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['term', 'meaning', 'src'],
        },
      },
      formulas: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            formula: { type: Type.STRING },
            src: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['formula', 'src'],
        },
      },
    },
    required: ['heading', 'key_points', 'definitions', 'formulas'],
  },
};

export const NOTES_SECTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    sections: NOTE_SECTIONS_SCHEMA,
    not_covered: { type: Type.STRING },
  },
  required: ['sections', 'not_covered'],
};

export const NOTES_MERGE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    sections: NOTE_SECTIONS_SCHEMA,
    summary: { type: Type.STRING },
    important_terms: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['title', 'sections', 'summary', 'important_terms'],
};

export interface NotesSectionItem {
  heading: string;
  key_points: Array<{ text: string; src: string[] }>;
  definitions: Array<{ term: string; meaning: string; src: string[] }>;
  formulas: Array<{ formula: string; src: string[] }>;
}

export interface NotesSectionOutput {
  sections: NotesSectionItem[];
  not_covered: string;
}

export interface NotesMergeOutput {
  title: string;
  sections: NotesSectionItem[];
  summary: string;
  important_terms: string[];
}

export interface NotesValidationContext {
  validChunkIds?: Set<string> | string[];
  detail?: 'short' | 'detailed';
  inputPointCount?: number;
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function longestSentenceWords(text: string): number {
  const sentences = text
    .split(/[.!?۔\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  let max = 0;
  for (const sentence of sentences) {
    const wc = countWords(sentence);
    if (wc > max) max = wc;
  }
  return max;
}

function toValidChunkSet(validChunkIds?: Set<string> | string[]): Set<string> | null {
  if (!validChunkIds) return null;
  if (validChunkIds instanceof Set) return validChunkIds;
  return new Set(validChunkIds.map((id) => id.trim()).filter(Boolean));
}

function validateSrcList(
  src: unknown,
  validSet: Set<string> | null,
  label: string,
): string | null {
  if (!Array.isArray(src) || src.length === 0) {
    return `${label} must list at least one src chunk id`;
  }
  for (const id of src) {
    if (typeof id !== 'string' || !id.trim()) {
      return `${label} contains an empty src id`;
    }
    if (validSet && !validSet.has(id.trim())) {
      return `${label} references unknown chunk id "${id}"`;
    }
  }
  return null;
}

export function countNotesPoints(sections: NotesSectionItem[]): number {
  let total = 0;
  for (const sec of sections) {
    total += (sec.key_points?.length || 0) + (sec.definitions?.length || 0) + (sec.formulas?.length || 0);
  }
  return total;
}

export function validateNotesSectionOutput(
  data: unknown,
  context?: NotesValidationContext,
): string | null {
  const record = data as Record<string, unknown>;
  if (!record || !Array.isArray(record.sections)) {
    return 'sections must be an array';
  }
  if (typeof record.not_covered !== 'string') {
    return 'not_covered must be a string';
  }
  if (record.sections.length === 0 && !record.not_covered.trim()) {
    return 'sections is empty and not_covered reason is missing';
  }

  const validSet = toValidChunkSet(context?.validChunkIds);

  for (let sIdx = 0; sIdx < record.sections.length; sIdx++) {
    const sec = record.sections[sIdx] as NotesSectionItem;
    if (!sec || typeof sec.heading !== 'string' || !sec.heading.trim()) {
      return `sections[${sIdx}].heading must be a non-empty string`;
    }
    if (!Array.isArray(sec.key_points) || !Array.isArray(sec.definitions) || !Array.isArray(sec.formulas)) {
      return `sections[${sIdx}] must contain key_points, definitions, and formulas arrays`;
    }
    if (context?.detail === 'short' && sec.key_points.length > 5) {
      return `sections[${sIdx}] has ${sec.key_points.length} key_points (short mode limit is 5)`;
    }

    for (let i = 0; i < sec.key_points.length; i++) {
      const kp = sec.key_points[i];
      if (!kp || typeof kp.text !== 'string' || !kp.text.trim()) {
        return `sections[${sIdx}].key_points[${i}].text must be non-empty`;
      }
      const srcErr = validateSrcList(kp.src, validSet, `sections[${sIdx}].key_points[${i}]`);
      if (srcErr) return srcErr;
      const maxSentenceWords = longestSentenceWords(kp.text);
      if (maxSentenceWords > 35) {
        return `sections[${sIdx}].key_points[${i}] has a sentence with ${maxSentenceWords} words (max 35)`;
      }
    }

    for (let i = 0; i < sec.definitions.length; i++) {
      const def = sec.definitions[i];
      if (!def || typeof def.term !== 'string' || !def.term.trim() || typeof def.meaning !== 'string' || !def.meaning.trim()) {
        return `sections[${sIdx}].definitions[${i}] must have non-empty term and meaning`;
      }
      const srcErr = validateSrcList(def.src, validSet, `sections[${sIdx}].definitions[${i}]`);
      if (srcErr) return srcErr;
      const maxSentenceWords = longestSentenceWords(def.meaning);
      if (maxSentenceWords > 35) {
        return `sections[${sIdx}].definitions[${i}].meaning has a sentence with ${maxSentenceWords} words (max 35)`;
      }
    }

    for (let i = 0; i < sec.formulas.length; i++) {
      const form = sec.formulas[i];
      if (!form || typeof form.formula !== 'string' || !form.formula.trim()) {
        return `sections[${sIdx}].formulas[${i}].formula must be non-empty`;
      }
      const srcErr = validateSrcList(form.src, validSet, `sections[${sIdx}].formulas[${i}]`);
      if (srcErr) return srcErr;
    }
  }

  return null;
}

export function validateNotesMergeOutput(
  data: unknown,
  context?: NotesValidationContext,
): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record.title !== 'string' || !record.title.trim()) {
    return 'title must be a non-empty string';
  }
  if (!Array.isArray(record.sections) || record.sections.length === 0) {
    return 'sections must be a non-empty array';
  }
  if (typeof record.summary !== 'string' || !record.summary.trim()) {
    return 'summary must be a non-empty string';
  }
  if (countWords(record.summary) > 80) {
    return `summary has ${countWords(record.summary)} words (max 80)`;
  }
  if (!Array.isArray(record.important_terms) || record.important_terms.length > 12) {
    return 'important_terms must be an array with at most 12 items';
  }

  const validSet = toValidChunkSet(context?.validChunkIds);
  const sections = record.sections as NotesSectionItem[];

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    if (!sec || typeof sec.heading !== 'string' || !sec.heading.trim()) {
      return `sections[${sIdx}].heading must be a non-empty string`;
    }
    for (let i = 0; i < (sec.key_points || []).length; i++) {
      const kp = sec.key_points[i];
      if (!kp?.text?.trim()) return `sections[${sIdx}].key_points[${i}].text is empty`;
      const srcErr = validateSrcList(kp.src, validSet, `sections[${sIdx}].key_points[${i}]`);
      if (srcErr) return srcErr;
    }
    for (let i = 0; i < (sec.definitions || []).length; i++) {
      const def = sec.definitions[i];
      if (!def?.term?.trim() || !def?.meaning?.trim()) {
        return `sections[${sIdx}].definitions[${i}] must have term and meaning`;
      }
      const srcErr = validateSrcList(def.src, validSet, `sections[${sIdx}].definitions[${i}]`);
      if (srcErr) return srcErr;
    }
    for (let i = 0; i < (sec.formulas || []).length; i++) {
      const form = sec.formulas[i];
      if (!form?.formula?.trim()) return `sections[${sIdx}].formulas[${i}].formula is empty`;
      const srcErr = validateSrcList(form.src, validSet, `sections[${sIdx}].formulas[${i}]`);
      if (srcErr) return srcErr;
    }
  }

  if (typeof context?.inputPointCount === 'number') {
    const mergedCount = countNotesPoints(sections);
    if (mergedCount > context.inputPointCount) {
      return `merged point count (${mergedCount}) cannot exceed input point count (${context.inputPointCount})`;
    }
  }

  return null;
}

export function buildNotesSectionPayload(params: {
  chunks: Array<{ chunkId: string; page: number; heading?: string; text: string }>;
  detail: 'short' | 'detailed';
}): string {
  const chunkBlocks = params.chunks.map((c) =>
    wrapData('chunk', c.text, {
      chunkId: c.chunkId,
      page: c.page,
      heading: c.heading || 'Section',
    }),
  );
  return [`Detail mode: ${params.detail}`, ...chunkBlocks].join('\n\n');
}

export function buildNotesMergePayload(sectionResults: NotesSectionOutput[]): string {
  return wrapData('section_notes_json', JSON.stringify(sectionResults));
}

export const NOTES_SECTION_MODULE: PromptModule<NotesValidationContext> = {
  id: 'NOTES_SECTION',
  version: '1.0.0',
  temperature: 0.3,
  tier: 'fast',
  maxOutputTokens: 4096,
  schema: NOTES_SECTION_SCHEMA,
  instruction: NOTES_SECTION_INSTRUCTION,
  validate: validateNotesSectionOutput,
};

export const NOTES_MERGE_MODULE: PromptModule<NotesValidationContext> = {
  id: 'NOTES_MERGE',
  version: '1.0.0',
  temperature: 0.2,
  tier: 'fast',
  maxOutputTokens: 4096,
  schema: NOTES_MERGE_SCHEMA,
  instruction: NOTES_MERGE_INSTRUCTION,
  validate: validateNotesMergeOutput,
};
