import { Router, type Response } from 'express';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError, callGeminiJson, embedTexts } from '../gemini.ts';
import { requireAdmin, verifyFirebaseToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import { wrapUserData } from '../prompts/index.ts';
import { getPromptTelemetry } from '../prompts/json.ts';
import { ensureSyllabusRecord } from '../services/boardResearchService.ts';
import { inspectDocumentBuffer, processDocumentPageRange } from '../services/materialProcessor.ts';
import { generateNotesFromChunks } from '../services/notesGenerator.ts';
import {
  generateLevelQuestionBank,
  selectAttemptQuestions,
} from '../services/questionBankEngine.ts';
import { generateQuizFromChunks } from '../services/quizGenerator.ts';
import {
  cleanupDiagnosticRewardsUser,
  finalizeSessionRewards,
} from '../services/rewardsEngine.ts';
import { explainConceptInUrdu } from '../services/urduService.ts';
import { askVoltyStudyAssistant } from '../services/voltyService.ts';

export const debugRouter = Router();

export interface DiagnosticModuleResult {
  key: string;
  label: string;
  passed: boolean;
  durationMs: number;
  detail: string;
  errorCode?: string;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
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

async function runCheck(
  key: string,
  label: string,
  fn: () => Promise<string>,
): Promise<DiagnosticModuleResult> {
  const started = Date.now();
  try {
    const detail = await fn();
    return {
      key,
      label,
      passed: true,
      durationMs: Date.now() - started,
      detail,
    };
  } catch (err) {
    const errorCode = err instanceof AiServiceError ? err.code : 'E-SERVER-001';
    const detail = err instanceof Error ? err.message : 'Diagnostic check failed.';
    return {
      key,
      label,
      passed: false,
      durationMs: Date.now() - started,
      detail,
      errorCode,
    };
  }
}

import { runPromptTestSuite } from '../services/promptTestRunner.ts';

debugRouter.get(
  '/prompts',
  verifyFirebaseToken,
  requireAdmin,
  (_req: AuthenticatedRequest, res: Response) => {
    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      modules: getPromptTelemetry(),
    });
  },
);

debugRouter.get(
  '/prompts/test',
  verifyFirebaseToken,
  requireAdmin,
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const report = await runPromptTestSuite();
      res.json({
        ok: true,
        ...report,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: {
          code: 'E-SERVER-001',
          message: err instanceof Error ? err.message : 'Prompt test suite failed.',
          fix: 'Check server logs and try again.',
        },
      });
    }
  },
);

