import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { CURRENT_PORTAL } from '../utils/portal';

export type RoleName =
  | 'customer'
  | 'business_buyer'
  | 'retail_shopkeeper'
  | 'wholesaler'
  | 'delivery_partner'
  | 'admin'
  | 'super_admin';

export interface AuthUser {
  id: string;
  fullName: string;
  mobile: string;
  email?: string;
  profilePhotoUrl?: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  status?: string;
  twoFactorEnabled?: boolean;
  createdAt?: string;
  notificationPrefs?: {
    inApp?: boolean;
    email?: boolean;
    sms?: boolean;
    whatsapp?: boolean;
  };
  roles: RoleName[];
  activeRole: RoleName;
  wishlistProductIds?: string[];
  roleApprovals?: { role: RoleName; approvalStatus: string }[];
  adminStaffRole?: string | null;
  adminPermissions?: string[];
  adminDeniedPermissions?: string[];
  preferredLanguage?: 'en' | 'hi';
}

export interface SearchFilterState {
  query: string;
  categorySlugs: string[];
  brands: string[];
  subcategories: string[];
  units: string[];
  minRupees: string;
  maxRupees: string;
  minDiscountPct: string;
  minRating: string;
  availability: 'all' | 'in_stock' | 'out_of_stock' | 'deliverable';
  sort: 'popular' | 'popularity' | 'price_asc' | 'price_desc' | 'discount' | 'newest' | 'rating';
}

export const DEFAULT_SEARCH_FILTERS: SearchFilterState = {
  query: '',
  categorySlugs: [],
  brands: [],
  subcategories: [],
  units: [],
  minRupees: '',
  maxRupees: '',
  minDiscountPct: '',
  minRating: '',
  availability: 'all',
  sort: 'popular',
};

export function countActiveSearchFilters(f: SearchFilterState, selectedShopId?: string | null): number {
  let count = 0;
  if (f.query.trim()) count += 1;
  count += f.categorySlugs.length;
  count += f.brands.length;
  count += f.subcategories.length;
  count += f.units.length;
  if (f.minRupees || f.maxRupees) count += 1;
  if (f.minDiscountPct) count += 1;
  if (f.minRating) count += 1;
  if (f.availability !== 'all') count += 1;
  if (selectedShopId) count += 1;
  return count;
}

export interface GuestCartItem {
  productId: string;
  variantId?: string;
  variantLabel?: string;
  name: string;
  nameHi?: string;
  brand?: string;
  packSize?: string;
  unit?: string;
  image?: string;
  sellerId: string;
  sellerName?: string;
  sellingPricePaise: number;
  mrpPaise?: number;
  quantity: number;
}

