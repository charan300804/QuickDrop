import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppConversation, WhatsAppEvent, WhatsAppReplyRequest } from '@/types/database';

const invoke = vi.fn();
vi.mock('@/lib/supabase', () => ({ BUCKET: 'quickdrop-files', supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));

const { buildThread, replyAvailability, replyStatusLabel } = await import('@/services/whatsapp');
const { qk, queryClient } = await import('@/services/queryClient');
const { useSessionStore } = await import('@/services/session');
const { ConversationPage } = await import('@/features/whatsapp-sync/ConversationPage');

const event = (over: Partial<WhatsAppEvent>): WhatsAppEvent => ({
  id: crypto.randomUUID(), user_id: 'u', device_id: 'phone', sync_rule_id: null, conversation_label: 'Mum', sender_label: 'Mum',
  sender_identity: null, message_preview: 'hi', source_app: 'com.whatsapp', notification_key: crypto.randomUUID(),
  received_at: '2026-12-21T10:00:00Z', captured_at: '2026-12-21T10:00:01Z', created_at: '2026-12-21T10:00:01Z', ...over,
});
const reply = (over: Partial<WhatsAppReplyRequest>): WhatsAppReplyRequest => ({
  id: crypto.randomUUID(), user_id: 'u', conversation_label: 'Mum', message_text: 'ok', target_device_id: 'phone', source_device_id: null,
  status: 'queued', error_code: null, attempts: 0, created_at: '2026-12-21T10:05:00Z', updated_at: '2026-12-21T10:05:00Z', sent_at: null, ...over,
});
const conversation = (over: Partial<WhatsAppConversation> = {}): WhatsAppConversation => ({
  id: 'c1', user_id: 'u', conversation_label: 'Mum', is_group: false, last_message_at: '2026-12-21T10:00:00Z', last_sender: 'Mum',
  last_preview: 'hi', reply_ready_at: '2026-12-21T10:00:02Z', reply_device_id: 'phone', created_at: '', updated_at: '', ...over,
});

describe('WhatsApp reply helpers', () => {
  it('merges previews and replies of one chat in time order', () => {
    const t = buildThread(
      'Mum',
      [event({ message_preview: 'Dinner?', received_at: '2026-12-21T10:00:00Z' }), event({ conversation_label: 'Other' }), event({ message_preview: 'Bring bread', received_at: '2026-12-21T10:10:00Z' })],
      [reply({ message_text: 'Yes!', created_at: '2026-12-21T10:05:00Z' }), reply({ conversation_label: 'Other' })],
    );
    expect(t.map((i) => i.text)).toEqual(['Dinner?', 'Yes!', 'Bring bread']);
    expect(t.map((i) => i.kind)).toEqual(['incoming', 'reply', 'incoming']);
  });

  it('never claims delivery', () => {
    expect(replyStatusLabel({ status: 'sent_to_whatsapp', error_code: null })).toBe('Sent to WhatsApp on your phone');
    expect(replyStatusLabel({ status: 'queued', error_code: null })).toBe('Waiting for your phone');
    expect(replyStatusLabel({ status: 'failed', error_code: 'NO_ACTIVE_NOTIFICATION' })).toMatch(/no recent notification/);
    for (const s of ['queued', 'sending', 'sent_to_whatsapp', 'failed'] as const) {
      expect(replyStatusLabel({ status: s, error_code: null }).toLowerCase()).not.toMatch(/deliver|read/);
    }
  });

  it('only offers in-app replies while a phone holds the chat’s Reply action', () => {
    expect(replyAvailability(conversation()).ok).toBe(true);
    expect(replyAvailability(conversation({ reply_ready_at: null })).ok).toBe(false);
    expect(replyAvailability(conversation({ reply_device_id: null })).ok).toBe(false);
    expect(replyAvailability(undefined).ok).toBe(false);
  });
});

describe('ConversationPage composer', { timeout: 20_000 }, () => {
  beforeEach(() => {
    queryClient.clear();
    invoke.mockReset();
    useSessionStore.setState({ session: { user: { id: 'u' } } as never });
    queryClient.setQueryData(qk.waEvents, [event({ message_preview: 'Dinner at 8?' })]);
    queryClient.setQueryData(qk.waRules, []);
    queryClient.setQueryData(qk.waReplies, []);
  });

  const renderPage = () => {
    const router = createMemoryRouter([{ path: '/whatsapp/conversation/:label', element: <ConversationPage /> }], {
      initialEntries: ['/whatsapp/conversation/Mum'],
    });
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  };

  it('sends a reply through QuickDrop when the phone can reply, and shows its honest status', async () => {
    queryClient.setQueryData(qk.waConversations, [conversation()]);
    invoke.mockResolvedValue({ data: { reply: reply({ message_text: 'Yes, see you', status: 'queued' }), push: 'sent' }, error: null });
    renderPage();
    expect(screen.getByText('Dinner at 8?')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send reply' });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reply'), 'Yes, see you');
    await userEvent.click(send);
    expect(invoke).toHaveBeenCalledWith('wa-reply-send', { body: expect.objectContaining({ conversationLabel: 'Mum', text: 'Yes, see you' }) });
    expect(await screen.findByText('Yes, see you')).toBeInTheDocument();
    expect(screen.getByText('Waiting for your phone')).toBeInTheDocument();
  });

  it('falls back to opening WhatsApp when no phone can reply to this chat', () => {
    queryClient.setQueryData(qk.waConversations, [conversation({ reply_ready_at: null })]);
    renderPage();
    expect(screen.queryByRole('button', { name: 'Send reply' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open in WhatsApp' })).toBeInTheDocument();
    expect(screen.getByText(/no recent WhatsApp notification/)).toBeInTheDocument();
  });
});
