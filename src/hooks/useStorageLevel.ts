import { useEffect, useRef } from 'react';
import { adapters } from '@/adapters';
import { toast } from '@/components/ui/toast';
import { levelWithHysteresis, shouldNotify, type StorageLevel } from '@/lib/storageStatus';
import { formatBytes } from '@/lib/utils';
import { useStorageSettings, useUsage } from './queries';

const KEY = 'qd.storageLevel';

/**
 * Current storage alert level with hysteresis, persisted per device so a warning raised at 80%
 * only clears below the clear threshold (75% by default). Escalations raise an in-app toast and,
 * when enabled, a native notification. Every device runs this, so warnings show on all of them.
 */
export function useStorageLevel(): { level: StorageLevel; percent: number; loading: boolean } {
  const { data, isLoading } = useUsage();
  const { data: settings } = useStorageSettings();
  const previous = (adapters.storage.get(KEY) as StorageLevel | null) ?? 'normal';
  const usage = data?.usage;
  const level: StorageLevel = usage
    ? levelWithHysteresis(previous, usage.usedBytes, usage.quotaBytes, {
        warningPercent: usage.warningPercent,
        criticalPercent: usage.criticalPercent,
        clearPercent: usage.clearPercent,
      })
    : previous;
  const notified = useRef<string | null>(null);

  useEffect(() => {
    if (!usage) return;
    const prev = (adapters.storage.get(KEY) as StorageLevel | null) ?? 'normal';
    adapters.storage.set(KEY, level);
    if (!shouldNotify(prev, level) || notified.current === level) return;
    notified.current = level;
    const detail = `${formatBytes(usage.usedBytes)} of ${formatBytes(usage.quotaBytes)} used (${usage.percent.toFixed(0)}%)`;
    const title =
      level === 'full' ? 'Storage full — uploads are blocked' : level === 'critical' ? 'Storage almost full' : 'Storage above warning level';
    if (level === 'warning') toast.warning(title, detail);
    else toast.error(title, detail);
    if (settings?.notifications_enabled !== false) void adapters.notifications.notify(`QuickDrop: ${title}`, detail);
  }, [level, usage, settings?.notifications_enabled]);

  return { level, percent: usage?.percent ?? 0, loading: isLoading };
}
