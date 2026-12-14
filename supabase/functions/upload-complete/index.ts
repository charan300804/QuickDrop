// Finalises an upload after verifying the object exists in Storage, or records a failure.
import { adminClient, HttpError, json, mapDbError, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';
import { computeUsage, snapshotUsage } from '../_shared/usage.ts';

interface Body {
  transferId: string;
  failed?: boolean;
}

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<Body>(req);
  if (!UUID_RE.test(body.transferId ?? '')) throw new HttpError(400, 'BAD_TRANSFER_ID', 'transferId must be a UUID');

  if (body.failed) {
    const { error } = await admin.rpc('qd_fail_upload', { p_user: user.id, p_transfer: body.transferId });
    if (error) throw mapDbError(error.message);
    return json({ status: 'failed' });
  }

  const { data, error } = await admin.rpc('qd_commit_upload', { p_user: user.id, p_transfer: body.transferId }).single();
  if (error) throw mapDbError(error.message);

  const usage = await computeUsage(admin, user.id);
  await snapshotUsage(admin, user.id, usage, 'upload');
  return json({ transfer: data, usage });
});
