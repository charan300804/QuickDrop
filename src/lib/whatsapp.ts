/**
 * WhatsApp hand-off helpers. QuickDrop never sends WhatsApp messages itself: it opens the official
 * WhatsApp app / WhatsApp Web through the documented Click-to-Chat links with a pre-filled message,
 * and the user presses Send inside WhatsApp.
 * https://faq.whatsapp.com/5913398998672934
 */

/** Normalise a phone number to digits only in international format (no +, no leading zeros). */
export function normalizePhone(input: string, defaultCountryCode?: string | null): string | null {
  let s = input.trim();
  if (!s) return null;
  const hasPlus = s.startsWith('+');
  s = s.replace(/[^\d]/g, '');
  if (!s) return null;
  if (!hasPlus) {
    if (s.startsWith('00')) s = s.slice(2);
    else if (defaultCountryCode && (s.startsWith('0') || s.length <= 10)) s = defaultCountryCode + s.replace(/^0+/, '');
  }
  if (s.length < 7 || s.length > 15 || s.startsWith('0')) return null;
  return s;
}

export type WhatsAppTarget = 'universal' | 'web' | 'app';

/**
 * Build a Click-to-Chat URL.
 *  - universal: https://wa.me/<number>?text=…  (works on Android & desktop; opens the app when installed)
 *  - web:       https://web.whatsapp.com/send?phone=<number>&text=…
 *  - app:       whatsapp://send?phone=<number>&text=…  (WhatsApp Desktop / Android deep link)
 * Without a number, WhatsApp opens a contact picker with the message pre-filled.
 */
export function buildClickToChatUrl(phoneDigits: string | null, message: string, target: WhatsAppTarget = 'universal'): string {
  const text = encodeURIComponent(message);
  switch (target) {
    case 'web':
      return phoneDigits
        ? `https://web.whatsapp.com/send?phone=${phoneDigits}&text=${text}`
        : `https://web.whatsapp.com/send?text=${text}`;
    case 'app':
      return phoneDigits ? `whatsapp://send?phone=${phoneDigits}&text=${text}` : `whatsapp://send?text=${text}`;
    default:
      return phoneDigits ? `https://wa.me/${phoneDigits}?text=${text}` : `https://wa.me/?text=${text}`;
  }
}

/** Honest status model for an outgoing hand-off (QuickDrop cannot observe delivery). */
export type HandoffStatus = 'draft' | 'ready' | 'opened' | 'user_confirmed';

export const HANDOFF_LABEL: Record<HandoffStatus, string> = {
  draft: 'Draft',
  ready: 'Ready to send',
  opened: 'WhatsApp opened',
  user_confirmed: 'You confirmed sending',
};
