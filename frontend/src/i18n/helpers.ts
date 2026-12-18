import { TFunction } from 'i18next';
import { AppLanguage } from './config';

const CATALOG_HI_MAP: Record<string, string> = {
  'Atta & Flour': 'आटा और मैदा',
  'Atta, Flour & Sooji': 'आटा, मैदा और सूजी',
  'Rice': 'चावल',
  'Rice & Grains': 'चावल और अनाज',
  'Pulses & Dal': 'दालें और दलहन',
  'Edible Oil': 'खाद्य तेल',
  'Edible Oils & Ghee': 'खाद्य तेल और घी',
  'Ghee': 'देसी घी',
  'Sugar & Salt': 'चीनी और नमक',
  'Spices & Masala': 'मसाले',
  'Dairy Products': 'डेयरी उत्पाद',
  'Dairy & Breakfast': 'डेयरी और नाश्ता',
  'Snacks & Biscuits': 'स्नैक्स और बिस्कुट',
  'Beverages': 'पेय पदार्थ',
  'Dry Fruits': 'सूखे मेवे',
  'Vegetables': 'सब्ज़ियाँ',
  'Fresh Vegetables': 'ताज़ी सब्ज़ियाँ',
  'Fruits': 'फल',
  'Fresh Fruits': 'ताज़े फल',
  'Household Products': 'घरेलू सामान',
  'Household Essentials': 'घरेलू आवश्यकताएँ',
  'Personal Care': 'पर्सनल केयर',
  'Cleaning Products': 'सफ़ाई उत्पाद',
  'Baby Products': 'बेबी उत्पाद',
  'Grocery Wholesaler': 'किराना थोक विक्रेता',
  'FMCG Distributor': 'FMCG डिस्ट्रीब्यूटर',
  'Rice Mill': 'राइस मिल',
  'Flour Mill': 'फ्लोर मिल',
  'Oil Distributor': 'तेल डिस्ट्रीब्यूटर',
  'Pulses Wholesaler': 'दाल थोक विक्रेता',
  'Dry Fruits Wholesaler': 'सूखे मेवे थोक विक्रेता',
  'Packaged Food Distributor': 'पैकेज्ड फूड डिस्ट्रीब्यूटर',
  'Beverage Distributor': 'पेय पदार्थ डिस्ट्रीब्यूटर',
  'Dairy Supplier': 'डेयरी सप्लायर',
  'Restaurant Supply Vendor': 'रेस्टोरेंट सप्लाई वेंडर',
  'Other Wholesale Business': 'अन्य थोक व्यवसाय',
  'Sole Proprietorship': 'एकल स्वामित्व (Sole Proprietorship)',
  'Partnership': 'साझेदारी फर्म (Partnership)',
  'Limited Liability Partnership (LLP)': 'सीमित देयता भागीदारी (LLP)',
  'Private Limited Company': 'प्राइवेट लिमिटेड कंपनी',
  'Public Limited Company': 'पब्लिक लिमिटेड कंपनी',
  'Other Registered Business': 'अन्य पंजीकृत व्यवसाय',
  'Returnable within 48 hours if damaged or expired': 'क्षतिग्रस्त या एक्सपायर्ड होने पर 48 घंटे के भीतर वापसी योग्य',
  'General': 'सामान्य',
  'Bhopal': 'भोपाल',
  'Madhya Pradesh': 'मध्य प्रदेश',
  'India': 'भारत',
  'Indore': 'इंदौर',
  'Jabalpur': 'जबलपुर',
  'Ujjain': 'उज्जैन',
  'Gwalior': 'ग्वालियर',
  'Home': 'घर',
  'Shop': 'दुकान',
  'Office': 'ऑफिस',
  'Warehouse': 'गोदाम',
  'Shopkeeper Khata': 'दुकानदार डिजिटल खाता',
  'Supplier Credit': 'आपूर्तिकर्ता क्रेडिट',
  'Wholesaler Supplier Credit': 'थोक आपूर्तिकर्ता क्रेडिट',
  'Lender Loans (Sandbox)': 'ऋणदाता ऋण (सैंडबॉक्स)',
  'Lender Loans': 'ऋणदाता ऋण',
  'Other': 'अन्य',
  'Grocery': 'किराना सामग्री',
  'Kirana Store': 'किराना स्टोर',
  'Restaurant / Cafe': 'रेस्टोरेंट / कैफ़े',
  'Hotel / Catering': 'होटल / केटरिंग',
  'Hostel / PG': 'हॉस्टल / पीजी',
  'Canteen / Mess': 'कैंटीन / मेस',
  'Bakery / Sweet Shop': 'बेकरी / मिठाई दुकान',
  'Other Business': 'अन्य व्यवसाय',
  'Packaged Foods': 'पैकेज्ड फूड्स',
  'Restaurant Supplies': 'रेस्टोरेंट आपूर्ति',
  'Spices & Condiments': 'मसाले',
  'Pulses & Grains': 'दालें और अनाज',
  'Cooking Oils': 'खाद्य तेल',
};

