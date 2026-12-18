import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';
import { Card, StatCard } from './ui/Primitives';
import { formatDateIST, formatINR } from '../utils/format';
import { useLanguage } from '../hooks/useLanguage';
import { localizeCatalogText } from '../i18n/helpers';

export function RoleAnalyticsPanel({ role }: { role: 'customer' | 'shopkeeper' | 'wholesaler' }) {
  const { isHindi, language } = useLanguage();
  const { data, isLoading } = useQuery({
    queryKey: [`analytics-${role}`],
    queryFn: async () => (await api.get(`/analytics/${role}`)).data.data,
  });

  if (isLoading) {
    return (
      <Card className="p-6 text-xs text-slate-500">
        {isHindi ? 'रीयल-टाइम एनालिटिक्स लोड हो रहा है...' : 'Loading real-time analytics...'}
      </Card>
    );
  }

  if (!data) return null;

  if (role === 'customer') {
    const util = data.creditUtilization || {};
    const catData = (data.categorySpending || []).map((c: { category: string; amountPaise: number }) => ({
      category: localizeCatalogText(c.category, language),
      rupees: Math.round(c.amountPaise / 100),
    }));
    return (
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">
            {isHindi
              ? 'खर्च, श्रेणियाँ और क्रेडिट उपयोग एनालिटिक्स'
              : 'Spending, Categories & Credit Utilization Analytics'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi
              ? 'सत्यापित ऑर्डर, डिजिटल खाता बही और सक्रिय ऋण अनुसूचियों से लाइव गणना।'
              : 'Live calculations from verified orders, Khata ledgers, and active financing schedules.'}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <StatCard label={isHindi ? 'खाता क्रेडिट सीमा' : 'Khata Credit Limit'} value={formatINR(util.khataLimitPaise)} />
          <StatCard
            label={isHindi ? 'खाता उपयोग' : 'Khata Utilized'}
            value={formatINR(util.khataOutstandingPaise)}
            subtext={`${util.utilizationPct ?? 0}% ${isHindi ? 'उपयोग' : 'utilization'}`}
            tone="amber"
          />
          <StatCard
            label={isHindi ? 'ऋणदाता बकाया' : 'Lender Outstanding (Test)'}
            value={formatINR(util.lenderOutstandingPaise)}
            tone="blue"
          />
        </div>
        {catData.length > 0 && (
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={catData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="category" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="rupees" name={isHindi ? 'खर्च (₹)' : 'Spend (₹)'} fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {(data.upcomingDueDates || []).length > 0 && (
          <div className="space-y-1.5 text-xs">
            <p className="font-bold text-slate-700">
              {isHindi ? 'आगामी खाता भुगतान तिथियाँ' : 'Upcoming Khata Due Dates'}
            </p>
            {data.upcomingDueDates.map((d: { shopName: string; outstandingPaise: number; dueDate: string }, idx: number) => (
              <div key={idx} className="p-2.5 rounded-xl bg-amber-50 border border-amber-100 flex justify-between">
                <span>
                  {d.shopName} • {isHindi ? 'देय तिथि:' : 'Due'} {formatDateIST(d.dueDate)}
                </span>
                <b>{formatINR(d.outstandingPaise)}</b>
              </div>
            ))}
          </div>
        )}
      </Card>
    );
  }

  if (role === 'shopkeeper') {
    const daily = (data.dailySales || []).map((d: { date: string; onlinePaise: number; posPaise: number }) => ({
      date: d.date,
      onlineRupees: Math.round(d.onlinePaise / 100),
      posRupees: Math.round(d.posPaise / 100),
    }));
    const profit = data.profitSummary || {};
    const rec = data.creditRecovery || {};
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <StatCard label={isHindi ? 'कुल दुकान बिक्री' : 'Gross Shop Sales'} value={formatINR(profit.grossSalesPaise)} />
          <StatCard
            label={isHindi ? 'शुद्ध स्टोर देय राशि' : 'Net Store Payable'}
            value={formatINR(profit.netSellerPayablePaise)}
            subtext={`${isHindi ? 'प्लेटफ़ॉर्म शुल्क:' : 'Platform Fee:'} ${formatINR(profit.platformFeesPaise)}`}
            tone="blue"
          />
          <StatCard
            label={isHindi ? 'खाता वसूली' : 'Khata Recovered'}
            value={formatINR(rec.creditRecoveredPaise)}
            subtext={`${isHindi ? 'दिया गया:' : 'Granted:'} ${formatINR(rec.creditGrantedPaise)}`}
          />
          <StatCard
            label={isHindi ? 'कम स्टॉक आइटम' : 'Low-Stock SKUs'}
            value={data.stockReport?.lowStockCount ?? 0}
            subtext={`${isHindi ? 'कुल यूनिट:' : 'Total Units:'} ${data.stockReport?.totalAvailableUnits ?? 0}`}
            tone="amber"
          />
        </div>
        <Card className="p-4">
          <h3 className="text-xs font-extrabold uppercase text-slate-700 mb-3">
            {isHindi ? 'दैनिक ऑनलाइन बनाम POS बिक्री (₹)' : 'Daily Online vs POS Sales (₹)'}
          </h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={daily}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="onlineRupees" name={isHindi ? 'ऑनलाइन ऑर्डर (₹)' : 'Online Orders (₹)'} fill="#2563eb" />
                <Bar dataKey="posRupees" name={isHindi ? 'POS काउंटर (₹)' : 'POS Counter (₹)'} fill="#10b981" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    );
  }

  // Wholesaler analytics
  const buyerData = (data.buyerWiseSales || []).slice(0, 8).map((b: { buyerName: string; totalPaise: number }) => ({
    buyer: b.buyerName,
    rupees: Math.round(b.totalPaise / 100),
  }));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <StatCard label={isHindi ? 'थोक बिक्री (GMV)' : 'Wholesale Sales (GMV)'} value={formatINR(data.wholesaleSalesPaise)} />
        <StatCard label={isHindi ? 'शुद्ध थोक विक्रेता देय' : 'Net Wholesaler Payable'} value={formatINR(data.netSellerPayablePaise)} tone="blue" />
        <StatCard label={isHindi ? 'बकाया सप्लायर क्रेडिट' : 'Supplier Credit Due'} value={formatINR(data.outstandingSummary?.totalSupplierCreditDuePaise)} tone="amber" />
        <StatCard
          label={isHindi ? 'डिस्पैच / दावे' : 'Dispatched / Claims'}
          value={`${data.dispatchSummary?.dispatched ?? 0} / ${data.returnsCount ?? 0}`}
          subtext={`POs: ${data.purchaseOrdersCount ?? 0}`}
        />
      </div>
      {buyerData.length > 0 && (
        <Card className="p-4">
          <h3 className="text-xs font-extrabold uppercase text-slate-700 mb-3">
            {isHindi ? 'शीर्ष बिज़नेस खरीदार (₹)' : 'Top Business Buyers (₹)'}
          </h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={buyerData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="buyer" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="rupees" name={isHindi ? 'बिक्री (₹)' : 'Sales (₹)'} fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}
    </div>
  );
}
