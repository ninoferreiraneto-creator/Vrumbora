'use server';

import type { ReviewAccessCreated } from '@vrumbora/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UUID, errorMessage } from '@/lib/action-error';
import { AdminApiError, apiFetch } from '@/lib/session';

export interface ReviewState {
  error?: string;
  created?: { phone: string; label: string; code: string };
}

export async function createReviewAccess(_prev: ReviewState | undefined, form: FormData): Promise<ReviewState> {
  const days = Number(String(form.get('days') ?? '30'));
  try {
    const r = await apiFetch<ReviewAccessCreated>('/v1/admin/review-access', {
      method: 'POST',
      body: JSON.stringify({
        phone: String(form.get('phone') ?? '').trim(),
        label: String(form.get('label') ?? '').trim(),
        days: Number.isInteger(days) ? days : 30,
      }),
    });
    revalidatePath('/dashboard/review');
    return { created: { phone: r.access.phoneE164, label: r.access.label, code: r.code } };
  } catch (e) {
    return { error: await errorMessage(e) };
  }
}

export async function disableReviewAccess(id: string) {
  if (!UUID.test(id)) redirect('/dashboard/review?error=VALIDATION_FAILED');
  let code: string | null = null;
  try {
    await apiFetch(`/v1/admin/review-access/${id}/disable`, { method: 'POST' });
  } catch (e) {
    code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  }
  revalidatePath('/dashboard/review');
  redirect(code ? `/dashboard/review?error=${encodeURIComponent(code)}` : '/dashboard/review');
}
