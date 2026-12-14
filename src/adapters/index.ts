import { capacitorAdapters } from './capacitor';
import { runtime } from './runtime';
import { tauriAdapters } from './tauri';
import type { PlatformAdapters } from './types';
import { webAdapters } from './web';

export * from './types';
export { runtime, isAndroid, isDesktop, isWeb } from './runtime';

/** The single entry point the shared UI uses for anything platform-specific. */
export const adapters: PlatformAdapters =
  runtime === 'android' ? capacitorAdapters : runtime === 'desktop' ? tauriAdapters : webAdapters;
