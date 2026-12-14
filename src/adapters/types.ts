import type { DeviceType, Platform } from '@/types/database';

export type RuntimeKind = 'web' | 'android' | 'desktop';

export interface NotificationAdapter {
  isSupported(): boolean;
  requestPermission(): Promise<boolean>;
  notify(title: string, body: string): Promise<void>;
}

export interface ClipboardAdapter {
  writeText(text: string): Promise<void>;
  readText(): Promise<string>;
  /** Copy an image (PNG/JPEG/WebP) where supported. Returns false when the platform cannot. */
  writeImage(blob: Blob): Promise<boolean>;
}

export interface PickFilesOptions {
  multiple?: boolean;
  accept?: string;
  /** Ask for the camera directly (Android / mobile browsers). */
  capture?: boolean;
}

export interface FilePickerAdapter {
  pickFiles(options?: PickFilesOptions): Promise<File[]>;
}

export interface DeviceInfo {
  name: string;
  platform: Platform;
  deviceType: DeviceType;
  appVersion: string | null;
}

export interface DeviceAdapter {
  getInfo(): Promise<DeviceInfo>;
  /** Stable random id for this installation (not a hardware identifier). */
  getInstallationId(): Promise<string>;
}

export interface ShareAdapter {
  /** Open an external URL (browser, WhatsApp, …) outside the app. */
  openExternal(url: string): Promise<void>;
  /** Hand a file to another app (Android share sheet / Web Share). Returns false if unsupported. */
  shareFile(blob: Blob, fileName: string, mimeType: string, text?: string): Promise<boolean>;
  canShareFiles(): boolean;
}

export interface FileSaveAdapter {
  /** Save a downloaded file locally. Returns a human readable location, or null if cancelled. */
  saveFile(blob: Blob, fileName: string): Promise<string | null>;
}

export interface LocalStorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface QrScannerAdapter {
  isSupported(): Promise<boolean>;
  /** Scan a QR code with the camera. Resolves null when cancelled. */
  scan(): Promise<string | null>;
}

export interface PlatformAdapters {
  kind: RuntimeKind;
  notifications: NotificationAdapter;
  clipboard: ClipboardAdapter;
  filePicker: FilePickerAdapter;
  device: DeviceAdapter;
  share: ShareAdapter;
  files: FileSaveAdapter;
  storage: LocalStorageAdapter;
  qr: QrScannerAdapter;
}
