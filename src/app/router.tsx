import type { ComponentType } from 'react';
import { createHashRouter, Navigate } from 'react-router';
import { AppShell } from './AppShell';
import { RequireAuth, RedirectIfAuthed } from './guards';
import { LoginPage } from '@/features/authentication/LoginPage';
import { DashboardPage } from '@/features/inbox/DashboardPage';
import { InboxPage } from '@/features/inbox/InboxPage';

/** Route-level code splitting: each screen is loaded on first visit. */
function lazyPage<M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M & string) {
  return async () => ({ Component: (await load())[name] as ComponentType });
}

// Hash routing works identically in the browser, the Capacitor WebView and the Tauri WebView.
export const router = createHashRouter([
  {
    element: <RedirectIfAuthed />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', lazy: lazyPage(() => import('@/features/authentication/RegisterPage'), 'RegisterPage') },
      { path: '/forgot-password', lazy: lazyPage(() => import('@/features/authentication/ForgotPasswordPage'), 'ForgotPasswordPage') },
    ],
  },
  { path: '/auth/callback', lazy: lazyPage(() => import('@/features/authentication/AuthCallbackPage'), 'AuthCallbackPage') },
  { path: '/reset-password', lazy: lazyPage(() => import('@/features/authentication/ResetPasswordPage'), 'ResetPasswordPage') },
  { path: '/pair/scan', lazy: lazyPage(() => import('@/features/qr-pairing/ScanPairingPage'), 'ScanPairingPage') },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <DashboardPage /> },
          { path: '/inbox', element: <InboxPage /> },
          { path: '/inbox/:id', lazy: lazyPage(() => import('@/features/file-transfer/FilePreviewPage'), 'FilePreviewPage') },
          { path: '/send', lazy: lazyPage(() => import('@/features/file-transfer/SendPage'), 'SendPage') },
          { path: '/share-target', lazy: lazyPage(() => import('@/features/universal-capture/ShareTargetPage'), 'ShareTargetPage') },
          { path: '/whatsapp', lazy: lazyPage(() => import('@/features/whatsapp-sync/WhatsAppSyncPage'), 'WhatsAppSyncPage') },
          { path: '/whatsapp/conversation/:label', lazy: lazyPage(() => import('@/features/whatsapp-sync/ConversationPage'), 'ConversationPage') },
          { path: '/whatsapp/compose', lazy: lazyPage(() => import('@/features/whatsapp-sync/ReplyComposerPage'), 'ReplyComposerPage') },
          { path: '/clipboard', lazy: lazyPage(() => import('@/features/clipboard/ClipboardPage'), 'ClipboardPage') },
          { path: '/storage', lazy: lazyPage(() => import('@/features/storage-manager/StorageOverviewPage'), 'StorageOverviewPage') },
          { path: '/storage/large', lazy: lazyPage(() => import('@/features/storage-manager/LargeFilesPage'), 'LargeFilesPage') },
          { path: '/storage/old', lazy: lazyPage(() => import('@/features/storage-manager/OldFilesPage'), 'OldFilesPage') },
          { path: '/storage/duplicates', lazy: lazyPage(() => import('@/features/storage-manager/DuplicatesPage'), 'DuplicatesPage') },
          { path: '/devices', lazy: lazyPage(() => import('@/features/devices/DevicesPage'), 'DevicesPage') },
          { path: '/devices/pair', lazy: lazyPage(() => import('@/features/qr-pairing/PairingPage'), 'PairingPage') },
          { path: '/settings', lazy: lazyPage(() => import('@/features/settings/SettingsPage'), 'SettingsPage') },
          { path: '/settings/privacy', lazy: lazyPage(() => import('@/features/settings/PrivacyPage'), 'PrivacyPage') },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
