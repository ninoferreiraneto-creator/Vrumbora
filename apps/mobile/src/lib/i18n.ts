import { catalogs, DEFAULT_LOCALE } from '@vrumbora/i18n';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

/** Device locale, e.g. "pt-AO". Falls back along pt-AO → pt → en. */
export const deviceLocale = getLocales()[0]?.languageTag ?? DEFAULT_LOCALE;

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(
    Object.entries(catalogs).map(([lng, catalog]) => [lng, { translation: catalog }]),
  ),
  lng: deviceLocale,
  fallbackLng: { default: [DEFAULT_LOCALE] },
  load: 'all',
  // Shared catalogs use {param} placeholders (same syntax the API uses).
  interpolation: { escapeValue: false, prefix: '{', suffix: '}' },
  returnNull: false,
});

export default i18n;
