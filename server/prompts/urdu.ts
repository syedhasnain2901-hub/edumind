import { Type, type Schema } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { callModule, type CallModuleOptions } from './json.ts';
import { wrapData } from './wrap.ts';

export const URDU_EXPLAIN_TASK =
  'Task: Explain the given text in simple Urdu for a school student. Use only what the text says; do not add facts, numbers or names. Keep every technical term in English inside brackets after the Urdu word. Use short sentences and everyday words. If include_example is true, add one example that only illustrates the text and does not extend it. If the text is already in Urdu, explain it more simply in Urdu.';

export const URDU_EXPLAIN_INSTRUCTION = `${COMMON_RULES} ${URDU_EXPLAIN_TASK}`;

export const URDU_CHECK_TASK =
  'Task: Check whether each sentence of the explanation is supported by the source text. A sentence is supported only if its meaning is stated or directly implied by the source. List the numbers of unsupported sentences.';

export const URDU_CHECK_INSTRUCTION = `${COMMON_RULES} ${URDU_CHECK_TASK}`;

export const URDU_EXPLAIN_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    heading: { type: Type.STRING },
    explanation: { type: Type.ARRAY, items: { type: Type.STRING } },
    example: { type: Type.STRING },
    key_terms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          en: { type: Type.STRING },
          ur: { type: Type.STRING },
        },
        required: ['en', 'ur'],
      },
    },
  },
  required: ['heading', 'explanation', 'example', 'key_terms'],
};

export const URDU_CHECK_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    unsupported: { type: Type.ARRAY, items: { type: Type.INTEGER } },
    all_supported: { type: Type.BOOLEAN },
  },
  required: ['unsupported', 'all_supported'],
};

export interface UrduExplainModuleOutput {
  heading: string;
  explanation: string[];
  example: string;
  key_terms: Array<{ en: string; ur: string }>;
}

export interface UrduCheckOutput {
  unsupported: number[];
  all_supported: boolean;
}

export interface UrduValidationContext {
  sourceText?: string;
  sourceLength?: number;
}

export function splitUrduSentences(text: string): string[] {
  return text
    .split(/[.!?۔؟]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function computeUrduScriptRatio(text: string): {
  urduLetters: number;
  nonEnglishLetters: number;
  ratio: number;
} {
  const allLetters = text.match(/\p{L}/gu) || [];
  const nonEnglishLetters = allLetters.filter((ch) => !/[A-Za-z]/.test(ch));
  const urduLetters = nonEnglishLetters.filter((ch) =>
    /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch),
  );
  const ratio = nonEnglishLetters.length > 0 ? urduLetters.length / nonEnglishLetters.length : 0;
  return {
    urduLetters: urduLetters.length,
    nonEnglishLetters: nonEnglishLetters.length,
    ratio,
  };
}

export function validateUrduExplainOutput(
  data: unknown,
  context?: UrduValidationContext,
): string | null {
  const record = data as UrduExplainModuleOutput;
  if (!record || typeof record !== 'object') return 'output must be an object';
  if (typeof record.heading !== 'string' || !record.heading.trim()) {
    return 'heading must be a non-empty string';
  }
  if (!Array.isArray(record.explanation) || record.explanation.length === 0) {
    return 'explanation must contain at least one paragraph';
  }
  if (typeof record.example !== 'string') {
    return 'example must be a string';
  }
  if (!Array.isArray(record.key_terms)) {
    return 'key_terms must be an array';
  }

  for (let i = 0; i < record.explanation.length; i++) {
    const para = record.explanation[i];
    if (typeof para !== 'string' || !para.trim()) {
      return `explanation[${i}] must be a non-empty paragraph`;
    }
    const sentences = splitUrduSentences(para);
    if (sentences.length > 3) {
      return `explanation[${i}] has ${sentences.length} sentences (max 3 per paragraph)`;
    }
  }

  const combined = [record.heading, ...record.explanation, record.example].join(' ');
  const { urduLetters, ratio } = computeUrduScriptRatio(combined);
  if (urduLetters === 0 || ratio < 0.7) {
    return `at least 70 percent of non-English letters must be Urdu script (got ${Math.round(ratio * 100)}%, urduLetters=${urduLetters})`;
  }

  const srcLen = context?.sourceLength ?? (context?.sourceText ? context.sourceText.trim().length : 0);
  if (srcLen > 0) {
    const explanationLen = record.explanation.join(' ').trim().length;
    const maxLen = Math.ceil(srcLen * 1.5);
    if (explanationLen > maxLen) {
      return `explanation length (${explanationLen}) exceeds 150 percent of source length (${maxLen})`;
    }
  }

  return null;
}

export function validateUrduCheckOutput(data: unknown): string | null {
  const record = data as UrduCheckOutput;
  if (!record || typeof record !== 'object') return 'urdu check output must be an object';
  if (!Array.isArray(record.unsupported)) return 'unsupported must be an array of integers';
  for (const idx of record.unsupported) {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) {
      return 'unsupported indices must be non-negative integers';
    }
  }
  if (typeof record.all_supported !== 'boolean') {
    return 'all_supported must be a boolean';
  }
  return null;
}

