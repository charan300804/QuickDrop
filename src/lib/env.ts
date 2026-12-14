export const env = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '',
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '',
  publicAppUrl: (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined) ?? '',
};

export const isBackendConfigured = (): boolean =>
  /^https:\/\/.+/.test(env.supabaseUrl) && env.supabaseAnonKey.length > 20 && !env.supabaseUrl.includes('YOUR-PROJECT');
