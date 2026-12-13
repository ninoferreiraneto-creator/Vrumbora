'use server';

import type { AdminStaffCredentials } from '@vrumbora/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { UUID, errorMessage } from '@/lib/action-error';
import { AdminApiError, apiFetch } from '@/lib/session';

export interface CredentialsState {
  error?: string;
  /** Present once, right after creating an account or resetting it. */
  creds?: { name: string; email: string; password: string; otpauthUri: string; qrDataUrl: string };
}

const ids = (form: FormData, name: string) => form.getAll(name).map(String).filter((v) => UUID.test(v));

async function toState(c: AdminStaffCredentials): Promise<CredentialsState> {
  return {
    creds: {
      name: c.staff.displayName,
      email: c.staff.email,
      password: c.temporaryPassword,
      otpauthUri: c.otpauthUri,
      qrDataUrl: await QRCode.toDataURL(c.otpauthUri, { margin: 1, width: 200 }),
    },
  };
}

export async function createStaff(_prev: CredentialsState | undefined, form: FormData): Promise<CredentialsState> {
  try {
    const c = await apiFetch<AdminStaffCredentials>('/v1/admin/staff', {
      method: 'POST',
      body: JSON.stringify({
        email: String(form.get('email') ?? '').trim(),
        displayName: String(form.get('displayName') ?? '').trim(),
        role: String(form.get('role') ?? ''),
        scopeCountryIds: ids(form, 'countries'),
        scopeCityIds: ids(form, 'cities'),
      }),
    });
    revalidatePath('/dashboard/staff');
    return toState(c);
  } catch (e) {
    return { error: await errorMessage(e) };
  }
}

export async function resetStaff(staffId: string): Promise<CredentialsState> {
  if (!UUID.test(staffId)) return { error: await errorMessage(undefined) };
  try {
    const c = await apiFetch<AdminStaffCredentials>(`/v1/admin/staff/${staffId}/reset-credentials`, { method: 'POST' });
    return toState(c);
  } catch (e) {
    return { error: await errorMessage(e) };
  }
}

export async function updateStaff(staffId: string, form: FormData) {
  if (!UUID.test(staffId)) redirect('/dashboard/staff?error=VALIDATION_FAILED');
  const body: Record<string, unknown> = { displayName: String(form.get('displayName') ?? '').trim() };
  // Fields of your own row are not in the form (the API refuses self-changes anyway).
  if (form.has('role')) {
    body.role = String(form.get('role'));
    body.scopeCountryIds = ids(form, 'countries');
    body.scopeCityIds = ids(form, 'cities');
  }
  let code: string | null = null;
  try {
    await apiFetch(`/v1/admin/staff/${staffId}`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (e) {
    code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  }
  revalidatePath('/dashboard/staff');
  redirect(code ? `/dashboard/staff?error=${encodeURIComponent(code)}` : '/dashboard/staff?ok=1');
}

export async function setStaffStatus(staffId: string, status: 'ACTIVE' | 'DISABLED') {
  if (!UUID.test(staffId)) redirect('/dashboard/staff?error=VALIDATION_FAILED');
  let code: string | null = null;
  try {
    await apiFetch(`/v1/admin/staff/${staffId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  } catch (e) {
    code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  }
  revalidatePath('/dashboard/staff');
  redirect(code ? `/dashboard/staff?error=${encodeURIComponent(code)}` : '/dashboard/staff?ok=1');
}
