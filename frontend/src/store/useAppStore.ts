import { create } from 'zustand';
import { persist } from 'zustand/middleware';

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

interface AppState {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUser | null;
  shoppingMode: 'b2c' | 'b2b';
  pincode: string;
  areaName: string;
  selectedShopId: string | null;
  selectedShopName: string;
  recentSearches: string[];
  isCartDrawerOpen: boolean;
  isSearchDrawerOpen: boolean;
  searchFilters: SearchFilterState;
  language: 'en' | 'hi';
  setAuth: (payload: { accessToken: string; refreshToken?: string; user: AuthUser }) => void;
  setActiveRole: (role: RoleName, accessToken?: string) => void;
  logout: () => void;
  setShoppingMode: (mode: 'b2c' | 'b2b') => void;
  setLocation: (pincode: string, areaName: string) => void;
  setSelectedShop: (shopId: string | null, shopName?: string) => void;
  addRecentSearch: (q: string) => void;
  setCartDrawerOpen: (open: boolean) => void;
  setSearchDrawerOpen: (open: boolean) => void;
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
      selectedShopId: null,
      selectedShopName: '',
      recentSearches: [],
      isCartDrawerOpen: false,
      isSearchDrawerOpen: false,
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
      logout: () => set({ accessToken: null, refreshToken: null, user: null }),
      setShoppingMode: (shoppingMode) => set({ shoppingMode }),
      setLocation: (pincode, areaName) => set({ pincode, areaName, selectedShopId: null, selectedShopName: '' }),
      setSelectedShop: (selectedShopId, selectedShopName = '') => set({ selectedShopId, selectedShopName }),
      addRecentSearch: (q) =>
        set((s) => {
          const clean = q.trim();
          if (!clean) return s;
          const next = [clean, ...s.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
          return { recentSearches: next };
        }),
      setCartDrawerOpen: (isCartDrawerOpen) => set({ isCartDrawerOpen }),
      setSearchDrawerOpen: (isSearchDrawerOpen) => set({ isSearchDrawerOpen }),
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
      name: 'rashanhub-store',
      partialize: (s) => ({
        accessToken: s.accessToken,
        refreshToken: s.refreshToken,
        user: s.user,
        shoppingMode: s.shoppingMode,
        pincode: s.pincode,
        areaName: s.areaName,
        selectedShopId: s.selectedShopId,
        selectedShopName: s.selectedShopName,
        recentSearches: s.recentSearches,
        language: s.language,
      }),
    }
  )
);
