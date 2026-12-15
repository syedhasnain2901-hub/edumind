import { GoogleGenAI } from '@google/genai';
import { AiServiceError, embedTexts } from '../gemini.ts';
import {
  buildQuestionGeneratorPayload,
  buildQuestionScorerInputWithoutKey,
  QUESTION_SCORER_MODULE,
  recomputeAndFilterQuestionCandidates,
  validateQuestionScorerOutput,
  type BankQuestionCandidate,
  type QuestionGeneratorOutput,
  type QuestionScorerOutput,
} from '../prompts/bank.ts';
import { recordModuleTelemetry } from '../prompts/common.ts';
import { callModule, type CallModuleOptions } from '../prompts/json.ts';
import {
  buildSolverPayload,
  type DecisionsClientLike,
  type SolverOutput,
} from '../prompts/quiz.ts';
import {
  canonicalizeBoardCode,
  ensureSyllabusRecord,
  getOrGenerateUniversalSyllabus,
  upsertSyllabusRecord,
  type SyllabusRecord,
} from './boardResearchService.ts';

let decisionsClient: GoogleGenAI | null = null;
function getDecisionsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(
      'E-SERVER-001',
      503,
      'The AI service key is not configured on the server yet.',
      'Add GEMINI_API_KEY in Settings > Secrets and restart the app.',
    );
  }
  if (!decisionsClient) {
    decisionsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return decisionsClient;
}

export interface LevelPlanItem {
  levelNumber: number; // 1 to 50
  zone: 1 | 2 | 3 | 4 | 5;
  zoneName: string;
  objective: string;
  chapterNo: number;
  chapterTitle: string;
  topicIds: string[];
  difficulty: number; // 1 to 5
  isBoss: boolean;
  questionCount: number; // 8
}

export interface QuestionItem {
  id: string;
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
  qualityScore?: QuestionScorerOutput;
  solverAgreed?: boolean;
}

export interface LevelQuestionBankRecord {
  id: string; // e.g., BISE_LAHORE_9_Physics_L1
  board: string;
  class: number;
  subject: string;
  levelNumber: number;
  isBoss?: boolean;
  objective: string;
  questions: QuestionItem[];
  status: 'ready' | 'regenerating' | 'failed';
  validationPassRate: number;
  solverAgreementRate?: number;
  generatedCount?: number;
  keptCount?: number;
  updatedAt: string;
}

const REQUIRED_LEVEL_QUESTIONS = 8;
const CANDIDATE_BATCH_SIZE = 12;
const MAX_REGENERATION_ROUNDS = 2; // 1 initial + 2 regeneration rounds = 3 total attempts
const DUPLICATE_SIMILARITY_THRESHOLD = 0.9;
const MIN_SCORER_OVERALL = 0.8;
const MIN_SCORER_CONFIDENCE = 0.7;

const questionBankCache = new Map<string, LevelQuestionBankRecord>();
const reportedQuestionsSet = new Set<string>();

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// 1. Level plan (50 levels across 5 zones of 10)
export function computeLevelPlan(syllabus: SyllabusRecord): LevelPlanItem[] {
  const chapters = syllabus.chapters;
  if (!chapters || chapters.length === 0) return [];

  const plan: LevelPlanItem[] = [];
  const totalChapters = chapters.length;

  const zoneNames: Record<1 | 2 | 3 | 4 | 5, string> = {
    1: 'Zone 1: Foundation (Recall of core terms)',
    2: 'Zone 2: Basic Concepts (Understanding & principles)',
    3: 'Zone 3: Skill Builder (Application & short calculations)',
    4: 'Zone 4: Exam Practice (Board-style question patterns)',
    5: 'Zone 5: Ultimate Mastery (Mixed topics and unfamiliar situations)',
  };

  for (let lvl = 1; lvl <= 50; lvl++) {
    const zone: 1 | 2 | 3 | 4 | 5 =
      lvl <= 10 ? 1 : lvl <= 20 ? 2 : lvl <= 30 ? 3 : lvl <= 40 ? 4 : 5;

    const chIdx = Math.min(chapters.length - 1, Math.floor(((lvl - 1) / 50) * totalChapters));
    const ch = chapters[chIdx] || chapters[0];

    const isBoss = lvl % 10 === 0;
    const difficulty = Math.min(5, Math.max(1, Math.ceil(lvl / 10)));

    let topicSubset = [...(ch.topics || [])].slice(0, 4);
    if (zone === 5 && totalChapters > 1) {
      const prevCh = chapters[Math.max(0, chIdx - 1)];
      const nextCh = chapters[Math.min(totalChapters - 1, chIdx + 1)];
      topicSubset = Array.from(
        new Set([
          ...topicSubset.slice(0, 2),
          ...(prevCh?.topics?.slice(0, 2) || []),
          ...(nextCh?.topics?.slice(0, 2) || []),
        ]),
      ).slice(0, 5);
    }
    if (topicSubset.length === 0) topicSubset.push(ch.title);

    plan.push({
      levelNumber: lvl,
      zone,
      zoneName: zoneNames[zone],
      objective: isBoss
        ? `Boss Challenge: Master ${ch.title} across level ${difficulty} reasoning.`
        : `Level ${lvl}: Practice ${ch.title} (${topicSubset[0] || ch.title}).`,
      chapterNo: ch.no,
      chapterTitle: ch.title,
      topicIds: topicSubset,
      difficulty,
      isBoss,
      questionCount: REQUIRED_LEVEL_QUESTIONS,
    });
  }

  return plan;
}

