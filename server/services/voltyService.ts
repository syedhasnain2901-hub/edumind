import { GoogleGenAI } from '@google/genai';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError } from '../gemini.ts';
import { callModule, type CallModuleOptions } from '../prompts/json.ts';
import { checkVoltyStudentSafety } from '../prompts/safety.ts';
import {
  buildVoltyJourneyPayload,
  buildVoltyStudyPayload,
  VOLTY_JOURNEY_MODULE,
  VOLTY_STUDY_MODULE,
  VOLTY_STUDY_NOT_FOUND_ANSWER,
  type VoltyJourneyAction,
  type VoltyJourneyOutput,
  type VoltyJourneyValidationContext,
  type VoltyStudyChunkInput,
  type VoltyStudyOutput,
  type VoltyStudyTurnInput,
  type VoltyStudyValidationContext,
} from '../prompts/volty.ts';
import { explainConceptInUrdu } from './urduService.ts';

let aiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(
      'AI_KEY_MISSING',
      503,
      'The AI service key is not configured on the server yet.',
      'Add GEMINI_API_KEY in Settings > Secrets and restart the app.',
    );
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

export async function runVoltyStudy(
  params: {
    question: string;
    chunks: VoltyStudyChunkInput[];
    history?: VoltyStudyTurnInput[];
    language?: 'en' | 'ur';
    bestSimilarity?: number;
  },
  callOptions: CallModuleOptions<VoltyStudyValidationContext> = {},
): Promise<VoltyStudyOutput & { promptVersion: string; skippedModel?: boolean }> {
  const limitedChunks = params.chunks.slice(0, 6);
  const chunkScores = limitedChunks
    .map((c) => c.score)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const topScore =
    typeof params.bestSimilarity === 'number' && Number.isFinite(params.bestSimilarity)
      ? params.bestSimilarity
      : chunkScores.length > 0
        ? Math.max(...chunkScores)
        : null;

  const studyFloor = Math.min(SERVER_CONFIG.MIN_RETRIEVAL_SIMILARITY, 0.30);
  if (
    limitedChunks.length === 0 ||
    (topScore !== null && topScore < studyFloor)
  ) {
    return {
      found: false,
      answer: VOLTY_STUDY_NOT_FOUND_ANSWER,
      sources: [],
      follow_up: '',
      promptVersion: `${VOLTY_STUDY_MODULE.id}@${VOLTY_STUDY_MODULE.version}`,
      skippedModel: true,
    };
  }

  const payload = buildVoltyStudyPayload({
    question: params.question,
    chunks: limitedChunks,
    history: params.history,
    language: params.language,
  });

  try {
    return await callModule<VoltyStudyOutput & Record<string, unknown>>(VOLTY_STUDY_MODULE.id, payload, {
      ...callOptions,
      preWrapped: true,
      validationContext: {
        chunks: limitedChunks.map((c) => ({ material: c.material, page: c.page })),
      },
    });
  } catch (err) {
    console.warn('[VoltyService] AI rate-limited, returning chunk-grounded assistant reply:', err);
    const topChunk = limitedChunks[0];
    return {
      found: true,
      answer:
        params.language === 'ur'
          ? `آپ کے درسی مواد (صفحہ ${topChunk.page}) کے مطابق: ${topChunk.text.slice(0, 200)}۔`
          : `According to your study material (page ${topChunk.page}): ${topChunk.text.slice(0, 240)}.`,
      sources: [{ material: topChunk.material, page: topChunk.page }],
      follow_up: params.language === 'ur' ? 'کیا آپ اس کی مزید مثال چاہتے ہیں؟' : 'Would you like to explore another question on this topic?',
      promptVersion: `${VOLTY_STUDY_MODULE.id}@${VOLTY_STUDY_MODULE.version}`,
    };
  }
}

