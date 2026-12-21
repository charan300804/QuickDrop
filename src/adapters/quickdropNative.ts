import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** A file received through Android's share sheet, copied into the app cache by the native side. */
export interface SharedFile {
  name: string;
  mimeType: string;
  size: number;
  /** Absolute path inside the app cache; read it with Capacitor.convertFileSrc(). */
  path: string;
}

export interface SharePayload {
  id: string;
  text: string | null;
  subject: string | null;
  files: SharedFile[];
}

export interface NativeWhatsAppEvent {
  notificationKey: string;
  conversationLabel: string;
  senderLabel: string;
  senderIdentity: string | null;
  messagePreview: string | null;
  isGroup: boolean;
  sourceApp: string;
  ruleId: string | null;
  receivedAt: number;
  capturedAt: number;
  /** The notification carried WhatsApp's Reply action. */
  canReply?: boolean;
}

export interface ObservedConversation {
  label: string;
  isGroup: boolean;
  lastSeenAt: number;
}

export interface NativeWhatsAppRule {
  id: string;
  label: string;
  mode: 'include' | 'exclude';
  enabled: boolean;
}

export interface WhatsAppNativeConfig {
  enabled: boolean;
  paused: boolean;
  captureMode: 'all' | 'selected';
  rules: NativeWhatsAppRule[];
  /** Upload configuration for the WorkManager background sync. */
  supabaseUrl: string;
  anonKey: string;
  userId: string;
  deviceId: string | null;
}

export interface QuickDropNativePlugin {
  /** Shares received while the JS side was not listening (cold start). Consumed on read. */
  getPendingShares(): Promise<{ shares: SharePayload[] }>;
  addListener(event: 'shareReceived', cb: (share: SharePayload) => void): Promise<PluginListenerHandle>;
  /** Delete cached shared files once they are uploaded. */
  releaseShare(options: { id: string }): Promise<void>;

  isNotificationAccessGranted(): Promise<{ granted: boolean }>;
  openNotificationAccessSettings(): Promise<void>;
  configureWhatsAppSync(config: WhatsAppNativeConfig): Promise<void>;
  /** Pass the current access token so WorkManager can upload while the UI is closed. */
  setAccessToken(options: { accessToken: string | null; expiresAt: number | null }): Promise<void>;
  /** Long-lived device token that lets the phone sync and reply while QuickDrop is closed. */
  setDeviceSyncToken(options: { token: string | null }): Promise<void>;
  hasDeviceSyncToken(): Promise<{ present: boolean; pushAvailable: boolean }>;
  /** Upload captured previews and claim queued replies now. */
  flushWhatsAppQueue(): Promise<void>;
  /** Chats this phone can reply to right now. */
  getReplyableConversations(): Promise<{ labels: string[] }>;
  /** Reply through WhatsApp's own notification Reply action. WhatsApp sends it. */
  sendWhatsAppReply(options: { label: string; text: string }): Promise<{ ok: boolean; error: string | null }>;
  getPendingWhatsAppEvents(): Promise<{ events: NativeWhatsAppEvent[] }>;
  ackWhatsAppEvents(options: { keys: string[] }): Promise<void>;
  getObservedConversations(): Promise<{ conversations: ObservedConversation[] }>;
  clearObservedConversations(): Promise<void>;
  addListener(event: 'whatsAppEvent', cb: (event: NativeWhatsAppEvent) => void): Promise<PluginListenerHandle>;
  /** Hand a file to WhatsApp specifically (ACTION_SEND with package com.whatsapp). */
  shareFileToWhatsApp(options: { path: string; mimeType: string; text?: string }): Promise<{ launched: boolean }>;
  isWhatsAppInstalled(): Promise<{ installed: boolean; business: boolean }>;
}

export const QuickDropNative = registerPlugin<QuickDropNativePlugin>('QuickDropNative');
