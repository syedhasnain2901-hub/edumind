import { Type, type Schema } from '@google/genai';
import crypto from 'node:crypto';
import { evaluate } from 'mathjs';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

// M16: QUESTION_GENERATOR
export const QUESTION_GENERATOR_TASK =
  'Task: Write practice questions in the style of a school examination for the given board, class, subject and topics. Use ONLY the listed topics. Do not copy or reproduce questions from textbooks or past papers; write new questions. Each question has exactly one correct answer, a short explanation of at most 40 words, and three progressive hints: hint 1 names the idea, hint 2 gives a rule or first step, hint 3 gives the key step; no hint may state the answer. Match the difficulty: 1 recall, 2 understanding, 3 application, 4 two-step reasoning, 5 mixed topics and unfamiliar situations. Allowed types: mcq with four options, tf, numeric. For numeric questions give the value, a tolerance and the unit. Do not write trick questions.';

export const QUESTION_GENERATOR_INSTRUCTION = `${COMMON_RULES} ${QUESTION_GENERATOR_TASK}`;

export const QUESTION_GENERATOR_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: ['mcq', 'tf', 'numeric'] },
          stem: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correct: { type: Type.INTEGER },
          numeric: {
            type: Type.OBJECT,
            properties: {
              value: { type: Type.NUMBER },
              tolerance: { type: Type.NUMBER },
              unit: { type: Type.STRING },
            },
            required: ['value', 'tolerance', 'unit'],
          },
          explanation: { type: Type.STRING },
          hints: { type: Type.ARRAY, items: { type: Type.STRING } },
          topic: { type: Type.STRING },
          difficulty: { type: Type.INTEGER },
          bloom: { type: Type.STRING, enum: ['remember', 'understand', 'apply', 'analyze'] },
        },
        required: [
          'type',
          'stem',
          'options',
          'correct',
          'explanation',
          'hints',
          'topic',
          'difficulty',
          'bloom',
        ],
      },
    },
  },
  required: ['questions'],
};

// M17: QUESTION_SCORER
export const QUESTION_SCORER_TASK =
  'Task: Score the question from 0 to 1 on: clarity, exactly one defensible answer, fit to the given topic and class level, difficulty match to the stated level, and language quality. Give an overall score and a confidence. Explain the lowest score in one sentence.';

export const QUESTION_SCORER_INSTRUCTION = `${COMMON_RULES} ${QUESTION_SCORER_TASK}`;

export const QUESTION_SCORER_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    clarity: { type: Type.NUMBER },
    single_answer: { type: Type.NUMBER },
    syllabus_fit: { type: Type.NUMBER },
    difficulty_match: { type: Type.NUMBER },
    language: { type: Type.NUMBER },
    overall: { type: Type.NUMBER },
    confidence: { type: Type.NUMBER },
    weakness: { type: Type.STRING },
  },
  required: [
    'clarity',
    'single_answer',
    'syllabus_fit',
    'difficulty_match',
    'language',
    'overall',
    'confidence',
    'weakness',
  ],
};

export interface BankQuestionCandidate {
  type: 'mcq' | 'tf' | 'numeric';
  stem: string;
  options: string[];
  correct: number;
  numeric?: {
    value: number;
    tolerance: number;
    unit: string;
  };
  explanation: string;
  hints: string[];
  topic: string;
  difficulty: number;
  bloom: 'remember' | 'understand' | 'apply' | 'analyze';
}

export interface QuestionGeneratorOutput {
  questions: BankQuestionCandidate[];
}

export interface QuestionScorerOutput {
  clarity: number;
  single_answer: number;
  syllabus_fit: number;
  difficulty_match: number;
  language: number;
  overall: number;
  confidence: number;
  weakness: string;
}

export interface BankQuestionValidationContext {
  allowedTopics?: string[];
  expectedDifficulty?: number;
  allowPartialBatch?: boolean;
}

