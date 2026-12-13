'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ['ACKNOWLEDGE', 'ESCALATE', 'RESOLVE', 'NOTE'] as const;

export async function incidentAction(incidentId: string, form: FormData) {
  if (!UUID.test(incidentId)) redirect('/dashboard/safety');
  const action = ACTIONS.find((a) => a === form.get('action'));
  if (!action) redirect(`/dashboard/safety/${incidentId}`);
  const note = String(form.get('note') ?? '').trim();
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/safety/incidents/${incidentId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ action, ...(note ? { note } : {}) }),
    });
  } catch (e) {
    const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
    outcome = `error=${encodeURIComponent(code)}`;
  }
  revalidatePath(`/dashboard/safety/${incidentId}`);
  redirect(`/dashboard/safety/${incidentId}?${outcome}`);
}
