import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  XCircle,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { GradientSection } from '../../components/gradient/MouseGradientSystem';
import { StoreSwitchModal } from '../../components/StoreSwitchModal';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

type ShopAvailabilityStatus =
  | 'open'
  | 'temporarily_closed'
  | 'not_accepting_orders'
  | 'out_of_range'
  | 'unavailable';

interface DiscoveredShopItem {
  _id: string;
  name: string;
  businessName?: string;
  slug: string;
  shopType?: string;
  shopPhotoUrl?: string;
  bannerImage?: string;
  address: string;
  areaName?: string;
  city?: string;
  pincode?: string;
  operatingHours?: { open?: string; close?: string };
  isOpen: boolean;
  temporarilyClosed?: boolean;
  closureReason?: string;
  acceptingOrders?: boolean;
  deliveryAvailable?: boolean;
  creditEnabled: boolean;
  estimatedDeliveryMins: number;
  minOrderPaise: number;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number;
  ratingAvg: number;
  ratingCount: number;
  distanceKm?: number | null;
  eligibleProductCount?: number;
  availabilityStatus: ShopAvailabilityStatus;
  canSelect: boolean;
  canOrder: boolean;
  unavailableReason?: string;
}

function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('/images/')) {
    return url;
  }
  return url.startsWith('/api/') ? `${API_BASE_URL.replace(/\/api$/, '')}${url}` : `${API_BASE_URL}${url}`;
}

