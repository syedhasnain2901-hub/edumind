import { Type, type Schema } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

export const DOCUMENT_READER_TASK =
  "Task: Transcribe the given document pages exactly. Do not summarize, translate, correct or add anything. Keep Urdu text in Urdu script. Write tables as rows with columns separated by ' | '. Keep headings as headings. If a page is blank or unreadable set readable to false and text to an empty string. Give a confidence from 0 to 1 for how sure you are of the transcription.";

export const DOCUMENT_READER_INSTRUCTION = `${COMMON_RULES} ${DOCUMENT_READER_TASK}`;

export const DOCUMENT_READER_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    pages: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          page: { type: Type.INTEGER },
          heading: { type: Type.STRING },
          text: { type: Type.STRING },
          has_table: { type: Type.BOOLEAN },
          readable: { type: Type.BOOLEAN },
          confidence: { type: Type.NUMBER },
        },
        required: ['page', 'heading', 'text', 'has_table', 'readable', 'confidence'],
      },
    },
  },
  required: ['pages'],
};

export interface DocumentReaderPageResult {
  page: number;
  heading: string;
  text: string;
  has_table: boolean;
  readable: boolean;
  confidence: number;
}

export interface DocumentReaderOutput {
  pages: DocumentReaderPageResult[];
}

export interface ExpectedDocumentPage {
  page: number;
  localText?: string;
  localTextLength?: number;
}

export interface DocumentReaderValidationContext {
  expectedPages?: ExpectedDocumentPage[];
}

export function validateDocumentReaderOutput(
  data: unknown,
  context?: DocumentReaderValidationContext,
): string | null {
  const record = data as Record<string, unknown>;
  if (!record || !Array.isArray(record.pages) || record.pages.length === 0) {
    return 'pages must be a non-empty array';
  }

  const seenPages = new Set<number>();
  for (let i = 0; i < record.pages.length; i++) {
    const p = record.pages[i] as Record<string, unknown>;
    if (!p || typeof p !== 'object') return `pages[${i}] must be an object`;
    if (typeof p.page !== 'number' || !Number.isInteger(p.page) || p.page < 1) {
      return `pages[${i}].page must be a positive integer`;
    }
    if (seenPages.has(p.page)) {
      return `duplicate page number ${p.page} in pages`;
    }
    seenPages.add(p.page);

    if (typeof p.heading !== 'string') return `pages[${i}].heading must be a string`;
    if (typeof p.text !== 'string') return `pages[${i}].text must be a string`;
    if (typeof p.has_table !== 'boolean') return `pages[${i}].has_table must be a boolean`;
    if (typeof p.readable !== 'boolean') return `pages[${i}].readable must be a boolean`;
    if (typeof p.confidence !== 'number' || p.confidence < 0 || p.confidence > 1) {
      return `pages[${i}].confidence must be between 0 and 1`;
    }
    if (!p.readable && p.text.trim() !== '') {
      return `pages[${i}] marked unreadable must have empty text`;
    }
  }

  if (context?.expectedPages && context.expectedPages.length > 0) {
    if (record.pages.length !== context.expectedPages.length) {
      return `expected ${context.expectedPages.length} page entries, got ${record.pages.length}`;
    }

    const byPage = new Map<number, DocumentReaderPageResult>();
    for (const item of record.pages as DocumentReaderPageResult[]) {
      byPage.set(item.page, item);
    }

    for (const expected of context.expectedPages) {
      const actual = byPage.get(expected.page);
      if (!actual) {
        return `missing transcription entry for input page ${expected.page}`;
      }
      const localLen = expected.localTextLength ?? (expected.localText ? expected.localText.trim().length : 0);
      if (localLen > 0) {
        const minLen = Math.floor(localLen * 0.4);
        if (actual.text.trim().length < minLen) {
          return `page ${expected.page} transcribed text (${actual.text.trim().length} chars) is shorter than 40 percent of local extraction (${localLen} chars)`;
        }
      }
    }
  }

  return null;
}

export function buildDocumentReaderPayload(
  pages: Array<{ page: number; content: string }>,
): string {
  return pages
    .map((p) => wrapData('document_page', p.content, { page: p.page }))
    .join('\n\n');
}

export const DOCUMENT_READER_MODULE: PromptModule<DocumentReaderValidationContext> = {
  id: 'DOCUMENT_READER',
  version: '1.0.0',
  temperature: 0,
  tier: 'fast',
  vision: true,
  maxOutputTokens: 8192,
  schema: DOCUMENT_READER_SCHEMA,
  instruction: DOCUMENT_READER_INSTRUCTION,
  validate: validateDocumentReaderOutput,
};
