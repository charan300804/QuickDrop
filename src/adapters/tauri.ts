import { invoke } from '@tauri-apps/api/core';
import type { Platform } from '@/types/database';
import type { PlatformAdapters } from './types';
import { inputFilePicker, installationIdFrom, localStorageAdapter, webClipboard } from './web';

interface NativeDeviceInfo {
  hostname: string;
  os: string;
  app_version: string;
}

function mapOs(os: string): Platform {
  if (os === 'windows') return 'windows';
  if (os === 'macos') return 'macos';
  return 'linux';
}

export const tauriAdapters: PlatformAdapters = {
  kind: 'desktop',
  notifications: {
    isSupported: () => true,
    async requestPermission() {
      const n = await import('@tauri-apps/plugin-notification');
      if (await n.isPermissionGranted()) return true;
      return (await n.requestPermission()) === 'granted';
    },
    async notify(title, body) {
      const n = await import('@tauri-apps/plugin-notification');
      if (await n.isPermissionGranted()) n.sendNotification({ title, body });
    },
  },
  clipboard: {
    async writeText(text) {
      const c = await import('@tauri-apps/plugin-clipboard-manager');
      await c.writeText(text);
    },
    async readText() {
      const c = await import('@tauri-apps/plugin-clipboard-manager');
      return (await c.readText()) ?? '';
    },
    // The desktop WebView supports the async Clipboard API for images.
    writeImage: (blob) => webClipboard.writeImage(blob),
  },
  filePicker: inputFilePicker,
  device: {
    async getInfo() {
      const info = await invoke<NativeDeviceInfo>('device_info');
      return {
        name: info.hostname || 'Desktop',
        platform: mapOs(info.os),
        deviceType: 'desktop',
        appVersion: info.app_version,
      };
    },
    async getInstallationId() {
      return installationIdFrom(localStorageAdapter);
    },
  },
  share: {
    async openExternal(url) {
      const o = await import('@tauri-apps/plugin-opener');
      await o.openUrl(url);
    },
    canShareFiles: () => false,
    async shareFile() {
      return false; // Desktop: download the file, then attach it in WhatsApp Desktop / Web.
    },
  },
  files: {
    async saveFile(blob, fileName) {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const target = await save({ defaultPath: fileName, title: 'Save file' });
      if (!target) return null;
      const { writeFile } = await import('@tauri-apps/plugin-fs');
      await writeFile(target, new Uint8Array(await blob.arrayBuffer()));
      return target;
    },
  },
  storage: localStorageAdapter,
  qr: {
    isSupported: async () => false,
    scan: async () => null,
  },
};
