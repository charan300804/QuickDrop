import { useEffect } from 'react';
import { adapters } from '@/adapters';
import { toast } from '@/components/ui/toast';
import { qk, queryClient } from '@/services/queryClient';
import type { Transfer } from '@/types/database';

const KEY = 'qd.remindersFired';

/** Fires a local notification once per item when its follow-up reminder time passes (while the app runs). */
export function useReminders() {
  useEffect(() => {
    const check = () => {
      const list = queryClient.getQueryData<Transfer[]>(qk.transfers) ?? [];
      const fired = new Set<string>(JSON.parse(adapters.storage.get(KEY) ?? '[]') as string[]);
      const now = Date.now();
      for (const t of list) {
        if (!t.remind_at) continue;
        const key = `${t.id}@${t.remind_at}`;
        if (fired.has(key) || new Date(t.remind_at).getTime() > now) continue;
        fired.add(key);
        const title = t.file_name ?? (t.message_text ?? '').slice(0, 60);
        toast.info('Follow-up reminder', title);
        void adapters.notifications.notify('QuickDrop reminder', title);
      }
      adapters.storage.set(KEY, JSON.stringify(Array.from(fired).slice(-500)));
    };
    const i = setInterval(check, 60_000);
    check();
    return () => clearInterval(i);
  }, []);
}
