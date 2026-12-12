'use server';

import { randomUUID } from 'node:crypto';
import type { AdminCountryWalletSettings } from '@vrumbora/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseAmount } from '@/lib/format';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const problemCode = (e: unknown) => (e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR');
const str = (form: FormData, k: string) => String(form.get(k) ?? '').trim();

/** Cash a driver paid the company, or money paid out to them. The form carries a one-time key. */
export async function driverMoney(form: FormData) {
  const back = str(form, 'back') || '/dashboard/finance/drivers';
  const driverId = str(form, 'driverProfileId');
  const type = str(form, 'type');
  const unit = Number(str(form, 'minorUnit'));
  const amountMinor = parseAmount(str(form, 'amount'), unit);
  const idempotencyKey = str(form, 'key');
  if (!UUID.test(driverId) || (type !== 'PAYMENT' && type !== 'PAYOUT') || amountMinor === null || !idempotencyKey) {
    redirect(`${back}${back.includes('?') ? '&' : '?'}error=VALIDATION_FAILED`);
  }
  let outcome = 'ok=1';
  try {
    const r = await apiFetch<{ replayed: boolean }>(`/v1/admin/finance/drivers/${driverId}/money`, {
      method: 'POST',
      body: JSON.stringify({ type, amountMinor, currency: str(form, 'currency'), reference: str(form, 'reference'), idempotencyKey }),
    });
    if (r.replayed) outcome = 'replayed=1';
  } catch (e) {
    outcome = `error=${encodeURIComponent(problemCode(e))}`;
  }
  revalidatePath('/dashboard/finance');
  redirect(`${back}${back.includes('?') ? '&' : '?'}${outcome}`);
}

export async function resolveChange(form: FormData) {
  const id = str(form, 'id');
  const decision = str(form, 'decision');
  if (!UUID.test(id) || (decision !== 'CONFIRM' && decision !== 'REJECT')) redirect('/dashboard/finance/changes');
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/finance/changes/${id}/resolve`, { method: 'POST', body: JSON.stringify({ decision, note: str(form, 'note') }) });
  } catch (e) {
    outcome = `error=${encodeURIComponent(problemCode(e))}`;
  }
  revalidatePath('/dashboard/finance/changes');
  redirect(`/dashboard/finance/changes?${outcome}`);
}

export async function updateCountry(form: FormData) {
  const id = str(form, 'countryId');
  const unit = Number(str(form, 'minorUnit'));
  if (!UUID.test(id)) redirect('/dashboard/finance/settings');
  const max = str(form, 'maxChange');
  const limit = str(form, 'debtLimit');
  const body: Omit<AdminCountryWalletSettings, 'countryId' | 'iso2' | 'name' | 'currency' | 'currencyMinorUnit' | 'platformCommissionBps'> = {
    creditsEnabled: form.get('creditsEnabled') === 'on',
    maxChangeCreditMinor: max ? parseAmount(max, unit) : null,
    driverDebtLimitMinor: limit === '' ? null : limit === '0' ? 0 : parseAmount(limit, unit),
  };
  if ((max && body.maxChangeCreditMinor === null) || (limit !== '' && body.driverDebtLimitMinor === null)) redirect('/dashboard/finance/settings?error=VALIDATION_FAILED');
  let outcome = 'ok=1';
  try {
    await apiFetch(`/v1/admin/finance/countries/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  } catch (e) {
    outcome = `error=${encodeURIComponent(problemCode(e))}`;
  }
  revalidatePath('/dashboard/finance/settings');
  redirect(`/dashboard/finance/settings?${outcome}`);
}

export async function adjust(form: FormData) {
  const unit = Number(str(form, 'minorUnit'));
  const amountMinor = parseAmount(str(form, 'amount'), unit, true);
  const target = str(form, 'target');
  const targetId = str(form, 'targetId');
  if (amountMinor === null || (target !== 'DRIVER' && target !== 'PASSENGER') || !UUID.test(targetId)) redirect('/dashboard/finance/settings?error=VALIDATION_FAILED');
  let outcome = 'ok=1';
  try {
    const r = await apiFetch<{ replayed: boolean }>('/v1/admin/finance/adjustments', {
      method: 'POST',
      body: JSON.stringify({ target, targetId, currency: str(form, 'currency'), amountMinor, reason: str(form, 'reason'), idempotencyKey: str(form, 'key') || randomUUID() }),
    });
    if (r.replayed) outcome = 'replayed=1';
  } catch (e) {
    outcome = `error=${encodeURIComponent(problemCode(e))}`;
  }
  revalidatePath('/dashboard/finance');
  redirect(`/dashboard/finance/settings?${outcome}`);
}
