import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export class ApiError extends Error {
  constructor(public code: string, message: string, public status?: number) {
    super(message);
  }
}

/** Invoke a QuickDrop Edge Function and unwrap `{ error: { code, message } }` responses. */
export async function callFunction<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>(name, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const res = error.context as Response;
      let payload: { error?: { code?: string; message?: string } } | null = null;
      try {
        payload = await res.json();
      } catch { /* not json */ }
      throw new ApiError(payload?.error?.code ?? 'HTTP_ERROR', payload?.error?.message ?? error.message, res.status);
    }
    throw new ApiError('NETWORK', error.message);
  }
  return data as T;
}
