'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs one review action against the API and returns to the driver page with a result
 * flag. Ids are re-validated here because server actions are public HTTP endpoints;
 * the API checks permissions and scope again regardless.
 */
async function run(profileId: string, path: string, body: object): Promise<never> {
  if (!UUID.test(profileId)) redirect('/dashboard/drivers');
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/drivers/${profileId}/${path}`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) {
    const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
    outcome = `error=${encodeURIComponent(code)}`;
  }
  revalidatePath(`/dashboard/drivers/${profileId}`);
  redirect(`/dashboard/drivers/${profileId}?${outcome}`);
}

const reasonOf = (form: FormData) => {
  const r = String(form.get('reason') ?? '').trim();
  return r ? { reason: r } : {};
};
const decisionOf = (form: FormData) => (form.get('decision') === 'REJECT' ? 'REJECT' : 'APPROVE');

export async function reviewDocument(profileId: string, documentId: string, form: FormData) {
  if (!UUID.test(documentId)) redirect('/dashboard/drivers');
  await run(profileId, `documents/${documentId}/review`, { decision: decisionOf(form), ...reasonOf(form) });
}

export async function reviewVehicle(profileId: string, vehicleId: string, form: FormData) {
  if (!UUID.test(vehicleId)) redirect('/dashboard/drivers');
  await run(profileId, `vehicles/${vehicleId}/review`, { decision: decisionOf(form), ...reasonOf(form) });
}

export async function decide(profileId: string, form: FormData) {
  const raw = String(form.get('decision'));
  const decision = ['APPROVE', 'REQUEST_CHANGES', 'REJECT'].includes(raw) ? raw : 'APPROVE';
  await run(profileId, 'decision', { decision, ...reasonOf(form) });
}

export async function suspend(profileId: string, form: FormData) {
  await run(profileId, 'suspend', reasonOf(form));
}

export async function reinstate(profileId: string) {
  await run(profileId, 'reinstate', {});
}
