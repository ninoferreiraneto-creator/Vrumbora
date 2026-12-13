'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { errorMessage } from '@/lib/action-error';
import { apiFetch, SESSION_COOKIE, t } from '@/lib/session';

export interface PasswordState {
  error?: string;
}

export async function changePassword(_prev: PasswordState | undefined, form: FormData): Promise<PasswordState> {
  const currentPassword = String(form.get('current') ?? '');
  const newPassword = String(form.get('next') ?? '');
  if (newPassword !== String(form.get('repeat') ?? '')) return { error: await t('admin.account.mismatch') };
  if (newPassword.length < 12) return { error: await t('errors.VALIDATION_FAILED') };
  try {
    await apiFetch('/v1/admin/me/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
  } catch (e) {
    return { error: await errorMessage(e) };
  }
  // Every session, this one included, ended on the API side: sign in again.
  (await cookies()).delete(SESSION_COOKIE);
  redirect('/login?changed=1');
}
