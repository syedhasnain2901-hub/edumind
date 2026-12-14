import { Type } from '@google/genai';
import { COMMON_RULES, type PromptModule } from './common.ts';
import { wrapData } from './wrap.ts';

const PLANNER_TIP_TASK =
  "Task: Write one short motivating study tip of at most 20 words for today's sessions. Do not mention marks, ranks or guarantees. Do not invent facts about subjects.";

export const PLANNER_TIP_INSTRUCTION = `${COMMON_RULES} ${PLANNER_TIP_TASK}`;

export interface PlannerSessionSummary {
  subject: string;
  minutes: number;
  type: 'study' | 'revision';
}

export interface PlannerTipOutput {
  tip: string;
}

const FORBIDDEN_PLANNER_WORDS_RX =
  /\b(marks?|ranks?|ranking|topper|guarantee[ds]?|100%|assured?|definitely\s+pass)\b/i;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function buildPlannerTipPayload(params: {
  todaySessions: PlannerSessionSummary[];
  daysToNextExam: number | null;
}): string {
  return wrapData(
    'today_schedule',
    JSON.stringify({
      today_sessions: params.todaySessions.map((s) => ({
        subject: s.subject,
        minutes: s.minutes,
        type: s.type,
      })),
      days_to_next_exam: params.daysToNextExam,
    }),
  );
}

export function validatePlannerTipOutput(data: unknown): string | null {
  const d = data as Record<string, unknown>;
  if (typeof d.tip !== 'string' || !d.tip.trim()) {
    return 'PLANNER_TIP.tip must be a non-empty string';
  }
  const tip = d.tip.trim();
  if (countWords(tip) > 20) {
    return `PLANNER_TIP.tip exceeds max 20 words (got ${countWords(tip)})`;
  }
  if (FORBIDDEN_PLANNER_WORDS_RX.test(tip)) {
    return 'PLANNER_TIP.tip must not mention marks, ranks, or guarantees';
  }
  return null;
}

export const PLANNER_TIP_MODULE: PromptModule = {
  id: 'PLANNER_TIP',
  version: '1.0.0',
  temperature: 0.5,
  tier: 'fast',
  maxOutputTokens: 256,
  instruction: PLANNER_TIP_INSTRUCTION,
  schema: {
    type: Type.OBJECT,
    properties: {
      tip: { type: Type.STRING },
    },
    required: ['tip'],
  },
  validate: validatePlannerTipOutput,
};