const BANNED_OPTION_PATTERN = /\b(all of the above|none of the above|both a and b)\b/i;

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9.\-/\u0600-\u06ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(value: string): number {
  return String(value || '').trim().split(/\s+/).filter(Boolean).length;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isTopicAllowed(topic: string, allowedTopics: string[]): boolean {
  if (!allowedTopics || allowedTopics.length === 0) return true;
  const normTopic = normalizeText(topic);
  if (!normTopic) return false;

  for (const allowed of allowedTopics) {
    const normAllowed = normalizeText(allowed);
    if (!normAllowed) continue;
    if (normTopic === normAllowed) return true;
    if (normTopic.includes(normAllowed) || normAllowed.includes(normTopic)) return true;
  }
  return false;
}

export function hintContainsAnswer(hint: string, question: BankQuestionCandidate): boolean {
  const normHint = normalizeText(hint);
  if (!normHint) return false;

  if (question.type === 'numeric' && question.numeric) {
    const valStr = String(question.numeric.value);
    const valPattern = new RegExp(`(^|\\s)${escapeRegex(valStr)}(\\s|$)`);
    if (valPattern.test(normHint)) {
      return true;
    }
    return false;
  }

  const correctOption = question.options?.[question.correct] ?? '';
  const normAnswer = normalizeText(correctOption);
  if (!normAnswer) return false;

  if (question.type === 'tf') {
    const tfWord = normAnswer === 'true' ? 'true' : normAnswer === 'false' ? 'false' : normAnswer;
    const tfPattern = new RegExp(`\\b${escapeRegex(tfWord)}\\b`, 'i');
    return tfPattern.test(normHint);
  }

  // Exact option phrase or token match on word boundaries inside hint
  const boundaryPattern = new RegExp(`(^|\\s)${escapeRegex(normAnswer)}(\\s|$)`);
  if (boundaryPattern.test(normHint)) {
    return true;
  }

  return false;
}

/**
 * Extract simple arithmetic / variable-substitution formula from a numeric question stem
 * and recompute the value deterministically using mathjs.
 * Returns null if the stem does not expose a directly evaluable closed-form expression.
 */
export function recomputeNumericFormulaFromStem(stem: string): number | null {
  const cleanStem = String(stem || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-');

  // 1. Collect explicit scalar variable bindings (e.g. "m = 5 kg", "v = 10 m/s", "r = 4 cm")
  const scope: Record<string, number> = {};
  const bindingRegex = /\b([a-zA-Z][a-zA-Z0-9_]{0,8})\s*=\s*(-?\d+(?:\.\d+)?)(?=\s*(?:[a-zA-Z/°^0-9]*[,.;)\s]|$))/g;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = bindingRegex.exec(cleanStem)) !== null) {
    const varName = bMatch[1];
    const numVal = Number(bMatch[2]);
    if (Number.isFinite(numVal)) {
      scope[varName] = numVal;
    }
  }

  // 2. Look for an explicit symbolic formula like "F = m * a", "KE = 0.5 * m * v^2", "E = m * c^2", "V = I * R"
  const formulaEqRegex = /\b[a-zA-Z][a-zA-Z0-9_]{0,8}\s*=\s*([a-zA-Z0-9_.*+/^()\s-]+)(?=[.,;?\n]|$)/g;
  const formulaCandidates: string[] = [];
  let fMatch: RegExpExecArray | null;
  while ((fMatch = formulaEqRegex.exec(cleanStem)) !== null) {
    const rhs = fMatch[1].replace(/[.,;!?]+$/, '').trim();
    // Skip plain numeric assignments with units like "5 kg" or "4 m/s^2"
    if (/^[+-]?\d+(?:\.\d+)?(?:\s*[a-zA-Z/°^0-9]+)?$/.test(rhs)) continue;
    // Strip trailing units only after a numeric literal (never strip symbolic variables like 'a' in 'm * a')
    const exprOnly = rhs
      .replace(/(\d(?:\.\d+)?)\s+(?:kg|m|s|N|J|W|V|A|Hz|Pa|cm|mm|km|g|mol|C)\b.*$/i, '$1')
      .trim();
    if (/[+\-*/^]/.test(exprOnly)) {
      formulaCandidates.push(exprOnly);
    }
  }

  for (const expr of formulaCandidates.reverse()) {
    try {
      const evaluated = evaluate(expr, scope);
      if (typeof evaluated === 'number' && Number.isFinite(evaluated)) {
        return Number(evaluated.toFixed(6));
      }
    } catch {
      // try next candidate
    }
  }

  // 3. Look for direct numeric arithmetic expression in stem like "(12 + 8) * 3" or "50 / 10" or "2^5"
  const arithmeticRegex = /(?:^|[\s:(])((?:\(\s*)?-?\d+(?:\.\d+)?(?:\s*[+\-*/^]\s*(?:\(\s*)?-?\d+(?:\.\d+)?(?:\s*\))?)+)/g;
  let aMatch: RegExpExecArray | null;
  const directExprs: string[] = [];
  while ((aMatch = arithmeticRegex.exec(cleanStem)) !== null) {
    const expr = aMatch[1].trim();
    // Ignore unit-like ratios such as "10 m/s" or dates like "2024-2026"
    if (/^\d{4}\s*-\s*\d{4}$/.test(expr)) continue;
    if (/[+\-*/^]/.test(expr)) {
      directExprs.push(expr);
    }
  }

  if (directExprs.length === 1) {
    try {
      const evaluated = evaluate(directExprs[0]);
      if (typeof evaluated === 'number' && Number.isFinite(evaluated)) {
        return Number(evaluated.toFixed(6));
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export function validateQuestionGeneratorOutput(
  data: unknown,
  context?: BankQuestionValidationContext,
): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    return 'QUESTION_GENERATOR output must be an object';
  }
  if (!Array.isArray(record.questions) || record.questions.length === 0) {
    return 'questions must be a non-empty array';
  }

  if (context?.allowPartialBatch) {
    return null;
  }

  const seenStems = new Set<string>();
  const allowedTopics = context?.allowedTopics || [];

  for (let i = 0; i < record.questions.length; i++) {
    const q = record.questions[i] as BankQuestionCandidate;
    if (!q || typeof q !== 'object') return `questions[${i}] must be an object`;

    if (q.type !== 'mcq' && q.type !== 'tf' && q.type !== 'numeric') {
      return `questions[${i}].type must be mcq, tf, or numeric`;
    }
    if (typeof q.stem !== 'string' || !q.stem.trim()) {
      return `questions[${i}].stem must be non-empty`;
    }
    const normStem = normalizeText(q.stem);
    if (seenStems.has(normStem)) {
      return `duplicate question stem at questions[${i}]`;
    }
    seenStems.add(normStem);

    if (typeof q.explanation !== 'string' || !q.explanation.trim()) {
      return `questions[${i}].explanation must be non-empty`;
    }
    if (countWords(q.explanation) > 40) {
      return `questions[${i}].explanation exceeds 40 words`;
    }

    if (!Array.isArray(q.hints) || q.hints.length !== 3) {
      return `questions[${i}].hints must have exactly 3 progressive hints`;
    }
    for (let h = 0; h < 3; h++) {
      if (typeof q.hints[h] !== 'string' || !q.hints[h].trim()) {
        return `questions[${i}].hints[${h}] must be non-empty`;
      }
      if (hintContainsAnswer(q.hints[h], q)) {
        return `questions[${i}].hints[${h}] leaks the answer`;
      }
    }

    if (typeof q.topic !== 'string' || !q.topic.trim()) {
      return `questions[${i}].topic must be non-empty`;
    }
    if (allowedTopics.length > 0 && !isTopicAllowed(q.topic, allowedTopics)) {
      return `questions[${i}].topic "${q.topic}" is not in the allowed topic list`;
    }

    if (typeof q.difficulty !== 'number' || !Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5) {
      return `questions[${i}].difficulty must be an integer between 1 and 5`;
    }
    if (
      q.bloom !== 'remember' &&
      q.bloom !== 'understand' &&
      q.bloom !== 'apply' &&
      q.bloom !== 'analyze'
    ) {
      return `questions[${i}].bloom must be remember, understand, apply, or analyze`;
    }

    if (q.type === 'mcq') {
      if (!Array.isArray(q.options) || q.options.length !== 4) {
        return `questions[${i}].options must contain exactly 4 options for mcq`;
      }
      const optSet = new Set<string>();
      for (const opt of q.options) {
        if (typeof opt !== 'string' || !opt.trim()) {
          return `questions[${i}] contains an empty option`;
        }
        if (BANNED_OPTION_PATTERN.test(opt)) {
          return `questions[${i}] contains banned option "${opt}"`;
        }
        const nOpt = normalizeText(opt);
        if (optSet.has(nOpt)) {
          return `questions[${i}] contains duplicate options`;
        }
        optSet.add(nOpt);
      }
      if (typeof q.correct !== 'number' || !Number.isInteger(q.correct) || q.correct < 0 || q.correct > 3) {
        return `questions[${i}].correct must be an integer from 0 to 3`;
      }
    } else if (q.type === 'tf') {
      if (!Array.isArray(q.options) || q.options.length !== 2) {
        return `questions[${i}].options must contain 2 options for tf`;
      }
      const optSet = new Set(q.options.map((o) => normalizeText(o)).filter(Boolean));
      if (optSet.size !== 2) {
        return `questions[${i}] tf options must be distinct`;
      }
      if (typeof q.correct !== 'number' || !Number.isInteger(q.correct) || q.correct < 0 || q.correct > 1) {
        return `questions[${i}].correct must be 0 or 1 for tf`;
      }
    } else {
      // numeric
      if (
        !q.numeric ||
        typeof q.numeric !== 'object' ||
        typeof q.numeric.value !== 'number' ||
        !Number.isFinite(q.numeric.value) ||
        typeof q.numeric.tolerance !== 'number' ||
        !Number.isFinite(q.numeric.tolerance) ||
        q.numeric.tolerance < 0 ||
        typeof q.numeric.unit !== 'string'
      ) {
        return `questions[${i}].numeric must specify finite value, non-negative tolerance, and unit`;
      }
    }
  }

  return null;
}

function normalizeBloomLevel(raw: unknown): 'remember' | 'understand' | 'apply' | 'analyze' {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'recall' || val === 'remember' || val === 'knowledge') return 'remember';
  if (val === 'understanding' || val === 'understand' || val === 'comprehension') return 'understand';
  if (val === 'application' || val === 'apply') return 'apply';
  if (val === 'analysis' || val === 'analyze' || val === 'analyse' || val === 'evaluate') return 'analyze';
  return val as 'remember' | 'understand' | 'apply' | 'analyze';
}

export function recomputeAndFilterQuestionCandidates(
  questions: BankQuestionCandidate[],
  allowedTopics: string[],
): {
  valid: BankQuestionCandidate[];
  rejectedReasons: string[];
} {
  const valid: BankQuestionCandidate[] = [];
  const rejectedReasons: string[] = [];

  for (const rawQ of questions) {
    const q: BankQuestionCandidate = {
      ...rawQ,
      type: String(rawQ.type || '').trim().toLowerCase() as BankQuestionCandidate['type'],
      bloom: normalizeBloomLevel(rawQ.bloom),
      options: Array.isArray(rawQ.options) ? rawQ.options.map((o) => String(o).trim()) : [],
      hints: Array.isArray(rawQ.hints) ? rawQ.hints.map((h) => String(h).trim()) : [],
      explanation: String(rawQ.explanation || '').trim(),
      stem: String(rawQ.stem || '').trim(),
      topic: String(rawQ.topic || '').trim(),
    };

    if (q.type === 'numeric' && q.numeric) {
      const recomputed = recomputeNumericFormulaFromStem(q.stem);
      if (recomputed !== null) {
        q.numeric = {
          ...q.numeric,
          value: recomputed,
        };
      }
    }

    const singleErr = validateQuestionGeneratorOutput(
      { questions: [q] },
      { allowedTopics },
    );
    if (singleErr) {
      rejectedReasons.push(singleErr);
      continue;
    }

    valid.push(shuffleQuestionOptions(q));
  }

  return { valid, rejectedReasons };
}

export function shuffleQuestionOptions<T extends { type: string; options: string[]; correct: number }>(
  question: T,
  randomIntFn: (maxExclusive: number) => number = (n) => crypto.randomInt(n),
): T {
  if ((question.type !== 'mcq' && question.type !== 'tf') || !Array.isArray(question.options) || question.options.length < 2) {
    return question;
  }

  const tagged = question.options.map((text, idx) => ({
    text,
    isCorrect: idx === question.correct,
  }));

  for (let i = tagged.length - 1; i > 0; i--) {
    const j = randomIntFn(i + 1);
    const tmp = tagged[i];
    tagged[i] = tagged[j];
    tagged[j] = tmp;
  }

  const nextCorrect = tagged.findIndex((t) => t.isCorrect);
  return {
    ...question,
    options: tagged.map((t) => t.text),
    correct: nextCorrect >= 0 ? nextCorrect : 0,
  };
}

export function validateQuestionScorerOutput(data: unknown): string | null {
  const record = data as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    return 'QUESTION_SCORER output must be an object';
  }
  const numKeys = [
    'clarity',
    'single_answer',
    'syllabus_fit',
    'difficulty_match',
    'language',
    'overall',
    'confidence',
  ] as const;
  for (const key of numKeys) {
    const val = record[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 1) {
      return `${key} must be a number between 0 and 1`;
    }
  }
  if (typeof record.weakness !== 'string' || !record.weakness.trim()) {
    return 'weakness must be a non-empty one-sentence string';
  }
  return null;
}

export function buildQuestionGeneratorPayload(params: {
  board: string;
  classLevel: number;
  subject: string;
  zoneName: string;
  levelNumber: number;
  difficulty: number;
  chapterTitle: string;
  topics: string[];
  questionCount?: number;
  previousStems?: string[];
}): string {
  const count = params.questionCount ?? 12;
  const previous = (params.previousStems || []).slice(-30);
  const parts = [
    `Board: ${params.board}`,
    `Class: ${params.classLevel}`,
    `Subject: ${params.subject}`,
    `Zone: ${params.zoneName}`,
    `Level: ${params.levelNumber}`,
    `Difficulty: ${params.difficulty}`,
    `Question count: ${count}`,
    `Chapter: ${params.chapterTitle}`,
    wrapData('allowed_topics', JSON.stringify(params.topics)),
  ];
  if (previous.length > 0) {
    parts.push(wrapData('previous_stems_to_avoid', JSON.stringify(previous)));
  }
  return parts.join('\n\n');
}

export function buildQuestionScorerInputWithoutKey(params: {
  stem: string;
  type: 'mcq' | 'tf' | 'numeric';
  options: string[];
  unit?: string;
  board: string;
  classLevel: number;
  subject: string;
  difficulty: number;
  topicText: string;
}): string {
  const questionWithoutKey = {
    type: params.type,
    stem: params.stem,
    options: params.type === 'numeric' ? [] : params.options,
    unit: params.unit,
    stated_difficulty: params.difficulty,
  };
  return [
    `Board: ${params.board} | Class: ${params.classLevel} | Subject: ${params.subject}`,
    wrapData('question_without_key', JSON.stringify(questionWithoutKey)),
    wrapData('syllabus_topic', params.topicText),
  ].join('\n\n');
}

export const QUESTION_GENERATOR_MODULE: PromptModule<BankQuestionValidationContext> = {
  id: 'QUESTION_GENERATOR',
  version: '1.0.0',
  temperature: 0.5,
  tier: 'strong',
  maxOutputTokens: 8192,
  schema: QUESTION_GENERATOR_SCHEMA,
  instruction: QUESTION_GENERATOR_INSTRUCTION,
  validate: validateQuestionGeneratorOutput,
};

export const QUESTION_SCORER_MODULE: PromptModule = {
  id: 'QUESTION_SCORER',
  version: '1.0.0',
  temperature: 0,
  tier: 'decisions',
  maxOutputTokens: 1024,
  schema: QUESTION_SCORER_SCHEMA,
  instruction: QUESTION_SCORER_INSTRUCTION,
  validate: validateQuestionScorerOutput,
};
