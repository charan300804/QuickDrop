import { ArrowLeft, CheckCircle2, ExternalLink, Paperclip, ShieldCheck, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { adapters, isAndroid, isDesktop } from '@/adapters';
import { QuickDropNative } from '@/adapters/quickdropNative';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardContent, Field, Input, PageHeader, Select, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { usePreferences, useTemplates, useTransfers, useWaEvents, useWaRules } from '@/hooks/queries';
import { blobToBase64 } from '@/adapters/capacitor';
import { errorMessage } from '@/lib/utils';
import { buildClickToChatUrl, HANDOFF_LABEL, normalizePhone, type HandoffStatus } from '@/lib/whatsapp';
import { downloadBlob } from '@/services/transfers';
import { Directory, Filesystem } from '@capacitor/filesystem';

const STEPS: HandoffStatus[] = ['draft', 'ready', 'opened', 'user_confirmed'];

/**
 * Reply / new-message composer. QuickDrop prepares the message and opens WhatsApp through the
 * official Click-to-Chat link; YOU press Send in WhatsApp. QuickDrop cannot see whether it was
 * delivered, so the furthest status it shows is "You confirmed sending".
 */
export function ReplyComposerPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: rules = [] } = useWaRules();
  const { data: events = [] } = useWaEvents();
  const { data: prefs } = usePreferences();
  const { data: templates = [] } = useTemplates();
  const { data: transfers = [] } = useTransfers();
  const initialLabel = params.get('label') ?? '';
  const initialRule = rules.find((r) => r.conversation_label === initialLabel);
  const [ruleId, setRuleId] = useState<string>(initialRule?.id ?? '');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [attachmentId, setAttachmentId] = useState('');
  const [status, setStatus] = useState<HandoffStatus>('draft');
  const [verifying, setVerifying] = useState(false);

  const rule = rules.find((r) => r.id === ruleId) ?? initialRule;
  const label = rule?.conversation_label ?? initialLabel;
  const lastPreview = useMemo(() => events.filter((e) => e.conversation_label === label).sort((a, b) => b.received_at.localeCompare(a.received_at))[0], [events, label]);
  const phoneDigits = normalizePhone(phone || rule?.phone_e164 || '', prefs?.whatsapp_default_country);
  const files = transfers.filter((t) => t.content_type === 'file' && t.status === 'completed');
  const attachment = files.find((f) => f.id === attachmentId);
  const destination = phoneDigits ? `+${phoneDigits}` : null;

  const open = async () => {
    setVerifying(false);
    try {
      if (attachment && isAndroid) {
        // Files: Android share intent targeted at WhatsApp; the user picks the chat and presses Send.
        const blob = await downloadBlob(attachment.storage_path!);
        const written = await Filesystem.writeFile({ path: `share/${attachment.file_name}`, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
        const res = await QuickDropNative.shareFileToWhatsApp({ path: written.uri, mimeType: attachment.mime_type!, text: message || undefined });
        if (!res.launched) throw new Error('WhatsApp is not installed');
      } else {
        if (attachment) {
          const blob = await downloadBlob(attachment.storage_path!);
          const where = await adapters.files.saveFile(blob, attachment.file_name!);
          if (where) toast.info('Attachment saved', `Attach "${attachment.file_name}" in WhatsApp from ${where}.`);
        }
        const target = isAndroid ? 'universal' : isDesktop ? 'web' : 'web';
        await adapters.share.openExternal(buildClickToChatUrl(phoneDigits, message, target));
      }
      setStatus('opened');
    } catch (err) {
      toast.error('Could not open WhatsApp', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" onClick={() => navigate(-1)}><ArrowLeft /> Back</Button>
      <PageHeader title={label ? `Reply to ${rule?.display_name ?? label}` : 'New WhatsApp message'} description="QuickDrop opens WhatsApp with your message ready — you press Send there." />

      <ol className="flex flex-wrap gap-2" aria-label="Hand-off status">
        {STEPS.map((s) => (
          <li key={s}><Badge tone={s === status ? 'default' : STEPS.indexOf(s) < STEPS.indexOf(status) ? 'success' : 'muted'}>{HANDOFF_LABEL[s]}</Badge></li>
        ))}
      </ol>

      {lastPreview && (
        <Card><CardContent className="pt-5 text-sm"><p className="text-xs text-muted-foreground">Last preview from {lastPreview.sender_label}</p><p className="mt-1 whitespace-pre-wrap">{lastPreview.message_preview ?? '(hidden)'}</p></CardContent></Card>
      )}

      <Card>
        <CardContent className="space-y-4 pt-5">
          <Field label="Conversation" htmlFor="wa-rule">
            <Select id="wa-rule" value={rule?.id ?? ''} onChange={(e) => { setRuleId(e.target.value); setStatus('draft'); }}>
              <option value="">— Choose a contact, or enter a number below —</option>
              {rules.map((r) => <option key={r.id} value={r.id}>{r.display_name ?? r.conversation_label}{r.phone_e164 ? ` (${r.phone_e164})` : ''}</option>)}
            </Select>
          </Field>
          <Field label="Phone number" htmlFor="wa-phone" hint={rule?.phone_e164 ? 'Using the number mapped to this conversation unless you enter another.' : 'Without a number WhatsApp asks you to choose the chat.'}>
            <Input id="wa-phone" value={phone} onChange={(e) => { setPhone(e.target.value); setStatus('draft'); }} placeholder={rule?.phone_e164 ?? '+44 7700 900123'} inputMode="tel" />
          </Field>
          <Field label="Message" htmlFor="wa-msg">
            <Textarea id="wa-msg" rows={6} value={message} onChange={(e) => { setMessage(e.target.value); setStatus(e.target.value.trim() ? 'ready' : 'draft'); }} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {templates.length > 0 && (
              <Field label="Template" htmlFor="wa-tpl">
                <Select id="wa-tpl" value="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) { setMessage((m) => (m ? `${m}\n${t.body}` : t.body)); setStatus('ready'); } }}>
                  <option value="">Insert template…</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Attachment from QuickDrop (optional)" htmlFor="wa-att">
              <Select id="wa-att" value={attachmentId} onChange={(e) => setAttachmentId(e.target.value)}>
                <option value="">None</option>
                {files.slice(0, 100).map((f) => <option key={f.id} value={f.id}>{f.file_name}</option>)}
              </Select>
            </Field>
          </div>
          {attachment && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Paperclip className="size-3" /> {isAndroid ? 'Opens Android sharing to WhatsApp with this file.' : 'The file is saved first; attach it in WhatsApp Desktop/Web.'}<button aria-label="Remove attachment" onClick={() => setAttachmentId('')}><X className="size-3" /></button></p>}
          <div className="flex flex-wrap gap-2">
            <Button size="lg" disabled={!message.trim() && !attachment} onClick={() => setVerifying(true)}><ExternalLink /> Open in WhatsApp</Button>
            {status === 'opened' && <Button size="lg" variant="outline" onClick={() => setStatus('user_confirmed')}><CheckCircle2 /> I sent it</Button>}
          </div>
          {status === 'user_confirmed' && <p className="text-sm text-success">Marked as sent by you. QuickDrop cannot confirm WhatsApp delivery.</p>}
        </CardContent>
      </Card>

      <Dialog
        open={verifying}
        onClose={() => setVerifying(false)}
        title="Verify destination"
        description="Check the recipient before WhatsApp opens. You will still press Send inside WhatsApp."
        footer={<><Button variant="ghost" onClick={() => setVerifying(false)}>Edit</Button><Button onClick={() => void open()}><ShieldCheck /> Open WhatsApp</Button></>}
      >
        <dl className="space-y-2 text-sm">
          <div><dt className="text-muted-foreground">To</dt><dd className="font-medium">{rule?.display_name ?? (label || '—')} {destination ? `· ${destination}` : '· you will choose the chat in WhatsApp'}</dd></div>
          {attachment && <div><dt className="text-muted-foreground">Attachment</dt><dd>{attachment.file_name}</dd></div>}
          <div><dt className="text-muted-foreground">Message</dt><dd className="whitespace-pre-wrap rounded-lg bg-muted p-2">{message || '(empty)'}</dd></div>
        </dl>
      </Dialog>
    </div>
  );
}
