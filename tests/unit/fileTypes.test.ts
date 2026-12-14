import { describe, expect, it } from 'vitest';
import { fileKind, isCopyable, resolveMimeType } from '@/lib/fileTypes';
import { detectTextType, extractUrl, isUrl } from '@/lib/contentDetect';
import { parsePairingCode, pairingQrValue } from '@/services/pairing';

describe('resolveMimeType', () => {
  it('accepts allowed types', () => {
    expect(resolveMimeType('a.pdf', 'application/pdf')).toBe('application/pdf');
    expect(resolveMimeType('a.docx', '')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(resolveMimeType('photo.JPG', 'image/jpg')).toBe('image/jpeg');
    expect(resolveMimeType('a.zip', 'application/x-zip-compressed')).toBe('application/zip');
  });
  it('rejects disallowed types', () => {
    expect(resolveMimeType('evil.exe', 'application/x-msdownload')).toBeNull();
    expect(resolveMimeType('script.sh', '')).toBeNull();
  });
  it('classifies kinds', () => {
    expect(fileKind('application/pdf')).toBe('pdf');
    expect(fileKind('image/webp')).toBe('image');
    expect(isCopyable('text/plain')).toBe(true);
    expect(isCopyable('application/zip')).toBe(false);
  });
});

describe('content detection', () => {
  it('detects URLs', () => {
    expect(isUrl('https://example.com/a?b=1')).toBe(true);
    expect(detectTextType('https://example.com')).toBe('url');
    expect(extractUrl('look at https://x.dev/page now')).toBe('https://x.dev/page');
  });
  it('detects code', () => {
    expect(detectTextType('const a = 1;\nfunction f() {\n  return a;\n}')).toBe('code');
  });
  it('treats prose as text', () => expect(detectTextType('Buy milk and eggs')).toBe('text'));
});

describe('pairing codes', () => {
  const token = 'A'.repeat(43);
  it('round-trips the QR payload', () => expect(parsePairingCode(pairingQrValue(token))).toBe(token));
  it('rejects invalid payloads', () => {
    expect(parsePairingCode('https://evil.example/pair')).toBeNull();
    expect(parsePairingCode('short')).toBeNull();
  });
});
