export type ContentType = 'text' | 'url' | 'code' | 'file';
export type TransferSource = 'composer' | 'share' | 'clipboard' | 'upload' | 'whatsapp' | 'capture';
export type TransferStatus = 'pending' | 'uploading' | 'completed' | 'failed';

export interface Transfer {
  id: string;
  user_id: string;
  client_id: string;
  device_id: string | null;
  content_type: ContentType;
  source: TransferSource;
  category: string | null;
  message_text: string | null;
  file_name: string | null;
  storage_path: string | null;
  file_size_bytes: number | null;
  mime_type: string | null;
  content_hash: string | null;
  status: TransferStatus;
  pinned: boolean;
  tags: string[];
  folder: string | null;
  remind_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export type Platform = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'web';
export type DeviceType = 'phone' | 'tablet' | 'desktop' | 'browser';

export interface Device {
  id: string;
  user_id: string;
  installation_id: string;
  device_name: string;
  platform: Platform;
  device_type: DeviceType;
  app_version: string | null;
  session_id: string | null;
  last_active_at: string;
  paired_at: string;
  paired_via: 'login' | 'qr';
  revoked_at: string | null;
  created_at: string;
}

export interface PairingSession {
  id: string;
  user_id: string;
  created_by_device_id: string | null;
  expires_at: string;
  consumed_at: string | null;
  consumed_by_device_id: string | null;
  created_at: string;
}

export interface WhatsAppSyncRule {
  id: string;
  user_id: string;
  conversation_label: string;
  is_group: boolean;
  display_name: string | null;
  phone_e164: string | null;
  mode: 'include' | 'exclude';
  enabled: boolean;
  last_captured_at: string | null;
  last_preview: string | null;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppEvent {
  id: string;
  user_id: string;
  device_id: string | null;
  sync_rule_id: string | null;
  conversation_label: string;
  sender_label: string;
  sender_identity: string | null;
  message_preview: string | null;
  source_app: string;
  notification_key: string;
  received_at: string;
  captured_at: string;
  created_at: string;
}

export interface WhatsAppConversation {
  id: string;
  user_id: string;
  conversation_label: string;
  is_group: boolean;
  last_message_at: string | null;
  last_sender: string | null;
  last_preview: string | null;
  /** Set while a phone holds a WhatsApp notification Reply action for this chat. */
  reply_ready_at: string | null;
  reply_device_id: string | null;
  created_at: string;
  updated_at: string;
}

export type ReplyStatus = 'queued' | 'sending' | 'sent_to_whatsapp' | 'failed';

export interface WhatsAppReplyRequest {
  id: string;
  user_id: string;
  conversation_label: string;
  message_text: string;
  target_device_id: string | null;
  source_device_id: string | null;
  status: ReplyStatus;
  error_code: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

export interface StorageSettings {
  user_id: string;
  quota_bytes: number;
  max_file_bytes: number;
  warning_percent: number;
  critical_percent: number;
  clear_percent: number;
  default_expiry_days: number | null;
  notifications_enabled: boolean;
  updated_at: string;
}

export interface StorageSnapshot {
  id: string;
  user_id: string;
  used_bytes: number;
  object_count: number;
  quota_bytes: number;
  reason: string;
  taken_at: string;
}

export interface UserPreferences {
  user_id: string;
  theme: 'system' | 'light' | 'dark';
  whatsapp_sync_enabled: boolean;
  whatsapp_sync_paused: boolean;
  /** 'all': every chat except excluded ones; 'selected': only chats with an include rule. */
  whatsapp_capture_mode: 'all' | 'selected';
  whatsapp_retention_days: number;
  whatsapp_default_country: string | null;
  desktop_notifications: boolean;
  updated_at: string;
}

export interface MessageTemplate {
  id: string;
  user_id: string;
  title: string;
  body: string;
  created_at: string;
}

export interface UsageReport {
  usedBytes: number;
  objectCount: number;
  reservedBytes: number;
  largestBytes: number;
  orphanCount: number;
  orphanBytes: number;
  quotaBytes: number;
  maxFileBytes: number;
  warningPercent: number;
  criticalPercent: number;
  clearPercent: number;
  percent: number;
  calculatedAt: string;
}

export interface OrphanObject {
  name: string;
  size_bytes: number;
  created_at: string;
}