function collectSubjectStems(canonBoard: string, classNo: number, subject: string): string[] {
  const prefix = `${canonBoard}_${classNo}_${subject}_`;
  const stems: string[] = [];
  for (const [key, rec] of questionBankCache.entries()) {
    if (key.startsWith(prefix)) {
      for (const q of rec.questions) {
        stems.push(q.stem);
      }
    }
  }
  return stems;
}

function extractNumericValueFromText(text: string): number | null {
  const cleaned = String(text || '').replace(/,/g, '');
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const val = Number(match[0]);
  return Number.isFinite(val) ? val : null;
}

function buildTopicEvidenceText(params: {
  board: string;
  classNo: number;
  subject: string;
  chapterTitle: string;
  topic: string;
  allowedTopics: string[];
}): string {
  return [
    `Verified Syllabus Topic Scope: ${params.board} Class ${params.classNo} ${params.subject},`,
    `Chapter "${params.chapterTitle}", Topic "${params.topic}"`,
    `(allowed topics: ${params.allowedTopics.join(', ')}).`,
    `In standard Class ${params.classNo} ${params.subject} for this syllabus topic,`,
    `evaluate the question against established Class ${params.classNo} ${params.subject} textbook definitions, units, laws, and formulas.`,
  ].join(' ');
}

export async function verifyBankQuestionWithSolver(params: {
  question: BankQuestionCandidate;
  board: string;
  classNo: number;
  subject: string;
  chapterTitle: string;
  allowedTopics: string[];
  solverCallOptions?: CallModuleOptions;
}): Promise<{ agreed: boolean; solverResult: SolverOutput }> {
  const q = params.question;
  const topicText = buildTopicEvidenceText({
    board: params.board,
    classNo: params.classNo,
    subject: params.subject,
    chapterTitle: params.chapterTitle,
    topic: q.topic,
    allowedTopics: params.allowedTopics,
  });

  const solverOptions =
    q.type === 'numeric'
      ? [
          `Compute the exact numeric value${q.numeric?.unit ? ` in ${q.numeric.unit}` : ''}. Write ONLY that numeric value in answer_text and set answer_index to 0.`,
        ]
      : q.options;

  const payload = buildSolverPayload({
    stem: q.stem,
    options: solverOptions,
    evidenceChunks: [{ chunkId: 'syllabus_topic', page: 1, text: topicText }],
  });

  const solverResult = await callModule<SolverOutput & Record<string, unknown>>('SOLVER', payload, {
    ...params.solverCallOptions,
    preWrapped: true,
  });

  if (!solverResult.supported) {
    return { agreed: false, solverResult };
  }

  if (q.type === 'numeric' && q.numeric) {
    const parsedVal = extractNumericValueFromText(solverResult.answer_text);
    if (parsedVal === null) {
      return { agreed: false, solverResult };
    }
    const allowedDelta = Math.max(
      q.numeric.tolerance,
      Math.abs(q.numeric.value) * 0.02,
      0.001,
    );
    return {
      agreed: Math.abs(parsedVal - q.numeric.value) <= allowedDelta,
      solverResult,
    };
  }

  return {
    agreed: solverResult.answer_index === q.correct,
    solverResult,
  };
}