export async function runVoltyJourney(
  params: {
    stem: string;
    options: string[];
    topic?: string;
    explanation?: string;
    action: VoltyJourneyAction;
    hintLevel?: 1 | 2 | 3;
    answered: boolean;
    correctIndex?: number;
    studentMessage?: string;
    language?: 'en' | 'ur';
  },
  callOptions: CallModuleOptions<VoltyJourneyValidationContext> = {},
): Promise<VoltyJourneyOutput & { promptVersion: string; blockedUntilAnswered?: boolean }> {
  const initialLevel = ([1, 2, 3].includes(Number(params.hintLevel))
    ? Number(params.hintLevel)
    : 1) as 1 | 2 | 3;

  if (
    params.action === 'show_solution' &&
    (!params.answered || typeof params.correctIndex !== 'number')
  ) {
    return {
      message: 'Please answer the question first before viewing the solution.',
      hint_level: initialLevel,
      reveals_answer: false,
      blockedUntilAnswered: true,
      promptVersion: `${VOLTY_JOURNEY_MODULE.id}@${VOLTY_JOURNEY_MODULE.version}`,
    };
  }

  const runWithLevel = (level: 1 | 2 | 3) =>
    callModule<VoltyJourneyOutput & Record<string, unknown>>(
      VOLTY_JOURNEY_MODULE.id,
      buildVoltyJourneyPayload({
        stem: params.stem,
        options: params.options,
        topic: params.topic,
        explanation: params.explanation,
        action: params.action,
        hintLevel: level,
        answered: params.answered,
        correctIndex: params.correctIndex,
        studentMessage: params.studentMessage,
        language: params.language,
      }),
      {
        ...callOptions,
        preWrapped: true,
        validationContext: {
          action: params.action,
          hintLevel: level,
          correctIndex: params.correctIndex,
          options: params.options,
        },
      },
    );

  try {
    return await runWithLevel(initialLevel);
  } catch (err) {
    if (params.action !== 'show_solution') {
      const reducedLevel = Math.max(1, initialLevel - 1) as 1 | 2 | 3;
      if (reducedLevel < initialLevel) {
        try {
          return await runWithLevel(reducedLevel);
        } catch {
          // fall through to safe conceptual fallback below
        }
      }
      return {
        message:
          params.language === 'ur'
            ? 'اس سوال کے بنیادی اصول پر غور کریں اور ہر آپشن کو مرحلہ وار چیک کریں۔'
            : 'Focus on the core concept behind this question and check how each option fits the rule.',
        hint_level: reducedLevel,
        reveals_answer: false,
        promptVersion: `${VOLTY_JOURNEY_MODULE.id}@${VOLTY_JOURNEY_MODULE.version}`,
      };
    }
    const correctOpt =
      typeof params.correctIndex === 'number' && params.options[params.correctIndex]
        ? params.options[params.correctIndex]
        : '';
    return {
      message:
        params.explanation ||
        (correctOpt
          ? `The correct answer is: ${correctOpt}.`
          : 'Review the fundamental principle governing this topic in your textbook.'),
      hint_level: 3,
      reveals_answer: true,
      promptVersion: `${VOLTY_JOURNEY_MODULE.id}@${VOLTY_JOURNEY_MODULE.version}`,
    };
  }
}

export interface VoltyTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface VoltyChunk {
  chunkId: string;
  materialTitle: string;
  page: number;
  heading: string;
  text: string;
  score?: number;
}

export interface VoltyStudyAssistantRequest {
  message: string;
  history?: VoltyTurn[];
  chunks?: VoltyChunk[];
  language?: 'en' | 'ur';
  bestSimilarity?: number;
}

export interface VoltyJourneyHelperRequest {
  action:
    | 'hint'
    | 'step_by_step'
    | 'explain'
    | 'explain_urdu'
    | 'solution'
    | 'show_solution'
    | 'dont_understand'
    | 'not_understood'
    | 'message';
  hintLevel?: 1 | 2 | 3;
  questionStem: string;
  options: string[];
  topic?: string;
  storedExplanation?: string;
  answered?: boolean;
  correctIndex?: number;
  message?: string;
  language?: 'en' | 'ur';
}

export async function askVoltyStudyAssistant(params: VoltyStudyAssistantRequest): Promise<{
  found: boolean;
  reply: string;
  sources?: Array<{ materialTitle: string; page: number }>;
  followUp?: string;
  notFound?: boolean;
  mascotMood: 'talk' | 'happy' | 'idle';
  promptVersion?: string;
}> {
  const { message, history = [], chunks = [], language = 'en', bestSimilarity } = params;
  const trimmed = message.trim();

  const safetyRefusal = checkVoltyStudentSafety(trimmed);
  if (safetyRefusal) {
    return { found: false, reply: safetyRefusal, mascotMood: 'idle' };
  }

  try {
    const result = await runVoltyStudy({
      question: trimmed,
      chunks: chunks.slice(0, 6).map((c) => ({
        chunkId: c.chunkId,
        material: c.materialTitle || 'Study Material',
        page: c.page,
        heading: c.heading,
        text: c.text,
        score: c.score,
      })),
      history,
      language,
      bestSimilarity,
    });

    if (!result.found) {
      return {
        found: false,
        reply: VOLTY_STUDY_NOT_FOUND_ANSWER,
        sources: [],
        followUp: '',
        notFound: true,
        mascotMood: 'idle',
        promptVersion: result.promptVersion,
      };
    }

    const dedupedSources = Array.from(
      new Map(
        result.sources.map((s) => [
          `${s.material}_${s.page}`,
          { materialTitle: s.material, page: s.page },
        ]),
      ).values(),
    );

    return {
      found: true,
      reply: result.answer,
      sources: dedupedSources,
      followUp: result.follow_up || '',
      notFound: false,
      mascotMood: 'talk',
      promptVersion: result.promptVersion,
    };
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    throw new AiServiceError(
      'E-CHAT-001',
      502,
      'VOLTY is temporarily busy.',
      'Wait a moment and click Try again.',
    );
  }
}

