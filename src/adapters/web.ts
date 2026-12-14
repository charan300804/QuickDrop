import type {
  ClipboardAdapter, DeviceAdapter, DeviceInfo, FilePickerAdapter, FileSaveAdapter, LocalStorageAdapter,
  NotificationAdapter, PickFilesOptions, PlatformAdapters, QrScannerAdapter, ShareAdapter,
} from './types';
import type { Platform } from '@/types/database';

export const localStorageAdapter: LocalStorageAdapter = {
  get: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* storage full or disabled */ } },
  remove: (k) => { try { window.localStorage.removeItem(k); } catch { /* ignore */ } },
};

export const webNotifications: NotificationAdapter = {
  isSupported: () => typeof window !== 'undefined' && 'Notification' in window,
  async requestPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    return (await Notification.requestPermission()) === 'granted';
  },
  async notify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => undefined);
    if (reg) await reg.showNotification(title, { body, icon: '/icons/icon-192.png', tag: title });
    else new Notification(title, { body, icon: '/icons/icon-192.png' });
  },
};

export const webClipboard: ClipboardAdapter = {
  async writeText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  },
  async readText() {
    return navigator.clipboard?.readText ? navigator.clipboard.readText() : '';
  },
  async writeImage(blob) {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    // Most browsers only accept PNG on the clipboard; convert other images first.
    const png = blob.type === 'image/png' ? blob : await convertToPng(blob);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  },
};

async function convertToPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG conversion failed'))), 'image/png'),
  );
}

/** File input based picker. Works in browsers, the Capacitor WebView (native chooser) and Tauri. */
export const inputFilePicker: FilePickerAdapter = {
  pickFiles(options: PickFilesOptions = {}) {
    return new Promise<File[]>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = options.multiple ?? true;
      if (options.accept) input.accept = options.accept;
      if (options.capture) input.setAttribute('capture', 'environment');
      input.style.display = 'none';
      let settled = false;
      const done = (files: File[]) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(files);
      };
      input.addEventListener('change', () => done(Array.from(input.files ?? [])));
      input.addEventListener('cancel', () => done([]));
      document.body.appendChild(input);
      input.click();
    });
  },
};

function guessWebPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Mac OS X/i.test(ua)) return 'macos';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Linux/i.test(ua)) return 'linux';
  return 'web';
}

function browserName(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

export function installationIdFrom(storage: LocalStorageAdapter): string {
  let id = storage.get('qd.installationId');
  if (!id) {
    id = crypto.randomUUID();
    storage.set('qd.installationId', id);
  }
  return id;
}

export const webDevice: DeviceAdapter = {
  async getInfo(): Promise<DeviceInfo> {
    const os = guessWebPlatform();
    const label: Record<Platform, string> = { android: 'Android', ios: 'iOS', macos: 'macOS', windows: 'Windows', linux: 'Linux', web: 'Web' };
    return {
      name: `${browserName()} on ${label[os]}`,
      platform: 'web',
      deviceType: 'browser',
      appVersion: import.meta.env.VITE_APP_VERSION ?? null,
    };
  },
  async getInstallationId() {
    return installationIdFrom(localStorageAdapter);
  },
};

export const webShare: ShareAdapter = {
  async openExternal(url) {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
  canShareFiles() {
    return typeof navigator.canShare === 'function';
  },
  async shareFile(blob, fileName, mimeType, text) {
    const file = new File([blob], fileName, { type: mimeType });
    if (!navigator.canShare?.({ files: [file] })) return false;
    try {
      await navigator.share({ files: [file], text });
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return true;
      return false;
    }
  },
};

export const webFiles: FileSaveAdapter = {
  async saveFile(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return 'Downloads';
  },
};

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
  }
}

/** Browser QR scanning through the BarcodeDetector API (Chrome/Edge on Android & ChromeOS). */
export const webQr: QrScannerAdapter = {
  async isSupported() {
    return !!window.BarcodeDetector && !!navigator.mediaDevices?.getUserMedia;
  },
  async scan() {
    if (!window.BarcodeDetector) return null;
    const { scanWithCamera } = await import('./webQrScanner');
    return scanWithCamera(new window.BarcodeDetector({ formats: ['qr_code'] }));
  },
};

export const webAdapters: PlatformAdapters = {
  kind: 'web',
  notifications: webNotifications,
  clipboard: webClipboard,
  filePicker: inputFilePicker,
  device: webDevice,
  share: webShare,
  files: webFiles,
  storage: localStorageAdapter,
  qr: webQr,
};