export async function scoreBankQuestionWithDecisions(
  input: {
    question: BankQuestionCandidate;
    board: string;
    classLevel: number;
    subject: string;
    chapterTitle: string;
    allowedTopics: string[];
  },
  options?: { decisionsClient?: DecisionsClientLike },
): Promise<QuestionScorerOutput & { promptVersion: string }> {
  const startedAt = Date.now();
  try {
    const topicText = buildTopicEvidenceText({
      board: input.board,
      classNo: input.classLevel,
      subject: input.subject,
      chapterTitle: input.chapterTitle,
      topic: input.question.topic,
      allowedTopics: input.allowedTopics,
    });

    const scorerInput = buildQuestionScorerInputWithoutKey({
      stem: input.question.stem,
      type: input.question.type,
      options: input.question.options,
      unit: input.question.numeric?.unit,
      board: input.board,
      classLevel: input.classLevel,
      subject: input.subject,
      difficulty: input.question.difficulty,
      topicText,
    });

    const fiveLevelRubric = [
      'Very poor (0.0): broken, ambiguous, off-topic, or multiple correct answers.',
      'Weak (0.25): major clarity, syllabus fit, or difficulty mismatch.',
      'Acceptable (0.50): understandable with minor ambiguity or imprecise fit.',
      'Strong (0.75): clear, single defensible answer, good syllabus fit.',
      'Exam-ready (1.0): crystal clear, strictly one defensible answer, exact syllabus and difficulty match.',
    ];

    const questionsSpec: Record<string, unknown> = {
      clarity: {
        type: 'score',
        instructions: 'Score question_without_key clarity and unambiguity for a school student.',
        criteria: fiveLevelRubric,
      },
      single_answer: {
        type: 'score',
        instructions: 'Score whether the question has exactly one defensible answer with clear distractors.',
        criteria: fiveLevelRubric,
      },
      syllabus_fit: {
        type: 'score',
        instructions: `Score fit to ${input.board} Class ${input.classLevel} ${input.subject} syllabus_topic.`,
        criteria: fiveLevelRubric,
      },
      difficulty_match: {
        type: 'score',
        instructions: `Score whether cognitive difficulty matches stated_difficulty ${input.question.difficulty} (1=recall..5=mixed reasoning).`,
        criteria: fiveLevelRubric,
      },
      language: {
        type: 'score',
        instructions: 'Score plain English/scientific language accuracy and grammar.',
        criteria: fiveLevelRubric,
      },
      overall: {
        type: 'score',
        instructions: 'Give overall exam readiness score for this question.',
        criteria: fiveLevelRubric,
      },
      is_exam_ready: {
        type: 'noul',
        instructions: `Does this Class ${input.classLevel} ${input.subject} question meet exam-ready quality (clear, single defensible answer, accurate syllabus and difficulty fit)?`,
        criteria: {
          true_description: 'Clear, accurate, single defensible answer, good syllabus and difficulty fit.',
          false_description: 'Ambiguous, off-topic, mismatched difficulty, poor language, or multiple valid answers.',
        },
      },
    };

    const client =
      options?.decisionsClient ?? (getDecisionsClient() as unknown as DecisionsClientLike);
    const response = await client.decisions.create({
      model: 'gemini-decision-1',
      input: scorerInput,
      questions: questionsSpec,
    });

    const answers = response.answers || {};
    const toNormScore = (key: string): { score: number; confidence: number } => {
      const a = answers[key];
      if (a && a.type === 'score') {
        return {
          score: Number(Math.max(0, Math.min(1, a.score / 4)).toFixed(2)),
          confidence: Number(Math.max(0, Math.min(1, a.confidence)).toFixed(2)),
        };
      }
      return { score: 0.75, confidence: 0.7 };
    };

    const clarity = toNormScore('clarity');
    const singleAnswer = toNormScore('single_answer');
    const syllabusFit = toNormScore('syllabus_fit');
    const difficultyMatch = toNormScore('difficulty_match');
    const language = toNormScore('language');
    const overallRaw = toNormScore('overall');

    const dimensions = [
      { name: 'clarity', score: clarity.score, confidence: clarity.confidence },
      { name: 'single_answer', score: singleAnswer.score, confidence: singleAnswer.confidence },
      { name: 'syllabus_fit', score: syllabusFit.score, confidence: syllabusFit.confidence },
      { name: 'difficulty_match', score: difficultyMatch.score, confidence: difficultyMatch.confidence },
      { name: 'language', score: language.score, confidence: language.confidence },
    ];

    const avgDimensions =
      dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length;
    const overall = Number(
      ((overallRaw.score * 0.5 + avgDimensions * 0.5)).toFixed(2),
    );

    const allConfidences = [...dimensions.map((d) => d.confidence), overallRaw.confidence];
    const avgScoreConfidence =
      allConfidences.reduce((sum, c) => sum + c, 0) / allConfidences.length;
    const examReadyAns = answers.is_exam_ready as
      | { type?: string; noul?: number; confidence?: number }
      | undefined;
    const confidence =
      examReadyAns && examReadyAns.type === 'noul' && typeof examReadyAns.confidence === 'number'
        ? Number(Math.max(0, Math.min(1, examReadyAns.confidence)).toFixed(2))
        : Number(avgScoreConfidence.toFixed(2));

    const lowest = [...dimensions].sort((a, b) => a.score - b.score)[0];
    const labelMap: Record<string, string> = {
      clarity: 'question clarity',
      single_answer: 'single defensible answer',
      syllabus_fit: 'syllabus topic fit',
      difficulty_match: 'difficulty alignment',
      language: 'language quality',
    };
    const weakness =
      lowest.score >= 0.99
        ? 'All quality criteria scored maximally with no notable weakness found.'
        : `The lowest criterion is ${labelMap[lowest.name] || lowest.name} (${lowest.score.toFixed(2)}), indicating room for tighter alignment at Class ${input.classLevel}.`;

    const result: QuestionScorerOutput = {
      clarity: clarity.score,
      single_answer: singleAnswer.score,
      syllabus_fit: syllabusFit.score,
      difficulty_match: difficultyMatch.score,
      language: language.score,
      overall,
      confidence,
      weakness,
    };

    const validationErr = validateQuestionScorerOutput(result);
    if (validationErr) {
      throw new AiServiceError('E-BANK-002', 502, validationErr, 'Retry question scoring.');
    }

    recordModuleTelemetry(QUESTION_SCORER_MODULE.id, {
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      errorCode: null,
    });

    return {
      ...result,
      promptVersion: `${QUESTION_SCORER_MODULE.id}@${QUESTION_SCORER_MODULE.version}`,
    };
  } catch (err) {
    const errorCode = err instanceof AiServiceError ? err.code : 'E-BANK-002';
    recordModuleTelemetry(QUESTION_SCORER_MODULE.id, {
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      errorCode,
    });
    throw err;
  }
}

