export function cleanText(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[`*_~#>]+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/([!?.])\1{1,}/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
