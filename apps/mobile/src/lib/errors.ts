import type { TFunction } from 'i18next';
import { ApiError } from './api';

/** Maps a stable API error code to a localized message from the shared catalog. */
export function errorMessage(t: TFunction, e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'NETWORK_ERROR') return t('errors.INTERNAL_ERROR');
    const params = (e.problem?.params ?? {}) as Record<string, unknown>;
    return t(`errors.${e.code}`, params);
  }
  return t('errors.INTERNAL_ERROR');
}
