import { useQuery } from '@tanstack/react-query';
import { listDevices as fetchDevices } from '@/services/devices';
import { fetchPreferences, fetchTemplates } from '@/services/preferences';
import { qk } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { fetchSnapshots, fetchStorageSettings, fetchUsage } from '@/services/storage';
import { fetchTransfers } from '@/services/transfers';
import { fetchConversations, fetchEvents, fetchReplies, fetchRules } from '@/services/whatsapp';

function useEnabled() {
  return !!useSessionStore((s) => s.session);
}

export const useTransfers = () => useQuery({ queryKey: qk.transfers, queryFn: fetchTransfers, enabled: useEnabled() });
export const useDevices = () => useQuery({ queryKey: qk.devices, queryFn: fetchDevices, enabled: useEnabled() });
export const useUsage = (includeOrphans = false) =>
  useQuery({ queryKey: [...qk.usage, includeOrphans], queryFn: () => fetchUsage(includeOrphans), enabled: useEnabled(), staleTime: 60_000 });
export const useStorageSettings = () => useQuery({ queryKey: qk.storageSettings, queryFn: fetchStorageSettings, enabled: useEnabled() });
export const useSnapshots = () => useQuery({ queryKey: qk.snapshots, queryFn: () => fetchSnapshots(30), enabled: useEnabled() });
export const usePreferences = () => useQuery({ queryKey: qk.prefs, queryFn: fetchPreferences, enabled: useEnabled() });
export const useWaRules = () => useQuery({ queryKey: qk.waRules, queryFn: fetchRules, enabled: useEnabled() });
export const useWaEvents = () => useQuery({ queryKey: qk.waEvents, queryFn: () => fetchEvents(), enabled: useEnabled() });
export const useWaConversations = () => useQuery({ queryKey: qk.waConversations, queryFn: fetchConversations, enabled: useEnabled() });
export const useWaReplies = () => useQuery({ queryKey: qk.waReplies, queryFn: () => fetchReplies(), enabled: useEnabled() });
export const useTemplates = () => useQuery({ queryKey: qk.templates, queryFn: fetchTemplates, enabled: useEnabled() });