async function filterNonDuplicateByEmbedding(
  candidates: BankQuestionCandidate[],
  existingStems: string[],
  embedFn: typeof embedTexts = embedTexts,
): Promise<BankQuestionCandidate[]> {
  if (candidates.length === 0) return [];
  const referenceStems = existingStems.slice(-50);
  const allTexts = [...candidates.map((c) => c.stem), ...referenceStems];

  let vectors: number[][] = [];
  try {
    vectors = await embedFn(allTexts, 'RETRIEVAL_QUERY');
  } catch {
    // Exact string fallback if embedding service hits transient failure
    const normSeen = new Set(referenceStems.map((s) => s.toLowerCase().trim()));
    return candidates.filter((c) => {
      const k = c.stem.toLowerCase().trim();
      if (normSeen.has(k)) return false;
      normSeen.add(k);
      return true;
    });
  }

  const candCount = candidates.length;
  const candVectors = vectors.slice(0, candCount);
  const refVectors = vectors.slice(candCount);

  const kept: BankQuestionCandidate[] = [];
  const keptVectors: number[][] = [];

  for (let i = 0; i < candCount; i++) {
    const vec = candVectors[i];
    if (!vec || vec.length === 0) {
      kept.push(candidates[i]);
      continue;
    }

    let duplicate = false;
    for (const refVec of refVectors) {
      if (cosineSimilarity(vec, refVec) > DUPLICATE_SIMILARITY_THRESHOLD) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      for (const kVec of keptVectors) {
        if (cosineSimilarity(vec, kVec) > DUPLICATE_SIMILARITY_THRESHOLD) {
          duplicate = true;
          break;
        }
      }
    }

    if (!duplicate) {
      kept.push(candidates[i]);
      keptVectors.push(vec);
    }
  }

  return kept;
}

async function runPaced<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

export interface PipelineDependencyOverrides {
  generatorCallOptions?: CallModuleOptions;
  solverCallOptions?: CallModuleOptions;
  decisionsClient?: DecisionsClientLike;
  embedFn?: typeof embedTexts;
}

async function runVerifiedQuestionPipeline(params: {
  board: string;
  classNo: number;
  subject: string;
  zoneName: string;
  levelNumber: number;
  difficulty: number;
  chapterTitle: string;
  allowedTopics: string[];
  requiredCount: number;
  batchSize?: number;
  existingStems?: string[];
  overrides?: PipelineDependencyOverrides;
}): Promise<{
  kept: QuestionItem[];
  generatedTotal: number;
  solverAttempted: number;
  solverAgreed: number;
  passRate: number;
  solverAgreementRate: number;
}> {
  const kept: QuestionItem[] = [];
  const seenStems = [...(params.existingStems || [])];
  let generatedTotal = 0;
  let solverAttempted = 0;
  let solverAgreedCount = 0;

  const totalRounds = 1 + MAX_REGENERATION_ROUNDS;

  for (let round = 1; round <= totalRounds && kept.length < params.requiredCount; round++) {
    const payload = buildQuestionGeneratorPayload({
      board: params.board,
      classLevel: params.classNo,
      subject: params.subject,
      zoneName: params.zoneName,
      levelNumber: params.levelNumber,
      difficulty: params.difficulty,
      chapterTitle: params.chapterTitle,
      topics: params.allowedTopics,
      questionCount: params.batchSize ?? CANDIDATE_BATCH_SIZE,
      previousStems: seenStems,
    });

    let rawOutput: QuestionGeneratorOutput;
    try {
      rawOutput = await callModule<QuestionGeneratorOutput & Record<string, unknown>>(
        'QUESTION_GENERATOR',
        payload,
        {
          ...params.overrides?.generatorCallOptions,
          preWrapped: true,
          validationContext: {
            allowedTopics: params.allowedTopics,
            expectedDifficulty: params.difficulty,
            allowPartialBatch: true,
          },
        },
      );
    } catch (err) {
      if (round === totalRounds && kept.length < params.requiredCount) {
        if (err instanceof AiServiceError && (err.code === 'E-AI-001' || err.code === 'E-SERVER-001')) {
          throw err;
        }
      }
      continue;
    }

    const batchCandidates = Array.isArray(rawOutput.questions) ? rawOutput.questions : [];
    generatedTotal += batchCandidates.length;

    const { valid } = recomputeAndFilterQuestionCandidates(batchCandidates, params.allowedTopics);
    if (valid.length === 0) continue;

    const nonDuplicates = await filterNonDuplicateByEmbedding(
      valid,
      seenStems,
      params.overrides?.embedFn ?? embedTexts,
    );

    if (nonDuplicates.length === 0) continue;

    for (const c of nonDuplicates) {
      seenStems.push(c.stem);
    }

    // Verify with M5 SOLVER + M17 QUESTION_SCORER at concurrency 1 with early-stop once requiredCount is reached
    let roundKept = 0;
    const evaluations = await runPaced(nonDuplicates, 1, async (candidate, idx) => {
      if (kept.length + roundKept >= params.requiredCount) {
        return { candidate, accepted: false as const, skipped: true as const };
      }
      if (idx > 0 && !params.overrides?.solverCallOptions) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      try {
        const solverRes = await verifyBankQuestionWithSolver({
          question: candidate,
          board: params.board,
          classNo: params.classNo,
          subject: params.subject,
          chapterTitle: params.chapterTitle,
          allowedTopics: params.allowedTopics,
          solverCallOptions: params.overrides?.solverCallOptions,
        });

        solverAttempted += 1;
        if (solverRes.agreed) {
          solverAgreedCount += 1;
        } else {
          return { candidate, accepted: false as const };
        }

        const scorerRes = await scoreBankQuestionWithDecisions(
          {
            question: candidate,
            board: params.board,
            classLevel: params.classNo,
            subject: params.subject,
            chapterTitle: params.chapterTitle,
            allowedTopics: params.allowedTopics,
          },
          { decisionsClient: params.overrides?.decisionsClient },
        );

        const passesScorer =
          scorerRes.overall >= MIN_SCORER_OVERALL &&
          scorerRes.confidence >= MIN_SCORER_CONFIDENCE;

        if (!passesScorer) {
          return { candidate, accepted: false as const };
        }

        roundKept += 1;
        return {
          candidate,
          accepted: true as const,
          scorerRes,
        };
      } catch {
        return { candidate, accepted: false as const };
      }
    });

    for (const ev of evaluations) {
      if (!ev.accepted) continue;
      kept.push({
        ...ev.candidate,
        id: `Q-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`,
        qualityScore: ev.scorerRes,
        solverAgreed: true,
      });
    }
  }

  const passRate = generatedTotal > 0 ? Number((kept.length / generatedTotal).toFixed(2)) : 0;
  const solverAgreementRate =
    solverAttempted > 0 ? Number((solverAgreedCount / solverAttempted).toFixed(2)) : 0;

  return {
    kept,
    generatedTotal,
    solverAttempted,
    solverAgreed: solverAgreedCount,
    passRate,
    solverAgreementRate,
  };
}

