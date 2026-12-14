export type StorageLevel = 'normal' | 'warning' | 'critical' | 'full';

export interface Thresholds {
  warningPercent: number;
  criticalPercent: number;
  /** Usage must drop below this before a raised warning clears (hysteresis). */
  clearPercent: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { warningPercent: 80, criticalPercent: 95, clearPercent: 75 };

/** Level purely from the numbers (no memory). */
export function rawLevel(usedBytes: number, quotaBytes: number, t: Thresholds = DEFAULT_THRESHOLDS): StorageLevel {
  if (quotaBytes <= 0) return 'normal';
  if (usedBytes >= quotaBytes) return 'full';
  const pct = (usedBytes / quotaBytes) * 100;
  if (pct >= t.criticalPercent) return 'critical';
  if (pct >= t.warningPercent) return 'warning';
  return 'normal';
}

const ORDER: StorageLevel[] = ['normal', 'warning', 'critical', 'full'];

/**
 * Level with hysteresis: once a warning has been raised it stays raised until usage
 * falls below `clearPercent`, so usage fluctuating around 80% does not re-trigger alerts.
 * Escalations (warning → critical → full) apply immediately.
 */
export function levelWithHysteresis(
  previous: StorageLevel,
  usedBytes: number,
  quotaBytes: number,
  t: Thresholds = DEFAULT_THRESHOLDS,
): StorageLevel {
  const next = rawLevel(usedBytes, quotaBytes, t);
  if (ORDER.indexOf(next) >= ORDER.indexOf(previous)) return next;
  const pct = quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : 0;
  // De-escalating. Only drop out of the warning band when below the clear threshold.
  if (next === 'normal' && pct >= t.clearPercent && previous !== 'normal') return 'warning';
  return next;
}

/** Whether a newly computed level should notify the user (only when escalating). */
export function shouldNotify(previous: StorageLevel, next: StorageLevel): boolean {
  return ORDER.indexOf(next) > ORDER.indexOf(previous);
}

/** Client-side pre-check; the server still enforces the quota authoritatively. */
export function canUpload(usedBytes: number, reservedBytes: number, quotaBytes: number, fileBytes: number): boolean {
  return usedBytes + reservedBytes + fileBytes <= quotaBytes;
}
