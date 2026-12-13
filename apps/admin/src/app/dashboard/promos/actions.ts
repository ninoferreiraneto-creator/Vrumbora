'use server';

import type { CountryDto } from '@vrumbora/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseAmount } from '@/lib/format';
import { AdminApiError, apiFetch } from '@/lib/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (code: string): never =>
  redirect(`/dashboard/promos?error=${encodeURIComponent(code)}`);
const codeOf = (e: unknown) =>
  e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';

/** A date (yyyy-mm-dd) from the form → the start of that UTC day, or the end of it. */
function dayIso(v: FormDataEntryValue | null, endOfDay: boolean): string {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail('VALIDATION_FAILED');
  return `${s}T${endOfDay ? '23:59:59' : '00:00:00'}Z`;
}

export async function createPromo(form: FormData) {
  const countryId = String(form.get('countryId') ?? '');
  if (!UUID.test(countryId)) fail('VALIDATION_FAILED');
  const countries = await apiFetch<CountryDto[]>('/v1/admin/countries');
  const country = countries.find((c) => c.id === countryId) ?? fail('NOT_FOUND');
  const mu = country.currencyMinorUnit;
  const kind = form.get('kind') === 'FIXED' ? 'FIXED' : 'PERCENT';
  // Percent is typed as "10" or "12.5" and stored as basis points (1 % = 100).
  const value =
    parseAmount(String(form.get('value') ?? ''), kind === 'PERCENT' ? 2 : mu) ??
    fail('VALIDATION_FAILED');
  const optAmount = (name: string) => {
    const raw = String(form.get(name) ?? '').trim();
    return raw ? (parseAmount(raw, mu) ?? fail('VALIDATION_FAILED')) : null;
  };
  const optInt = (name: string) => {
    const raw = String(form.get(name) ?? '').trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : fail('VALIDATION_FAILED');
  };
  const description = String(form.get('description') ?? '').trim();
  // Built before the try: a validation redirect must not be swallowed by the catch.
  const payload = JSON.stringify({
    countryId,
    code: String(form.get('code') ?? ''),
    ...(description ? { description } : {}),
    kind,
    value,
    maxDiscountMinor: optAmount('maxDiscount'),
    minFareMinor: optAmount('minFare'),
    startsAt: dayIso(form.get('starts'), false),
    endsAt: dayIso(form.get('ends'), true),
    maxRedemptions: optInt('maxRedemptions'),
    perUserLimit: optInt('perUserLimit') ?? 1,
    firstRideOnly: form.get('firstRideOnly') === 'on',
  });
  try {
    await apiFetch('/v1/admin/promos', { method: 'POST', body: payload });
  } catch (e) {
    fail(codeOf(e));
  }
  revalidatePath('/dashboard/promos');
  redirect('/dashboard/promos?ok=1');
}

export async function setPromoActive(promoId: string, active: boolean) {
  if (!UUID.test(promoId)) fail('VALIDATION_FAILED');
  try {
    await apiFetch(`/v1/admin/promos/${promoId}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    });
  } catch (e) {
    fail(codeOf(e));
  }
  revalidatePath('/dashboard/promos');
  redirect('/dashboard/promos?ok=1');
}
