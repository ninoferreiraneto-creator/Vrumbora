'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UUID } from '@/lib/action-error';
import { parseAmount } from '@/lib/format';
import { AdminApiError, apiFetch } from '@/lib/session';

const back = (code?: string): never => redirect(code ? `/dashboard/geography?error=${encodeURIComponent(code)}` : '/dashboard/geography?ok=1');

/** "15" or "12,5" (%) → basis points; "" → null; "0" → 0. Undefined when not a valid percentage. */
function percentToBps(raw: FormDataEntryValue | null): number | null | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^0+([.,]0*)?$/.test(s)) return 0;
  const bps = parseAmount(s, 2);
  return bps === null || bps > 5000 ? undefined : bps;
}

async function send(path: string, body: object) {
  let code: string | undefined;
  try {
    await apiFetch(path, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (e) {
    code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  }
  revalidatePath('/dashboard/geography');
  back(code);
}

const STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED'];

export async function updateCountry(countryId: string, form: FormData) {
  if (!UUID.test(countryId)) back('VALIDATION_FAILED');
  const commission = percentToBps(form.get('commission'));
  const vat = percentToBps(form.get('vat'));
  const status = String(form.get('status') ?? '');
  if (commission === undefined || commission === null || vat === undefined || !STATUSES.includes(status)) back('VALIDATION_FAILED');
  await send(`/v1/admin/settings/countries/${countryId}`, { status, platformCommissionBps: commission, vatBps: vat || null });
}

export async function updateCity(cityId: string, form: FormData) {
  if (!UUID.test(cityId)) back('VALIDATION_FAILED');
  const status = String(form.get('status') ?? '');
  if (!STATUSES.includes(status)) back('VALIDATION_FAILED');
  await send(`/v1/admin/settings/cities/${cityId}`, { status, timezone: String(form.get('timezone') ?? '').trim() });
}

export async function updateCityCategory(cityId: string, categoryId: string, form: FormData) {
  if (!UUID.test(cityId) || !UUID.test(categoryId)) back('VALIDATION_FAILED');
  const ageRaw = String(form.get('maxAge') ?? '').trim();
  const age = ageRaw === '' ? null : Number(ageRaw);
  const order = Number(String(form.get('order') ?? '0'));
  if ((age !== null && (!Number.isInteger(age) || age < 0 || age > 50)) || !Number.isInteger(order) || order < 0 || order > 100) back('VALIDATION_FAILED');
  await send(`/v1/admin/settings/cities/${cityId}/categories/${categoryId}`, { enabled: form.get('enabled') === 'on', maxVehicleAgeYears: age, sortOrder: order });
}

export async function updateDocumentType(docId: string, form: FormData) {
  if (!UUID.test(docId)) back('VALIDATION_FAILED');
  await send(`/v1/admin/settings/document-types/${docId}`, {
    required: form.get('required') === 'on',
    requiresExpiry: form.get('requiresExpiry') === 'on',
    active: form.get('active') === 'on',
  });
}
