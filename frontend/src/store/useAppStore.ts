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
  preferredLanguage?: 'en' | 'hi';
}

interface AppState {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUser | null;
  shoppingMode: 'b2c' | 'b2b';
  pincode: string;
  areaName: string;
  recentSearches: string[];
  isCartDrawerOpen: boolean;
  language: 'en' | 'hi';
  setAuth: (payload: { accessToken: string; refreshToken?: string; user: AuthUser }) => void;
  setActiveRole: (role: RoleName, accessToken?: string) => void;
  logout: () => void;
  setShoppingMode: (mode: 'b2c' | 'b2b') => void;
  setLocation: (pincode: string, areaName: string) => void;
  addRecentSearch: (q: string) => void;
  setCartDrawerOpen: (open: boolean) => void;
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
      recentSearches: [],
      isCartDrawerOpen: false,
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
      setLocation: (pincode, areaName) => set({ pincode, areaName }),
      addRecentSearch: (q) =>
        set((s) => {
          const clean = q.trim();
          if (!clean) return s;
          const next = [clean, ...s.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
          return { recentSearches: next };
        }),
      setCartDrawerOpen: (isCartDrawerOpen) => set({ isCartDrawerOpen }),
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
        recentSearches: s.recentSearches,
        language: s.language,
      }),
    }
  )
);
