import { zodResolver } from '@hookform/resolvers/zod';
import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { supabase } from '@/lib/supabase';
import { AuthLayout } from './AuthLayout';
import { loginSchema, type LoginValues } from './schemas';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [needsVerify, setNeedsVerify] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (/confirm/i.test(error.message)) setNeedsVerify(email);
      setError(error.code === 'invalid_credentials' ? 'Incorrect email or password.' : error.message);
      return;
    }
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from !== '/login' ? from : '/', { replace: true });
  });

  const resend = async () => {
    if (!needsVerify) return;
    const { error } = await supabase.auth.resend({ type: 'signup', email: needsVerify });
    setError(error ? error.message : 'Verification email sent again. Check your inbox.');
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your QuickDrop account"
      footer={<>New here? <Link to="/register" className="font-medium text-primary hover:underline">Create an account</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={formState.errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {needsVerify && <Button variant="link" size="sm" onClick={() => void resend()}>Resend verification email</Button>}
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>Sign in</Button>
        <div className="flex items-center justify-between text-sm">
          <Link to="/forgot-password" className="text-muted-foreground hover:text-foreground">Forgot password?</Link>
          <Link to="/pair/scan" className="inline-flex items-center gap-1 text-primary hover:underline"><QrCode className="size-4" /> Link with QR</Link>
        </div>
      </form>
    </AuthLayout>
  );
}
