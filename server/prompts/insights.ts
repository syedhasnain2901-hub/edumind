import { Type } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

const INSIGHT_COACH_TASK =
  'You are VOLTY. Task: Write one encouraging message of at most 30 words that names up to two weak topics and suggests practising them. Use only the topics and numbers given. Do not give predictions or promise improvement.';

export const INSIGHT_COACH_INSTRUCTION = `${COMMON_RULES} ${INSIGHT_COACH_TASK}`;

export interface InsightWeakTopicMetric {
  topic: string;
  accuracyPct: number;
  attempts: number;
}

export interface InsightCoachOutput {
  message: string;
  focus: string[];
}

export interface InsightCoachValidationContext {
  allowedTopics?: string[];
}

const FORBIDDEN_INSIGHT_CLAIMS_RX =
  /\b(predict(?:ion|s|ed)?|will\s+improve|guarantee[ds]?|promise[ds]?|definitely\s+(?:pass|improve|score)|marks?|ranks?)\b/i;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function buildInsightCoachPayload(params: {
  weakTopics: InsightWeakTopicMetric[];
  overallAccuracyPct?: number;
}): string {
  return wrapData(
    'student_insights',
    JSON.stringify({
      weak_topics: params.weakTopics.map((w) => ({
        topic: w.topic,
        accuracy_pct: w.accuracyPct,
        attempts: w.attempts,
      })),
      overall_accuracy_pct:
        typeof params.overallAccuracyPct === 'number' ? params.overallAccuracyPct : null,
    }),
  );
}

export function validateInsightCoachOutput(
  data: unknown,
  context?: InsightCoachValidationContext,
): string | null {
  const d = data as Record<string, unknown>;
  if (typeof d.message !== 'string' || !d.message.trim()) {
    return 'INSIGHT_COACH.message must be a non-empty string';
  }
  const msg = d.message.trim();
  if (countWords(msg) > 30) {
    return `INSIGHT_COACH.message exceeds max 30 words (got ${countWords(msg)})`;
  }
  if (FORBIDDEN_INSIGHT_CLAIMS_RX.test(msg)) {
    return 'INSIGHT_COACH.message must not contain predictions, marks, ranks, or promises';
  }
  if (!Array.isArray(d.focus)) {
    return 'INSIGHT_COACH.focus must be an array';
  }
  if (d.focus.length > 2) {
    return 'INSIGHT_COACH.focus can name at most 2 topics';
  }

  const allowed = (context?.allowedTopics || []).map((t) => t.trim().toLowerCase());
  for (let i = 0; i < d.focus.length; i++) {
    const item = d.focus[i];
    if (typeof item !== 'string' || !item.trim()) {
      return `INSIGHT_COACH.focus[${i}] must be a non-empty string`;
    }
    if (allowed.length > 0 && !allowed.includes(item.trim().toLowerCase())) {
      return `INSIGHT_COACH.focus[${i}] ("${item}") must come from the provided weak topics`;
    }
  }

  return null;
}

export const INSIGHT_COACH_MODULE: PromptModule<InsightCoachValidationContext> = {
  id: 'INSIGHT_COACH',
  version: '1.0.0',
  temperature: 0.4,
  tier: 'fast',
  maxOutputTokens: 256,
  instruction: INSIGHT_COACH_INSTRUCTION,
  schema: {
    type: Type.OBJECT,
    properties: {
      message: { type: Type.STRING },
      focus: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: ['message', 'focus'],
  },
  validate: validateInsightCoachOutput,
};
