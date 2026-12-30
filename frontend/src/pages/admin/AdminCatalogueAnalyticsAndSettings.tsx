import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CheckCircle2, Settings } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

const CHART_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#ec4899'];

export function AdminCatalogueAnalytics({
  onSelectMasterProduct,
}: {
  onSelectMasterProduct?: (id: string) => void;
}) {
  const { isHindi } = useLanguage();
  const [days, setDays] = useState<number>(30);
  const [view3D, setView3D] = useState<boolean>(true);

  const { data, isLoading } = useQuery<{
    kpis: Record<string, number>;
    charts: {
      productsByCategory: Array<{ name: string; count: number }>;
      productsByBrand: Array<{ name: string; count: number }>;
      productsByStatus: Array<{ name: string; value: number }>;
      productsByApprovalStatus: Array<{ name: string; value: number }>;
      topListedProducts: Array<{ _id: string; name: string; sku: string; brand: string; listingsCount: number; retailers: number; wholesalers: number }>;
      retailerVsWholesalerDistribution: Array<{ name: string; value: number }>;
      categorySalesAndGmv: Array<{ name: string; gmvRupees: number; units: number }>;
    };
  }>({
    queryKey: ['admin-catalogue-analytics', days],
    queryFn: async () => (await api.get('/admin/catalogue/analytics', { params: { days } })).data.data,
  });

  if (isLoading || !data) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'कैटलॉग एनालिटिक्स लोड हो रहा है...' : 'Loading Catalogue Analytics...'}
      </Card>
    );
  }

  const kpiCards = [
    { key: 'totalMasterProducts', en: 'Total Master Products', hi: 'कुल मास्टर उत्पाद', tone: 'blue' },
    { key: 'activeMasterProducts', en: 'Active Master Products', hi: 'सक्रिय मास्टर उत्पाद', tone: 'green' },
    { key: 'inactiveProducts', en: 'Inactive / Archived', hi: 'निष्क्रिय / आर्काइव्ड', tone: 'slate' },
    { key: 'pendingApproval', en: 'Pending Approval', hi: 'लंबित मास्टर', tone: 'amber' },
    { key: 'approvedProducts', en: 'Approved Products', hi: 'स्वीकृत उत्पाद', tone: 'green' },
    { key: 'rejectedProducts', en: 'Rejected Products', hi: 'अस्वीकृत उत्पाद', tone: 'red' },
    { key: 'suspendedProducts', en: 'Suspended Products', hi: 'निलंबित उत्पाद', tone: 'red' },
    { key: 'totalCategories', en: 'Total Categories', hi: 'कुल श्रेणियाँ', tone: 'blue' },
    { key: 'totalSubcategories', en: 'Total Subcategories', hi: 'कुल उप-श्रेणियाँ', tone: 'blue' },
    { key: 'totalBrands', en: 'Total Brands', hi: 'कुल ब्रांड', tone: 'slate' },
    { key: 'totalAttributes', en: 'Total Attributes', hi: 'कुल उत्पाद गुण', tone: 'slate' },
    { key: 'totalUnits', en: 'Total Units', hi: 'कुल इकाइयाँ', tone: 'slate' },
    { key: 'totalPackagingTypes', en: 'Packaging Types', hi: 'पैकेजिंग प्रकार', tone: 'slate' },
    { key: 'totalVariants', en: 'Product Variants', hi: 'कुल वेरिएंट', tone: 'blue' },
    { key: 'totalRetailerListings', en: 'Retailer Listings', hi: 'रिटेलर लिस्टिंग', tone: 'green' },
    { key: 'totalWholesalerListings', en: 'Wholesaler Listings', hi: 'थोक लिस्टिंग', tone: 'green' },
    { key: 'productsWithDuplicates', en: 'Duplicate Groups', hi: 'डुप्लिकेट समूह', tone: 'amber' },
    { key: 'productsAwaitingReview', en: 'Awaiting Review Queue', hi: 'समीक्षा कतार', tone: 'amber' },
  ];

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-blue-600" />
            {isHindi ? 'कैटलॉग और उत्पाद प्रदर्शन विश्लेषण' : 'Catalogue Intelligence & Performance Analytics'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi ? '18 रीयल-टाइम कैटलॉग KPI, श्रेणी-वार बिक्री व विक्रेता वितरण' : '18 live MongoDB catalogue KPIs, category GMV & seller adoption'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[7, 30, 90, 0].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`px-2.5 py-1.5 rounded-lg font-bold border ${
                days === d ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              {d === 0 ? (isHindi ? 'सभी' : 'All Time') : `${d}D`}
            </button>
          ))}
          <button
            onClick={() => setView3D((v) => !v)}
            className="px-3 py-1.5 rounded-lg font-bold border border-blue-200 bg-blue-50 text-blue-700"
          >
            {view3D ? (isHindi ? '3D चार्ट दृश्य' : '3D Charts') : isHindi ? '2D चार्ट दृश्य' : '2D Charts'}
          </button>
        </div>
      </Card>

      {/* 18 KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {kpiCards.map((k) => (
          <Card key={k.key} className="p-3">
            <p className="text-[11px] font-semibold text-slate-500">{isHindi ? k.hi : k.en}</p>
            <p className="text-xl font-black text-slate-900 mt-1">{data.kpis[k.key] ?? 0}</p>
          </Card>
        ))}
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-4">
          <h4 className="font-extrabold text-sm text-slate-900 mb-3">
            {isHindi ? 'श्रेणी के अनुसार उत्पाद' : 'Master Products by Category'}
          </h4>
          {view3D ? (
            <Bar3DChart
              data={data.charts.productsByCategory}
              xKey="name"
              series={[{ key: 'count', label: 'Products', color: '#2563eb' }]}
              height={260}
            />
          ) : (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.productsByCategory}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={10} />
                  <YAxis fontSize={10} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h4 className="font-extrabold text-sm text-slate-900 mb-3">
            {isHindi ? 'रिटेलर बनाम थोक विक्रेता लिस्टिंग' : 'Retailer vs Wholesaler Seller Listings'}
          </h4>
          {view3D ? (
            <DonutPie3DChart
              data={data.charts.retailerVsWholesalerDistribution}
              nameKey="name"
              valueKey="value"
              height={260}
            />
          ) : (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.charts.retailerVsWholesalerDistribution} dataKey="value" nameKey="name" outerRadius={90}>
                    {data.charts.retailerVsWholesalerDistribution.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h4 className="font-extrabold text-sm text-slate-900 mb-3">
            {isHindi ? 'ब्रांड के अनुसार उत्पाद' : 'Top Brands in Master Catalogue'}
          </h4>
          {view3D ? (
            <Bar3DChart
              data={data.charts.productsByBrand}
              xKey="name"
              series={[{ key: 'count', label: 'Master SKUs', color: '#7c3aed' }]}
              height={250}
            />
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.productsByBrand}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={10} />
                  <YAxis fontSize={10} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h4 className="font-extrabold text-sm text-slate-900 mb-3">
            {isHindi ? 'श्रेणी-वार बिक्री GMV (₹)' : 'Category-Wise Sales GMV (₹)'}
          </h4>
          {view3D ? (
            <Bar3DChart
              data={data.charts.categorySalesAndGmv}
              xKey="name"
              series={[{ key: 'gmvRupees', label: 'GMV ₹', color: '#16a34a' }]}
              valueFormatter={(v) => formatINR(v * 100)}
              height={250}
            />
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.charts.categorySalesAndGmv}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={10} />
                  <YAxis fontSize={10} />
                  <Tooltip />
                  <Bar dataKey="gmvRupees" fill="#16a34a" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Top Listed Master Products */}
      <Card className="p-4 space-y-3">
        <h4 className="font-extrabold text-sm text-slate-900">
          {isHindi ? 'सर्वाधिक उपयोग किए गए मास्टर उत्पाद' : 'Most Adopted Master Products Across Retailers & Wholesalers'}
        </h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">{isHindi ? 'मास्टर उत्पाद' : 'Master Product'}</th>
                <th className="py-2 pr-3">SKU</th>
                <th className="py-2 pr-3">{isHindi ? 'ब्रांड' : 'Brand'}</th>
                <th className="py-2 pr-3">{isHindi ? 'रिटेलर' : 'Retailers'}</th>
                <th className="py-2 pr-3">{isHindi ? 'थोक विक्रेता' : 'Wholesalers'}</th>
                <th className="py-2 pr-3">{isHindi ? 'कुल लिस्टिंग' : 'Total Listings'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.charts.topListedProducts.map((row) => (
                <tr key={row._id} className="hover:bg-blue-50/40">
                  <td className="py-2 pr-3">
                    {onSelectMasterProduct ? (
                      <button
                        onClick={() => onSelectMasterProduct(row._id)}
                        className="font-bold text-blue-700 hover:underline text-left"
                      >
                        {row.name}
                      </button>
                    ) : (
                      <span className="font-bold">{row.name}</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 font-mono">{row.sku}</td>
                  <td className="py-2 pr-3">{row.brand}</td>
                  <td className="py-2 pr-3">{row.retailers}</td>
                  <td className="py-2 pr-3">{row.wholesalers}</td>
                  <td className="py-2 pr-3">
                    <Badge tone="blue">{row.listingsCount}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function AdminCatalogueSettings({ onNotify }: { onNotify: (msg: string) => void }) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const { data: settings, isLoading } = useQuery({
    queryKey: ['admin-catalogue-settings'],
    queryFn: async () => (await api.get('/admin/catalogue/settings')).data.data,
  });

  const [form, setForm] = useState({
    autoApproveTrustedSellers: false,
    requireBarcodeForMaster: false,
    requireHsnForB2B: true,
    allowSellerCustomImages: true,
    allowRetailerMrpOverride: true,
    requireApprovalForNewRetailerListing: false,
    allowInactiveParentAssignment: false,
    allowMultiLevelCategories: true,
    duplicateDetectionStrictness: 'strict' as 'strict' | 'warn' | 'off',
    defaultTaxClass: 'GST 5%',
    defaultGstBps: '500',
    maxVariantsPerProduct: '25',
  });

  useEffect(() => {
    if (settings) {
      setForm({
        autoApproveTrustedSellers: Boolean(settings.autoApproveTrustedSellers),
        requireBarcodeForMaster: Boolean(settings.requireBarcodeForMaster),
        requireHsnForB2B: settings.requireHsnForB2B !== false,
        allowSellerCustomImages: settings.allowSellerCustomImages !== false,
        allowRetailerMrpOverride: settings.allowRetailerMrpOverride !== false,
        requireApprovalForNewRetailerListing: Boolean(settings.requireApprovalForNewRetailerListing),
        allowInactiveParentAssignment: Boolean(settings.allowInactiveParentAssignment),
        allowMultiLevelCategories: settings.allowMultiLevelCategories !== false,
        duplicateDetectionStrictness: settings.duplicateDetectionStrictness || 'strict',
        defaultTaxClass: settings.defaultTaxClass || 'GST 5%',
        defaultGstBps: String(settings.defaultGstBps ?? 500),
        maxVariantsPerProduct: String(settings.maxVariantsPerProduct ?? 25),
      });
    }
  }, [settings]);

  if (isLoading) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'सेटिंग्स लोड हो रही हैं...' : 'Loading catalogue settings...'}
      </Card>
    );
  }

  const boolFields: Array<{ key: keyof typeof form; en: string; hi: string }> = [
    { key: 'requireBarcodeForMaster', en: 'Require Barcode for New Master Products', hi: 'नए मास्टर उत्पाद के लिए बारकोड अनिवार्य करें' },
    { key: 'requireHsnForB2B', en: 'Require HSN / SAC Compliance for B2B Wholesale', hi: 'B2B थोक उत्पादों के लिए HSN/SAC अनिवार्य करें' },
    { key: 'allowSellerCustomImages', en: 'Allow Seller-Specific Storefront Photos', hi: 'विक्रेताओं को अपनी उत्पाद फ़ोटो जोड़ने की अनुमति दें' },
    { key: 'allowRetailerMrpOverride', en: 'Allow Retailers to Override Master MRP', hi: 'रिटेलर्स को मास्टर MRP बदलने की अनुमति दें' },
    { key: 'requireApprovalForNewRetailerListing', en: 'Require Admin Approval for New Retailer Store Listings', hi: 'नए रिटेलर स्टोर लिस्टिंग हेतु एडमिन स्वीकृति अनिवार्य करें' },
    { key: 'allowMultiLevelCategories', en: 'Support Multi-Level Category Hierarchy', hi: 'बहु-स्तरीय श्रेणी पदानुक्रम सक्षम करें' },
    { key: 'allowInactiveParentAssignment', en: 'Allow Assigning Subcategories Under Inactive Parents', hi: 'निष्क्रिय मुख्य श्रेणी में उप-श्रेणी जोड़ने की अनुमति दें' },
    { key: 'autoApproveTrustedSellers', en: 'Auto-Approve Verified Seller Updates (Non-Duplicate)', hi: 'सत्यापित विक्रेता अपडेट स्वचालित स्वीकृत करें' },
  ];

  return (
    <Card className="p-5 space-y-4">
      <div>
        <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <Settings className="w-5 h-5 text-blue-600" />
          {isHindi ? 'मास्टर कैटलॉग नीति एवं नियंत्रण सेटिंग्स' : 'Master Catalogue Governance & Policy Settings'}
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          {isHindi
            ? 'डुप्लिकेट पहचान सख्ती, कर वर्गीकरण डिफ़ॉल्ट व श्रेणी नियम कॉन्फ़िगर करें।'
            : 'Configure duplicate SKU/barcode enforcement, default tax classes, hierarchy rules & variant limits.'}
        </p>
      </div>

      <form
        className="space-y-4 text-xs"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.put('/admin/catalogue/settings', {
              ...form,
              defaultGstBps: Number(form.defaultGstBps || 500),
              maxVariantsPerProduct: Number(form.maxVariantsPerProduct || 25),
            });
            onNotify(isHindi ? 'कैटलॉग सेटिंग्स सहेजी गईं' : 'Catalogue settings saved');
            await qc.invalidateQueries({ queryKey: ['admin-catalogue-settings'] });
          } catch (err) {
            onNotify(getApiError(err));
          }
        }}
      >
        <div className="grid sm:grid-cols-2 gap-3">
          {boolFields.map((bf) => (
            <label
              key={bf.key}
              className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50/60 cursor-pointer"
            >
              <span className="font-semibold text-slate-800">{isHindi ? bf.hi : bf.en}</span>
              <input
                type="checkbox"
                checked={Boolean(form[bf.key])}
                onChange={(e) => setForm((s) => ({ ...s, [bf.key]: e.target.checked }))}
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          ))}
        </div>

        <div className="grid sm:grid-cols-4 gap-3 pt-2">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">
              {isHindi ? 'डुप्लिकेट पहचान स्तर' : 'Duplicate Detection Mode'}
            </label>
            <select
              value={form.duplicateDetectionStrictness}
              onChange={(e) => setForm((s) => ({ ...s, duplicateDetectionStrictness: e.target.value as 'strict' | 'warn' | 'off' }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            >
              <option value="strict">{isHindi ? 'कड़ा (SKU/बारकोड ब्लॉक)' : 'Strict (Block Duplicates)'}</option>
              <option value="warn">{isHindi ? 'चेतावनी दें' : 'Warn Only'}</option>
              <option value="off">{isHindi ? 'बंद' : 'Off'}</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{isHindi ? 'डिफ़ॉल्ट टैक्स वर्ग' : 'Default Tax Class'}</label>
            <input
              value={form.defaultTaxClass}
              onChange={(e) => setForm((s) => ({ ...s, defaultTaxClass: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{isHindi ? 'डिफ़ॉल्ट GST (bps)' : 'Default GST (bps)'}</label>
            <input
              type="number"
              value={form.defaultGstBps}
              onChange={(e) => setForm((s) => ({ ...s, defaultGstBps: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">{isHindi ? 'अधिकतम वेरिएंट सीमा' : 'Max Variants / Product'}</label>
            <input
              type="number"
              value={form.maxVariantsPerProduct}
              onChange={(e) => setForm((s) => ({ ...s, maxVariantsPerProduct: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
          </div>
        </div>

        <Button type="submit" size="sm">
          <CheckCircle2 className="w-4 h-4" />
          {isHindi ? 'कैटलॉग सेटिंग्स सहेजें' : 'Save Catalogue Settings'}
        </Button>
      </form>
    </Card>
  );
}
