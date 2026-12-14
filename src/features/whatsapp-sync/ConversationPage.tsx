import { ArrowLeft, Reply, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useWaEvents, useWaRules } from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/utils';
import { qk, queryClient } from '@/services/queryClient';
import { deleteEvents } from '@/services/whatsapp';

/** Read-only view of captured previews for one conversation (not a chat history). */
export function ConversationPage() {
  const { label: raw = '' } = useParams();
  const label = decodeURIComponent(raw);
  const navigate = useNavigate();
  const { data: events, isLoading } = useWaEvents();
  const { data: rules } = useWaRules();
  const rule = rules?.find((r) => r.conversation_label === label);
  const list = useMemo(() => (events ?? []).filter((e) => e.conversation_label === label).sort((a, b) => a.received_at.localeCompare(b.received_at)), [events, label]);

  const remove = async (id: string) => {
    try {
      await deleteEvents({ ids: [id] });
      await queryClient.invalidateQueries({ queryKey: qk.waEvents });
    } catch (err) {
      toast.error('Could not delete', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" onClick={() => navigate('/whatsapp')}><ArrowLeft /> WhatsApp</Button>
      <PageHeader
        title={rule?.display_name ?? label}
        description="Notification previews captured on your phone. This is not the full chat history."
        actions={<Button onClick={() => navigate(`/whatsapp/compose?label=${encodeURIComponent(label)}`)}><Reply /> Reply</Button>}
      />
      {isLoading ? <Skeleton className="h-48" /> : list.length === 0 ? (
        <EmptyState icon={<Reply />} title="No previews for this conversation" />
      ) : (
        <ol className="space-y-2">
          {list.map((e) => (
            <li key={e.id} className="group flex items-start gap-3 rounded-2xl border bg-card p-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-success">{e.sender_label}</p>
                <p className="whitespace-pre-wrap break-words text-sm">{e.message_preview ?? <span className="italic text-muted-foreground">Preview hidden by notification settings</span>}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">Received {formatDateTime(e.received_at)} · captured {formatDateTime(e.captured_at)}</p>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label="Delete preview" onClick={() => void remove(e.id)}><Trash2 /></Button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
