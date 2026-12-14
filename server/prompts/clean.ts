const PRESERVED_FIELDS = new Set(['formula', 'equation', 'code']);
const PRESERVED_IDENTIFIER_FIELDS = new Set([
  'id',
  'chunkId',
  'materialId',
  'src',
  'boardCode',
  'promptVersion',
  'status',
  'domain_type',
  'source_url',
  'domain',
  'type',
  'bloom',
  'action',
]);

const URL_PATTERN = /https?:\/\/[^\s<>"')]+/gi;
const HEX_COLOR_PATTERN = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function protectTokens(input: string): { text: string; tokens: string[] } {
  const tokens: string[] = [];
  const stash = (match: string): string => {
    const idx = tokens.length;
    tokens.push(match);
    return `\uE000PROTECTED${idx}\uE001`;
  };

  let text = input.replace(URL_PATTERN, stash);
  text = text.replace(HEX_COLOR_PATTERN, stash);
  return { text, tokens };
}

function restoreTokens(input: string, tokens: string[]): string {
  return input.replace(/\uE000PROTECTED(\d+)\uE001/g, (_m, idxStr) => {
    const idx = Number(idxStr);
    return tokens[idx] ?? '';
  });
}

export function cleanText(s: string): string {
  if (!s) return '';
  const { text: protectedText, tokens } = protectTokens(String(s));

  const cleaned = protectedText
    // Strip markdown code fences and inline backticks
    .replace(/```[a-zA-Z0-9_-]*\s*/g, '')
    .replace(/`+/g, '')
    // Strip markdown headings and stray # (hex colors and URLs already stashed)
    .replace(/#/g, '')
    // Strip emphasis markers (* and _) (URLs already stashed)
    .replace(/[*_]+/g, '')
    // Strip markdown blockquote prefixes (> ) at line starts
    .replace(/(^|\n)\s*>+\s?/g, '$1')
    // Strip leading bullet markers ("- ")
    .replace(/(^|\n)\s*-\s+/g, '$1')
    // Strip emojis without touching Urdu script, numbers, or subscripts like H₂O
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // Collapse repeated punctuation (e.g. "!!", "??", "..")
    .replace(/([!?.,;:])\1+/g, '$1')
    // Collapse double spaces/tabs per line
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n');

  return restoreTokens(cleaned, tokens).trim();
}

export function cleanDeep<T>(obj: T, currentKey?: string): T {
  if (currentKey && PRESERVED_FIELDS.has(currentKey)) {
    return obj;
  }

  if (typeof obj === 'string') {
    if (currentKey && PRESERVED_IDENTIFIER_FIELDS.has(currentKey)) {
      return obj.trim() as unknown as T;
    }
    return cleanText(obj) as unknown as T;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => cleanDeep(item, currentKey)) as unknown as T;
  }

  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = cleanDeep(v, k);
    }
    return out as T;
  }

  return obj;
}
