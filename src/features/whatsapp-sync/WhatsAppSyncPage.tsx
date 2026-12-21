import { BellOff, ChevronDown, MessageCircle, Pause, Pencil, Play, Plus, Reply, Settings2, ShieldCheck, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { isAndroid } from '@/adapters';
import { QuickDropNative } from '@/adapters/quickdropNative';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Field, Input, PageHeader, Select, Switch } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { usePreferences, useWaConversations, useWaEvents, useWaRules } from '@/hooks/queries';
import { errorMessage, formatRelative } from '@/lib/utils';
import { normalizePhone } from '@/lib/whatsapp';
import { savePreferences } from '@/services/preferences';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { deleteEvents, deleteRule, groupConversations, updateRule, upsertRule } from '@/services/whatsapp';
import { cn } from '@/lib/utils';
import type { WhatsAppSyncRule } from '@/types/database';
import { useNativeWhatsApp } from './useNativeWhatsApp';

function RuleEditor({ rule, onClose, defaultMode }: { rule: WhatsAppSyncRule | 'new' | null; onClose(): void; defaultMode: 'include' | 'exclude' }) {
  const isNew = rule === 'new';
  const r = rule && rule !== 'new' ? rule : null;
  const [label, setLabel] = useState(r?.conversation_label ?? '');
  const [displayName, setDisplayName] = useState(r?.display_name ?? '');
  const [phone, setPhone] = useState(r?.phone_e164 ?? '');
  const [mode, setMode] = useState<'include' | 'exclude'>(r?.mode ?? defaultMode);
  const [busy, setBusy] = useState(false);
  const { data: prefs } = usePreferences();
  const save = async () => {
    const normalized = phone.trim() ? normalizePhone(phone, prefs?.whatsapp_default_country) : null;
    if (phone.trim() && !normalized) return toast.error('Invalid phone number', 'Use international format, e.g. +44 7700 900123');
    setBusy(true);
    try {
      if (r) await updateRule(r.id, { display_name: displayName.trim() || null, phone_e164: normalized ? `+${normalized}` : null, mode });
      else await upsertRule({ conversation_label: label, display_name: displayName.trim() || null, phone_e164: normalized ? `+${normalized}` : null, mode, enabled: true });
      await queryClient.invalidateQueries({ queryKey: qk.waRules });
      onClose();
    } catch (err) {
      toast.error('Could not save rule', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!rule}
      onClose={onClose}
      title={isNew ? 'Add conversation' : 'Edit conversation'}
      description="Use the conversation name exactly as it appears in WhatsApp notifications."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} loading={busy} disabled={!label.trim()}>Save</Button></>}
    >
      <div className="space-y-4">
        <Field label="Conversation name" htmlFor="wa-label">
          <Input id="wa-label" value={label} onChange={(e) => setLabel(e.target.value)} disabled={!isNew} placeholder="e.g. Mum or Project Team" />
        </Field>
        <Field label="Rule" htmlFor="wa-mode" hint="Include = capture its previews. Exclude = never capture it.">
          <Select id="wa-mode" value={mode} onChange={(e) => setMode(e.target.value as 'include' | 'exclude')}>
            <option value="include">Include (sync previews)</option>
            <option value="exclude">Exclude (never capture)</option>
          </Select>
        </Field>
        <Field label="Map to contact name (optional)" htmlFor="wa-name">
          <Input id="wa-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Phone number for replies (optional)" htmlFor="wa-phone" hint="Notifications don't reveal phone numbers. Add one to open this chat directly when replying.">
          <Input id="wa-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+44 7700 900123" inputMode="tel" />
        </Field>
      </div>
    </Dialog>
  );
}

