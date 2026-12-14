import { useCallback, useEffect, useState } from 'react';
import { isAndroid } from '@/adapters';
import { QuickDropNative, type ObservedConversation } from '@/adapters/quickdropNative';
import { usePreferences, useWaRules } from '@/hooks/queries';
import { pushNativeConfig } from '@/services/whatsapp';

/** Android-only state of the NotificationListenerService bridge. */
export function useNativeWhatsApp() {
  const { data: prefs } = usePreferences();
  const { data: rules } = useWaRules();
  const [granted, setGranted] = useState<boolean | null>(null);
  const [observed, setObserved] = useState<ObservedConversation[]>([]);

  const refresh = useCallback(async () => {
    if (!isAndroid) return;
    const [{ granted }, { conversations }] = await Promise.all([
      QuickDropNative.isNotificationAccessGranted(),
      QuickDropNative.getObservedConversations(),
    ]);
    setGranted(granted);
    setObserved(conversations.sort((a, b) => b.lastSeenAt - a.lastSeenAt));
  }, []);

  useEffect(() => {
    void refresh();
    const onVis = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refresh]);

  // Keep the native service in step with the rules and switches stored in the cloud.
  useEffect(() => {
    if (isAndroid && prefs !== undefined && rules) void pushNativeConfig(prefs, rules);
  }, [prefs, rules]);

  return { supported: isAndroid, granted, observed, refresh };
}