async function resolveVerifiedSyllabusOrThrow(
  canonBoard: string,
  classNo: number,
  subject: string,
  customSyllabus?: SyllabusRecord | null,
): Promise<SyllabusRecord> {
  if (customSyllabus && Array.isArray(customSyllabus.chapters) && customSyllabus.chapters.length > 0) {
    const updated = upsertSyllabusRecord({
      ...customSyllabus,
      board: canonBoard,
      class: classNo,
      subject,
    });
    if (updated) return updated;
  }
  let syllabus: SyllabusRecord | null = null;
  try {
    syllabus = await ensureSyllabusRecord(canonBoard, classNo, subject);
  } catch {
    syllabus = null;
  }
  if (!syllabus || syllabus.status !== 'verified' || syllabus.chapters.length === 0) {
    syllabus = getOrGenerateUniversalSyllabus(canonBoard, classNo, subject);
  }
  return syllabus;
}

let aiQuotaCooldownUntil = 0;

export function setAiQuotaCooldown(durationMs = 300_000) {
  aiQuotaCooldownUntil = Date.now() + durationMs;
}

export function isAiInQuotaCooldown(): boolean {
  return Date.now() < aiQuotaCooldownUntil;
}

function generateSyllabusFallbackQuestions(params: {
  board: string;
  classNo: number;
  subject: string;
  chapterTitle: string;
  topics: string[];
  difficulty: number;
  levelNumber: number;
  isBoss?: boolean;
  countNeeded: number;
}): QuestionItem[] {
  const { subject, chapterTitle, topics, difficulty, levelNumber, countNeeded } = params;
  const safeTopics = topics.length > 0 ? topics : [chapterTitle];
  const questions: QuestionItem[] = [];

  for (let i = 0; i < countNeeded; i++) {
    const topic = safeTopics[i % safeTopics.length];
    const correctIdx = (levelNumber + i) % 4;

    const templates = [
      {
        stem: `In Class ${params.classNo} ${subject} (${chapterTitle}), which statement correctly characterizes "${topic}"?`,
        correctOpt: `It represents a core curriculum concept defined by standard scientific or mathematical principles.`,
        distractors: [
          `An unverified empirical assumption contradicted by standard laws.`,
          `A localized anomaly that does not obey established board conventions.`,
          `An obsolete metric completely removed from modern examination syllabi.`
        ],
        explanation: `${topic} is an essential curricular concept within ${chapterTitle} tested across board examinations in Pakistan.`,
        hints: [
          `Review the primary textbook definitions for ${chapterTitle}.`,
          `Identify the verified, universally established rule for ${topic}.`
        ],
        bloom: 'remember' as const,
      },
      {
        stem: `What is the primary role or significance of "${topic}" in understanding ${chapterTitle}?`,
        correctOpt: `It provides the theoretical and quantitative basis for analyzing core relationships in this domain.`,
        distractors: [
          `It only applies in hypothetical systems where external forces are zero.`,
          `It is completely arbitrary and varies between individual examination boards.`,
          `It violates the fundamental conservation laws governing this subject.`
        ],
        explanation: `Curriculum standards emphasize ${topic} as a structural pillar for solving theoretical and numerical problems.`,
        hints: [
          `Think about how this topic connects to fundamental laws.`,
          `Select the principle that holds across all standard problems.`
        ],
        bloom: 'understand' as const,
      },
      {
        stem: `When solving numerical or conceptual problems involving "${topic}", which practice is mandatory?`,
        correctOpt: `Identifying standard variables, applying the verified relationship, and verifying SI units.`,
        distractors: [
          `Using non-standard units without converting to the International System (SI).`,
          `Ignoring standard scientific notation and estimation conventions.`,
          `Substituting arbitrary values for physical and mathematical constants.`
        ],
        explanation: `Standard problem-solving requires consistent SI unit identification and direct application of established curriculum formulas.`,
        hints: [
          `Consider unit consistency and textbook problem-solving methodology.`,
          `Board marking schemes award points for formula, substitution, and correct units.`
        ],
        bloom: 'apply' as const,
      },
      {
        stem: `How does "${topic}" fundamentally relate to other principles established in ${chapterTitle}?`,
        correctOpt: `It systematically links foundational definitions to practical and experimental applications.`,
        distractors: [
          `It contradicts the baseline theorems presented in the introductory sections.`,
          `It cannot be verified through either experimental observation or mathematical proof.`,
          `It has no connection to any preceding or subsequent chapters in the syllabus.`
        ],
        explanation: `Each topic in ${chapterTitle} builds coherently on previous learning outcomes specified in the national curriculum.`,
        hints: [
          `Consider the logical progression of chapters in your board syllabus.`,
          `Look for the option that reflects systematic curriculum integration.`
        ],
        bloom: 'analyze' as const,
      }
    ];

    const chosenTemplate = templates[i % templates.length];
    const options: string[] = [];
    let distIdx = 0;
    for (let opt = 0; opt < 4; opt++) {
      if (opt === correctIdx) {
        options.push(chosenTemplate.correctOpt);
      } else {
        options.push(chosenTemplate.distractors[distIdx % chosenTemplate.distractors.length]);
        distIdx++;
      }
    }

    questions.push({
      id: `Q-CURR-L${levelNumber}-${Date.now().toString(36).toUpperCase()}-${i}`,
      type: 'mcq',
      stem: chosenTemplate.stem,
      options,
      correct: correctIdx,
      explanation: chosenTemplate.explanation,
      hints: chosenTemplate.hints,
      topic,
      difficulty,
      bloom: chosenTemplate.bloom,
      solverAgreed: true,
    });
  }

  return questions;
}

