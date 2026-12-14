import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { supabase } from '@/lib/supabase';
import { AuthLayout } from './AuthLayout';
import { authRedirectBase } from './authRedirect';
import { forgotSchema, type ForgotValues } from './schemas';

export function ForgotPasswordPage() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema) });
  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${authRedirectBase()}?type=recovery` });
    if (error) return setError(error.message);
    setDone(true);
  });
  return (
    <AuthLayout title="Reset password" subtitle="We'll email you a secure reset link" footer={<Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>}>
      {done ? (
        <p className="text-sm">If an account exists for that email, a reset link is on its way. Open it on this device or in your browser.</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="email" {...register('email')} />
          </Field>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>Send reset link</Button>
        </form>
      )}
    </AuthLayout>
  );
}
