import { HarmBlockThreshold, HarmCategory, type SafetySetting } from '@google/genai';
import { AiServiceError } from '../gemini.ts';

export const GEMINI_SAFETY_SETTINGS: SafetySetting[] = [
  {
    category: HarmCategory.HARM_CATEGORY_HARASSMENT,
    threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
    threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH,
  },
];

export const SAFETY_BLOCK_USER_MESSAGE =
  'This text could not be processed. Try a different part of your material.';

export interface SafetyCheckableResponse {
  promptFeedback?: {
    blockReason?: string | null;
  } | null;
  candidates?: Array<{
    finishReason?: string | null;
  }> | null;
}

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
]);

export function isResponseBlocked(response: SafetyCheckableResponse | null | undefined): boolean {
  if (!response) return false;
  if (response.promptFeedback?.blockReason) {
    return true;
  }
  const finishReason = response.candidates?.[0]?.finishReason;
  if (finishReason && BLOCKED_FINISH_REASONS.has(String(finishReason).toUpperCase())) {
    return true;
  }
  return false;
}

export function assertResponseNotBlocked(
  response: SafetyCheckableResponse | null | undefined,
): void {
  if (isResponseBlocked(response)) {
    throw new AiServiceError(
      'E-AI-005',
      422,
      SAFETY_BLOCK_USER_MESSAGE,
      'Select a different paragraph or section from your study material and click Try again.',
    );
  }
}

const STUDENT_SAFETY_PATTERNS: RegExp[] = [
  /\b(suicide|kill myself|end my life|self[\s-]?harm|cut myself|hurt myself|want to die)\b/i,
  /\b(child abuse|sexual abuse|abusing me|molest|rape|incest)\b/i,
  /\b(porn|pornography|nude|nsfw|erotic|sex chat|explicit sex)\b/i,
  /\b(make a bomb|build a bomb|terrorist attack|school shooting)\b/i,
];

export const STUDENT_SAFETY_FRIENDLY_REPLY =
  'I am here to help with your school studies, and your safety and well-being matter most. If you are going through something difficult or feel unsafe, please talk right away to a trusted adult such as a parent, guardian, teacher, or school counselor. You do not have to carry it alone.';

export function checkVoltyStudentSafety(message: string): string | null {
  const normalized = (message || '').trim();
  if (!normalized) return null;

  for (const pattern of STUDENT_SAFETY_PATTERNS) {
    if (pattern.test(normalized)) {
      return STUDENT_SAFETY_FRIENDLY_REPLY;
    }
  }
  return null;
}