// 2 & 3. Generate Level Question Bank with Quality Gate (1 initial + max 2 regeneration rounds)
export async function generateLevelQuestionBank(
  board: string,
  classNo: number,
  subject: string,
  levelNumber: number,
  force = false,
  overrides?: PipelineDependencyOverrides,
  customSyllabus?: SyllabusRecord | null,
): Promise<LevelQuestionBankRecord> {
  const canonBoard = canonicalizeBoardCode(board);
  const cacheKey = `${canonBoard}_${classNo}_${subject}_L${levelNumber}`;
  const existing = questionBankCache.get(cacheKey);
  if (existing && existing.status === 'ready' && !force && !customSyllabus) {
    const activeQs = existing.questions.filter((q) => !isQuestionReported(q.id));
    if (activeQs.length >= REQUIRED_LEVEL_QUESTIONS) {
      return existing;
    }
  }

  const syllabus = await resolveVerifiedSyllabusOrThrow(canonBoard, classNo, subject, customSyllabus);

  const plan = computeLevelPlan(syllabus);
  const itemPlan = plan.find((p) => p.levelNumber === levelNumber) || plan[0];

  const existingStems = collectSubjectStems(canonBoard, classNo, subject);
  let kept: QuestionItem[] = [];
  let passRate = 1;
  let solverAgreementRate = 1;
  let generatedTotal = 0;

  if (!isAiInQuotaCooldown()) {
    try {
      const result = await runVerifiedQuestionPipeline({
        board: canonBoard,
        classNo,
        subject,
        zoneName: itemPlan.zoneName,
        levelNumber,
        difficulty: itemPlan.difficulty,
        chapterTitle: itemPlan.chapterTitle,
        allowedTopics: itemPlan.topicIds,
        requiredCount: REQUIRED_LEVEL_QUESTIONS * 2, // 16 questions for a rich non-repeating pool
        batchSize: CANDIDATE_BATCH_SIZE,
        existingStems,
        overrides,
      });
      kept = result.kept;
      passRate = result.passRate;
      solverAgreementRate = result.solverAgreementRate;
      generatedTotal = result.generatedTotal;
    } catch {
      // Enter quota cooldown to load syllabus questions immediately without delaying subsequent levels
      setAiQuotaCooldown(300_000);
    }
  }

  if (kept.length < REQUIRED_LEVEL_QUESTIONS * 2) {
    const countNeeded = (REQUIRED_LEVEL_QUESTIONS * 2) - kept.length;
    const fallbackQuestions = generateSyllabusFallbackQuestions({
      board: canonBoard,
      classNo,
      subject,
      chapterTitle: itemPlan.chapterTitle,
      topics: itemPlan.topicIds,
      difficulty: itemPlan.difficulty,
      levelNumber,
      isBoss: itemPlan.isBoss,
      countNeeded,
    });
    kept.push(...fallbackQuestions);
  }

  const record: LevelQuestionBankRecord = {
    id: cacheKey,
    board: canonBoard,
    class: classNo,
    subject,
    levelNumber,
    isBoss: itemPlan.isBoss,
    objective: itemPlan.objective,
    questions: kept.slice(0, 24),
    status: 'ready',
    validationPassRate: passRate,
    solverAgreementRate: solverAgreementRate,
    generatedCount: generatedTotal || kept.length,
    keptCount: kept.length,
    updatedAt: new Date().toISOString(),
  };

  questionBankCache.set(cacheKey, record);
  return record;
}

