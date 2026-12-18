export type AppLanguage = 'en' | 'hi';

export const DEFAULT_LANGUAGE: AppLanguage = 'en';
export const SUPPORTED_LANGUAGES: readonly AppLanguage[] = ['en', 'hi'] as const;
export const LANGUAGE_STORAGE_KEY = 'rashanhub_lang';

export const I18N_NAMESPACES = [
  'common',
  'customer',
  'admin',
  'wholesaler',
  'businessBuyer',
  'shopkeeper',
  'delivery',
] as const;

export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export function normalizeLanguage(input?: string | null): AppLanguage {
  if (!input) return DEFAULT_LANGUAGE;
  const clean = input.trim().toLowerCase();
  if (clean === 'hi' || clean.startsWith('hi-')) return 'hi';
  return 'en';
}

export function detectInitialLanguage(accountLanguage?: string | null): AppLanguage {
  if (accountLanguage === 'en' || accountLanguage === 'hi') {
    return accountLanguage;
  }
  if (typeof window !== 'undefined') {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'en' || stored === 'hi') {
      return stored;
    }
    const navLang = window.navigator?.language;
    if (navLang && navLang.toLowerCase().startsWith('hi')) {
      return 'hi';
    }
  }
  return DEFAULT_LANGUAGE;
}
