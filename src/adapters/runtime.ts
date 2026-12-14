import { Capacitor } from '@capacitor/core';
import type { RuntimeKind } from './types';

export function detectRuntime(): RuntimeKind {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return 'desktop';
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return 'android';
  return 'web';
}

export const runtime: RuntimeKind = detectRuntime();
export const isAndroid = runtime === 'android';
export const isDesktop = runtime === 'desktop';
export const isWeb = runtime === 'web';