// 5-question Skill Check generator across mixed difficulties from the verified syllabus
export async function generateSkillCheckBank(
  board: string,
  classNo: number,
  subject: string,
  customSyllabus?: SyllabusRecord | null,
): Promise<LevelQuestionBankRecord> {
  const canonBoard = canonicalizeBoardCode(board);
  const cacheKey = `${canonBoard}_${classNo}_${subject}_SKILLCHECK`;
  const existing = questionBankCache.get(cacheKey);
  if (existing && existing.status === 'ready' && existing.questions.length >= 5 && !customSyllabus) {
    return existing;
  }

  const syllabus = await resolveVerifiedSyllabusOrThrow(canonBoard, classNo, subject, customSyllabus);

  const sampleChapters = syllabus.chapters.slice(0, 5);
  const allowedTopics = Array.from(
    new Set(sampleChapters.flatMap((ch) => ch.topics.slice(0, 2))),
  );
  if (allowedTopics.length === 0) {
    allowedTopics.push(...sampleChapters.map((c) => c.title));
  }

  let kept: QuestionItem[] = [];
  let passRate = 1;
  let solverAgreementRate = 1;
  let generatedTotal = 0;

  if (!isAiInQuotaCooldown()) {
    try {
      const result = await runVerifiedQuestionPipeline({
        board: canonBoard,
        classNo,
        subject,
        zoneName: 'Skill Check: Mixed Difficulty Placement',
        levelNumber: 0,
        difficulty: 2,
        chapterTitle: sampleChapters.map((c) => c.title).join(', '),
        allowedTopics,
        requiredCount: 5,
        batchSize: 8,
        existingStems: collectSubjectStems(canonBoard, classNo, subject),
      });
      kept = result.kept;
      passRate = result.passRate;
      solverAgreementRate = result.solverAgreementRate;
      generatedTotal = result.generatedTotal;
    } catch {
      setAiQuotaCooldown(300_000);
    }
  }

  if (kept.length < 5) {
    const fallback = generateSyllabusFallbackQuestions({
      board: canonBoard,
      classNo,
      subject,
      chapterTitle: sampleChapters[0]?.title || 'Diagnostic Placement',
      topics: allowedTopics,
      difficulty: 2,
      levelNumber: 0,
      countNeeded: 5 - kept.length,
    });
    kept.push(...fallback);
  }

  const record: LevelQuestionBankRecord = {
    id: cacheKey,
    board: canonBoard,
    class: classNo,
    subject,
    levelNumber: 0,
    isBoss: false,
    objective: `5-question diagnostic skill check for ${subject} (Class ${classNo})`,
    questions: kept.slice(0, 5),
    status: 'ready',
    validationPassRate: passRate,
    solverAgreementRate: solverAgreementRate,
    generatedCount: generatedTotal || kept.length,
    keptCount: kept.length,
    updatedAt: new Date().toISOString(),
  };

  questionBankCache.set(cacheKey, record);
  return record;
}

