import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { mapDbError } from './http.ts';

export interface UsageReport {
  usedBytes: number;
  objectCount: number;
  reservedBytes: number;
  largestBytes: number;
  orphanCount: number;
  orphanBytes: number;
  quotaBytes: number;
  maxFileBytes: number;
  warningPercent: number;
  criticalPercent: number;
  clearPercent: number;
  percent: number;
  calculatedAt: string;
}

export async function computeUsage(admin: SupabaseClient, userId: string): Promise<UsageReport> {
  const [{ data: usage, error: usageErr }, { data: settings, error: settingsErr }] = await Promise.all([
    admin.rpc('qd_storage_usage', { p_user: userId }).single<{
      used_bytes: number; object_count: number; reserved_bytes: number; largest_bytes: number;
      orphan_count: number; orphan_bytes: number;
    }>(),
    admin.from('storage_settings').select('*').eq('user_id', userId).maybeSingle(),
  ]);
  if (usageErr) throw mapDbError(usageErr.message);
  if (settingsErr) throw mapDbError(settingsErr.message);
  const quota = Number(settings?.quota_bytes ?? 1073741824);
  const used = Number(usage?.used_bytes ?? 0);
  return {
    usedBytes: used,
    objectCount: Number(usage?.object_count ?? 0),
    reservedBytes: Number(usage?.reserved_bytes ?? 0),
    largestBytes: Number(usage?.largest_bytes ?? 0),
    orphanCount: Number(usage?.orphan_count ?? 0),
    orphanBytes: Number(usage?.orphan_bytes ?? 0),
    quotaBytes: quota,
    maxFileBytes: Number(settings?.max_file_bytes ?? 52428800),
    warningPercent: Number(settings?.warning_percent ?? 80),
    criticalPercent: Number(settings?.critical_percent ?? 95),
    clearPercent: Number(settings?.clear_percent ?? 75),
    percent: quota > 0 ? Math.round((used / quota) * 10000) / 100 : 0,
    calculatedAt: new Date().toISOString(),
  };
}

/** Writes a usage snapshot (at most one every 10 minutes unless forced). Realtime notifies other devices. */
export async function snapshotUsage(admin: SupabaseClient, userId: string, report: UsageReport, reason: string, force = false) {
  if (!force) {
    const { data: last } = await admin
      .from('storage_usage_snapshots')
      .select('taken_at, used_bytes')
      .eq('user_id', userId)
      .order('taken_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (last && Date.now() - new Date(last.taken_at).getTime() < 10 * 60_000 && Number(last.used_bytes) === report.usedBytes) {
      return;
    }
  }
  await admin.from('storage_usage_snapshots').insert({
    user_id: userId,
    used_bytes: report.usedBytes,
    object_count: report.objectCount,
    quota_bytes: report.quotaBytes,
    reason,
  });
}
