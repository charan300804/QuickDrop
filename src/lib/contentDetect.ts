export type TextContentType = 'text' | 'url' | 'code';

const URL_RE = /^(https?:\/\/)[^\s]+$/i;

export function isUrl(value: string): boolean {
  const v = value.trim();
  if (!URL_RE.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const CODE_HINTS = [
  /^\s*(import|export|const|let|var|function|class|def|public|private|package|#include|using)\b/m,
  /[{};]\s*$/m,
  /=>|::|<\/?[a-z][\w-]*>|\bSELECT\b.+\bFROM\b/i,
];

/** Heuristic classification for text entered or shared into QuickDrop. */
export function detectTextType(value: string): TextContentType {
  const v = value.trim();
  if (isUrl(v)) return 'url';
  if (v.startsWith('```')) return 'code';
  const lines = v.split('\n');
  if (lines.length >= 2) {
    const hits = CODE_HINTS.filter((re) => re.test(v)).length;
    const indented = lines.filter((l) => /^( {2,}|\t)/.test(l)).length;
    if (hits >= 2 || (hits >= 1 && indented >= 1)) return 'code';
  }
  return 'text';
}

/** Extract the first URL from shared text (e.g. "Check this https://x.y"). */
export function extractUrl(value: string): string | null {
  const m = value.match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0] : null;
}