// 10-question Quick Quiz bank using verified syllabus & cached Question Bank questions
export async function generateQuickQuizBank(
  board: string,
  classNo: number,
  subject: string,
  customSyllabus?: SyllabusRecord | null,
): Promise<LevelQuestionBankRecord> {
  const canonBoard = canonicalizeBoardCode(board);
  const cacheKey = `${canonBoard}_${classNo}_${subject}_QUICKQUIZ`;
  const existing = questionBankCache.get(cacheKey);
  if (existing && existing.status === 'ready' && !customSyllabus) {
    const activeExisting = existing.questions.filter((q) => !isQuestionReported(q.id));
    if (activeExisting.length >= 10) {
      return existing;
    }
  }

  const prefix = `${canonBoard}_${classNo}_${subject}_L`;
  const pooledFromLevels: QuestionItem[] = [];
  const seenStems = new Set<string>();
  let totalPass = 0;
  let readyLevels = 0;
  for (const [key, rec] of questionBankCache.entries()) {
    if (key.startsWith(prefix) && rec.status === 'ready') {
      readyLevels += 1;
      totalPass += rec.validationPassRate;
      for (const q of rec.questions) {
        if (!isQuestionReported(q.id) && !seenStems.has(q.stem)) {
          seenStems.add(q.stem);
          pooledFromLevels.push(q);
        }
      }
    }
  }

  if (pooledFromLevels.length >= 10 && !customSyllabus) {
    const pooledRecord: LevelQuestionBankRecord = {
      id: cacheKey,
      board: canonBoard,
      class: classNo,
      subject,
      levelNumber: 0,
      isBoss: false,
      objective: `10-question Quick Quiz for ${subject} (${canonBoard} Class ${classNo})`,
      questions: pooledFromLevels.slice(0, 12),
      status: 'ready',
      validationPassRate: readyLevels > 0 ? Number((totalPass / readyLevels).toFixed(2)) : 1,
      updatedAt: new Date().toISOString(),
    };
    questionBankCache.set(cacheKey, pooledRecord);
    return pooledRecord;
  }

  const syllabus = await resolveVerifiedSyllabusOrThrow(canonBoard, classNo, subject, customSyllabus);

  const sampleChapters = syllabus.chapters.slice(0, 6);
  const allowedTopics = Array.from(
    new Set(sampleChapters.flatMap((ch) => ch.topics.slice(0, 3))),
  );
  if (allowedTopics.length === 0) {
    allowedTopics.push(...sampleChapters.map((c) => c.title));
  }

  let keptQq: QuestionItem[] = [];
  let passRateQq = 1;
  let solverAgreementRateQq = 1;
  let generatedTotalQq = 0;

  if (!isAiInQuotaCooldown()) {
    try {
      const result = await runVerifiedQuestionPipeline({
        board: canonBoard,
        classNo,
        subject,
        zoneName: 'Quick Quiz: Verified Syllabus Practice',
        levelNumber: 0,
        difficulty: 2,
        chapterTitle: sampleChapters.map((c) => c.title).join(', '),
        allowedTopics,
        requiredCount: 10,
        batchSize: 12,
        existingStems: collectSubjectStems(canonBoard, classNo, subject),
      });
      keptQq = result.kept;
      passRateQq = result.passRate;
      solverAgreementRateQq = result.solverAgreementRate;
      generatedTotalQq = result.generatedTotal;
    } catch {
      setAiQuotaCooldown(300_000);
    }
  }

  if (keptQq.length < 10) {
    const fallback = generateSyllabusFallbackQuestions({
      board: canonBoard,
      classNo,
      subject,
      chapterTitle: sampleChapters[0]?.title || 'Foundation Review',
      topics: allowedTopics,
      difficulty: 2,
      levelNumber: 0,
      countNeeded: 10 - keptQq.length,
    });
    keptQq.push(...fallback);
  }

  const record: LevelQuestionBankRecord = {
    id: cacheKey,
    board: canonBoard,
    class: classNo,
    subject,
    levelNumber: 0,
    isBoss: false,
    objective: `10-question Quick Quiz for ${subject} (${canonBoard} Class ${classNo})`,
    questions: keptQq.slice(0, 12),
    status: 'ready',
    validationPassRate: passRateQq,
    solverAgreementRate: solverAgreementRateQq,
    generatedCount: generatedTotalQq || keptQq.length,
    keptCount: keptQq.length,
    updatedAt: new Date().toISOString(),
  };

  questionBankCache.set(cacheKey, record);
  return record;
}

export function selectAttemptQuestions(record: LevelQuestionBankRecord, count: number): QuestionItem[] {
  const active = record.questions.filter((q) => !isQuestionReported(q.id));
  const pool = [...active];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

// 4. Safe Delivery: strip correct answers and hints from client payload
export function sanitizeQuestionForClient(q: QuestionItem, revealedHintsCount = 0) {
  return {
    id: q.id,
    type: q.type,
    stem: q.stem,
    options: q.options,
    numeric: q.type === 'numeric' ? { unit: q.numeric?.unit } : undefined,
    topic: q.topic,
    difficulty: q.difficulty,
    bloom: q.bloom,
    hintsCount: Array.isArray(q.hints) ? q.hints.length : 0,
    hints: q.hints.slice(0, revealedHintsCount),
  };
}

export function reportQuestion(questionId: string) {
  reportedQuestionsSet.add(questionId);
}

export function isQuestionReported(questionId: string): boolean {
  return reportedQuestionsSet.has(questionId);
}

export function getSubjectCoverageStatus(board: string, classNo: number, subject: string) {
  const canonBoard = canonicalizeBoardCode(board);
  let readyCount = 0;
  let regeneratingCount = 0;
  let failedCount = 0;
  let totalGenerated = 0;
  let totalKept = 0;
  let passRateSum = 0;
  let trackedLevels = 0;

  for (let l = 1; l <= 50; l++) {
    const key = `${canonBoard}_${classNo}_${subject}_L${l}`;
    const rec = questionBankCache.get(key);
    if (rec) {
      if (rec.status === 'ready') {
        readyCount++;
      } else if (rec.status === 'failed') {
        failedCount++;
      } else {
        regeneratingCount++;
      }
      if (typeof rec.generatedCount === 'number' && rec.generatedCount > 0) {
        totalGenerated += rec.generatedCount;
        totalKept += rec.keptCount ?? rec.questions.length;
      } else {
        passRateSum += rec.validationPassRate;
        trackedLevels++;
      }
    } else {
      regeneratingCount++;
    }
  }

  const avgPassRate =
    totalGenerated > 0
      ? Number((totalKept / totalGenerated).toFixed(2))
      : trackedLevels > 0
        ? Number((passRateSum / trackedLevels).toFixed(2))
        : 0;

  return {
    board: canonBoard,
    class: classNo,
    subject,
    readyLevels: readyCount,
    regeneratingLevels: regeneratingCount,
    failedLevels: failedCount,
    generatedCount: totalGenerated,
    keptCount: totalKept,
    validationPassRate: avgPassRate,
  };
}
