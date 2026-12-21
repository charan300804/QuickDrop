import { AlertCircle, ArrowLeft, Check, Clock, ExternalLink, Send, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { adapters, isDesktop } from '@/adapters';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, Skeleton, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useWaConversations, useWaEvents, useWaReplies, useWaRules } from '@/hooks/queries';
import { ApiError } from '@/services/api';
import { cn, errorMessage, formatDateTime } from '@/lib/utils';
import { buildClickToChatUrl, normalizePhone } from '@/lib/whatsapp';
import { qk, queryClient } from '@/services/queryClient';
import { buildThread, deleteConversation, deleteEvents, replyAvailability, replyStatusLabel, sendReply } from '@/services/whatsapp';
import type { WhatsAppReplyRequest } from '@/types/database';

function ReplyStatus({ reply }: { reply: WhatsAppReplyRequest }) {
  const icon =
    reply.status === 'sent_to_whatsapp' ? <Check className="size-3" /> : reply.status === 'failed' ? <AlertCircle className="size-3" /> : <Clock className="size-3" />;
  return (
    <span className={cn('mt-1 flex items-start gap-1 text-[11px]', reply.status === 'failed' ? 'text-destructive' : 'text-primary-foreground/80')}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>{replyStatusLabel(reply)}</span>
    </span>
  );
}

/**
 * A WhatsApp chat as QuickDrop sees it: notification previews captured on the phone, plus replies sent
 * from QuickDrop. Replies go out through WhatsApp's own notification Reply action on the phone.
 */
export function ConversationPage() {
  const { label: raw = '' } = useParams();
  const label = decodeURIComponent(raw);
  const navigate = useNavigate();
  const { data: events, isLoading } = useWaEvents();
  const { data: replies = [] } = useWaReplies();
  const { data: conversations = [] } = useWaConversations();
  const { data: rules = [] } = useWaRules();
  const rule = rules.find((r) => r.conversation_label === label);
  const conv = conversations.find((c) => c.conversation_label === label);
  const thread = useMemo(() => buildThread(label, events ?? [], replies), [label, events, replies]);
  const availability = replyAvailability(conv);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [thread.length]);

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const res = await sendReply(label, body);
      setText('');
      if (res.push === 'no_push_token' || res.push === 'not_configured' || res.push === 'failed') {
        toast.info('Waiting for your phone', 'Your phone sends it the next time QuickDrop or its notification listener connects.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SENT_NOT_RECORDED') {
        setText('');
        toast.info('Sent to WhatsApp on your phone', err.message);
        return;
      }
      const msg = err instanceof ApiError && err.code === 'NO_REPLY_DEVICE' ? availability.reason ?? err.message : errorMessage(err);
      toast.error('Reply not sent', msg);
    } finally {
      setSending(false);
    }
  };

  const phone = rule?.phone_e164 ? normalizePhone(rule.phone_e164) : null;
  const openInWhatsApp = () =>
    void adapters.share.openExternal(buildClickToChatUrl(phone, text.trim(), isDesktop ? 'web' : 'universal'));

  const removePreview = async (id: string) => {
    try {
      await deleteEvents({ ids: [id] });
      await queryClient.invalidateQueries({ queryKey: qk.waEvents });
    } catch (err) {
      toast.error('Could not delete', errorMessage(err));
    }
  };

  const removeChat = async () => {
    try {
      await deleteConversation(label);
      await Promise.all([qk.waEvents, qk.waReplies, qk.waConversations].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      navigate('/whatsapp');
    } catch (err) {
      toast.error('Could not delete', errorMessage(err));
    }
    setConfirmDelete(false);
  };

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-col gap-4 md:min-h-[calc(100dvh-7rem)]">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label="Back to WhatsApp" onClick={() => navigate('/whatsapp')}><ArrowLeft /></Button>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-success/15 font-semibold text-success">{label.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{rule?.display_name ?? label}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {availability.ok ? 'You can reply from QuickDrop' : 'Previews only right now'} · not the full chat history
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Delete this chat from QuickDrop" onClick={() => setConfirmDelete(true)}><Trash2 /></Button>
      </div>

      <div className="flex-1 space-y-2">
        {isLoading ? (
          <Skeleton className="h-48" />
        ) : thread.length === 0 ? (
          <EmptyState icon={<Send />} title="Nothing here yet" description="Messages from this chat appear here when they notify your phone." />
        ) : (
          <ol className="space-y-2">
            {thread.map((item) =>
              item.kind === 'incoming' ? (
                <li key={item.id} className="group flex max-w-[85%] items-start gap-2">
                  <div className="min-w-0 rounded-2xl rounded-tl-sm border bg-card px-3 py-2">
                    {item.sender !== label && <p className="text-xs font-medium text-success">{item.sender}</p>}
                    <p className="whitespace-pre-wrap break-words text-sm">
                      {item.text ?? <span className="italic text-muted-foreground">Preview hidden by notification settings</span>}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{formatDateTime(item.at)}</p>
                  </div>
                  <Button size="icon-sm" variant="ghost" className="opacity-60 group-hover:opacity-100" aria-label="Delete preview" onClick={() => void removePreview(item.id)}>
                    <Trash2 />
                  </Button>
                </li>
              ) : (
                <li key={item.id} className="ml-auto flex max-w-[85%] justify-end">
                  <div className={cn('min-w-0 rounded-2xl rounded-tr-sm px-3 py-2', item.reply.status === 'failed' ? 'border border-destructive/40 bg-destructive/10' : 'bg-primary text-primary-foreground')}>
                    <p className="whitespace-pre-wrap break-words text-sm">{item.text}</p>
                    <p className={cn('mt-1 text-[11px]', item.reply.status === 'failed' ? 'text-muted-foreground' : 'text-primary-foreground/80')}>{formatDateTime(item.at)}</p>
                    <ReplyStatus reply={item.reply} />
                  </div>
                </li>
              ),
            )}
          </ol>
        )}
        <div ref={end} />
      </div>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] space-y-2 rounded-2xl border bg-card p-3 shadow-sm md:bottom-4">
        {!availability.ok && <p className="text-xs text-muted-foreground">{availability.reason}</p>}
        <div className="flex items-end gap-2">
          <Textarea
            aria-label="Reply"
            rows={1}
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && availability.ok) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={availability.ok ? 'Reply…' : 'Write a message to open in WhatsApp…'}
            className="max-h-40 min-h-10 flex-1 resize-none"
          />
          {availability.ok ? (
            <Button onClick={() => void send()} loading={sending} disabled={!text.trim()} aria-label="Send reply"><Send /></Button>
          ) : (
            <Button variant="outline" onClick={openInWhatsApp} aria-label="Open in WhatsApp"><ExternalLink /></Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {availability.ok
            ? 'Sent by WhatsApp on your phone, through its notification Reply. QuickDrop can’t see whether it was delivered or read.'
            : phone
              ? 'Opens this chat in WhatsApp with your text filled in; you press Send there.'
              : 'Opens WhatsApp with your text filled in; pick the chat and press Send there. Add their number to this chat’s rule to open it directly.'}
        </p>
      </div>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this chat from QuickDrop?"
        description={`Captured previews and QuickDrop replies for ${label} are permanently deleted from all your devices. Nothing changes in WhatsApp.`}
        footer={<><Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="destructive" onClick={() => void removeChat()}>Delete</Button></>}
      />
    </div>
  );
}