debugRouter.post(
  '/run',
  verifyFirebaseToken,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const sampleDocText = [
      'Chapter 3: Dynamics',
      "Newton's First Law of Motion states that a body continues its state of rest or uniform motion unless acted upon by an external net force.",
      '',
      "Newton's Second Law of Motion states that when a net force F acts on a body of mass m, it produces acceleration a directly proportional to force and inversely proportional to mass: F = m * a. The SI unit of force is the Newton (N).",
      '',
      'Chapter 4: Turning Effect of Forces',
      'Torque is the turning effect of a force about an axis of rotation, calculated as tau = F * L where L is the moment arm.',
    ].join('\n\n');

    const sampleChunks = [
      {
        chunkId: 'diag_c1',
        page: 1,
        heading: "Newton's Laws of Motion",
        text: "Newton's First Law explains inertia: an object remains at rest or in uniform straight-line motion unless acted upon by a net external force.",
      },
      {
        chunkId: 'diag_c2',
        page: 2,
        heading: 'Force and Acceleration',
        text: "Newton's Second Law defines force as F = m * a, where F is measured in Newtons (N), mass m in kg, and acceleration a in m/s^2.",
      },
      {
        chunkId: 'diag_c3',
        page: 3,
        heading: 'Turning Effect of Forces',
        text: 'Torque (moment of force) equals force multiplied by moment arm (tau = F * L), measured in Newton-meters (N m).',
      },
    ];

    const tests: DiagnosticModuleResult[] = [];

    // 1. Upload pipeline (tiny in-memory file, no persisted artifacts)
    tests.push(
      await runCheck('uploadPipeline', 'Upload Pipeline (.txt inspect + chunk + embed)', async () => {
        const buf = Buffer.from(sampleDocText, 'utf-8');
        const inspected = await inspectDocumentBuffer(buf, 'diag_physics.txt');
        const processed = await processDocumentPageRange(buf, 'diag_physics.txt', 1, inspected.totalPages);
        const dim = processed.chunks[0]?.embedding?.length ?? 0;
        if (processed.chunks.length < 1 || dim !== SERVER_CONFIG.EMBEDDING_DIMENSIONS) {
          throw new Error(`Expected >=1 chunk with ${SERVER_CONFIG.EMBEDDING_DIMENSIONS}-dim embedding, got ${processed.chunks.length} chunks (dim ${dim}).`);
        }
        return `Inspected ${inspected.totalPages} page(s), built ${processed.chunks.length} chunk(s), embedding dim ${dim}.`;
      }),
    );

    // 2. Retrieval similarity & threshold check
    tests.push(
      await runCheck('retrieval', 'Retrieval Service (embeddings + cosine threshold)', async () => {
        const [queryVec, relVec, unrelatedVec] = await embedTexts(
          [
            "What is the formula for Newton's second law of motion?",
            "Newton's Second Law states that net force F equals mass m times acceleration a (F = m * a).",
            'Photosynthesis takes place inside leaf chloroplasts using sunlight and carbon dioxide.',
          ],
          'RETRIEVAL_QUERY',
        );
        const relevantScore = cosineSimilarity(queryVec, relVec);
        const unrelatedScore = cosineSimilarity(queryVec, unrelatedVec);
        if (relevantScore < 0.65 || relevantScore <= unrelatedScore) {
          throw new Error(`Similarity ranking unexpected (relevant=${relevantScore.toFixed(3)}, unrelated=${unrelatedScore.toFixed(3)}).`);
        }
        return `Relevant score ${relevantScore.toFixed(3)} >= 0.65; unrelated ${unrelatedScore.toFixed(3)}.`;
      }),
    );

    // 3. Notes Maker service
    tests.push(
      await runCheck('notes', 'Notes Maker Service (map-reduce + grounding)', async () => {
        const result = await generateNotesFromChunks({
          chunks: sampleChunks,
          materialTitle: 'Diagnostic Physics Notes',
          detail: 'short',
          language: 'en',
        });
        if (result.sections.length < 2) {
          throw new Error(`Expected >= 2 grounded sections, got ${result.sections.length}.`);
        }
        return `Generated ${result.sections.length} grounded section(s), ${result.important_terms.length} key term(s).`;
      }),
    );

    // 4. Quiz Maker service
    tests.push(
      await runCheck('quiz', 'Quiz Generator Service', async () => {
        const result = await generateQuizFromChunks({
          chunks: sampleChunks,
          materialTitle: 'Diagnostic Physics Quiz',
          count: 3,
          difficulty: 'easy',
          questionType: 'mcq',
        });
        if (result.questions.length < 1) {
          throw new Error('No quiz questions generated.');
        }
        return `Generated ${result.questions.length} verified question(s) (${result.passRate}% pass rate).`;
      }),
    );

    // 5. Shared Urdu service
    tests.push(
      await runCheck('urduService', 'Shared Urdu Explainer Service', async () => {
        const out = await explainConceptInUrdu({
          topic: 'Force equals mass multiplied by acceleration.',
          level: 'simple',
          includeExample: true,
        });
        const urduChars = (
          `${out.heading} ${out.explanation.join(' ')}`.match(/[\u0600-\u06FF]/g) || []
        ).length;
        if (urduChars < 10) {
          throw new Error('Urdu explanation contained insufficient Urdu script.');
        }
        return `Returned Urdu heading + ${out.explanation.length} paragraph(s) (${urduChars} Urdu chars).`;
      }),
    );

    // 6. Study Planner service
    tests.push(
      await runCheck('planner', 'Study Planner AI Service', async () => {
        const futureExam = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
        const payload = wrapUserData('planner', {
          subjects: [{ name: 'Physics', examDate: futureExam, chapters: ['Dynamics', 'Kinematics'] }],
          dailyHours: 2,
          studyDays: ['Monday', 'Wednesday', 'Friday'],
        });
        const plan = await callGeminiJson<{ weeklySummary?: string; sessions?: unknown[] }>('planner', payload);
        if (!Array.isArray(plan.sessions) || plan.sessions.length < 1) {
          throw new Error('Planner returned zero study sessions.');
        }
        return `Built plan with ${plan.sessions.length} study session(s).`;
      }),
    );

    // 7. VOLTY Chatbot strict refusal on ungrounded query
    tests.push(
      await runCheck('chatbotRefusal', 'VOLTY Chatbot Refusal (ungrounded guard)', async () => {
        const reply = await askVoltyStudyAssistant({
          message: 'What is the GDP of Atlantis?',
          chunks: [],
          language: 'en',
        });
        if (!reply.notFound || reply.reply !== 'I could not find this in your uploaded material.') {
          throw new Error(`Unexpected chatbot response: ${reply.reply}`);
        }
        return 'Refused ungrounded question cleanly with exact fallback copy.';
      }),
    );

    // 8. Board Research verified syllabus lookup
    tests.push(
      await runCheck('boardResearch', 'Board Research Syllabus Library', async () => {
        const rec = await ensureSyllabusRecord('BISE_LAHORE', 9, 'Physics');
        if (!rec || rec.chapters.length < 3 || rec.status !== 'verified') {
          throw new Error('BISE_LAHORE Class 9 Physics syllabus missing or unverified.');
        }
        return `Loaded ${rec.id} (${rec.status}, ${rec.chapters.length} chapters).`;
      }),
    );

    // 9. Question Bank Level 1 load & sanitization
    tests.push(
      await runCheck('questionBank', 'Question Bank Engine (Level 1)', async () => {
        const bank = await generateLevelQuestionBank('BISE_LAHORE', 9, 'Physics', 1);
        const attempt = selectAttemptQuestions(bank, 8);
        if (attempt.length < 8) {
          throw new Error(`Expected 8 attempt questions, got ${attempt.length}.`);
        }
        return `Loaded Level 1 bank (${bank.questions.length} items, validation ${Math.round(bank.validationPassRate * 100)}%).`;
      }),
    );

    // 10. Live Game /api/level/answer endpoint check
    tests.push(
      await runCheck('gameAnswer', 'Game Answer Endpoint (/api/level/start -> /answer)', async () => {
        const baseUrl = `http://127.0.0.1:${SERVER_CONFIG.PORT}`;
        const startRes = await fetch(`${baseUrl}/api/level/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: authHeader,
          },
          body: JSON.stringify({
            board: 'BISE_LAHORE',
            class: 9,
            subject: 'Physics',
            level: 1,
            mode: 'journey',
          }),
        });
        const startJson = (await startRes.json()) as {
          ok?: boolean;
          sessionId?: string;
          questions?: Array<{ id: string }>;
          error?: { message?: string };
        };
        if (!startRes.ok || !startJson.ok || !startJson.sessionId || !startJson.questions?.length) {
          throw new Error(startJson.error?.message || `Start failed (${startRes.status}).`);
        }

        const answerRes = await fetch(`${baseUrl}/api/level/answer`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: authHeader,
          },
          body: JSON.stringify({
            sessionId: startJson.sessionId,
            questionId: startJson.questions[0].id,
            selectedIndex: 0,
            elapsedMs: 4000,
          }),
        });
        const answerJson = (await answerRes.json()) as {
          ok?: boolean;
          isCorrect?: boolean;
          questionXpPreview?: number;
          error?: { message?: string };
        };
        if (!answerRes.ok || !answerJson.ok || typeof answerJson.isCorrect !== 'boolean') {
          throw new Error(answerJson.error?.message || `Answer failed (${answerRes.status}).`);
        }
        return `Answered Q1 live: isCorrect=${answerJson.isCorrect}, xpPreview=${answerJson.questionXpPreview ?? 0}.`;
      }),
    );

    // 11. Rewards idempotency check (twice with same key, second must return alreadyAwarded: true, zero duplicate XP)
    tests.push(
      await runCheck('rewardsIdempotency', 'Rewards Idempotency (double submit guard)', async () => {
        const probeUid = `__diag_idempotency_probe__${Date.now()}`;
        const idemKey = `DIAG-IDEM-${Date.now()}`;
        try {
          const payload = {
            uid: probeUid,
            idempotencyKey: idemKey,
            mode: 'journey' as const,
            board: 'BISE_LAHORE',
            grade: 9,
            subject: 'Physics',
            levelNumber: 1,
            answers: [
              { isCorrect: true, elapsedMs: 3000, allowedTimeMs: 30_000 },
              { isCorrect: true, elapsedMs: 3500, allowedTimeMs: 30_000 },
              { isCorrect: true, elapsedMs: 4000, allowedTimeMs: 30_000 },
            ],
            topicOutcomes: [{ topic: 'Kinematics', isCorrect: true }],
            hintsUsedCount: 0,
          };

          const first = finalizeSessionRewards(payload);
          const second = finalizeSessionRewards(payload);

          if (first.alreadyAwarded !== false) {
            throw new Error('First submission unexpectedly marked alreadyAwarded=true.');
          }
          if (second.alreadyAwarded !== true) {
            throw new Error('Duplicate submission was NOT blocked (alreadyAwarded !== true).');
          }
          if (second.userTotals.xp !== first.userTotals.xp) {
            throw new Error(`XP changed on duplicate submit (${first.userTotals.xp} -> ${second.userTotals.xp}).`);
          }
          return `1st awarded ${first.rewards.xpAwarded} XP; 2nd returned alreadyAwarded=true with total XP unchanged (${second.userTotals.xp}).`;
        } finally {
          cleanupDiagnosticRewardsUser(probeUid);
        }
      }),
    );

    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      modelsInUse: {
        primary: SERVER_CONFIG.MODEL_NAME,
        fallback: SERVER_CONFIG.FALLBACK_MODEL_NAME,
        embedding: SERVER_CONFIG.EMBEDDING_MODEL,
        shortAnswerGrading: 'gemini-decision-1',
        speechTranscription: 'gemini-3.5-transcribe',
      },
      tests,
      promptModules: getPromptTelemetry(),
    });
  },
);