const STAT_LABEL_HI: Record<string, string> = {
  totalOrders: 'कुल ऑर्डर',
  ordersCount: 'ऑर्डर संख्या',
  totalSpendPaise: 'कुल खर्च',
  totalSalesPaise: 'कुल बिक्री',
  productsCount: 'उत्पाद संख्या',
  creditAccountsCount: 'क्रेडिट खाते',
  rfqCount: 'RFQ संख्या',
  outstandingPaise: 'बकाया राशि',
  creditLimitPaise: 'स्वीकृत क्रेडिट सीमा',
  availableCreditPaise: 'उपलब्ध क्रेडिट',
  commissionPaise: 'प्लेटफ़ॉर्म कमीशन',
  netPayablePaise: 'शुद्ध देय राशि',
  grossPaise: 'सकल राशि',
  refundsCount: 'रिफंड संख्या',
  reviewsCount: 'समीक्षा संख्या',
};

export function translateStatKey(key: string, isHindi: boolean): string {
  if (isHindi && STAT_LABEL_HI[key]) return STAT_LABEL_HI[key];
  return key
    .replace(/Paise$/, '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (s) => s.toUpperCase());
}

export function localizeField(
  raw: string | undefined | null,
  i18nObj?: { en?: string; hi?: string } | null,
  lang: AppLanguage = 'en'
): string {
  if (lang === 'hi') {
    if (i18nObj?.hi && i18nObj.hi.trim()) return i18nObj.hi.trim();
    if (raw && CATALOG_HI_MAP[raw.trim()]) return CATALOG_HI_MAP[raw.trim()];
  }
  if (lang === 'en' && i18nObj?.en && i18nObj.en.trim()) {
    return i18nObj.en.trim();
  }
  return raw || '';
}

export function localizeCatalogText(text: string | undefined | null, lang: AppLanguage = 'en'): string {
  if (!text) return '';
  if (lang === 'en') return text;
  const trimmed = text.trim();
  if (CATALOG_HI_MAP[trimmed]) return CATALOG_HI_MAP[trimmed];
  return text;
}

export function translateStatus(status: string | undefined | null, t: TFunction): string {
  if (!status) return t('common:states.notAvailable');
  const norm = status.toLowerCase().trim().replace(/[\s-]+/g, '_');
  const key = `common:status.${norm}`;
  const translated = t(key, { defaultValue: '' });
  if (translated) return translated;
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function translatePaymentMode(mode: string | undefined | null, t: TFunction): string {
  if (!mode) return t('common:states.notAvailable');
  const norm = mode.toLowerCase().trim().replace(/[\s-]+/g, '_');
  const translated = t(`common:paymentModes.${norm}`, { defaultValue: '' });
  return translated || mode.replace(/_/g, ' ').toUpperCase();
}

export function translateRole(role: string | undefined | null, t: TFunction): string {
  if (!role) return t('common:states.notAvailable');
  const norm = role.toLowerCase().trim();
  const translated = t(`common:roles.${norm}`, { defaultValue: '' });
  return translated || role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function translateUnit(unit: string | undefined | null, t: TFunction): string {
  if (!unit) return '';
  const norm = unit.toLowerCase().trim();
  const translated = t(`common:units.${norm}`, { defaultValue: '' });
  return translated || unit;
}