export function buildUrduExplainPayload(params: {
  sourceText: string;
  level: 'simple' | 'very_simple';
  includeExample: boolean;
}): string {
  return [
    `level=${params.level}`,
    `include_example=${params.includeExample}`,
    wrapData('source_text', params.sourceText),
  ].join('\n\n');
}

export function buildUrduCheckPayload(params: {
  sourceText: string;
  sentences: string[];
}): string {
  const numbered = params.sentences.map((s, idx) => `${idx}: ${s}`).join('\n');
  return [
    wrapData('source_text', params.sourceText),
    wrapData('urdu_explanation_sentences', numbered),
  ].join('\n\n');
}

export async function runUrduExplainWithCheck(
  params: {
    sourceText: string;
    level?: 'simple' | 'very_simple';
    includeExample?: boolean;
  },
  options?: {
    explainCallOptions?: CallModuleOptions;
    checkCallOptions?: CallModuleOptions;
  },
): Promise<
  UrduExplainModuleOutput & {
    promptVersion: string;
    checkPromptVersion: string;
    removedSentenceCount: number;
    regenerated: boolean;
  }
> {
  const level = params.level || 'simple';
  const includeExample = params.includeExample !== false;

  const generateOnce = () =>
    callModule<UrduExplainModuleOutput & Record<string, unknown>>(
      'URDU_EXPLAIN',
      buildUrduExplainPayload({
        sourceText: params.sourceText,
        level,
        includeExample,
      }),
      {
        ...options?.explainCallOptions,
        preWrapped: true,
        validationContext: {
          sourceText: params.sourceText,
          sourceLength: params.sourceText.trim().length,
        },
      },
    );

  let explainRes = await generateOnce();
  let regenerated = false;

  const checkAndFilter = async (res: UrduExplainModuleOutput) => {
    const sentenceMap: Array<{ pIdx: number; text: string }> = [];
    for (let pIdx = 0; pIdx < res.explanation.length; pIdx++) {
      const sents = splitUrduSentences(res.explanation[pIdx]);
      for (const s of sents) {
        sentenceMap.push({ pIdx, text: s });
      }
    }
    if (sentenceMap.length === 0) {
      return {
        filtered: res,
        unsupportedCount: 0,
        totalSentences: 0,
        checkPromptVersion: `${URDU_CHECK_MODULE.id}@${URDU_CHECK_MODULE.version}`,
      };
    }

    const checkRes = await callModule<UrduCheckOutput & Record<string, unknown>>(
      'URDU_CHECK',
      buildUrduCheckPayload({
        sourceText: params.sourceText,
        sentences: sentenceMap.map((s) => s.text),
      }),
      {
        ...options?.checkCallOptions,
        preWrapped: true,
      },
    );

    const unsupportedSet = new Set(checkRes.all_supported ? [] : checkRes.unsupported);
    if (unsupportedSet.size === 0) {
      return {
        filtered: res,
        unsupportedCount: 0,
        totalSentences: sentenceMap.length,
        checkPromptVersion: checkRes.promptVersion,
      };
    }

    const rebuiltParagraphs = new Array<string[]>(res.explanation.length).fill(null as never).map(() => [] as string[]);
    sentenceMap.forEach((item, globalIdx) => {
      if (!unsupportedSet.has(globalIdx)) {
        rebuiltParagraphs[item.pIdx].push(item.text);
      }
    });

    return {
      filtered: {
        ...res,
        explanation: rebuiltParagraphs
          .map((parts) => (parts.length > 0 ? `${parts.join('۔ ')}۔` : ''))
          .filter(Boolean),
      },
      unsupportedCount: unsupportedSet.size,
      totalSentences: sentenceMap.length,
      checkPromptVersion: checkRes.promptVersion,
    };
  };

  let checked = await checkAndFilter(explainRes);
  if (checked.totalSentences > 0 && checked.unsupportedCount > checked.totalSentences / 2) {
    regenerated = true;
    explainRes = await generateOnce();
    checked = await checkAndFilter(explainRes);
  }

  return {
    ...checked.filtered,
    promptVersion: explainRes.promptVersion,
    checkPromptVersion: checked.checkPromptVersion,
    removedSentenceCount: checked.unsupportedCount,
    regenerated,
  };
}

export const URDU_EXPLAIN_MODULE: PromptModule<UrduValidationContext> = {
  id: 'URDU_EXPLAIN',
  version: '1.0.0',
  temperature: 0.4,
  tier: 'fast',
  maxOutputTokens: 2048,
  schema: URDU_EXPLAIN_SCHEMA,
  instruction: URDU_EXPLAIN_INSTRUCTION,
  validate: validateUrduExplainOutput,
};

export const URDU_CHECK_MODULE: PromptModule = {
  id: 'URDU_CHECK',
  version: '1.0.0',
  temperature: 0,
  tier: 'strong',
  maxOutputTokens: 1024,
  schema: URDU_CHECK_SCHEMA,
  instruction: URDU_CHECK_INSTRUCTION,
  validate: validateUrduCheckOutput,
};
