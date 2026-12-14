import { AiServiceError, embedTexts } from '../gemini.ts';
import { callModule } from '../prompts/json.ts';
import {
  buildQuizGeneratorPayload,
  gradeShortAnswer,
  QUIZ_GENERATOR_MODULE,
  shuffleMcqOptions,
  verifyQuestionWithSolver,
  type GeneratedQuizQuestion,
  type QuizGeneratorOutput,
} from '../prompts/quiz.ts';

export interface QuizChunkInput {
  chunkId: string;
  page: number;
  heading: string;
  text: string;
}

export interface QuizQuestion {
  type: 'mcq' | 'short';
  stem: string;
  options: string[];
  correct: number;
  model_answer: string;
  key_points: string[];
  explanation: string;
  topic: string;
  difficulty: number;
  evidence: string[];
  page: number;
}

export interface QuizGenerationResult {
  questions: QuizQuestion[];
  totalGenerated: number;
  verifiedCount: number;
  passRate: number;
}

function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecB.length === 0 || vecA.length !== vecB.length) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

export async function generateQuizFromChunks(params: {
  chunks: QuizChunkInput[];
  materialTitle: string;
  count: number;
  difficulty: 'easy' | 'medium' | 'hard';
  questionType: 'mcq' | 'short' | 'mixed';
}): Promise<QuizGenerationResult> {
  const { chunks, materialTitle, count, difficulty, questionType } = params;

  if (chunks.length < Math.min(3, count)) {
    throw new AiServiceError(
      'E-QUIZ-001',
      400,
      `Not enough content for this many questions (${count} requested, ${chunks.length} chunks available).`,
      'Try choosing a smaller question count (e.g. 5 or 10) or upload a larger study material.',
    );
  }

  // Stratify chunks across sections
  const stratifiedChunks: QuizChunkInput[] = [];
  const step = Math.max(1, Math.floor(chunks.length / Math.min(chunks.length, count * 2)));
  for (let i = 0; i < chunks.length; i += step) {
    stratifiedChunks.push(chunks[i]);
  }
  if (stratifiedChunks.length === 0) {
    stratifiedChunks.push(...chunks);
  }

  const chunkMap = new Map(chunks.map((c) => [c.chunkId, c]));
  const validChunkIds = Array.from(chunkMap.keys());
  const diffNum = difficulty === 'easy' ? 1 : difficulty === 'medium' ? 2 : 3;

  let rawResult: QuizGeneratorOutput & { promptVersion: string };
  try {
    rawResult = await callModule<QuizGeneratorOutput & Record<string, unknown>>(
      QUIZ_GENERATOR_MODULE.id,
      buildQuizGeneratorPayload({
        chunks: stratifiedChunks,
        count,
        difficulty,
        type: questionType,
      }),
      {
        preWrapped: true,
        validationContext: { validChunkIds },
      },
    );
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    throw new AiServiceError(
      'E-QUIZ-002',
      502,
      'Quiz generation failed from AI service.',
      'Try again or select a different study material.',
    );
  }

  const normalizedQuestions: GeneratedQuizQuestion[] = (rawResult.questions || []).map((q) => ({
    type: q.type === 'short' ? 'short' : 'mcq',
    stem: typeof q.stem === 'string' ? q.stem.trim() : '',
    options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()) : ['', '', '', ''],
    correct: typeof q.correct === 'number' ? Math.max(0, Math.min(3, Math.round(q.correct))) : 0,
    model_answer: typeof q.model_answer === 'string' ? q.model_answer.trim() : '',
    key_points: Array.isArray(q.key_points) ? q.key_points.map((p) => String(p).trim()) : [],
    explanation: typeof q.explanation === 'string' ? q.explanation.trim() : '',
    topic: typeof q.topic === 'string' && q.topic.trim() ? q.topic.trim() : materialTitle,
    difficulty: diffNum,
    evidence: Array.isArray(q.evidence) ? q.evidence.map(String) : [],
    page: typeof q.page === 'number' ? q.page : 1,
  }));

  if (normalizedQuestions.length === 0) {
    throw new AiServiceError(
      'E-QUIZ-002',
      502,
      'No valid quiz questions could be generated from the selected chunks.',
      'Try again or choose another material.',
    );
  }

  // Step 4 Verification: ML quality gate (M5 SOLVER + embedding deduplication + CODE option shuffle)
  let embeddings: number[][] = [];
  try {
    embeddings = await embedTexts(
      normalizedQuestions.map((q) => q.stem),
      'RETRIEVAL_DOCUMENT',
    );
  } catch {
    embeddings = normalizedQuestions.map(() => []);
  }

  const verifiedQuestions: QuizQuestion[] = [];
  const acceptedEmbeddings: number[][] = [];

  for (let i = 0; i < normalizedQuestions.length; i++) {
    const q = normalizedQuestions[i];

    // Deduplicate against already accepted questions
    let isDuplicate = false;
    if (embeddings[i] && embeddings[i].length > 0) {
      for (const prevEmb of acceptedEmbeddings) {
        if (prevEmb.length > 0 && cosineSimilarity(embeddings[i], prevEmb) > 0.9) {
          isDuplicate = true;
          break;
        }
      }
    }
    if (isDuplicate) continue;

    if (q.type === 'mcq') {
      const evChunks = q.evidence
        .map((id) => chunkMap.get(id))
        .filter((c): c is QuizChunkInput => Boolean(c));
      const solverChunks = evChunks.length > 0 ? evChunks : stratifiedChunks.slice(0, 2);

      try {
        const { accepted } = await verifyQuestionWithSolver({
          question: q,
          evidenceChunks: solverChunks,
        });
        if (!accepted) continue;
      } catch {
        continue;
      }

      const shuffled = shuffleMcqOptions(q);
      verifiedQuestions.push(shuffled);
      acceptedEmbeddings.push(embeddings[i] || []);
    } else {
      verifiedQuestions.push(q);
      acceptedEmbeddings.push(embeddings[i] || []);
    }

    if (verifiedQuestions.length >= count) {
      break;
    }
  }

  if (verifiedQuestions.length === 0) {
    throw new AiServiceError(
      'E-QUIZ-002',
      502,
      'Generated questions did not pass evidence verification.',
      'Click Try again or choose a clearer section of your material.',
    );
  }

  const passRate = Math.round((verifiedQuestions.length / Math.max(1, normalizedQuestions.length)) * 100);

  return {
    questions: verifiedQuestions.slice(0, count),
    totalGenerated: normalizedQuestions.length,
    verifiedCount: verifiedQuestions.length,
    passRate,
  };
}

export async function gradeShortAnswerWithDecisions(params: {
  stem: string;
  modelAnswer: string;
  keyPoints: string[];
  studentAnswer: string;
}): Promise<{
  score: number;
  confidence: number;
  needsReview: boolean;
  matched?: string[];
  missing?: string[];
  feedback?: string;
}> {
  try {
    const result = await gradeShortAnswer({
      question: params.stem,
      modelAnswer: params.modelAnswer,
      keyPoints: params.keyPoints,
      studentAnswer: params.studentAnswer,
    });
    return {
      score: result.score,
      confidence: result.confidence,
      needsReview: Boolean(result.needsReview),
      matched: result.matched,
      missing: result.missing,
      feedback: result.feedback,
    };
  } catch (err) {
    if (err instanceof AiServiceError && err.code === 'E-QUIZ-003') throw err;
    throw new AiServiceError(
      'E-QUIZ-003',
      502,
      'Grading unavailable from Decisions API.',
      'Keep your answers and retry grading.',
    );
  }
}
