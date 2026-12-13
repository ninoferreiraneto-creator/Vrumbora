'use server';

import type { OtpRequestResponse, WebDeletionVerifyResponse } from '@vrumbora/contracts';
import { cookies } from 'next/headers';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';

/** Short-lived, httpOnly: proves the SMS step was passed. Never readable by page scripts. */
const TICKET_COOKIE = 'vrumbora_deletion';

export interface DeletionState {
  step: 'phone' | 'code' | 'confirm' | 'done';
  phone?: string;
  info?: string;
  error?: string;
  creditsText?: string;
  hasDriverBalance?: boolean;
}

async function problem(e: unknown): Promise<{ code: string; message: string }> {
  const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  return { code, message: await t(`errors.${code}`) };
}

function formatCredits(list: WebDeletionVerifyResponse['credits'], locale: string): string {
  return list
    .map((c) => {
      const digits = new Intl.NumberFormat('en', { style: 'currency', currency: c.currency }).resolvedOptions().maximumFractionDigits ?? 2;
      return new Intl.NumberFormat(locale, { style: 'currency', currency: c.currency }).format(c.amountMinor / 10 ** digits);
    })
    .join(', ');
}

/** One action, three steps: send the SMS code, check it, then delete. Public: no admin session. */
export async function deletionStep(prev: DeletionState, form: FormData): Promise<DeletionState> {
  const step = String(form.get('step') ?? '');
  const jar = await cookies();
  const locale = await getLocale();

  if (step === 'phone') {
    const phone = String(form.get('phone') ?? '').trim();
    try {
      await apiFetch<OtpRequestResponse>('/v1/privacy/deletion/start', { method: 'POST', token: '', body: JSON.stringify({ phone, locale }) });
      return { step: 'code', phone, info: await t('webDeletion.codeSent') };
    } catch (e) {
      return { step: 'phone', phone, error: (await problem(e)).message };
    }
  }

  if (step === 'code') {
    const phone = prev.phone ?? '';
    try {
      const v = await apiFetch<WebDeletionVerifyResponse>('/v1/privacy/deletion/verify', {
        method: 'POST',
        token: '',
        body: JSON.stringify({ phone, code: String(form.get('code') ?? '').replace(/\s/g, '') }),
      });
      jar.set(TICKET_COOKIE, v.ticket, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 600 });
      return {
        step: 'confirm',
        phone,
        creditsText: v.credits.length ? formatCredits(v.credits, locale) : undefined,
        hasDriverBalance: v.hasDriverBalance,
      };
    } catch (e) {
      return { step: 'code', phone, error: (await problem(e)).message };
    }
  }

  if (step === 'confirm') {
    const ticket = jar.get(TICKET_COOKIE)?.value;
    if (!ticket) return { step: 'phone', error: await t('webDeletion.expired') };
    try {
      await apiFetch('/v1/privacy/deletion/confirm', {
        method: 'POST',
        token: '',
        body: JSON.stringify({ ticket, forfeitCredits: form.get('forfeit') === 'on' }),
      });
      jar.delete(TICKET_COOKIE);
      return { step: 'done' };
    } catch (e) {
      const p = await problem(e);
      if (p.code === 'DELETION_TICKET_INVALID') {
        jar.delete(TICKET_COOKIE);
        return { step: 'phone', error: p.message };
      }
      return { ...prev, step: 'confirm', error: p.message };
    }
  }

  return { step: 'phone' };
}
