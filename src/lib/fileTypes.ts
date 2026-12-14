import { fileExtension } from './utils';

/** Allowed MIME types. Must match the bucket configuration and qd_allowed_mime() in the migrations. */
export const ALLOWED_MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  json: 'application/json',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

export const ALLOWED_MIME_TYPES = new Set<string>([...Object.values(ALLOWED_MIME_BY_EXT), 'application/x-zip-compressed']);

export const ACCEPT_ATTRIBUTE = [
  ...Object.keys(ALLOWED_MIME_BY_EXT).map((e) => `.${e}`),
  ...ALLOWED_MIME_TYPES,
].join(',');

/**
 * Resolve the MIME type we will send to the server. Browsers / Android sometimes report an empty
 * or generic type, so fall back to the extension. Returns null when the file is not permitted.
 */
export function resolveMimeType(name: string, reported: string | undefined | null): string | null {
  const r = (reported ?? '').toLowerCase().split(';')[0]!.trim();
  if (r === 'image/jpg') return 'image/jpeg';
  if (r && ALLOWED_MIME_TYPES.has(r)) return r === 'application/x-zip-compressed' ? 'application/zip' : r;
  const byExt = ALLOWED_MIME_BY_EXT[fileExtension(name)];
  return byExt ?? null;
}

export type FileKind = 'image' | 'pdf' | 'text' | 'document' | 'spreadsheet' | 'presentation' | 'archive' | 'audio' | 'video' | 'other';

export function fileKind(mime: string | null | undefined): FileKind {
  const m = mime ?? '';
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('text/') || m === 'application/json') return 'text';
  if (m.includes('word')) return 'document';
  if (m.includes('excel') || m.includes('spreadsheet')) return 'spreadsheet';
  if (m.includes('powerpoint') || m.includes('presentation')) return 'presentation';
  if (m.includes('zip')) return 'archive';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('video/')) return 'video';
  return 'other';
}

export function formatLabel(mime: string | null | undefined, name?: string | null): string {
  const ext = name ? fileExtension(name) : '';
  if (ext) return ext.toUpperCase();
  return (mime ?? 'file').split('/').pop()!.toUpperCase();
}

/** Images and plain text can be copied to the clipboard directly. */
export function isCopyable(mime: string | null | undefined): boolean {
  const k = fileKind(mime);
  return k === 'text' || mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp';
}
