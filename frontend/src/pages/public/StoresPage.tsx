import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, MapPin, Search, ShieldCheck, Star, Store } from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { GradientSection } from '../../components/gradient/MouseGradientSystem';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

interface ShopItem {
  _id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  address: string;
  locality?: string;
  pincode?: string;
  isOpen: boolean;
  creditEnabled: boolean;
  estimatedDeliveryMins: number;
  minOrderPaise: number;
  deliveryFeePaise: number;
  freeDeliveryAbovePaise: number;
  ratingAvg: number;
  ratingCount: number;
  serviceablePincodes?: string[];
}

export function StoresPage() {
  const { isHindi } = useLanguage();
  const navigate = useNavigate();
  const { pincode, selectedShopId, setSelectedShop } = useAppStore();
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyKhata, setOnlyKhata] = useState(false);

  const { data: shops = [], isLoading } = useQuery({
    queryKey: ['stores-directory', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data as ShopItem[],
  });

  const filtered = shops.filter((s) => {
    if (onlyOpen && !s.isOpen) return false;
    if (onlyKhata && !s.creditEnabled) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      if (!s.name.toLowerCase().includes(q) && !(s.address || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <GradientSection variant="soft-blue" className="p-6 border border-blue-100/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Badge tone="blue" className="mb-2">
              <MapPin className="w-3 h-3 inline mr-1" />
              {isHindi ? `पिनकोड ${pincode}` : `Serving Pincode ${pincode}`}
            </Badge>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900">
              {isHindi ? 'आपके नज़दीकी किराना स्टोर' : 'Nearby Verified Kirana Retailers'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              {isHindi
                ? 'किसी स्टोर का स्टॉक देखने के लिए उसे चुनें या सीधे स्टोर के कैटलॉग में जाएँ।'
                : 'Select a retailer to browse products stocked specifically at that store or open its storefront.'}
            </p>
          </div>
          {selectedShopId && (
            <Button size="sm" variant="outline" onClick={() => setSelectedShop(null, '')}>
              {isHindi ? 'चयनित स्टोर हटाएँ' : 'Clear Selected Store'}
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHindi ? 'स्टोर का नाम या पता खोजें...' : 'Search kirana store name or locality...'}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            {isHindi ? 'केवल खुले स्टोर' : 'Open Now'}
          </label>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={onlyKhata} onChange={(e) => setOnlyKhata(e.target.checked)} />
            {isHindi ? 'डिजिटल खाता उपलब्ध' : 'Digital Khata Enabled'}
          </label>
        </div>
      </GradientSection>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-52 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={isHindi ? `पिनकोड ${pincode} में कोई स्टोर नहीं मिला` : `No retailers found for pincode ${pincode}`}
          description={isHindi ? 'फ़िल्टर हटाएँ या ऊपर से दूसरा पिनकोड चुनें।' : 'Try clearing filters or selecting another pincode in the header.'}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((shop) => {
            const isSelected = selectedShopId === shop._id;
            return (
              <Card
                key={shop._id}
                className={`p-5 flex flex-col justify-between transition-all ${
                  isSelected ? 'ring-2 ring-blue-600 border-blue-400 bg-blue-50/30' : ''
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0 overflow-hidden">
                        {shop.logoUrl ? (
                          <img src={shop.logoUrl} alt={shop.name} className="w-full h-full object-cover" />
                        ) : (
                          <Store className="w-5 h-5 text-blue-600" />
                        )}
                      </div>
                      <div>
                        <h3 className="font-extrabold text-sm text-slate-900">{shop.name}</h3>
                        <p className="text-[11px] text-slate-500 flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {shop.address}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full shrink-0">
                      <Star className="w-3 h-3 fill-amber-400" /> {Number(shop.ratingAvg || 4.5).toFixed(1)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={shop.isOpen ? 'green' : 'red'}>
                      {shop.isOpen ? (isHindi ? 'खुला है' : 'Open Now') : isHindi ? 'बंद है' : 'Closed'}
                    </Badge>
                    {shop.creditEnabled && (
                      <Badge tone="blue">
                        <ShieldCheck className="w-3 h-3 inline mr-1" />
                        {isHindi ? 'डिजिटल खाता' : 'Digital Khata'}
                      </Badge>
                    )}
                    {isSelected && (
                      <Badge tone="amber">
                        <CheckCircle2 className="w-3 h-3 inline mr-1" />
                        {isHindi ? 'चयनित' : 'Selected'}
                      </Badge>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] bg-surface p-2.5 rounded-xl border border-slate-100">
                    <div>
                      <span className="text-slate-400 block">{isHindi ? 'डिलीवरी' : 'ETA'}</span>
                      <strong className="text-slate-800 inline-flex items-center gap-0.5">
                        <Clock className="w-3 h-3 text-blue-600" /> {shop.estimatedDeliveryMins}m
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">{isHindi ? 'न्यूनतम' : 'Min Order'}</span>
                      <strong className="text-slate-800">{formatINR(shop.minOrderPaise)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block">{isHindi ? 'शुल्क' : 'Delivery'}</span>
                      <strong className="text-slate-800">
                        {shop.deliveryFeePaise === 0 ? (isHindi ? 'मुफ़्त' : 'Free') : formatINR(shop.deliveryFeePaise)}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-4 mt-4 border-t border-slate-100">
                  <Button
                    size="sm"
                    className="flex-1"
                    variant={isSelected ? 'secondary' : 'primary'}
                    onClick={() => {
                      setSelectedShop(shop._id, shop.name);
                      navigate(`/marketplace?shopId=${shop._id}`);
                    }}
                  >
                    {isSelected
                      ? isHindi
                        ? 'स्टोर उत्पाद देखें'
                        : 'Browse Store Items'
                      : isHindi
                        ? 'स्टोर चुनें'
                        : 'Select Store'}
                  </Button>
                  <Link
                    to={`/shops/${shop.slug}`}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-surface text-xs font-bold text-slate-700"
                  >
                    {isHindi ? 'विवरण' : 'Storefront'}
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
