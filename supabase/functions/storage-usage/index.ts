// Returns authoritative storage usage computed from actual Storage object metadata.
import { adminClient, HttpError, json, readJson, requireUser, serve } from '../_shared/http.ts';
import { computeUsage, snapshotUsage } from '../_shared/usage.ts';

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<{ snapshot?: boolean; includeOrphans?: boolean }>(req).catch(() => ({} as { snapshot?: boolean; includeOrphans?: boolean }));
  const usage = await computeUsage(admin, user.id);
  if (body.snapshot) await snapshotUsage(admin, user.id, usage, 'refresh');
  let orphans: Array<{ name: string; size_bytes: number; created_at: string }> = [];
  if (body.includeOrphans && usage.orphanCount > 0) {
    const { data, error } = await admin.rpc('qd_orphan_objects', { p_user: user.id });
    if (error) throw new HttpError(500, 'DB_ERROR', error.message);
    orphans = data ?? [];
  }
  return json({ usage, orphans });
});