export function StoresPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    user,
    pincode,
    areaName,
    customerCoords,
    setCustomerCoords,
    selectedShopId,
    selectedShopName,
    setSelectedShop,
    guestCart,
    clearGuestCart,
    recentlyVisitedShopIds,
    setLocationModalOpen,
  } = useAppStore();

  const [tab, setTab] = useState<'all' | 'nearby' | 'recent'>('all');
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyDeliverable, setOnlyDeliverable] = useState(false);
  const [onlyKhata, setOnlyKhata] = useState(false);
  const [sortBy, setSortBy] = useState<'featured' | 'distance' | 'rating' | 'delivery_fee' | 'min_order' | 'eta'>('featured');
  const [page, setPage] = useState(1);
  const [busyShopId, setBusyShopId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const [conflictModal, setConflictModal] = useState<{
    open: boolean;
    targetShop: DiscoveredShopItem | null;
    currentStoreName: string;
    existingItemCount: number;
  }>({
    open: false,
    targetShop: null,
    currentStoreName: '',
    existingItemCount: 0,
  });

  const effectiveSort = tab === 'nearby' && sortBy === 'featured' ? 'distance' : sortBy;

  const discoverQ = useQuery({
    queryKey: [
      'stores-directory',
      pincode,
      search,
      customerCoords?.lat ?? '',
      customerCoords?.lng ?? '',
      onlyOpen,
      onlyDeliverable,
      onlyKhata,
      effectiveSort,
      page,
      Boolean(user),
    ],
    queryFn: async () => {
      const qs = new URLSearchParams({
        pincode,
        sort: effectiveSort,
        page: String(page),
        limit: '18',
      });
      if (search.trim()) qs.set('search', search.trim());
      if (customerCoords) {
        qs.set('lat', String(customerCoords.lat));
        qs.set('lng', String(customerCoords.lng));
      }
      if (onlyOpen) qs.set('openNow', 'true');
      if (onlyDeliverable) qs.set('deliverable', 'true');
      if (onlyKhata) qs.set('khataOnly', 'true');
      return (await api.get(`/shops/discover?${qs.toString()}`)).data.data as {
        items: DiscoveredShopItem[];
        totalEligible: number;
        recentlyVisitedStores: DiscoveredShopItem[];
        pagination: { page: number; pages: number; total: number };
      };
    },
  });

  const shops = discoverQ.data?.items || [];
  const totalEligible = discoverQ.data?.totalEligible ?? shops.length;
  const totalPages = discoverQ.data?.pagination?.pages || 1;

  const recentlyVisitedStores = useMemo(() => {
    const serverRecent = discoverQ.data?.recentlyVisitedStores || [];
    if (user && serverRecent.length > 0) return serverRecent;
    if (recentlyVisitedShopIds.length === 0) return [];
    const byId = new Map(shops.map((s) => [s._id, s]));
    return recentlyVisitedShopIds
      .map((id) => byId.get(id))
      .filter((x): x is DiscoveredShopItem => Boolean(x));
  }, [discoverQ.data?.recentlyVisitedStores, user, recentlyVisitedShopIds, shops]);

  const displayedShops = tab === 'recent' ? recentlyVisitedStores : shops;

  const detectNearbyCoords = () => {
    setErrMsg('');
    if (!navigator.geolocation) {
      setErrMsg(isHindi ? 'ब्राउज़र लोकेशन उपलब्ध नहीं है।' : 'Browser geolocation is not available.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomerCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSortBy('distance');
        setMsg(isHindi ? 'आपकी वर्तमान दूरी के अनुसार स्टोर क्रमबद्ध किए गए।' : 'Updated store distances from your current location.');
      },
      () => {
        setErrMsg(isHindi ? 'लोकेशन अनुमति अस्वीकृत हुई।' : 'Location permission declined. Showing PIN serviceability.');
      },
      { timeout: 6000 }
    );
  };

  const applyStoreSelection = async (
    shop: DiscoveredShopItem,
    conflictAction?: 'keep_current' | 'clear_and_switch'
  ) => {
    setErrMsg('');
    setMsg('');
    if (!shop.canSelect) {
      setErrMsg(shop.unavailableReason || t('customer:stores.statusUnavailable'));
      return;
    }

    if (!user) {
      const otherItems = guestCart.filter((i) => i.sellerId !== shop._id);
      if (otherItems.length > 0 && !conflictAction) {
        setConflictModal({
          open: true,
          targetShop: shop,
          currentStoreName: otherItems[0].sellerName || selectedShopName || 'Previous Store',
          existingItemCount: otherItems.length,
        });
        return;
      }
      if (conflictAction === 'keep_current') {
        setConflictModal({ open: false, targetShop: null, currentStoreName: '', existingItemCount: 0 });
        return;
      }
      if (conflictAction === 'clear_and_switch') {
        clearGuestCart();
      }
      setSelectedShop(shop._id, shop.name, shop.slug);
      setConflictModal({ open: false, targetShop: null, currentStoreName: '', existingItemCount: 0 });
      navigate(`/stores/${shop.slug}`);
      return;
    }

    setBusyShopId(shop._id);
    try {
      const res = await api.post('/customer/select-store', {
        shopId: shop._id,
        pincode,
        ...(conflictAction ? { conflictAction } : {}),
      });
      if (res.data?.data?.keptCurrent) {
        setConflictModal({ open: false, targetShop: null, currentStoreName: '', existingItemCount: 0 });
        return;
      }
      setSelectedShop(shop._id, shop.name, shop.slug);
      await Promise.all([qc.invalidateQueries({ queryKey: ['cart'] }), qc.invalidateQueries({ queryKey: ['selected-store'] })]);
      setConflictModal({ open: false, targetShop: null, currentStoreName: '', existingItemCount: 0 });
      navigate(`/stores/${shop.slug}`);
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { code?: string; details?: { currentStore?: { name?: string }; existingItemCount?: number } } } };
      if (e.response?.status === 409 && e.response.data?.code === 'CART_STORE_CONFLICT') {
        setConflictModal({
          open: true,
          targetShop: shop,
          currentStoreName: e.response.data.details?.currentStore?.name || selectedShopName || 'Current Store',
          existingItemCount: e.response.data.details?.existingItemCount || 1,
        });
        return;
      }
      setErrMsg(getApiError(err));
    } finally {
      setBusyShopId(null);
    }
  };

  const handleClearSelection = async () => {
    setSelectedShop(null, '', '');
    if (user) {
      await api.delete('/customer/selected-store').catch(() => undefined);
      qc.invalidateQueries({ queryKey: ['selected-store'] });
      qc.invalidateQueries({ queryKey: ['cart'] });
    }
  };

  const renderAvailabilityBadge = (shop: DiscoveredShopItem) => {
    switch (shop.availabilityStatus) {
      case 'open':
        return <Badge tone="green">{t('customer:stores.statusOpen')}</Badge>;
      case 'temporarily_closed':
        return <Badge tone="amber">{t('customer:stores.statusTempClosed')}</Badge>;
      case 'not_accepting_orders':
        return <Badge tone="red">{t('customer:stores.statusNotAccepting')}</Badge>;
      case 'out_of_range':
        return <Badge tone="red">{t('customer:stores.statusOutOfRange')}</Badge>;
      default:
        return <Badge tone="slate">{t('customer:stores.statusUnavailable')}</Badge>;
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <StoreSwitchModal
        open={conflictModal.open}
        currentStoreName={conflictModal.currentStoreName}
        targetStoreName={conflictModal.targetShop?.name || ''}
        existingItemCount={conflictModal.existingItemCount}
        busy={Boolean(busyShopId)}
        onKeepCurrent={() =>
          conflictModal.targetShop && void applyStoreSelection(conflictModal.targetShop, 'keep_current')
        }
        onClearAndSwitch={() =>
          conflictModal.targetShop && void applyStoreSelection(conflictModal.targetShop, 'clear_and_switch')
        }
        onCancel={() =>
          setConflictModal({ open: false, targetShop: null, currentStoreName: '', existingItemCount: 0 })
        }
      />

      {/* Top Location, Selected Store & Controls */}
      <GradientSection variant="soft-blue" className="p-6 border border-blue-100/80 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">
                <MapPin className="w-3 h-3 inline mr-1" />
                {t('customer:stores.badge', { pincode })}
              </Badge>
              <span className="text-xs font-bold text-slate-600">
                {areaName} • {t('customer:stores.eligibleCount', { count: totalEligible, pincode })}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900">{t('customer:stores.title')}</h1>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">{t('customer:stores.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setLocationModalOpen(true)}>
              <MapPin className="w-3.5 h-3.5 mr-1" /> {t('customer:stores.changeLocation')}
            </Button>
            <Button size="sm" variant="outline" onClick={detectNearbyCoords}>
              <LocateFixed className="w-3.5 h-3.5 mr-1" /> {t('customer:stores.detectDistance')}
            </Button>
          </div>
        </div>

        {/* Active Selected Store Indicator */}
        {selectedShopId && selectedShopName && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-slate-600 font-semibold">{t('customer:stores.selectedStore')}:</span>
              <span className="font-black text-slate-900">{selectedShopName}</span>
            </div>
            <div className="flex items-center gap-2">
              <Link to={`/marketplace?shopId=${selectedShopId}`} className="text-xs font-extrabold text-blue-700 hover:underline">
                {isHindi ? 'स्टोर के उत्पाद देखें →' : 'Browse Store Products →'}
              </Link>
              <Button size="sm" variant="ghost" onClick={handleClearSelection}>
                <XCircle className="w-3.5 h-3.5 mr-1" /> {t('customer:stores.clearStore')}
              </Button>
            </div>
          </div>
        )}

        {/* Search, Filter Pills & Sort */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:flex-1 sm:min-w-[230px] min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t('customer:stores.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={onlyOpen}
              onChange={(e) => {
                setOnlyOpen(e.target.checked);
                setPage(1);
              }}
            />
            {t('customer:stores.openNowOnly')}
          </label>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={onlyDeliverable}
              onChange={(e) => {
                setOnlyDeliverable(e.target.checked);
                setPage(1);
              }}
            />
            {t('customer:stores.deliverableOnly')}
          </label>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={onlyKhata}
              onChange={(e) => {
                setOnlyKhata(e.target.checked);
                setPage(1);
              }}
            />
            {t('customer:stores.khataOnly')}
          </label>
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as typeof sortBy);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
          >
            <option value="featured">{t('customer:stores.sortFeatured')}</option>
            <option value="distance">{t('customer:stores.sortDistance')}</option>
            <option value="rating">{t('customer:stores.sortRating')}</option>
            <option value="delivery_fee">{t('customer:stores.sortDeliveryFee')}</option>
            <option value="min_order">{t('customer:stores.sortMinOrder')}</option>
            <option value="eta">{t('customer:stores.sortEta')}</option>
          </select>
        </div>

        {/* Discovery View Tabs */}
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => setTab('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
              tab === 'all' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            {t('customer:stores.allStores')} ({totalEligible})
          </button>
          <button
            type="button"
            onClick={() => setTab('nearby')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
              tab === 'nearby' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            <Navigation className="w-3.5 h-3.5 inline mr-1" />
            {isHindi ? 'नज़दीकी स्टोर' : 'Nearby Stores'}
          </button>
          {recentlyVisitedStores.length > 0 && (
            <button
              type="button"
              onClick={() => setTab('recent')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
                tab === 'recent' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {t('customer:stores.recentlyVisited')} ({recentlyVisitedStores.length})
            </button>
          )}
        </div>
      </GradientSection>

      {msg && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">{msg}</div>
      )}
      {errMsg && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errMsg}</div>
      )}

      {discoverQ.isError ? (
        <Card className="p-8 text-center space-y-3">
          <p className="text-sm font-bold text-rose-700">
            {isHindi ? 'स्टोर लोड करने में त्रुटि हुई।' : 'Could not load stores for this pincode.'}
          </p>
          <Button size="sm" onClick={() => discoverQ.refetch()}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
          </Button>
        </Card>
      ) : discoverQ.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : displayedShops.length === 0 ? (
        <EmptyState
          title={t('customer:stores.emptyTitle', { pincode })}
          description={t('customer:stores.emptyDesc')}
          action={
            <Button size="sm" onClick={() => setLocationModalOpen(true)}>
              {t('customer:stores.changeLocation')}
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedShops.map((shop) => {
              const isSelected = selectedShopId === shop._id;
              return (
                <Card
                  key={shop._id}
                  className={`overflow-hidden flex flex-col justify-between transition-all ${
                    isSelected ? 'ring-2 ring-blue-600 border-blue-400 bg-blue-50/20' : ''
                  }`}
                >
                  <div>
                    {/* Optional Cover Banner */}
                    {shop.bannerImage ? (
                      <div className="h-24 w-full bg-slate-100 relative overflow-hidden">
                        <img
                          src={resolveMediaUrl(shop.bannerImage)}
                          alt={shop.name}
                          width={400}
                          height={96}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/50 to-transparent" />
                      </div>
                    ) : null}

                    <div className="p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0 overflow-hidden">
                            {shop.shopPhotoUrl ? (
                              <img
                                src={resolveMediaUrl(shop.shopPhotoUrl)}
                                alt={shop.name}
                                width={48}
                                height={48}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Store className="w-6 h-6 text-blue-600" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-extrabold text-sm text-slate-900 truncate">{shop.name}</h3>
                            <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                              <MapPin className="w-3 h-3 shrink-0" /> {shop.address} {shop.pincode ? `(${shop.pincode})` : ''}
                            </p>
                          </div>
                        </div>
                        {(shop.ratingCount || 0) > 0 && shop.ratingAvg ? (
                          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full shrink-0">
                            <Star className="w-3 h-3 fill-amber-400" /> {Number(shop.ratingAvg).toFixed(1)} ({shop.ratingCount})
                          </span>
                        ) : (
                          <Badge tone="blue">{isHindi ? 'सत्यापित' : 'Verified'}</Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {renderAvailabilityBadge(shop)}
                        {shop.creditEnabled && (
                          <Badge tone="blue">
                            <ShieldCheck className="w-3 h-3 inline mr-1" />
                            {t('customer:stores.khataOnly')}
                          </Badge>
                        )}
                        {isSelected && <Badge tone="green">{t('customer:stores.selectedBadge')}</Badge>}
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] bg-slate-50/90 rounded-xl p-2.5 border border-slate-100">
                        <div>
                          <div className="text-slate-400 font-semibold">{t('customer:stores.deliveryFee')}</div>
                          <div className="font-extrabold text-slate-800">
                            {shop.deliveryFeePaise === 0 ? t('customer:stores.freeDelivery') : formatINR(shop.deliveryFeePaise)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-semibold">{t('customer:stores.minOrder')}</div>
                          <div className="font-extrabold text-slate-800">{formatINR(shop.minOrderPaise)}</div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-semibold">ETA</div>
                          <div className="font-extrabold text-blue-700 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {shop.estimatedDeliveryMins}m
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
                          {t('customer:stores.productsCount', { count: shop.eligibleProductCount ?? 0 })}
                        </span>
                        {typeof shop.distanceKm === 'number' && (
                          <span className="inline-flex items-center gap-1 text-slate-700 font-bold">
                            <Navigation className="w-3 h-3 text-blue-600" />
                            {t('customer:stores.distanceKm', { km: shop.distanceKm })}
                          </span>
                        )}
                        {shop.operatingHours?.open && (
                          <span>
                            {shop.operatingHours.open}–{shop.operatingHours.close}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="px-5 pb-5 pt-2 flex gap-2">
                    <Link
                      to={`/store/${shop._id}`}
                      className="flex-1 text-center py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-extrabold text-slate-800"
                    >
                      {t('customer:stores.viewStore')}
                    </Link>
                    <Button
                      size="sm"
                      className="flex-1"
                      disabled={!shop.canSelect || busyShopId === shop._id}
                      onClick={() => void applyStoreSelection(shop)}
                    >
                      {busyShopId === shop._id
                        ? '...'
                        : isSelected
                          ? t('customer:stores.selectedBadge')
                          : t('customer:stores.selectStore')}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          {tab !== 'recent' && totalPages > 1 && (
            <div className="flex items-center justify-between pt-4 border-t border-slate-200 text-xs">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft className="w-3.5 h-3.5" /> {isHindi ? 'पिछला' : 'Previous'}
              </Button>
              <span className="font-bold text-slate-600">
                {isHindi ? `पृष्ठ ${page} / ${totalPages}` : `Page ${page} of ${totalPages}`}
              </span>
              <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                {isHindi ? 'अगला' : 'Next'} <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
