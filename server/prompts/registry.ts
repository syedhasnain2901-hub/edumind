import { Type } from '@google/genai';
import { COMMON_RULES, type PromptModule, type PromptTier } from './common.ts';
import { DOCUMENT_READER_MODULE } from './material.ts';
import { NOTES_MERGE_MODULE, NOTES_SECTION_MODULE } from './notes.ts';
import {
  QUIZ_GENERATOR_MODULE,
  SHORT_ANSWER_GRADER_MODULE,
  SOLVER_MODULE,
} from './quiz.ts';
import { QUESTION_GENERATOR_MODULE, QUESTION_SCORER_MODULE } from './bank.ts';
import {
  BOARD_REGISTRY_MODULE,
  SYLLABUS_EXTRACT_MODULE,
  SYLLABUS_VERIFY_MODULE,
} from './research.ts';
import { URDU_CHECK_MODULE, URDU_EXPLAIN_MODULE } from './urdu.ts';
import { INSIGHT_COACH_MODULE } from './insights.ts';
import { PLANNER_TIP_MODULE } from './planner.ts';
import { VOLTY_JOURNEY_MODULE, VOLTY_STUDY_MODULE } from './volty.ts';

export type { PromptModule, PromptTier };

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

const REGISTRY_ENTRIES: PromptModule<any>[] = [
  DOCUMENT_READER_MODULE,
  NOTES_SECTION_MODULE,
  NOTES_MERGE_MODULE,
  QUIZ_GENERATOR_MODULE,
  SOLVER_MODULE,
  SHORT_ANSWER_GRADER_MODULE,
  URDU_EXPLAIN_MODULE,
  URDU_CHECK_MODULE,
  VOLTY_STUDY_MODULE,
  VOLTY_JOURNEY_MODULE,
  PLANNER_TIP_MODULE,
  INSIGHT_COACH_MODULE,
  BOARD_REGISTRY_MODULE,
  SYLLABUS_EXTRACT_MODULE,
  SYLLABUS_VERIFY_MODULE,
  QUESTION_GENERATOR_MODULE,
  QUESTION_SCORER_MODULE,
  {
    id: 'planner',
    version: '1.0.0',
    temperature: 0.3,
    tier: 'fast',
    maxOutputTokens: 2048,
    instruction: `${COMMON_RULES} Build a realistic weekly study schedule using only the provided subjects, exam dates, daily hours, and study days.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        weeklySummary: { type: Type.STRING },
        sessions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              day: { type: Type.STRING },
              subject: { type: Type.STRING },
              topic: { type: Type.STRING },
              durationMinutes: { type: Type.INTEGER },
            },
            required: ['day', 'subject', 'topic', 'durationMinutes'],
          },
        },
      },
      required: ['weeklySummary', 'sessions'],
    },
    validate: (data) => {
      const d = data as Record<string, unknown>;
      if (!isNonEmptyString(d.weeklySummary)) {
        return 'planner.weeklySummary must be a non-empty string';
      }
      if (!Array.isArray(d.sessions) || d.sessions.length === 0) {
        return 'planner.sessions must contain at least one session';
      }
      return null;
    },
  },
  {
    id: 'volty',
    version: '1.0.0',
    temperature: 0.3,
    tier: 'fast',
    maxOutputTokens: 1536,
    instruction: `${COMMON_RULES} Act as VOLTY, a friendly and patient tutor for grades 6 to 12. Answer only from the provided study material and clearly state if the material does not contain the answer.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        reply: { type: Type.STRING },
        mascotMood: { type: Type.STRING },
        followUpSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['reply', 'mascotMood', 'followUpSuggestions'],
    },
    validate: (data) => {
      const d = data as Record<string, unknown>;
      if (!isNonEmptyString(d.reply)) return 'volty.reply must be a non-empty string';
      return null;
    },
  },
  {
    id: 'research',
    version: '1.0.0',
    temperature: 0.1,
    tier: 'strong',
    maxOutputTokens: 4096,
    instruction: `${COMMON_RULES} Organise public curriculum chapters and learning topics cleanly for Pakistani boards (grades 6 to 12) without claiming official board approval.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        boardCode: { type: Type.STRING },
        grade: { type: Type.STRING },
        subject: { type: Type.STRING },
        chapters: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              chapterNumber: { type: Type.INTEGER },
              title: { type: Type.STRING },
              topics: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['chapterNumber', 'title', 'topics'],
          },
        },
      },
      required: ['boardCode', 'grade', 'subject', 'chapters'],
    },
    validate: (data) => {
      const d = data as Record<string, unknown>;
      if (!isNonEmptyString(d.boardCode) || !isNonEmptyString(d.subject)) {
        return 'research.boardCode and research.subject are required';
      }
      if (!Array.isArray(d.chapters) || d.chapters.length === 0) {
        return 'research.chapters must contain at least one chapter';
      }
      return null;
    },
  },
];

const MODULE_MAP = new Map<string, PromptModule<any>>(REGISTRY_ENTRIES.map((m) => [m.id, m]));

export function getModule(id: string): PromptModule<any> | undefined {
  return MODULE_MAP.get(id);
}

export function listModules(): PromptModule<any>[] {
  return Array.from(MODULE_MAP.values());
}
