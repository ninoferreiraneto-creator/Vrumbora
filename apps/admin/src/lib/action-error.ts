import { AdminApiError, t } from '@/lib/session';

/** API error → translated message for forms that show errors in place (useActionState). */
export async function errorMessage(e: unknown): Promise<string> {
  const code = e instanceof AdminApiError ? (e.problem?.code ?? 'INTERNAL_ERROR') : 'INTERNAL_ERROR';
  return t(`errors.${code}`);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