export function WhatsAppSyncPage() {
  const navigate = useNavigate();
  const userId = useSessionStore((s) => s.session?.user.id)!;
  const { data: prefs } = usePreferences();
  const { data: rules = [] } = useWaRules();
  const { data: events = [] } = useWaEvents();
  const { data: convRows = [] } = useWaConversations();
  const native = useNativeWhatsApp();
  const captureAll = prefs?.whatsapp_capture_mode !== 'selected';
  const [showSettings, setShowSettings] = useState<boolean | null>(null);
  const [editing, setEditing] = useState<WhatsAppSyncRule | 'new' | null>(null);
  const [confirmClear, setConfirmClear] = useState<null | { ruleId?: string; label: string }>(null);
  // Chat list: the server's conversation summaries, plus any chat known only from older previews.
  const chats = useMemo(() => {
    const fromEvents = groupConversations(events, rules);
    const ruleByLabel = new Map(rules.map((r) => [r.conversation_label, r]));
    const rows = convRows.map((c) => ({
      label: c.conversation_label,
      name: ruleByLabel.get(c.conversation_label)?.display_name ?? c.conversation_label,
      sender: c.last_sender,
      preview: c.last_preview,
      at: c.last_message_at ?? c.updated_at,
      canReply: !!(c.reply_device_id && c.reply_ready_at),
    }));
    const known = new Set(rows.map((r) => r.label));
    for (const c of fromEvents) {
      if (known.has(c.label)) continue;
      rows.push({ label: c.label, name: c.rule?.display_name ?? c.label, sender: c.last.sender_label, preview: c.last.message_preview, at: c.last.received_at, canReply: false });
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at));
  }, [convRows, events, rules]);
  const ruleLabels = new Set(rules.map((r) => r.conversation_label));
  const setupNeeded = !prefs?.whatsapp_sync_enabled || (native.supported && native.granted === false);
  const settingsOpen = showSettings ?? setupNeeded;

  const setPref = async (patch: Parameters<typeof savePreferences>[1]) => {
    try {
      const p = await savePreferences(userId, patch);
      queryClient.setQueryData(qk.prefs, p);
    } catch (err) {
      toast.error('Could not update', errorMessage(err));
    }
  };

  const enableSync = async (v: boolean) => {
    if (v && isAndroid && native.granted === false) {
      toast.info('Grant notification access first', 'QuickDrop opens Android settings — enable QuickDrop there, then come back.');
      await QuickDropNative.openNotificationAccessSettings();
    }
    await setPref({ whatsapp_sync_enabled: v });
  };

  const clearHistory = async () => {
    if (!confirmClear) return;
    try {
      await deleteEvents(confirmClear.ruleId ? { ruleId: confirmClear.ruleId } : { all: true });
      await queryClient.invalidateQueries({ queryKey: qk.waEvents });
      toast.success('Notification history deleted');
    } catch (err) {
      toast.error('Could not delete', errorMessage(err));
    }
    setConfirmClear(null);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp"
        description="Your WhatsApp messages, as they notify your Android phone. Reply right here."
        actions={<Button onClick={() => navigate('/whatsapp/compose')}><MessageCircle /> New message</Button>}
      />


      {setupNeeded && (
        <div className="rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <p className="font-medium">Finish setting up WhatsApp on your phone</p>
          <p className="mt-1 text-muted-foreground">
            {native.supported
              ? 'Turn on WhatsApp Sync below and give QuickDrop notification access. New messages then appear here on all your devices.'
              : 'Open QuickDrop on your Android phone, go to WhatsApp, turn on WhatsApp Sync and allow notification access.'}
          </p>
        </div>
      )}

      <section aria-label="Chats">
        {chats.length === 0 ? (
          <EmptyState
            icon={<MessageCircle />}
            title="No messages yet"
            description={captureAll ? 'When anyone messages you on WhatsApp, the chat appears here within a few seconds.' : 'When a chosen chat messages you on WhatsApp, it appears here.'}
          />
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {chats.map((c) => (
              <Link key={c.label} to={`/whatsapp/conversation/${encodeURIComponent(c.label)}`} className="flex items-center gap-3 rounded-2xl border bg-card p-3 hover:bg-muted/50">
                <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-success/15 font-semibold text-success">
                  {c.name.slice(0, 1).toUpperCase()}
                  {c.canReply && <span className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card" title="You can reply from QuickDrop"><Reply className="size-2.5" /></span>}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="truncate text-sm text-muted-foreground">{c.sender && c.sender !== c.label && `${c.sender}: `}{c.preview ?? '(preview hidden)'}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(c.at)}</span>
              </Link>
            ))}
          </div>
        )}
        {chats.some((c) => c.canReply) && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Reply className="size-3" /> You can reply to these chats from QuickDrop. Your phone sends the reply through WhatsApp.</p>
        )}
      </section>

      <Button variant="outline" className="w-full justify-between" aria-expanded={settingsOpen} onClick={() => setShowSettings(!settingsOpen)}>
        <span className="flex items-center gap-2"><Settings2 /> Sync settings</span>
        <ChevronDown className={cn('transition-transform', settingsOpen && 'rotate-180')} />
      </Button>
      {settingsOpen && (<>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" /> Sync status</CardTitle>
          <CardDescription>
            Capture runs on Android through the system notification-access permission. It only sees what WhatsApp shows in its notifications —
            not your chat history, not media, and nothing when previews are hidden. <Link to="/settings/privacy" className="text-primary hover:underline">Privacy details</Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {native.supported ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted p-3 text-sm">
              <span className="flex-1">Notification access: {native.granted === null ? 'checking…' : native.granted ? <Badge tone="success">Granted</Badge> : <Badge tone="danger">Not granted</Badge>}</span>
              <Button size="sm" variant="outline" onClick={() => void QuickDropNative.openNotificationAccessSettings()}>Open Android settings</Button>
            </div>
          ) : (
            <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">This device shows previews captured by your QuickDrop Android app. Capture itself is only possible on Android.</p>
          )}
          <div className="flex items-center justify-between gap-4">
            <div><p className="font-medium">WhatsApp Sync</p><p className="text-sm text-muted-foreground">Show WhatsApp messages from your phone in QuickDrop, and reply from here.</p></div>
            <Switch label="WhatsApp Sync" checked={!!prefs?.whatsapp_sync_enabled} onCheckedChange={(v) => void enableSync(v)} />
          </div>
          <Field label="Which chats" htmlFor="wa-capture-mode" hint={captureAll ? 'Every chat that notifies your phone, except chats you exclude below.' : 'Only the chats you choose below.'}>
            <Select id="wa-capture-mode" value={captureAll ? 'all' : 'selected'} onChange={(e) => void setPref({ whatsapp_capture_mode: e.target.value as 'all' | 'selected' })}>
              <option value="all">All chats</option>
              <option value="selected">Only chosen chats</option>
            </Select>
          </Field>
          <div className="flex flex-wrap gap-2">
            {prefs?.whatsapp_sync_paused ? (
              <Button variant="secondary" onClick={() => void setPref({ whatsapp_sync_paused: false })}><Play /> Resume sync</Button>
            ) : (
              <Button variant="outline" onClick={() => void setPref({ whatsapp_sync_paused: true })} disabled={!prefs?.whatsapp_sync_enabled}><Pause /> Pause all sync now</Button>
            )}
            <Button variant="ghost" className="text-destructive" onClick={() => setConfirmClear({ label: 'all conversations' })} disabled={!events.length}><Trash2 /> Delete all history</Button>
          </div>
          {prefs?.whatsapp_sync_paused && <p className="flex items-center gap-2 text-sm text-warning"><BellOff className="size-4" /> Sync is paused — nothing is being captured.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>{captureAll ? 'Excluded chats' : 'Chosen chats'}</CardTitle>
            <CardDescription>{captureAll ? 'These chats are never captured. Other rules here let you add a contact name or number.' : 'Only these chats are captured.'}</CardDescription>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setEditing('new')}><Plus /> Add</Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {rules.length === 0 && <p className="text-sm text-muted-foreground">{captureAll ? 'No chats excluded.' : 'No chats chosen yet. Add one, or pick from chats recently seen on your phone.'}</p>}
          {rules.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
              <Switch label={`Sync ${r.conversation_label}`} checked={r.enabled} onCheckedChange={(v) => void updateRule(r.id, { enabled: v }).then(() => queryClient.invalidateQueries({ queryKey: qk.waRules }))} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{r.display_name ? `${r.display_name} (${r.conversation_label})` : r.conversation_label}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {r.mode === 'exclude' ? 'Excluded' : 'Included'} · {r.phone_e164 ?? 'no number mapped'} · {r.last_captured_at ? `last: ${formatRelative(r.last_captured_at)} — ${r.last_preview ?? ''}` : 'nothing captured yet'}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label="Edit rule" onClick={() => setEditing(r)}><Pencil /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="Delete rule history" onClick={() => setConfirmClear({ ruleId: r.id, label: r.conversation_label })}><Trash2 /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="Remove rule" onClick={() => void deleteRule(r.id).then(() => queryClient.invalidateQueries({ queryKey: qk.waRules }))}><X /></Button>
            </div>
          ))}
          {native.supported && native.observed.filter((o) => !ruleLabels.has(o.label)).length > 0 && (
            <div className="pt-3">
              <p className="mb-2 text-sm font-medium">Recently seen on this phone <span className="font-normal text-muted-foreground">(names only, stored on this phone)</span></p>
              <div className="flex flex-wrap gap-2">
                {native.observed.filter((o) => !ruleLabels.has(o.label)).slice(0, 20).map((o) => (
                  <Button key={o.label} size="sm" variant="outline" onClick={() => void upsertRule({ conversation_label: o.label, is_group: o.isGroup, mode: captureAll ? 'exclude' : 'include', enabled: true }).then(() => queryClient.invalidateQueries({ queryKey: qk.waRules }))}>
                    {captureAll ? <X /> : <Plus />} {captureAll ? `Exclude ${o.label}` : o.label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => void QuickDropNative.clearObservedConversations().then(native.refresh)}>Clear list</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      </>)}

      <RuleEditor key={editing === 'new' ? 'new' : editing?.id ?? 'none'} rule={editing} defaultMode={captureAll ? 'exclude' : 'include'} onClose={() => setEditing(null)} />
      <Dialog
        open={!!confirmClear}
        onClose={() => setConfirmClear(null)}
        title="Delete notification history?"
        description={`Synced previews for ${confirmClear?.label} will be permanently deleted from all devices.`}
        footer={<><Button variant="ghost" onClick={() => setConfirmClear(null)}>Cancel</Button><Button variant="destructive" onClick={() => void clearHistory()}>Delete</Button></>}
      />
    </div>
  );
}