interface AppState {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUser | null;
  shoppingMode: 'b2c' | 'b2b';
  pincode: string;
  areaName: string;
  customerCoords: { lat: number; lng: number } | null;
  selectedShopId: string | null;
  selectedShopName: string;
  selectedShopSlug: string;
  recentlyVisitedShopIds: string[];
  recentSearches: string[];
  guestCart: GuestCartItem[];
  isCartDrawerOpen: boolean;
  isSearchDrawerOpen: boolean;
  isLocationModalOpen: boolean;
  searchFilters: SearchFilterState;
  language: 'en' | 'hi';
  setAuth: (payload: { accessToken: string; refreshToken?: string; user: AuthUser }) => void;
  setActiveRole: (role: RoleName, accessToken?: string) => void;
  logout: () => void;
  setShoppingMode: (mode: 'b2c' | 'b2b') => void;
  setLocation: (pincode: string, areaName: string) => void;
  setCustomerCoords: (coords: { lat: number; lng: number } | null) => void;
  setSelectedShop: (shopId: string | null, shopName?: string, shopSlug?: string) => void;
  addVisitedShop: (shopId: string) => void;
  addRecentSearch: (q: string) => void;
  addToGuestCart: (item: GuestCartItem) => void;
  updateGuestCartQty: (productId: string, quantity: number, variantId?: string) => void;
  removeFromGuestCart: (productId: string, variantId?: string) => void;
  clearGuestCart: () => void;
  setCartDrawerOpen: (open: boolean) => void;
  setSearchDrawerOpen: (open: boolean) => void;
  setLocationModalOpen: (open: boolean) => void;
  setSearchFilters: (patch: Partial<SearchFilterState>) => void;
  resetSearchFilters: () => void;
  setLanguage: (lang: 'en' | 'hi') => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      shoppingMode: 'b2c',
      pincode: '462001',
      areaName: 'MP Nagar & New Market, Bhopal',
      customerCoords: null,
      selectedShopId: null,
      selectedShopName: '',
      selectedShopSlug: '',
      recentlyVisitedShopIds: [],
      recentSearches: [],
      guestCart: [],
      isCartDrawerOpen: false,
      isSearchDrawerOpen: false,
      isLocationModalOpen: false,
      searchFilters: DEFAULT_SEARCH_FILTERS,
      language: (() => {
        if (typeof window !== 'undefined') {
          const saved = window.localStorage.getItem('rashanhub_lang');
          if (saved === 'en' || saved === 'hi') return saved;
        }
        return 'en' as const;
      })(),
      setAuth: ({ accessToken, refreshToken, user }) =>
        set((s) => ({
          accessToken,
          refreshToken: refreshToken ?? s.refreshToken,
          user,
          language:
            user.preferredLanguage === 'hi' || user.preferredLanguage === 'en'
              ? user.preferredLanguage
              : s.language,
        })),
      setActiveRole: (role, accessToken) =>
        set((s) => ({
          accessToken: accessToken ?? s.accessToken,
          user: s.user ? { ...s.user, activeRole: role } : null,
        })),
      logout: () => {
        if (typeof window !== 'undefined') {
          window.localStorage.removeItem('rashanhub-store');
        }
        set({ accessToken: null, refreshToken: null, user: null, shoppingMode: 'b2c' });
      },
      setShoppingMode: (shoppingMode) => set({ shoppingMode }),
      setLocation: (pincode, areaName) =>
        set({ pincode, areaName, selectedShopId: null, selectedShopName: '', selectedShopSlug: '' }),
      setCustomerCoords: (customerCoords) => set({ customerCoords }),
      setSelectedShop: (selectedShopId, selectedShopName = '', selectedShopSlug = '') =>
        set({ selectedShopId, selectedShopName, selectedShopSlug }),
      addVisitedShop: (shopId) =>
        set((s) => ({
          recentlyVisitedShopIds: [shopId, ...s.recentlyVisitedShopIds.filter((id) => id !== shopId)].slice(0, 8),
        })),
      addRecentSearch: (q) =>
        set((s) => {
          const clean = q.trim();
          if (!clean) return s;
          const next = [clean, ...s.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
          return { recentSearches: next };
        }),
      addToGuestCart: (item) =>
        set((s) => {
          const qtyToAdd = Math.max(1, item.quantity || 1);
          const vKey = item.variantId || '';
          const idx = s.guestCart.findIndex((x) => x.productId === item.productId && (x.variantId || '') === vKey);
          if (idx >= 0) {
            const copy = [...s.guestCart];
            copy[idx] = { ...copy[idx], ...item, quantity: copy[idx].quantity + qtyToAdd };
            return { guestCart: copy };
          }
          return { guestCart: [...s.guestCart, { ...item, quantity: qtyToAdd }] };
        }),
      updateGuestCartQty: (productId, quantity, variantId) =>
        set((s) => {
          const vKey = variantId ?? '';
          const match = (x: GuestCartItem) =>
            x.productId === productId && (variantId === undefined || (x.variantId || '') === vKey);
          return {
            guestCart:
              quantity <= 0
                ? s.guestCart.filter((x) => !match(x))
                : s.guestCart.map((x) => (match(x) ? { ...x, quantity } : x)),
          };
        }),
      removeFromGuestCart: (productId, variantId) =>
        set((s) => {
          const vKey = variantId ?? '';
          return {
            guestCart: s.guestCart.filter(
              (x) => !(x.productId === productId && (variantId === undefined || (x.variantId || '') === vKey))
            ),
          };
        }),
      clearGuestCart: () => set({ guestCart: [] }),
      setCartDrawerOpen: (isCartDrawerOpen) => set({ isCartDrawerOpen }),
      setSearchDrawerOpen: (isSearchDrawerOpen) => set({ isSearchDrawerOpen }),
      setLocationModalOpen: (isLocationModalOpen) => set({ isLocationModalOpen }),
      setSearchFilters: (patch) =>
        set((s) => ({
          searchFilters: { ...s.searchFilters, ...patch },
        })),
      resetSearchFilters: () => set({ searchFilters: DEFAULT_SEARCH_FILTERS, selectedShopId: null, selectedShopName: '' }),
      setLanguage: (language) =>
        set((s) => {
          if (typeof window !== 'undefined') {
            window.localStorage.setItem('rashanhub_lang', language);
          }
          return {
            language,
            user: s.user ? { ...s.user, preferredLanguage: language } : null,
          };
        }),
    }),
    {
      name: `rashanhub-store-${CURRENT_PORTAL}`,
      partialize: (s) => ({
        accessToken: s.accessToken,
        refreshToken: s.refreshToken,
        user: s.user,
        shoppingMode: s.shoppingMode,
        pincode: s.pincode,
        areaName: s.areaName,
        customerCoords: s.customerCoords,
        selectedShopId: s.selectedShopId,
        selectedShopName: s.selectedShopName,
        selectedShopSlug: s.selectedShopSlug,
        recentlyVisitedShopIds: s.recentlyVisitedShopIds,
        recentSearches: s.recentSearches,
        guestCart: s.guestCart,
        language: s.language,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState && typeof persistedState === 'object' ? persistedState : {}) as Partial<AppState>;
        const rawUser = persisted.user && typeof persisted.user === 'object' ? persisted.user : null;
        const safeUser = rawUser
          ? {
              ...rawUser,
              roles: Array.isArray(rawUser.roles) ? rawUser.roles : rawUser.activeRole ? [rawUser.activeRole] : [],
              adminPermissions: Array.isArray(rawUser.adminPermissions) ? rawUser.adminPermissions : undefined,
              adminDeniedPermissions: Array.isArray(rawUser.adminDeniedPermissions) ? rawUser.adminDeniedPermissions : undefined,
            }
          : null;
        return {
          ...currentState,
          ...persisted,
          user: safeUser,
          recentlyVisitedShopIds: Array.isArray(persisted.recentlyVisitedShopIds) ? persisted.recentlyVisitedShopIds : [],
          recentSearches: Array.isArray(persisted.recentSearches) ? persisted.recentSearches : [],
          guestCart: Array.isArray(persisted.guestCart) ? persisted.guestCart : [],
          searchFilters: { ...DEFAULT_SEARCH_FILTERS, ...(persisted.searchFilters || {}) },
          language: persisted.language === 'hi' || persisted.language === 'en' ? persisted.language : currentState.language,
        };
      },
    }
  )
);
