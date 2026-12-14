// Deletes the actual Storage objects for the given transfers, then their database rows,
// then recalculates usage. Rows are only removed for objects that were really deleted,
// so no orphaned objects (or dangling rows) are left behind.
import { adminClient, HttpError, json, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';
import { computeUsage, snapshotUsage } from '../_shared/usage.ts';

interface Body {
  transferIds?: string[];
  /** Storage paths of orphaned objects (objects with no completed transfer row). */
  orphanPaths?: string[];
}

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<Body>(req);
  const ids = Array.from(new Set(body.transferIds ?? []));
  const orphanPaths = Array.from(new Set(body.orphanPaths ?? []));
  if (ids.length + orphanPaths.length === 0) throw new HttpError(400, 'NOTHING_SELECTED', 'Nothing selected');
  if (ids.length > 500 || orphanPaths.length > 500) throw new HttpError(400, 'TOO_MANY', 'At most 500 items per request');
  if (!ids.every((id) => UUID_RE.test(id))) throw new HttpError(400, 'BAD_ID', 'Invalid transfer id');
  if (!orphanPaths.every((p) => typeof p === 'string' && p.startsWith(`${user.id}/`))) {
    throw new HttpError(403, 'FORBIDDEN_PATH', 'Paths must be inside your own folder');
  }

  const { data: rows, error } = await admin
    .from('transfers')
    .select('id, storage_path, file_size_bytes')
    .eq('user_id', user.id)
    .in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);

  const paths = [...rows.filter((r) => r.storage_path).map((r) => r.storage_path as string), ...orphanPaths];
  const removedPaths = new Set<string>();
  const failures: Array<{ path: string; message: string }> = [];

  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { data: removed, error: rmErr } = await admin.storage.from('quickdrop-files').remove(chunk);
    if (rmErr) {
      chunk.forEach((p) => failures.push({ path: p, message: rmErr.message }));
      continue;
    }
    removed?.forEach((o) => removedPaths.add(o.name));
  }

  // Objects that were already missing count as removed (nothing left to orphan).
  const { data: stillThere, error: existErr } = await admin.rpc('qd_existing_objects', {
    p_user: user.id,
    p_paths: paths.length ? paths : [],
  });
  if (existErr) throw new HttpError(500, 'DB_ERROR', existErr.message);
  const remaining = new Set(((stillThere ?? []) as string[]));
  paths.forEach((p) => { if (!remaining.has(p)) removedPaths.add(p); });

  const deletableIds = rows.filter((r) => !r.storage_path || removedPaths.has(r.storage_path)).map((r) => r.id);
  let deletedCount = 0;
  if (deletableIds.length) {
    const { error: delErr, count } = await admin
      .from('transfers')
      .delete({ count: 'exact' })
      .eq('user_id', user.id)
      .in('id', deletableIds);
    if (delErr) throw new HttpError(500, 'DB_ERROR', delErr.message);
    deletedCount = count ?? deletableIds.length;
  }

  const usage = await computeUsage(admin, user.id);
  await snapshotUsage(admin, user.id, usage, 'cleanup', true);

  return json({
    deletedTransfers: deletedCount,
    deletedObjects: removedPaths.size,
    failed: failures,
    usage,
  });
});
