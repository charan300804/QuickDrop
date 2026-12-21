import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 2,
      refetchOnWindowFocus: true,
    },
  },
});

export const qk = {
  transfers: ['transfers'] as const,
  transfer: (id: string) => ['transfer', id] as const,
  devices: ['devices'] as const,
  usage: ['storage-usage'] as const,
  storageSettings: ['storage-settings'] as const,
  snapshots: ['storage-snapshots'] as const,
  prefs: ['user-preferences'] as const,
  waRules: ['wa-rules'] as const,
  waEvents: ['wa-events'] as const,
  waConversations: ['wa-conversations'] as const,
  waReplies: ['wa-replies'] as const,
  templates: ['templates'] as const,
  pairing: (id: string) => ['pairing', id] as const,
};
