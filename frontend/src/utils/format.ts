import i18n from '../i18n';

function activeLocale(): string {
  return i18n.language === 'hi' ? 'hi-IN' : 'en-IN';
}

export function formatINR(paise: number | undefined | null): string {
  const val = (paise ?? 0) / 100;
  return new Intl.NumberFormat(activeLocale(), {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: val % 1 === 0 ? 0 : 2,
  }).format(val);
}

export function formatNumber(val: number | undefined | null): string {
  return new Intl.NumberFormat(activeLocale()).format(val ?? 0);
}

export function formatDateIST(dateStr: string | Date | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString(activeLocale(), {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toPaiseInput(rupees: number): number {
  return Math.round(rupees * 100);
}

const CATEGORY_SLUG_MAP: Record<string, string> = {
  'atta-flour': '/images/categories/atta-flour.jpg',
  'Atta & Flour': '/images/categories/atta-flour.jpg',
  rice: '/images/categories/rice.jpg',
  Rice: '/images/categories/rice.jpg',
  'pulses-dal': '/images/categories/pulses-dal.jpg',
  'Pulses & Dal': '/images/categories/pulses-dal.jpg',
  'edible-oil': '/images/categories/edible-oil.jpg',
  'Edible Oil': '/images/categories/edible-oil.jpg',
  ghee: '/images/categories/ghee.jpg',
  Ghee: '/images/categories/ghee.jpg',
  'sugar-salt': '/images/categories/sugar-salt.jpg',
  'Sugar & Salt': '/images/categories/sugar-salt.jpg',
  'spices-masala': '/images/categories/spices-masala.jpg',
  'Spices & Masala': '/images/categories/spices-masala.jpg',
  'dairy-products': '/images/categories/dairy-products.jpg',
  'Dairy Products': '/images/categories/dairy-products.jpg',
  'snacks-biscuits': '/images/categories/snacks-biscuits.jpg',
  'Snacks & Biscuits': '/images/categories/snacks-biscuits.jpg',
  beverages: '/images/categories/beverages.jpg',
  Beverages: '/images/categories/beverages.jpg',
  'dry-fruits': '/images/categories/dry-fruits.jpg',
  'Dry Fruits': '/images/categories/dry-fruits.jpg',
  vegetables: '/images/categories/vegetables.jpg',
  Vegetables: '/images/categories/vegetables.jpg',
  fruits: '/images/categories/fruits.jpg',
  Fruits: '/images/categories/fruits.jpg',
  'household-products': '/images/categories/household-products.jpg',
  'Household Products': '/images/categories/household-products.jpg',
  'personal-care': '/images/categories/personal-care.jpg',
  'Personal Care': '/images/categories/personal-care.jpg',
  'cleaning-products': '/images/categories/cleaning-products.jpg',
  'Cleaning Products': '/images/categories/cleaning-products.jpg',
  'baby-products': '/images/categories/baby-products.jpg',
  'Baby Products': '/images/categories/baby-products.jpg',
  'frozen-foods': '/images/categories/frozen-foods.jpg',
  'Frozen Foods': '/images/categories/frozen-foods.jpg',
};

export function getCategoryImage(slugOrName?: string): string {
  if (slugOrName && CATEGORY_SLUG_MAP[slugOrName]) {
    return CATEGORY_SLUG_MAP[slugOrName];
  }
  return '/images/categories/vegetables.jpg';
}

export function getProductFallbackSvg(name: string, category?: string): string {
  const label = (name || 'Grocery').slice(0, 18);
  const cat = (category || 'Grocery').slice(0, 16);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">
    <rect width="320" height="240" rx="18" fill="#FEFCE8"/>
    <text x="160" y="110" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="15" fill="#1D4ED8">${cat.replace(/&/g, '&amp;')}</text>
    <text x="160" y="138" text-anchor="middle" font-family="Arial, sans-serif" font-weight="600" font-size="12" fill="#334155">${label.replace(/&/g, '&amp;')}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Returns real studio photography matched to product/category, with SVG fallback via onError.
 */
export function getProductArt(name: string, category?: string): string {
  if (category && CATEGORY_SLUG_MAP[category]) {
    return CATEGORY_SLUG_MAP[category];
  }
  const n = (name || '').toLowerCase();
  if (n.includes('atta') || n.includes('flour') || n.includes('maida') || n.includes('besan') || n.includes('suji')) return '/images/categories/atta-flour.jpg';
  if (n.includes('rice') || n.includes('basmati') || n.includes('kolam') || n.includes('poha')) return '/images/categories/rice.jpg';
  if (n.includes('dal') || n.includes('pulses') || n.includes('chana') || n.includes('toor') || n.includes('moong') || n.includes('urad')) return '/images/categories/pulses-dal.jpg';
  if (n.includes('oil') || n.includes('soyabean') || n.includes('mustard') || n.includes('groundnut')) return '/images/categories/edible-oil.jpg';
  if (n.includes('ghee')) return '/images/categories/ghee.jpg';
  if (n.includes('salt') || n.includes('sugar')) return '/images/categories/sugar-salt.jpg';
  if (n.includes('masala') || n.includes('mirch') || n.includes('haldi') || n.includes('spice') || n.includes('jeera')) return '/images/categories/spices-masala.jpg';
  if (n.includes('milk') || n.includes('butter') || n.includes('paneer') || n.includes('curd') || n.includes('dahi')) return '/images/categories/dairy-products.jpg';
  if (n.includes('biscuit') || n.includes('bhujia') || n.includes('parle') || n.includes('snack') || n.includes('namkeen')) return '/images/categories/snacks-biscuits.jpg';
  if (n.includes('tea') || n.includes('coffee') || n.includes('ctc') || n.includes('juice')) return '/images/categories/beverages.jpg';
  if (n.includes('almond') || n.includes('cashew') || n.includes('raisin') || n.includes('pistachio') || n.includes('kaju')) return '/images/categories/dry-fruits.jpg';
  if (n.includes('onion') || n.includes('potato')) return '/images/categories/vegetables.jpg';
  if (n.includes('apple') || n.includes('banana')) return '/images/categories/fruits.jpg';
  if (n.includes('surf') || n.includes('detergent')) return '/images/categories/household-products.jpg';
  if (n.includes('soap') || n.includes('dettol')) return '/images/categories/personal-care.jpg';
  if (n.includes('harpic') || n.includes('cleaner')) return '/images/categories/cleaning-products.jpg';
  if (n.includes('pampers') || n.includes('baby')) return '/images/categories/baby-products.jpg';
  return getProductFallbackSvg(name, category);
}

export function isPhoneLikeName(name?: string | null, mobile?: string | null): boolean {
  const clean = (name || '').trim();
  if (!clean) return true;
  if (mobile && clean === mobile.trim()) return true;
  return /^\+?\d[\d\s()-]{6,16}$/.test(clean);
}

export function getCustomerDisplayName(
  user?: { fullName?: string | null; mobile?: string | null } | null,
  fallback = 'Customer'
): string {
  if (!user) return fallback;
  if (!isPhoneLikeName(user.fullName, user.mobile)) {
    return user.fullName!.trim();
  }
  return fallback;
}
