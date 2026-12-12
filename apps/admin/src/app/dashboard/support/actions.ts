'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function ticketAction(ticketId: string, form: FormData) {
  if (!UUID.test(ticketId)) redirect('/dashboard/support');
  const intent = form.get('intent');
  const resolve = intent === 'resolve' || intent === 'sendResolve';
  // "Close without reply" ignores anything typed in the box.
  const body = intent === 'resolve' ? '' : String(form.get('body') ?? '').trim();
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/support/tickets/${ticketId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ ...(body ? { body } : {}), resolve }),
    });
  } catch (e) {
    const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
    outcome = `error=${encodeURIComponent(code)}`;
  }
  revalidatePath(`/dashboard/support/${ticketId}`);
  redirect(`/dashboard/support/${ticketId}?${outcome}`);
}
