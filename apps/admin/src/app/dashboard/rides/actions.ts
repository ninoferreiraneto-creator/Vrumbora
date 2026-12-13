'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function cancelRide(rideId: string, form: FormData) {
  if (!UUID.test(rideId)) redirect('/dashboard/rides');
  const reason = String(form.get('reason') ?? '').trim();
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/rides/${rideId}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
  } catch (e) {
    const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
    outcome = `error=${encodeURIComponent(code)}`;
  }
  revalidatePath(`/dashboard/rides/${rideId}`);
  redirect(`/dashboard/rides/${rideId}?${outcome}`);
}
