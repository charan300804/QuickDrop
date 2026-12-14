import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

const { signIn } = vi.hoisted(() => ({ signIn: vi.fn().mockResolvedValue({ error: { code: 'invalid_credentials', message: 'Invalid login credentials' } }) }));
vi.mock('@/lib/supabase', () => ({ BUCKET: 'quickdrop-files', supabase: { auth: { signInWithPassword: signIn } } }));

import { LoginPage } from '@/features/authentication/LoginPage';
import { registerSchema } from '@/features/authentication/schemas';

function renderLogin() {
  const router = createMemoryRouter([{ path: '/login', element: <LoginPage /> }], { initialEntries: ['/login'] });
  render(<RouterProvider router={router} />);
}

describe('LoginPage', () => {
  it('validates input before calling Supabase', async () => {
    renderLogin();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('shows a friendly error for wrong credentials', async () => {
    renderLogin();
    await userEvent.type(screen.getByLabelText('Email'), 'me@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Incorrect email or password.')).toBeInTheDocument();
    expect(signIn).toHaveBeenCalledWith({ email: 'me@example.com', password: 'wrong-password' });
  });
});

describe('registration rules', () => {
  it('requires a strong password and matching confirmation', () => {
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'short', confirm: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'longenough1', confirm: 'different1' }).success).toBe(false);
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'longenough1', confirm: 'longenough1' }).success).toBe(true);
  });
});
