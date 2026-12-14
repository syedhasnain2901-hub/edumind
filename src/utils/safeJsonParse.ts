export type SafeParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export function safeJsonParse<T>(raw: string): SafeParseResult<T> {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Empty response text.' };
  }
  try {
    const cleaned = stripMarkdownFences(raw);
    const parsed = JSON.parse(cleaned) as T;
    if (parsed === null || typeof parsed !== 'object') {
      return { ok: false, error: 'Parsed JSON is not an object or array.' };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid JSON payload.',
    };
  }
}
