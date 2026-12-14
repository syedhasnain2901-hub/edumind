import { GoogleGenAI, ThinkingLevel, Type, type Part, type Schema } from '@google/genai';
import { SERVER_CONFIG } from '../config.ts';
import { AiServiceError } from '../gemini.ts';
import { cleanDeep } from './clean.ts';
import {
  getRecordedTelemetry,
  recordModuleTelemetry,
  type ModuleCallTelemetryEntry,
  type PromptModule,
  type PromptTier,
} from './common.ts';
import { getModule, listModules } from './registry.ts';
import { assertResponseNotBlocked, GEMINI_SAFETY_SETTINGS, type SafetyCheckableResponse } from './safety.ts';
import { wrapData } from './wrap.ts';

export const DEFAULT_TRANSIENT_RETRY_DELAYS_MS = [2000, 6000] as const;

export type { ModuleCallTelemetryEntry };

export interface ModuleRegistryTelemetry {
  id: string;
  version: string;
  temperature: number;
  tier: PromptTier;
  recentCalls: ModuleCallTelemetryEntry[];
}

export interface ModelRawResponse extends SafetyCheckableResponse {
  text?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  } | null;
}

export interface CallModuleOptions<TContext = unknown> {
  /** Mark true only when caller already wrapped all untrusted inputs with wrapData. */
  preWrapped?: boolean;
  label?: string;
  attrs?: Record<string, string | number | boolean | undefined>;
  /** Optional multimodal parts (e.g. images/PDFs for DOCUMENT_READER) alongside text payload. */
  parts?: Part[];
  /** Optional context passed to mod.validate(parsed, validationContext). */
  validationContext?: TContext;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  /** Test/override hook for model invocation. */
  generateFn?: (req: {
    model: string;
    contents: string | Part[];
    systemInstruction: string;
    schema: Schema;
    maxOutputTokens: number;
    temperature: number;
  }) => Promise<ModelRawResponse>;
}

export function getPromptTelemetry(): ModuleRegistryTelemetry[] {
  return listModules().map((mod) => ({
    id: mod.id,
    version: mod.version,
    temperature: mod.temperature,
    tier: mod.tier,
    recentCalls: getRecordedTelemetry(mod.id),
  }));
}

let cachedAiClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(
      'E-SERVER-001',
      503,
      'The AI service key is not configured on the server yet.',
      'Add GEMINI_API_KEY in Settings > Secrets and restart the app.',
    );
  }
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

let primaryCooldownUntil = 0;

function resolveModelForTier(tier: PromptTier): { model: string; thinkingLevel: ThinkingLevel } {
  switch (tier) {
    case 'lite':
    case 'fast':
      return { model: SERVER_CONFIG.FALLBACK_MODEL_NAME, thinkingLevel: ThinkingLevel.MINIMAL };
    case 'strong':
    case 'reasoning':
      return { model: SERVER_CONFIG.MODEL_NAME, thinkingLevel: ThinkingLevel.HIGH };
    case 'decisions':
      return { model: 'gemini-decision-1', thinkingLevel: ThinkingLevel.LOW };
    case 'standard':
    default:
      return { model: SERVER_CONFIG.MODEL_NAME, thinkingLevel: ThinkingLevel.LOW };
  }
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function validateAgainstSchema(value: unknown, schema: Schema, path = '$'): string | null {
  if (!schema) return null;
  if (value === null && schema.nullable) return null;
  if (!schema.type) return null;

  switch (schema.type) {
    case Type.OBJECT: {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return `${path} must be an object`;
      }
      const record = value as Record<string, unknown>;
      const required = schema.required || [];
      const props = schema.properties || {};
      for (const reqKey of required) {
        const allowsNull = Boolean(props[reqKey]?.nullable);
        if (
          !(reqKey in record) ||
          record[reqKey] === undefined ||
          (record[reqKey] === null && !allowsNull)
        ) {
          return `${path}.${reqKey} is required`;
        }
      }
      for (const [propKey, propSchema] of Object.entries(props)) {
        if (record[propKey] !== undefined && record[propKey] !== null) {
          const nestedErr = validateAgainstSchema(record[propKey], propSchema, `${path}.${propKey}`);
          if (nestedErr) return nestedErr;
        }
      }
      return null;
    }
    case Type.ARRAY: {
      if (!Array.isArray(value)) {
        return `${path} must be an array`;
      }
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const itemErr = validateAgainstSchema(value[i], schema.items, `${path}[${i}]`);
          if (itemErr) return itemErr;
        }
      }
      return null;
    }
    case Type.STRING: {
      if (typeof value !== 'string') {
        return `${path} must be a string`;
      }
      return null;
    }
    case Type.INTEGER: {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `${path} must be an integer`;
      }
      return null;
    }
    case Type.NUMBER: {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `${path} must be a number`;
      }
      return null;
    }
    case Type.BOOLEAN: {
      if (typeof value !== 'boolean') {
        return `${path} must be a boolean`;
      }
      return null;
    }
    default:
      return null;
  }
}

