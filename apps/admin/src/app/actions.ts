'use server';

import { AdminLoginSchema, type AdminLoginResponse } from '@vrumbora/contracts';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminApiError, apiFetch, SESSION_COOKIE, t } from '@/lib/session';

export interface LoginState {
  error?: string;
  email?: string;
}

export async function login(_prev: LoginState | undefined, formData: FormData): Promise<LoginState> {
  const input = {
    email: String(formData.get('email') ?? '').trim(),
    password: String(formData.get('password') ?? ''),
    totp: String(formData.get('totp') ?? '').replace(/\s/g, ''),
  };
  const parsed = AdminLoginSchema.safeParse(input);
  if (!parsed.success) {
    return { error: await t('errors.ADMIN_INVALID_CREDENTIALS'), email: input.email };
  }

  try {
    const res = await apiFetch<AdminLoginResponse>('/v1/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify(parsed.data),
      token: '',
    });
    (await cookies()).set(SESSION_COOKIE, res.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: res.expiresIn,
    });
  } catch (e) {
    const code = e instanceof AdminApiError ? e.problem?.code : undefined;
    return { error: await t(`errors.${code ?? 'INTERNAL_ERROR'}`), email: input.email };
  }
  redirect('/dashboard');
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect('/login');
}
