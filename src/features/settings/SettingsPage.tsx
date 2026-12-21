import { Bell, ChevronRight, LogOut, Shield, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { adapters, runtime } from '@/adapters';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, PageHeader, Select, Switch, Tabs, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { usePreferences, useTemplates } from '@/hooks/queries';
import { useThemeStore, type ThemeMode } from '@/hooks/useTheme';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/utils';
import { addTemplate, deleteTemplate, savePreferences } from '@/services/preferences';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { authRedirectBase } from '@/features/authentication/authRedirect';

export function SettingsPage() {
  const { mode, setMode } = useThemeStore();
  const session = useSessionStore((s) => s.session);
  const device = useSessionStore((s) => s.device);
  const { data: prefs } = usePreferences();
  const { data: templates = [] } = useTemplates();
  const [tplTitle, setTplTitle] = useState('');
  const [tplBody, setTplBody] = useState('');

  const update = async (patch: Parameters<typeof savePreferences>[1]) => {
    try {
      queryClient.setQueryData(qk.prefs, await savePreferences(session!.user.id, patch));
    } catch (err) {
      toast.error('Could not save', errorMessage(err));
    }
  };

  const changeTheme = (m: ThemeMode) => {
    setMode(m);
    void update({ theme: m });
  };

  const enableNotifications = async (v: boolean) => {
    if (v && !(await adapters.notifications.requestPermission())) {
      toast.error('Notifications are blocked', 'Allow them in your system or browser settings.');
      return;
    }
    await update({ desktop_notifications: v });
    if (v) void adapters.notifications.notify('QuickDrop', 'Notifications are on.');
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" />
      <Card>
        <CardHeader><CardTitle>Account</CardTitle><CardDescription>Signed in as {session?.user.email}</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void supabase.auth.resetPasswordForEmail(session!.user.email!, { redirectTo: `${authRedirectBase()}?type=recovery` }).then(({ error }) => (error ? toast.error('Could not send', error.message) : toast.success('Password reset email sent')))}>
            Send password reset email
          </Button>
          <Button variant="outline" onClick={() => void supabase.auth.signOut({ scope: 'local' })}><LogOut /> Sign out of this device</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle></CardHeader>
        <CardContent>
          <Tabs value={mode} onChange={changeTheme} items={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Bell className="size-4" /> Notifications</CardTitle></CardHeader>
        <CardContent className="flex items-center justify-between gap-3">
          <span className="text-sm">Native notifications for storage alerts and reminders on this device</span>
          <Switch label="Notifications" checked={!!prefs?.desktop_notifications} onCheckedChange={(v) => void enableNotifications(v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>WhatsApp</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Default country calling code" htmlFor="cc" hint="Used when a number is typed without +, e.g. 91 or 44">
            <Input id="cc" defaultValue={prefs?.whatsapp_default_country ?? ''} inputMode="numeric" onBlur={(e) => { const v = e.target.value.replace(/\D/g, ''); void update({ whatsapp_default_country: v || null }); }} />
          </Field>
          <Field label="Keep captured previews for" htmlFor="ret">
            <Select id="ret" value={String(prefs?.whatsapp_retention_days ?? 30)} onChange={(e) => void update({ whatsapp_retention_days: Number(e.target.value) })}>
              {[1, 7, 14, 30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
            </Select>
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Message templates</CardTitle><CardDescription>Reusable text for the composer and WhatsApp replies.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {templates.map((t) => (
            <div key={t.id} className="flex items-start gap-3 rounded-xl border p-3">
              <div className="min-w-0 flex-1"><p className="font-medium">{t.title}</p><p className="line-clamp-2 text-sm text-muted-foreground">{t.body}</p></div>
              <Button size="icon-sm" variant="ghost" aria-label={`Delete template ${t.title}`} onClick={() => void deleteTemplate(t.id).then(() => queryClient.invalidateQueries({ queryKey: qk.templates }))}><Trash2 /></Button>
            </div>
          ))}
          <form className="grid grid-cols-1 gap-2" onSubmit={(e) => { e.preventDefault(); void addTemplate(tplTitle.trim(), tplBody.trim()).then(() => { setTplTitle(''); setTplBody(''); return queryClient.invalidateQueries({ queryKey: qk.templates }); }).catch((err) => toast.error('Could not add', errorMessage(err))); }}>
            <Input value={tplTitle} onChange={(e) => setTplTitle(e.target.value)} placeholder="Template name" maxLength={80} aria-label="Template name" />
            <Textarea value={tplBody} onChange={(e) => setTplBody(e.target.value)} placeholder="Template text" rows={2} aria-label="Template text" />
            <Button type="submit" variant="secondary" disabled={!tplTitle.trim() || !tplBody.trim()}>Add template</Button>
          </form>
        </CardContent>
      </Card>

      <Link to="/settings/privacy" className="flex items-center gap-3 rounded-2xl border bg-card p-4 hover:bg-muted/50">
        <Shield className="size-5 text-primary" />
        <span className="flex-1 font-medium">Privacy controls</span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </Link>

      <p className="text-center text-xs text-muted-foreground">QuickDrop {import.meta.env.VITE_APP_VERSION} · {runtime} · device {device?.device_name ?? 'not registered'}</p>
    </div>
  );
}
