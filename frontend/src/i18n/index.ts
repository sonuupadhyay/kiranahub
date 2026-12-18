import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  AppLanguage,
  DEFAULT_LANGUAGE,
  I18N_NAMESPACES,
  LANGUAGE_STORAGE_KEY,
  detectInitialLanguage,
} from './config';

import enCommon from './locales/en/common.json';
import hiCommon from './locales/hi/common.json';
import enCustomer from './locales/en/customer.json';
import hiCustomer from './locales/hi/customer.json';
import enAdmin from './locales/en/admin.json';
import hiAdmin from './locales/hi/admin.json';
import enWholesaler from './locales/en/wholesaler.json';
import hiWholesaler from './locales/hi/wholesaler.json';
import enBusinessBuyer from './locales/en/businessBuyer.json';
import hiBusinessBuyer from './locales/hi/businessBuyer.json';
import enShopkeeper from './locales/en/shopkeeper.json';
import hiShopkeeper from './locales/hi/shopkeeper.json';
import enDelivery from './locales/en/delivery.json';
import hiDelivery from './locales/hi/delivery.json';

export const resources = {
  en: {
    common: enCommon,
    customer: enCustomer,
    admin: enAdmin,
    wholesaler: enWholesaler,
    businessBuyer: enBusinessBuyer,
    shopkeeper: enShopkeeper,
    delivery: enDelivery,
  },
  hi: {
    common: hiCommon,
    customer: hiCustomer,
    admin: hiAdmin,
    wholesaler: hiWholesaler,
    businessBuyer: hiBusinessBuyer,
    shopkeeper: hiShopkeeper,
    delivery: hiDelivery,
  },
} as const;

function applyDocumentLanguage(lang: AppLanguage) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.documentElement.setAttribute('data-lang', lang);
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // ignore storage quota restrictions
    }
  }
}

const initialLanguage = detectInitialLanguage();

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLanguage,
  fallbackLng: DEFAULT_LANGUAGE,
  ns: [...I18N_NAMESPACES],
  defaultNS: 'common',
  interpolation: {
    escapeValue: false,
  },
  returnNull: false,
  returnEmptyString: false,
  missingKeyHandler: (lngs, ns, key) => {
    if (import.meta.env.DEV) {
      console.warn(`[i18n] Missing translation key "${ns}:${key}" for [${lngs.join(', ')}]`);
    }
  },
});

applyDocumentLanguage(initialLanguage);

i18n.on('languageChanged', (nextLng) => {
  applyDocumentLanguage(nextLng === 'hi' ? 'hi' : 'en');
});

export default i18n;