function parseAndValidateOutput<T>(
  rawText: string,
  mod: PromptModule<any>,
  validationContext?: unknown,
): { ok: true; data: T } | { ok: false; reason: string } {
  const stripped = stripCodeFences(rawText || '');
  if (!stripped) {
    return { ok: false, reason: 'Empty response text' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch (err) {
    return {
      ok: false,
      reason: `JSON syntax error (${err instanceof Error ? err.message : 'unparseable'})`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Top-level JSON value must be an object' };
  }

  const schemaErr = validateAgainstSchema(parsed, mod.schema);
  if (schemaErr) {
    return { ok: false, reason: schemaErr };
  }

  const customErr = mod.validate(parsed, validationContext);
  if (customErr) {
    return { ok: false, reason: customErr };
  }

  return { ok: true, data: parsed as T };
}

function extractHttpStatus(err: unknown): number {
  if (!err || typeof err !== 'object') return 0;
  const record = err as Record<string, unknown>;
  const direct = Number(record.status ?? record.statusCode ?? record.code ?? 0);
  if (Number.isFinite(direct) && direct >= 400) return direct;
  const msg = String(record.message ?? '').toLowerCase();
  if (msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota')) {
    return 429;
  }
  if (msg.includes('503')) return 503;
  if (msg.includes('502')) return 502;
  if (msg.includes('500')) return 500;
  return 0;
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
              'E-AI-002',
              504,
              'The study model took longer than 60 seconds to respond.',
              'Click Try again with a smaller section of your material.',
            ),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function invokeWithTransientRetries(
  mod: PromptModule<any>,
  contents: string | Part[],
  systemInstruction: string,
  options: CallModuleOptions<any>,
): Promise<{ response: ModelRawResponse; inputTokens: number; outputTokens: number }> {
  const { model: preferredModel, thinkingLevel } = resolveModelForTier(mod.tier);
  const timeoutMs = options.timeoutMs ?? SERVER_CONFIG.AI_TIMEOUT_MS;
  const retryDelays = options.retryDelaysMs ?? [...DEFAULT_TRANSIENT_RETRY_DELAYS_MS];

  const isLiveSdk = !options.generateFn;
  let activeModel =
    isLiveSdk &&
    preferredModel === SERVER_CONFIG.MODEL_NAME &&
    Date.now() < primaryCooldownUntil
      ? SERVER_CONFIG.FALLBACK_MODEL_NAME
      : preferredModel;

  const runOnce = async (modelToUse: string): Promise<ModelRawResponse> => {
    if (options.generateFn) {
      return options.generateFn({
        model: modelToUse,
        contents,
        systemInstruction,
        schema: mod.schema,
        maxOutputTokens: mod.maxOutputTokens,
        temperature: mod.temperature,
      });
    }

    const client = getClient();
    const isGemini4 = modelToUse.startsWith('gemini-4-');
    const config: Record<string, unknown> = {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: mod.schema,
      safetySettings: GEMINI_SAFETY_SETTINGS,
      maxOutputTokens: mod.maxOutputTokens,
      ...(isGemini4
        ? { thinkingConfig: { thinkingLevel } }
        : { temperature: mod.temperature }),
    };

    const sdkContents = Array.isArray(contents) ? [{ role: 'user', parts: contents }] : contents;
    const res = await client.models.generateContent({
      model: modelToUse,
      contents: sdkContents,
      config: config as never,
    });

    return {
      text: res.text,
      promptFeedback: res.promptFeedback as ModelRawResponse['promptFeedback'],
      candidates: res.candidates as ModelRawResponse['candidates'],
      usageMetadata: res.usageMetadata as ModelRawResponse['usageMetadata'],
    };
  };

  let retryIndex = 0;
  while (true) {
    try {
      const response = await withTimeout(runOnce(activeModel), timeoutMs);
      assertResponseNotBlocked(response);
      return {
        response,
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      };
    } catch (err) {
      if (err instanceof AiServiceError) {
        if (err.code === 'E-AI-002' && retryIndex < retryDelays.length) {
          if (isLiveSdk && activeModel !== SERVER_CONFIG.FALLBACK_MODEL_NAME) {
            primaryCooldownUntil = Date.now() + 300_000;
            activeModel = SERVER_CONFIG.FALLBACK_MODEL_NAME;
          }
          await sleep(retryDelays[retryIndex]);
          retryIndex += 1;
          continue;
        }
        throw err;
      }

      const status = extractHttpStatus(err);
      const is429 = status === 429;
      const is5xx = status >= 500 && status <= 599;

      if ((is429 || is5xx) && retryIndex < retryDelays.length) {
        if (isLiveSdk && activeModel !== SERVER_CONFIG.FALLBACK_MODEL_NAME) {
          primaryCooldownUntil = Date.now() + 300_000;
          activeModel = SERVER_CONFIG.FALLBACK_MODEL_NAME;
        }
        await sleep(retryDelays[retryIndex]);
        retryIndex += 1;
        continue;
      }

      if (is429) {
        throw new AiServiceError(
          'E-AI-001',
          429,
          'Many requests right now; wait 30 seconds, we retry for you.',
          'Wait 30 seconds and click Try again.',
        );
      }

      throw new AiServiceError(
        'E-AI-002',
        502,
        'The study model could not respond right now.',
        'Please wait a few seconds and click Try again.',
      );
    }
  }
}

export async function callModule<T extends Record<string, unknown>>(
  id: string,
  payload: string | Record<string, unknown>,
  options: CallModuleOptions<any> = {},
): Promise<T & { promptVersion: string }> {
  const mod = getModule(id);
  if (!mod) {
    throw new AiServiceError(
      'E-SERVER-001',
      500,
      `Unknown prompt module requested: ${id}.`,
      'Contact support or check server prompt registry.',
    );
  }

  const startedAt = Date.now();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const rawPayloadString = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const textContent = options.preWrapped
    ? rawPayloadString
    : wrapData(options.label || mod.id, rawPayloadString, {
        module: mod.id,
        version: mod.version,
        ...(options.attrs || {}),
      });

  const contents: string | Part[] =
    options.parts && options.parts.length > 0
      ? [...options.parts, { text: textContent }]
      : textContent;

  const baseInstruction = `${mod.instruction}\n[Module: ${mod.id} v${mod.version}]`;

  try {
    const first = await invokeWithTransientRetries(mod, contents, baseInstruction, options);
    totalInputTokens += first.inputTokens;
    totalOutputTokens += first.outputTokens;

    const firstCheck = parseAndValidateOutput<T>(
      first.response.text ?? '',
      mod,
      options.validationContext,
    );
    if (firstCheck.ok) {
      const cleaned = cleanDeep(firstCheck.data);
      recordModuleTelemetry(mod.id, {
        timestamp: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        errorCode: null,
      });
      return {
        ...cleaned,
        promptVersion: `${mod.id}@${mod.version}`,
      };
    }

    // Retry ONCE with explicit correction reason
    const correctionInstruction = `${baseInstruction}\nYour previous output was invalid because: ${firstCheck.reason}. Return only the corrected JSON.`;
    const second = await invokeWithTransientRetries(mod, contents, correctionInstruction, options);
    totalInputTokens += second.inputTokens;
    totalOutputTokens += second.outputTokens;

    const secondCheck = parseAndValidateOutput<T>(
      second.response.text ?? '',
      mod,
      options.validationContext,
    );
    if (secondCheck.ok) {
      const cleaned = cleanDeep(secondCheck.data);
      recordModuleTelemetry(mod.id, {
        timestamp: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        errorCode: null,
      });
      return {
        ...cleaned,
        promptVersion: `${mod.id}@${mod.version}`,
      };
    }

    throw new AiServiceError(
      'E-AI-003',
      502,
      'Press Try again; nothing was lost.',
      'Click Try again to request a fresh formatted answer.',
    );
  } catch (err) {
    const errorCode = err instanceof AiServiceError ? err.code : 'E-AI-002';
    recordModuleTelemetry(mod.id, {
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      errorCode,
    });
    throw err;
  }
}
