import crypto from 'node:crypto';

const NONCE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function createNonce(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += NONCE_ALPHABET[bytes[i] % NONCE_ALPHABET.length];
  }
  return out;
}

function stripClosingDataTags(value: string): string {
  return value.replace(/<\/\s*DATA[^>]*>/gi, '');
}

function sanitizeAttrValue(value: string | number | boolean): string {
  return stripClosingDataTags(String(value))
    .replace(/[\r\n<>"]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function wrapData(
  label: string,
  text: string,
  attrs?: Record<string, string | number | boolean | undefined>,
): string {
  const nonce = createNonce(8);
  const safeLabel = sanitizeAttrValue(label || 'data') || 'data';

  const extraAttrs: string[] = [];
  if (attrs) {
    for (const [rawKey, rawVal] of Object.entries(attrs)) {
      if (rawVal === undefined) continue;
      const safeKey = rawKey.replace(/[^A-Za-z0-9_-]/g, '');
      if (!safeKey || safeKey === 'label') continue;
      extraAttrs.push(`${safeKey}="${sanitizeAttrValue(rawVal)}"`);
    }
  }

  const attrSuffix = extraAttrs.length > 0 ? ` ${extraAttrs.join(' ')}` : '';
  const safeText = stripClosingDataTags(typeof text === 'string' ? text : JSON.stringify(text ?? ''));

  return `<DATA_${nonce} label="${safeLabel}"${attrSuffix}>${safeText}</DATA_${nonce}>`;
}
