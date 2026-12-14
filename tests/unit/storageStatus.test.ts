import { describe, expect, it } from 'vitest';
import { canUpload, levelWithHysteresis, rawLevel, shouldNotify } from '@/lib/storageStatus';

const Q = 1000;

describe('storage warning levels', () => {
  it('is normal below 80%', () => expect(rawLevel(799, Q)).toBe('normal'));
  it('warns at 80%', () => expect(rawLevel(800, Q)).toBe('warning'));
  it('is critical at 95%', () => expect(rawLevel(950, Q)).toBe('critical'));
  it('is full at capacity', () => expect(rawLevel(1000, Q)).toBe('full'));

  it('keeps the warning until usage drops below the 75% clear threshold (hysteresis)', () => {
    expect(levelWithHysteresis('warning', 790, Q)).toBe('warning');
    expect(levelWithHysteresis('warning', 760, Q)).toBe('warning');
    expect(levelWithHysteresis('warning', 749, Q)).toBe('normal');
  });

  it('escalates immediately', () => {
    expect(levelWithHysteresis('normal', 960, Q)).toBe('critical');
    expect(levelWithHysteresis('warning', 1000, Q)).toBe('full');
  });

  it('de-escalates from critical to warning when between thresholds', () => {
    expect(levelWithHysteresis('critical', 850, Q)).toBe('warning');
  });

  it('only notifies on escalation', () => {
    expect(shouldNotify('normal', 'warning')).toBe(true);
    expect(shouldNotify('warning', 'warning')).toBe(false);
    expect(shouldNotify('critical', 'warning')).toBe(false);
  });

  it('respects custom thresholds', () => {
    expect(rawLevel(700, Q, { warningPercent: 70, criticalPercent: 90, clearPercent: 60 })).toBe('warning');
  });

  it('blocks uploads that would exceed the quota including reservations', () => {
    expect(canUpload(900, 50, Q, 50)).toBe(true);
    expect(canUpload(900, 50, Q, 51)).toBe(false);
  });
});
