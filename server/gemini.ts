import { GoogleGenAI, ThinkingLevel, type Part, type Schema } from '@google/genai';
import { SERVER_CONFIG } from './config.ts';
import { AI_PROMPTS, type AiTaskName } from './prompts/index.ts';
import { assertResponseNotBlocked, GEMINI_SAFETY_SETTINGS } from './prompts/safety.ts';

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

export class AiServiceError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly fix: string;
  public readonly errorId: string;

  constructor(code: string, status: number, message: string, fix: string) {
    super(message);
    this.code = code;
    this.status = status;
    this.fix = fix;
    this.errorId = `EDM-${code.slice(0, 6)}-${Date.now().toString(36).toUpperCase()}`;
  }
}

function cleanPlainText(value: string): string {
  return value
    .replace(/[`*_~#>]+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/([!?.])\1{1,}/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const PRESERVE_IDENTIFIER_KEYS = new Set(['src', 'chunkId', 'id', 'materialId']);

function sanitizeJsonStrings<T>(input: T, parentKey?: string): T {
  if (typeof input === 'string') {
    if (parentKey && PRESERVE_IDENTIFIER_KEYS.has(parentKey)) {
      return input.trim() as unknown as T;
    }
    return cleanPlainText(input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeJsonStrings(item, parentKey)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = sanitizeJsonStrings(v, k);
    }
    return out as T;
  }
  return input;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function parseJsonStrict<T>(raw: string): T | null {
  try {
    const stripped = stripJsonFences(raw);
    const parsed = JSON.parse(stripped) as T;
    if (parsed === null || typeof parsed !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isRetryableStatus(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as Record<string, unknown>;
  const status = Number(record.status ?? record.code ?? 0);
  if (status === 429 || (status >= 500 && status <= 599)) {
    return true;
  }
  const msg = String(record.message ?? '').toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('503') || msg.includes('500');
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new AiServiceError(
              'AI_TIMEOUT',
              504,
              'The AI request took longer than 60 seconds and timed out.',
              'Try again with a shorter input or check your connection.',
            ),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as Record<string, unknown>;
  const status = Number(record.status ?? record.code ?? 0);
  if (status === 429) return true;
  const msg = String(record.message ?? '').toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota');
}

async function generateWithRetry(contents: string, systemInstruction: string, responseSchema: unknown): Promise<string> {
  const ai = getAiClient();

  const invoke = (modelName: string) =>
    withTimeout(
      ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: responseSchema as never,
          safetySettings: GEMINI_SAFETY_SETTINGS,
          ...(modelName.startsWith('gemini-4-')
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : { temperature: 0.2 }),
        },
      }),
      SERVER_CONFIG.AI_TIMEOUT_MS,
    );

  const modelsToTry = [SERVER_CONFIG.MODEL_NAME, SERVER_CONFIG.FALLBACK_MODEL_NAME];
  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const modelName = modelsToTry[mIdx];
    let attempt = 0;
    const maxAttempts = 3;
    while (attempt < maxAttempts) {
      try {
        const response = await invoke(modelName);
        assertResponseNotBlocked(response);
        return response.text ?? '';
      } catch (err) {
        if (err instanceof AiServiceError && err.code === 'AI_KEY_MISSING') {
          throw err;
        }
        attempt += 1;
        if (attempt < maxAttempts) {
          const delay = attempt * 1000;
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
        if (mIdx < modelsToTry.length - 1) {
          break; // Try next model
        }
        if (isQuotaOrRateLimitError(err)) {
          throw new AiServiceError(
            'RATE_LIMITED',
            429,
            'Too many AI requests right now. Please wait a minute and click Try again.',
            'Pause for 30 seconds and click Try again.',
          );
        }
        throw new AiServiceError(
          'AI_UPSTREAM_ERROR',
          502,
          'The AI service could not complete this request right now.',
          'Please wait a moment and click Try again.',
        );
      }
    }
  }

  throw new AiServiceError(
    'AI_UPSTREAM_ERROR',
    502,
    'The AI service could not complete this request right now.',
    'Please wait a moment and click Try again.',
  );
}

export interface StrictJsonCallOptions {
  badJsonCode?: string;
  generateFn?: (contents: string, systemInstruction: string, responseSchema: Schema) => Promise<string>;
}

export async function callGeminiStrictJson<T>(
  contents: string,
  systemInstruction: string,
  responseSchema: Schema,
  options: StrictJsonCallOptions = {},
): Promise<T> {
  const badJsonCode = options.badJsonCode || 'E-AI-003';
  const invoke =
    options.generateFn ||
    ((promptText, sysInst, schema) => generateWithRetry(promptText, sysInst, schema));

  const firstRaw = await invoke(contents, systemInstruction, responseSchema);
  const firstParsed = parseJsonStrict<T>(firstRaw);
  if (firstParsed) {
    return sanitizeJsonStrings(firstParsed);
  }

  // Retry once with stricter JSON instruction
  const stricterInstruction = `${systemInstruction} CRITICAL: Your previous output was not valid JSON. Output ONLY a single strict JSON object matching the schema with no markdown fences and no surrounding text.`;
  const secondRaw = await invoke(contents, stricterInstruction, responseSchema);
  const secondParsed = parseJsonStrict<T>(secondRaw);
  if (secondParsed) {
    return sanitizeJsonStrings(secondParsed);
  }

  throw new AiServiceError(
    badJsonCode,
    502,
    'The AI returned invalid JSON twice.',
    'Click Try again or switch to Short detail mode.',
  );
}

export async function callGeminiJson<T>(task: AiTaskName, contents: string): Promise<T> {
  const prompt = AI_PROMPTS[task];
  return callGeminiStrictJson<T>(contents, prompt.systemInstruction, prompt.responseSchema, {
    badJsonCode: 'AI_BAD_JSON',
  });
}

export interface GroundingSource {
  url: string;
  title: string;
  type: 'official' | 'secondary' | 'unverified';
}

export interface SearchGroundingResult {
  text: string;
  sources: GroundingSource[];
  searchQueries: string[];
}

export function extractReadableSourceLabel(source?: { url?: string; title?: string }): string {
  if (!source) return 'official textbook board';
  const rawTitle = (source.title || '').trim();
  if (source.url) {
    try {
      const hostname = new URL(source.url).hostname.replace(/^www\./, '');
      const isRedirectHost =
        hostname.includes('vertexaisearch.cloud.google.com') ||
        hostname === 'google.com' ||
        hostname.endsWith('.google.com');
      if (!isRedirectHost && hostname) {
        return hostname;
      }
    } catch {
      // ignore invalid url
    }
  }
  return rawTitle || 'official textbook board';
}

export async function callGeminiWithSearchGrounding(
  contents: string,
  systemInstruction: string,
): Promise<SearchGroundingResult> {
  const ai = getAiClient();
  const modelsToTry = [SERVER_CONFIG.MODEL_NAME, SERVER_CONFIG.FALLBACK_MODEL_NAME];

  const officialMarkers = [
    '.edu.pk',
    '.gov.pk',
    'fbise',
    'pctb',
    'stbb',
    'kptbb',
    'btbb',
    'ncc.gov',
    'nbf.org',
    'biselahore',
    'biserwp',
    'bisemultan',
    'bisesahiwal',
    'bisesargodha',
    'bisefsd',
    'bisegrw',
    'bisedgk',
    'bisebwp',
    'bsek',
    'biek',
    'biseh',
    'bisesuksindh',
    'biselrk',
    'bisemirpurkhas',
    'bisesba',
    'bisep',
    'biseatd',
    'bisemdn',
    'bisess',
    'bisemalakand',
    'bisekt',
    'biseb',
    'bisedik',
    'bbiseqta',
    'ajkbise',
    'aku.edu',
    'federal board',
    'punjab curriculum',
    'sindh textbook',
    'kpk textbook',
    'national book foundation',
  ];

  const secondaryMarkers = [
    'ilmkidunya',
    'taleemcity',
    'parho.pk',
    'pakistanbiography',
    'study.pk',
    'topstudyworld',
    'sabaq.pk',
    'khanacademy',
    'eduvision',
  ];

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const modelName = modelsToTry[mIdx];
    let attempt = 0;
    while (true) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents,
            config: {
              systemInstruction,
              tools: [{ googleSearch: {} }],
            },
          }),
          SERVER_CONFIG.AI_TIMEOUT_MS,
        );

        const text = response.text || '';
        const candidate = response.candidates?.[0];
        const chunks = candidate?.groundingMetadata?.groundingChunks || [];
        const webQueries = candidate?.groundingMetadata?.webSearchQueries || [];

        const sources: GroundingSource[] = [];
        const seenKeys = new Set<string>();

        for (const chunk of chunks) {
          const web = (chunk as { web?: { uri?: string; title?: string } }).web;
          const dedupeKey = `${web?.uri || ''}|${web?.title || ''}`;
          if (web?.uri && !seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            const combined = `${web.uri} ${web.title || ''}`.toLowerCase();
            const isOfficial = officialMarkers.some((marker) => combined.includes(marker));
            const isSecondary = !isOfficial && secondaryMarkers.some((marker) => combined.includes(marker));

            sources.push({
              url: web.uri,
              title: (web.title || '').trim() || 'Curriculum Reference',
              type: isOfficial ? 'official' : isSecondary ? 'secondary' : 'unverified',
            });
          }
        }

        return {
          text,
          sources,
          searchQueries: webQueries,
        };
      } catch (err) {
        if (err instanceof AiServiceError) throw err;
        if (isQuotaOrRateLimitError(err)) {
          if (mIdx < modelsToTry.length - 1) break;
          throw new AiServiceError(
            'E-SYL-003',
            429,
            'Search grounding quota reached for board research. Please wait a minute and retry.',
            'Wait 60 seconds and retry board research.',
          );
        }
        if (attempt === 0 && isRetryableStatus(err)) {
          attempt += 1;
          await new Promise((resolve) => setTimeout(resolve, 800));
          continue;
        }
        throw new AiServiceError(
          'AI_UPSTREAM_ERROR',
          502,
          'Could not complete live curriculum search right now.',
          'Please wait a moment and click Try again.',
        );
      }
    }
  }

  throw new AiServiceError(
    'AI_UPSTREAM_ERROR',
    502,
    'Could not complete live curriculum search right now.',
    'Please wait a moment and click Try again.',
  );
}

async function generateMultimodalWithRetry(
  parts: Part[],
  systemInstruction: string,
  responseSchema: Schema,
): Promise<string> {
  const ai = getAiClient();

  const invoke = (modelName: string) =>
    withTimeout(
      ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: responseSchema as never,
          safetySettings: GEMINI_SAFETY_SETTINGS,
          ...(modelName.startsWith('gemini-4-')
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : { temperature: 0.2 }),
        },
      }),
      SERVER_CONFIG.AI_TIMEOUT_MS,
    );

  const modelsToTry = [SERVER_CONFIG.MODEL_NAME, SERVER_CONFIG.FALLBACK_MODEL_NAME];
  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const modelName = modelsToTry[mIdx];
    let attempt = 0;
    while (true) {
      try {
        const response = await invoke(modelName);
        assertResponseNotBlocked(response);
        return response.text ?? '';
      } catch (err) {
        if (err instanceof AiServiceError) {
          throw err;
        }
        if (isQuotaOrRateLimitError(err)) {
          if (mIdx < modelsToTry.length - 1) {
            break;
          }
          throw new AiServiceError(
            'RATE_LIMITED',
            429,
            'Too many AI requests right now. Please wait a minute and click Try again.',
            'Pause for 60 seconds and click Try again.',
          );
        }
        if (attempt === 0 && isRetryableStatus(err)) {
          attempt += 1;
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        throw new AiServiceError(
          'AI_UPSTREAM_ERROR',
          502,
          'The AI service could not read this document section right now.',
          'Press Try again; it continues from the last finished page.',
        );
      }
    }
  }

  throw new AiServiceError(
    'AI_UPSTREAM_ERROR',
    502,
    'The AI service could not read this document section right now.',
    'Press Try again; it continues from the last finished page.',
  );
}

function cleanDocumentTextPreserveTables(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function sanitizePreservingNewlines<T>(input: T): T {
  if (typeof input === 'string') {
    return cleanDocumentTextPreserveTables(input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizePreservingNewlines(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = sanitizePreservingNewlines(v);
    }
    return out as T;
  }
  return input;
}

export async function callGeminiMultimodalJson<T>(
  parts: Part[],
  systemInstruction: string,
  responseSchema: Schema,
): Promise<T> {
  const firstRaw = await generateMultimodalWithRetry(parts, systemInstruction, responseSchema);
  const firstParsed = parseJsonStrict<T>(firstRaw);
  if (firstParsed) {
    return sanitizePreservingNewlines(firstParsed);
  }

  const stricterInstruction = `${systemInstruction} CRITICAL: Output ONLY a single strict JSON object matching the schema.`;
  const secondRaw = await generateMultimodalWithRetry(parts, stricterInstruction, responseSchema);
  const secondParsed = parseJsonStrict<T>(secondRaw);
  if (secondParsed) {
    return sanitizePreservingNewlines(secondParsed);
  }

  throw new AiServiceError(
    'AI_BAD_JSON',
    502,
    'The AI returned an unreadable response format.',
    'Press Try again; it continues from the last finished page.',
  );
}

export async function embedTexts(
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_DOCUMENT',
): Promise<number[][]> {
  const ai = getAiClient();
  const safeTexts = texts.map((t) => t.slice(0, 6000).trim()).filter(Boolean);
  if (safeTexts.length === 0) {
    return [];
  }

  // Batch up to 20 texts per request using Content[] so each text yields its own vector
  const batches: string[][] = [];
  for (let i = 0; i < safeTexts.length; i += 20) {
    batches.push(safeTexts.slice(i, i + 20));
  }

  const allEmbeddings: number[][] = [];
  for (const batch of batches) {
    let attempt = 0;
    while (true) {
      try {
        const result = await withTimeout(
          ai.models.embedContent({
            model: SERVER_CONFIG.EMBEDDING_MODEL,
            contents: batch.map((text) => ({ parts: [{ text }] })),
            config: {
              outputDimensionality: SERVER_CONFIG.EMBEDDING_DIMENSIONS,
              taskType,
            },
          }),
          SERVER_CONFIG.AI_TIMEOUT_MS,
        );
        const vectors = (result.embeddings || []).map((e) => e.values || []);
        if (vectors.length !== batch.length) {
          throw new Error('Embedding count mismatch');
        }
        allEmbeddings.push(...vectors);
        break;
      } catch (err) {
        if (err instanceof AiServiceError) throw err;
        if (attempt === 0 && isRetryableStatus(err)) {
          attempt += 1;
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        throw new AiServiceError(
          'AI_EMBED_FAILED',
          502,
          'Could not process text embeddings right now.',
          'Wait a few seconds and click Try again.',
        );
      }
    }
  }

  return allEmbeddings;
}
