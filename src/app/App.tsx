import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { Toaster } from '@/components/ui/toast';
import { useApplyTheme } from '@/hooks/useTheme';
import { isBackendConfigured } from '@/lib/env';
import { queryClient } from '@/services/queryClient';
import { Bootstrap } from './Bootstrap';
import { router } from './router';
import { SetupRequired } from './SetupRequired';

export function App() {
  useApplyTheme();
  if (!isBackendConfigured()) return <SetupRequired />;
  return (
    <QueryClientProvider client={queryClient}>
      <Bootstrap />
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  );
}
