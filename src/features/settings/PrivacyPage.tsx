import { Eye, Lock, MessageCircle, Server, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { isAndroid } from '@/adapters';
import { QuickDropNative } from '@/adapters/quickdropNative';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle, PageHeader, Switch } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { usePreferences } from '@/hooks/queries';
import { errorMessage } from '@/lib/utils';
import { savePreferences } from '@/services/preferences';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { deleteEvents } from '@/services/whatsapp';

export function PrivacyPage() {
  const userId = useSessionStore((s) => s.session?.user.id)!;
  const { data: prefs } = usePreferences();
  const [confirm, setConfirm] = useState(false);

  const set = async (patch: Parameters<typeof savePreferences>[1]) => {
    try {
      queryClient.setQueryData(qk.prefs, await savePreferences(userId, patch));
    } catch (err) {
      toast.error('Could not update', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Privacy controls" description="What QuickDrop stores, where, and how to turn it off." />
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><MessageCircle className="size-4" /> WhatsApp notification capture</CardTitle></CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
            <li>Uses Android's <strong>notification access</strong> permission. Android lets the listener see notifications from all apps; QuickDrop's code discards everything that is not from the official WhatsApp app (com.whatsapp / com.whatsapp.w4b).</li>
            <li>By default <strong>every chat</strong> that notifies your phone is captured, except chats you <strong>exclude</strong>. You can switch to capturing only chosen chats. Pausing stops all capture at once.</li>
            <li>Stored: conversation name, sender name, the preview text WhatsApp put in the notification, times, source app, device and a de-duplication key. No phone numbers, media, or chat history.</li>
            <li>If WhatsApp hides previews (e.g. "New message"), only that text is available. QuickDrop does not read WhatsApp's database and does not automate WhatsApp Web.</li>
            <li><strong>Replies:</strong> when you send a reply in QuickDrop, your phone passes it to the <strong>Reply</strong> button on WhatsApp's own notification, the way smartwatches do, and WhatsApp sends it from your account. A reply is only ever sent when you press Send in QuickDrop. It works only for chats that notified the phone since it last restarted, and only for text. QuickDrop shows "Sent to WhatsApp on your phone", never "delivered" or "read".</li>
            <li>A reply typed on another device reaches the phone through a Firebase push message that carries only an id, never the text. The phone then fetches the text from your QuickDrop account.</li>
          </ul>
          <div className="flex items-center justify-between gap-3"><span>WhatsApp Sync enabled</span><Switch label="WhatsApp Sync enabled" checked={!!prefs?.whatsapp_sync_enabled} onCheckedChange={(v) => void set({ whatsapp_sync_enabled: v })} /></div>
          <div className="flex items-center justify-between gap-3"><span>Pause capture immediately</span><Switch label="Pause capture" checked={!!prefs?.whatsapp_sync_paused} onCheckedChange={(v) => void set({ whatsapp_sync_paused: v })} /></div>
          <div className="flex flex-wrap gap-2">
            {isAndroid && <Button variant="outline" onClick={() => void QuickDropNative.openNotificationAccessSettings()}>Manage notification access</Button>}
            <Button variant="destructive" onClick={() => setConfirm(true)}><Trash2 /> Delete all captured previews</Button>
          </div>
          <p className="text-muted-foreground">Previews older than {prefs?.whatsapp_retention_days ?? 30} days are deleted automatically (change this in Settings).</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Eye className="size-4" /> Clipboard</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground">QuickDrop never monitors your clipboard. It reads it only when you press “Save clipboard” or “Paste”.</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Lock className="size-4" /> Your files and data</CardTitle></CardHeader>
        <CardContent className="space-y-1.5 text-sm text-muted-foreground">
          <p>Files are stored in a private Supabase Storage bucket inside a folder that only your account can access (Row Level Security). Downloads use temporary signed links.</p>
          <p>Files are never deleted automatically. Deleting removes the file from cloud storage on every device and cannot be undone — there is no recycle bin.</p>
          <p>Unlinking a device revokes its session immediately.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Server className="size-4" /> Hosting limits</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          QuickDrop runs on your own Supabase project. On the Free plan the project can pause after a week of inactivity and has no automatic backups — keep important files elsewhere too.
        </CardContent>
      </Card>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Delete all captured WhatsApp previews?" description="This removes every synced preview from all devices. It cannot be undone."
        footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="destructive" onClick={() => void deleteEvents({ all: true }).then(() => { setConfirm(false); toast.success('Deleted'); return queryClient.invalidateQueries({ queryKey: qk.waEvents }); }).catch((e) => toast.error('Failed', errorMessage(e)))}>Delete</Button></>} />
    </div>
  );
}
