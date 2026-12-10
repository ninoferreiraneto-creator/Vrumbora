'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseRuleForm } from '@/lib/pricing-form';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Calls the API and comes back to the city's price lists with a result flag. */
async function run(cityId: string, call: () => Promise<unknown>): Promise<never> {
  if (!UUID.test(cityId)) redirect('/dashboard/pricing');
  let outcome = 'ok=1';
  try {
    await call();
  } catch (e) {
    const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
    outcome = `error=${encodeURIComponent(code)}`;
  }
  revalidatePath('/dashboard/pricing');
  redirect(`/dashboard/pricing?cityId=${cityId}&${outcome}`);
}

const minorUnitOf = (form: FormData) => {
  const n = Number(form.get('minorUnit'));
  return Number.isInteger(n) && n >= 0 && n <= 4 ? n : 2;
};

export async function createDraft(cityId: string, vehicleCategoryId: string, form: FormData) {
  const rule = parseRuleForm(form, minorUnitOf(form));
  if (!rule || !UUID.test(vehicleCategoryId)) redirect(`/dashboard/pricing?cityId=${cityId}&error=VALIDATION_FAILED`);
  await run(cityId, () => apiFetch('/v1/admin/pricing-rules', { method: 'POST', body: JSON.stringify({ cityId, vehicleCategoryId, rule }) }));
}

export async function updateDraft(cityId: string, ruleId: string, form: FormData) {
  const rule = parseRuleForm(form, minorUnitOf(form));
  if (!rule || !UUID.test(ruleId)) redirect(`/dashboard/pricing?cityId=${cityId}&error=VALIDATION_FAILED`);
  await run(cityId, () => apiFetch(`/v1/admin/pricing-rules/${ruleId}`, { method: 'PATCH', body: JSON.stringify({ rule }) }));
}

export async function activateRule(cityId: string, ruleId: string) {
  if (!UUID.test(ruleId)) redirect('/dashboard/pricing');
  await run(cityId, () => apiFetch(`/v1/admin/pricing-rules/${ruleId}/activate`, { method: 'POST', body: '{}' }));
}

export async function deleteDraft(cityId: string, ruleId: string) {
  if (!UUID.test(ruleId)) redirect('/dashboard/pricing');
  await run(cityId, () => apiFetch(`/v1/admin/pricing-rules/${ruleId}`, { method: 'DELETE' }));
}
