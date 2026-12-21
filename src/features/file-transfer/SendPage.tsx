import { zodResolver } from '@hookform/resolvers/zod';
import { ClipboardPaste, Send } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { adapters } from '@/adapters';
import { UploadQueue } from '@/components/UploadQueue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, PageHeader, Select, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useTemplates } from '@/hooks/queries';
import { detectTextType } from '@/lib/contentDetect';
import { errorMessage } from '@/lib/utils';
import { enqueueText } from '@/services/outbox';
import { DropZone } from './DropZone';

const schema = z.object({
  text: z.string().trim().min(1, 'Write something to send').max(200_000, 'Too long'),
  type: z.enum(['auto', 'text', 'url', 'code']),
  category: z.string().trim().max(40).optional(),
});
type Values = z.infer<typeof schema>;

export function SendPage() {
  const { data: templates } = useTemplates();
  const { register, handleSubmit, formState, reset, setValue, watch } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { text: '', type: 'auto', category: '' },
  });
  const text = watch('text');
  const detected = text ? detectTextType(text) : null;

  const onSubmit = handleSubmit(async (v) => {
    try {
      await enqueueText(v.text, { type: v.type === 'auto' ? undefined : v.type, category: v.category || null, source: 'composer' });
      toast.success('Sent to your devices');
      reset({ text: '', type: v.type, category: v.category });
    } catch (err) {
      toast.error('Could not send', errorMessage(err));
    }
  });

  const pasteClipboard = async () => {
    try {
      const value = await adapters.clipboard.readText();
      if (!value) return toast.info('Clipboard is empty or not accessible');
      setValue('text', value, { shouldValidate: true });
    } catch (err) {
      toast.error('Clipboard not accessible', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Send content" description="Text, links, code and files appear on all your devices in real time." />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Message</CardTitle>
            <CardDescription>Long messages, URLs and code snippets are all welcome.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              <Field label="Content" htmlFor="text" error={formState.errors.text?.message} hint={detected ? `Detected: ${detected}` : undefined}>
                <Textarea id="text" rows={8} placeholder="Type or paste anything…" className="font-[inherit]" {...register('text')}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void onSubmit(); }} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Type" htmlFor="type">
                  <Select id="type" {...register('type')}>
                    <option value="auto">Auto-detect</option>
                    <option value="text">Note</option>
                    <option value="url">Link</option>
                    <option value="code">Code</option>
                  </Select>
                </Field>
                <Field label="Category" htmlFor="category" error={formState.errors.category?.message}>
                  <Input id="category" placeholder="Optional" {...register('category')} />
                </Field>
              </div>
              {!!templates?.length && (
                <Field label="Insert template" htmlFor="tpl">
                  <Select id="tpl" defaultValue="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) setValue('text', (text ? text + '\n' : '') + t.body); e.currentTarget.value = ''; }}>
                    <option value="" disabled>Choose…</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </Select>
                </Field>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="lg" className="flex-1" loading={formState.isSubmitting}><Send /> Send</Button>
                <Button type="button" variant="outline" size="lg" onClick={() => void pasteClipboard()}><ClipboardPaste /> Paste</Button>
              </div>
            </form>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Files</CardTitle></CardHeader>
            <CardContent><DropZone /></CardContent>
          </Card>
          <UploadQueue />
        </div>
      </div>
    </div>
  );
}
