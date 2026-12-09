import { describe, expect, it } from 'vitest';
import { catalogs, en, localeChain, translate } from './index.js';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('i18n', () => {
  it('builds locale fallback chains', () => {
    expect(localeChain('pt-AO')).toEqual(['pt-AO', 'pt', 'en']);
    expect(localeChain(undefined)).toEqual(['en']);
  });

  it('translates with fallback and interpolation', () => {
    expect(translate('pt-AO', 'auth.otpTitle')).toBe('Introduza o código');
    expect(translate('fr', 'auth.otpTitle')).toBe('Enter the code');
    expect(translate('en', 'errors.OTP_COOLDOWN', { seconds: 30 })).toContain('30s');
    expect(translate('en', 'missing.key')).toBe('missing.key');
  });

  it('every catalog has every English key', () => {
    const reference = keys(en).sort();
    for (const [locale, catalog] of Object.entries(catalogs)) {
      expect(keys(catalog).sort(), `catalog ${locale}`).toEqual(reference);
    }
  });
});
