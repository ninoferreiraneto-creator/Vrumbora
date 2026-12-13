import type { AdminMeResponse, ProblemDetails } from '@vrumbora/contracts';
import { translate } from '@vrumbora/i18n';
import { cookies, headers } from 'next/headers';

/**
 * The admin API token lives only in an httpOnly, SameSite=strict cookie. Browser
 * JavaScript never sees it; all API calls happen on the Next.js server.
 */
export const SESSION_COOKIE = 'vrumbora_admin';

export const API_URL = process.env.API_URL ?? 'http://localhost:3000';

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem?: ProblemDetails,
  ) {
    super(problem?.detail ?? `API error ${status}`);
  }
}

/** First valid locale of Accept-Language (ignores `;q=` weights, `*` and garbage). */
export function parseAcceptLanguage(header: string | null | undefined): string {
  for (const part of (header ?? '').split(',')) {
    const tag = part.split(';')[0]?.trim();
    if (!tag || tag === '*') continue;
    try {
      const [canonical] = Intl.getCanonicalLocales(tag);
      if (canonical) return canonical;
    } catch {
      // not a valid BCP 47 tag: try the next one
    }
  }
  return 'en';
}

export async function getLocale(): Promise<string> {
  return parseAcceptLanguage((await headers()).get('accept-language'));
}

export async function t(key: string, params?: Record<string, string | number>): Promise<string> {
  return translate(await getLocale(), key, params);
}

/** Server-side fetch to the API with the admin token and the client's IP/locale forwarded. */
export async function apiFetch<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const h = await headers();
  const token = init.token ?? (await cookies()).get(SESSION_COOKIE)?.value;
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': h.get('accept-language') ?? 'en',
      ...(h.get('x-forwarded-for') ? { 'X-Forwarded-For': h.get('x-forwarded-for')! } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (!res.ok) {
    throw new AdminApiError(res.status, (await res.json().catch(() => undefined)) as ProblemDetails);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Returns the signed-in admin, or null if the cookie is missing, expired or revoked. */
export async function getAdmin(): Promise<AdminMeResponse | null> {
  if (!(await cookies()).get(SESSION_COOKIE)) return null;
  try {
    return await apiFetch<AdminMeResponse>('/v1/admin/me');
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 401) return null;
    throw e;
  }
}
