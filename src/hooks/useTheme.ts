import { useEffect } from 'react';
import { create } from 'zustand';
import { adapters } from '@/adapters';

export type ThemeMode = 'system' | 'light' | 'dark';

interface ThemeState {
  mode: ThemeMode;
  setMode(mode: ThemeMode): void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: (adapters.storage.get('qd.theme') as ThemeMode | null) ?? 'system',
  setMode: (mode) => {
    adapters.storage.set('qd.theme', mode);
    set({ mode });
  },
}));

export function useApplyTheme() {
  const mode = useThemeStore((s) => s.mode);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = mode === 'dark' || (mode === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#14161f' : '#4f46e5');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [mode]);
}
