import { adapters } from '@/adapters';
import { supabase } from '@/lib/supabase';
import type { Device } from '@/types/database';
import { callFunction } from './api';

/** Register this installation as a device of the signed-in account (idempotent). */
export async function registerThisDevice(pairedVia: 'login' | 'qr' = 'login'): Promise<Device> {
  const [info, installationId] = await Promise.all([adapters.device.getInfo(), adapters.device.getInstallationId()]);
  const { data, error } = await supabase.rpc('qd_register_device', {
    p_installation_id: installationId,
    p_device_name: info.name.slice(0, 80),
    p_platform: info.platform,
    p_device_type: info.deviceType,
    p_app_version: info.appVersion,
    p_paired_via: pairedVia,
  });
  if (error) throw error;
  return data as Device;
}

export async function heartbeat(deviceId: string): Promise<void> {
  await supabase.rpc('qd_touch_device', { p_device: deviceId });
}

export async function listDevices(): Promise<Device[]> {
  const { data, error } = await supabase.from('devices').select('*').order('last_active_at', { ascending: false });
  if (error) throw error;
  return data as Device[];
}

export async function renameDevice(id: string, name: string): Promise<void> {
  const { error } = await supabase.from('devices').update({ device_name: name.trim().slice(0, 80) }).eq('id', id);
  if (error) throw error;
}

export async function revokeDevice(deviceId: string): Promise<void> {
  await callFunction('device-revoke', { deviceId });
}