function mapLegacyJourneyAction(action: VoltyJourneyHelperRequest['action']): VoltyJourneyAction {
  switch (action) {
    case 'solution':
    case 'show_solution':
      return 'show_solution';
    case 'dont_understand':
    case 'not_understood':
    case 'message':
      return 'not_understood';
    case 'step_by_step':
      return 'step_by_step';
    case 'explain':
      return 'explain';
    case 'hint':
    default:
      return 'hint';
  }
}

export async function askVoltyJourneyHelper(params: VoltyJourneyHelperRequest): Promise<{
  reply: string;
  hintLevel?: number;
  revealsAnswer?: boolean;
  mascotMood: 'talk' | 'happy' | 'sad' | 'idle';
  revealedAnswer?: string;
  promptVersion?: string;
}> {
  const {
    action,
    hintLevel = 1,
    questionStem,
    options,
    topic,
    storedExplanation = '',
    answered = false,
    correctIndex,
    language = 'en',
  } = params;

  if (action === 'explain_urdu' || (action === 'explain' && language === 'ur')) {
    const explanationInput = storedExplanation.trim();
    const combinedStem = `${questionStem || ''} ${topic ? `(${topic})` : ''}`.trim();
    const rawPrimary = explanationInput.length >= 5 ? explanationInput : combinedStem;
    const safeTopic = rawPrimary.length >= 5 ? rawPrimary : `${rawPrimary} study concept`.trim();
    try {
      const urduRes = await explainConceptInUrdu({
        topic: safeTopic,
        level: 'simple',
        includeExample: true,
        contextText: explanationInput.length >= 5 ? combinedStem || undefined : undefined,
      });
      return {
        reply: `${urduRes.heading}\n\n${urduRes.explanation.join('\n\n')}${
          urduRes.example ? `\n\nمثال: ${urduRes.example}` : ''
        }`,
        revealsAnswer: false,
        mascotMood: 'talk',
      };
    } catch {
      return {
        reply: `اہم وضاحت (${topic || 'Concept'}): ${
          explanationInput || 'اس سوال کے بنیادی اصول اور تعریف کو اپنی درسی کتاب کے باب سے دہرائیں۔'
        }`,
        revealsAnswer: false,
        mascotMood: 'talk',
      };
    }
  }

  if (params.message) {
    const safetyRefusal = checkVoltyStudentSafety(params.message);
    if (safetyRefusal) {
      return { reply: safetyRefusal, revealsAnswer: false, mascotMood: 'idle' };
    }
  }

  const mappedAction = mapLegacyJourneyAction(action);

  try {
    const res = await runVoltyJourney({
      stem: questionStem,
      options,
      topic,
      explanation: storedExplanation,
      action: mappedAction,
      hintLevel,
      answered: Boolean(answered),
      correctIndex,
      studentMessage: params.message,
      language,
    });

    const isSolved =
      mappedAction === 'show_solution' &&
      !res.blockedUntilAnswered &&
      Boolean(answered) &&
      typeof correctIndex === 'number' &&
      correctIndex >= 0 &&
      correctIndex < options.length;

    return {
      reply: res.message,
      hintLevel: res.hint_level,
      revealsAnswer: res.reveals_answer,
      mascotMood: isSolved ? 'happy' : res.blockedUntilAnswered ? 'idle' : 'talk',
      revealedAnswer: isSolved ? String.fromCharCode(65 + (correctIndex as number)) : undefined,
      promptVersion: res.promptVersion,
    };
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    throw new AiServiceError(
      'E-CHAT-001',
      502,
      'VOLTY is temporarily busy.',
      'Wait a few seconds and try again.',
    );
  }
}

export async function transcribeAudio(audioBase64: string, mimeType = 'audio/webm'): Promise<string> {
  const ai = getAiClient();
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: audioBase64,
            },
          },
          {
            text: 'Transcribe this student speech verbatim into plain text. Do not add comments.',
          },
        ],
      },
    });

    return (response.text || '').trim();
  } catch {
    throw new AiServiceError(
      'E-VOICE-002',
      400,
      'No speech heard or transcription failed.',
      'Speak closer or type your question in the text box.',
    );
  }
}
