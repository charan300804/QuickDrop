import { Capacitor } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import { Device } from '@capacitor/device';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import type { PlatformAdapters } from './types';
import { inputFilePicker, installationIdFrom, localStorageAdapter, webClipboard } from './web';

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buffer.length; i += chunk) binary += String.fromCharCode(...buffer.subarray(i, i + chunk));
  return btoa(binary);
}

function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file';
}

let notificationId = 1;

export const capacitorAdapters: PlatformAdapters = {
  kind: 'android',
  notifications: {
    isSupported: () => true,
    async requestPermission() {
      const current = await LocalNotifications.checkPermissions();
      if (current.display === 'granted') return true;
      const res = await LocalNotifications.requestPermissions();
      return res.display === 'granted';
    },
    async notify(title, body) {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') return;
      await LocalNotifications.schedule({ notifications: [{ id: notificationId++, title, body }] });
    },
  },
  clipboard: {
    writeText: (text) => Clipboard.write({ string: text }),
    async readText() {
      const r = await Clipboard.read();
      return r.type.startsWith('text') ? r.value : '';
    },
    async writeImage(blob) {
      try {
        const dataUrl = `data:${blob.type};base64,${await blobToBase64(blob)}`;
        await Clipboard.write({ image: dataUrl });
        return true;
      } catch {
        return webClipboard.writeImage(blob);
      }
    },
  },
  filePicker: inputFilePicker, // Capacitor's WebView routes <input type=file> to the native picker / camera.
  device: {
    async getInfo() {
      const info = await Device.getInfo();
      const name = info.name || `${info.manufacturer} ${info.model}`.trim();
      return {
        name: name || 'Android device',
        platform: 'android',
        deviceType: info.model?.toLowerCase().includes('tab') ? 'tablet' : 'phone',
        appVersion: import.meta.env.VITE_APP_VERSION ?? null,
      };
    },
    async getInstallationId() {
      return installationIdFrom(localStorageAdapter);
    },
  },
  share: {
    async openExternal(url) {
      // window.open with _system is routed to the OS by Capacitor (WhatsApp links open the WhatsApp app).
      window.open(url, '_system');
    },
    canShareFiles: () => true,
    async shareFile(blob, fileName, _mimeType, text) {
      const path = `share/${Date.now()}-${safeName(fileName)}`;
      const written = await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
      await Share.share({ files: [written.uri], text, dialogTitle: 'Share with' });
      return true;
    },
  },
  files: {
    async saveFile(blob, fileName) {
      const path = `QuickDrop/${safeName(fileName)}`;
      await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Documents, recursive: true });
      return `Documents/${path}`;
    },
  },
  storage: localStorageAdapter,
  qr: {
    async isSupported() {
      if (!Capacitor.isPluginAvailable('BarcodeScanner')) return false;
      const { BarcodeScanner } = await import('@capacitor-mlkit/barcode-scanning');
      return (await BarcodeScanner.isSupported()).supported;
    },
    async scan() {
      const { BarcodeScanner, BarcodeFormat } = await import('@capacitor-mlkit/barcode-scanning');
      const perm = await BarcodeScanner.requestPermissions();
      if (perm.camera !== 'granted' && perm.camera !== 'limited') throw new Error('Camera permission is required to scan the pairing code.');
      const { available } = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
      if (!available) {
        await BarcodeScanner.installGoogleBarcodeScannerModule();
        throw new Error('Installing the Google barcode scanner module — try again in a few seconds.');
      }
      const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] });
      return barcodes[0]?.rawValue ?? null;
    },
  },
};
