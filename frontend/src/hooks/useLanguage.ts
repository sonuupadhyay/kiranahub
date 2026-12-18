import { useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AppLanguage, LANGUAGE_STORAGE_KEY } from '../i18n/config';
import { useAppStore } from '../store/useAppStore';
import { syncLanguagePreference } from '../services/api';

export function useLanguage() {
  const { i18n, t } = useTranslation();
  const storeLang = useAppStore((s) => s.language);
  const userLang = useAppStore((s) => s.user?.preferredLanguage);
  const accessToken = useAppStore((s) => s.accessToken);
  const setStoreLanguage = useAppStore((s) => s.setLanguage);

  const currentLang: AppLanguage = i18n.language === 'hi' ? 'hi' : 'en';

  // Keep i18next synchronized whenever user account loads preferredLanguage or store updates
  useEffect(() => {
    const target: AppLanguage =
      userLang === 'hi' || userLang === 'en' ? userLang : storeLang === 'hi' ? 'hi' : 'en';
    if (i18n.language !== target) {
      void i18n.changeLanguage(target);
    }
  }, [i18n, storeLang, userLang]);

  const changeLanguage = useCallback(
    async (next: AppLanguage) => {
      if (next === currentLang) return;
      setStoreLanguage(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
        } catch {
          // ignore
        }
      }
      await i18n.changeLanguage(next);
      if (accessToken) {
        await syncLanguagePreference(next);
      }
    },
    [accessToken, currentLang, i18n, setStoreLanguage]
  );

  const toggleLanguage = useCallback(() => {
    void changeLanguage(currentLang === 'en' ? 'hi' : 'en');
  }, [changeLanguage, currentLang]);

  return {
    language: currentLang,
    isHindi: currentLang === 'hi',
    changeLanguage,
    toggleLanguage,
    t,
  };
}
