import type { Session } from '@supabase/supabase-js';
import { create } from 'zustand';
import type { Device } from '@/types/database';

interface SessionState {
  session: Session | null;
  ready: boolean;
  device: Device | null;
  deviceError: string | null;
  setSession(session: Session | null): void;
  setDevice(device: Device | null, error?: string | null): void;
}

export const useSessionStore = create<SessionState>((set) => ({
  session: null,
  ready: false,
  device: null,
  deviceError: null,
  setSession: (session) => set({ session, ready: true }),
  setDevice: (device, error = null) => set({ device, deviceError: error }),
}));

export const currentUserId = (): string | null => useSessionStore.getState().session?.user.id ?? null;
export const currentDeviceId = (): string | null => useSessionStore.getState().device?.id ?? null;
