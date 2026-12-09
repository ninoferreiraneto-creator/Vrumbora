import { en } from './locales/en.js';
import { pt } from './locales/pt.js';

export type Catalog = typeof en;

/**
 * Translation catalogs keyed by BCP-47 language. Regional variants (pt-AO, pt-BR)
 * can override individual keys; missing keys fall back along the locale chain.
 */
export const catalogs: Record<string, DeepPartial<Catalog>> = {
  en,
  pt,
};

export const DEFAULT_LOCALE = 'en';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** "pt-AO" → ["pt-AO", "pt", "en"] */
export function localeChain(locale: string | null | undefined): string[] {
  const chain: string[] = [];
  if (locale) {
    const normalized = locale.replace('_', '-');
    chain.push(normalized);
    const lang = normalized.split('-')[0];
    if (lang && lang !== normalized) chain.push(lang);
  }
  if (!chain.includes(DEFAULT_LOCALE)) chain.push(DEFAULT_LOCALE);
  return chain;
}

function lookup(catalog: unknown, key: string): string | undefined {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (node && typeof node === 'object' && part in node) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === 'string' ? node : undefined;
}

/** Server-side / framework-free translation with `{param}` interpolation. */
export function translate(
  locale: string | null | undefined,
  key: string,
  params: Record<string, string | number> = {},
): string {
  for (const l of localeChain(locale)) {
    const value = lookup(catalogs[l], key);
    if (value !== undefined) {
      return value.replace(/\{(\w+)\}/g, (_, p: string) =>
        p in params ? String(params[p]) : `{${p}}`,
      );
    }
  }
  return key;
}

export { en, pt };
