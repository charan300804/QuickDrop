import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { useSessionStore } from '@/services/session';
import { AuthLayout } from './AuthLayout';
import { resetSchema, type ResetValues } from './schemas';

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const session = useSessionStore((s) => s.session);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<ResetValues>({ resolver: zodResolver(resetSchema) });
  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return setError(error.message);
    toast.success('Password updated');
    navigate('/', { replace: true });
  });
  if (!session) {
    return (
      <AuthLayout title="Link expired" footer={<Link to="/forgot-password" className="font-medium text-primary hover:underline">Request a new link</Link>}>
        <p className="text-sm">This password reset link is invalid or has expired.</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Choose a new password">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label="New password" htmlFor="password" error={formState.errors.password?.message}>
          <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={formState.errors.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} />
        </Field>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>Update password</Button>
      </form>
    </AuthLayout>
  );
}
