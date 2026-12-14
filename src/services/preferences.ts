import { supabase } from '@/lib/supabase';
import type { MessageTemplate, UserPreferences } from '@/types/database';

export async function fetchPreferences(): Promise<UserPreferences | null> {
  const { data, error } = await supabase.from('user_preferences').select('*').maybeSingle();
  if (error) throw error;
  return data as UserPreferences | null;
}

export async function savePreferences(userId: string, patch: Partial<Omit<UserPreferences, 'user_id' | 'updated_at'>>): Promise<UserPreferences> {
  const { data, error } = await supabase
    .from('user_preferences')
    .upsert({ user_id: userId, ...patch }, { onConflict: 'user_id' })
    .select('*')
    .single();
  if (error) throw error;
  return data as UserPreferences;
}

export async function fetchTemplates(): Promise<MessageTemplate[]> {
  const { data, error } = await supabase.from('message_templates').select('*').order('created_at');
  if (error) throw error;
  return data as MessageTemplate[];
}

export async function addTemplate(title: string, body: string): Promise<void> {
  const { error } = await supabase.from('message_templates').insert({ title, body });
  if (error) throw error;
}

export async function deleteTemplate(id: string): Promise<void> {
  const { error } = await supabase.from('message_templates').delete().eq('id', id);
  if (error) throw error;
}
