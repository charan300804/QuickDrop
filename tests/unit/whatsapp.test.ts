import { describe, expect, it } from 'vitest';
import { buildClickToChatUrl, normalizePhone } from '@/lib/whatsapp';

describe('normalizePhone', () => {
  it('strips formatting from international numbers', () => expect(normalizePhone('+44 7700 900-123')).toBe('447700900123'));
  it('handles 00 prefix', () => expect(normalizePhone('0044 7700 900123')).toBe('447700900123'));
  it('applies the default country code to local numbers', () => expect(normalizePhone('09876543210', '91')).toBe('919876543210'));
  it('rejects nonsense', () => {
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
  });
});

describe('buildClickToChatUrl', () => {
  it('builds an official wa.me link with an encoded pre-filled message', () => {
    expect(buildClickToChatUrl('447700900123', 'Hi & bye?')).toBe('https://wa.me/447700900123?text=Hi%20%26%20bye%3F');
  });
  it('builds a WhatsApp Web link for desktop', () => {
    expect(buildClickToChatUrl('447700900123', 'x', 'web')).toBe('https://web.whatsapp.com/send?phone=447700900123&text=x');
  });
  it('omits the phone when unknown so WhatsApp lets the user pick the chat', () => {
    expect(buildClickToChatUrl(null, 'hello')).toBe('https://wa.me/?text=hello');
  });
});
