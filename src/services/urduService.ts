import { apiFetch } from './api';

export interface UrduExplanationRequest {
  topic: string;
  level?: 'simple' | 'very_simple';
  includeExample?: boolean;
  contextText?: string;
}

export interface UrduExplanationResponse {
  urduExplanation: string;
  exampleText: string;
  keyVocabulary: string[];
}

interface UrduApiEnvelope {
  ok: boolean;
  model: string;
  data: UrduExplanationResponse;
}

/**
 * Single shared frontend entry point for the EduMind Urdu AI service.
 */
export async function requestUrduExplanation(
  payload: UrduExplanationRequest,
  uiLanguage: 'en' | 'ur' = 'en',
): Promise<UrduExplanationResponse> {
  const res = await apiFetch<UrduApiEnvelope>(
    '/api/ai/urdu',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    uiLanguage,
  );
  return res.data;
}
