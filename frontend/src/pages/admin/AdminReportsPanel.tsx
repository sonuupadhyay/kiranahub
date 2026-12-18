import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { api } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { downloadRowsAsCsv } from './AdminShared';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatus } from '../../i18n/helpers';

function downloadRowsAsExcelHtml(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const headHtml = headers.map((h) => `<th>${h}</th>`).join('');
  const bodyHtml = rows
    .map(
      (r) =>
        `<tr>${headers
          .map((h) => `<td>${String(r[h] ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</td>`)
          .join('')}</tr>`
    )
    .join('');
  const html = `<html><head><meta charset="UTF-8"/></head><body><table border="1"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></body></html>`;
  const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminReportsPanel({ fromDate, toDate }: { fromDate: string; toDate: string }) {
  const { t, isHindi } = useLanguage();
  const [reportType, setReportType] = useState<'financial' | 'customers' | 'retailers' | 'wholesalers'>('financial');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [status, setStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');

  const repQ = useQuery({
    queryKey: ['admin-enterprise-reports', reportType, fromDate, toDate, city, pincode, status, paymentStatus],
    queryFn: async () =>
      (
        await api.get('/analytics/reports', {
          params: {
            reportType,
            from: fromDate || undefined,
            to: toDate || undefined,
            city: city || undefined,
            pincode: pincode || undefined,
            status: status || undefined,
            paymentStatus: paymentStatus || undefined,
          },
        })
      ).data.data,
  });

  const rows: Record<string, unknown>[] = repQ.data?.rows || [];

  return (
    <Card className="p-5 border border-slate-200/80 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            {isHindi ? 'एंटरप्राइज़ मल्टी-रिपोर्ट्स व एक्सपोर्ट केंद्र' : 'Enterprise Multi-Report & Export Center'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi
              ? 'ग्राहक, खुदरा विक्रेता, थोक विक्रेता और वित्तीय बही-खाता रिपोर्ट (CSV, Excel, PDF)'
              : 'Customer, Retailer, Wholesaler & Financial ledger reports with multi-dimension filters'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => downloadRowsAsCsv(`rashanhub-${reportType}-report.csv`, rows)}>
            <Download className="w-3.5 h-3.5" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => downloadRowsAsExcelHtml(`rashanhub-${reportType}-report.xls`, rows)}>
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel (.xls)
          </Button>
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5" /> {isHindi ? 'PDF प्रिंट' : 'PDF / Print'}
          </Button>
        </div>
      </div>

      {/* Report Category Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl w-fit text-xs font-bold">
        {[
          { id: 'financial', label: isHindi ? 'वित्तीय व ऑर्डर रिपोर्ट' : 'Financial & GMV Report' },
          { id: 'customers', label: isHindi ? 'ग्राहक रिपोर्ट' : 'Customer Report' },
          { id: 'retailers', label: isHindi ? 'खुदरा विक्रेता रिपोर्ट' : 'Retailer Report' },
          { id: 'wholesalers', label: isHindi ? 'थोक विक्रेता रिपोर्ट' : 'Wholesaler Report' },
        ].map((rt) => (
          <button
            key={rt.id}
            type="button"
            onClick={() => setReportType(rt.id as typeof reportType)}
            className={`px-3 py-1.5 rounded-lg transition ${
              reportType === rt.id ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {rt.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
        <input
          value={city}
          onChange={(e) => setCity(e.target.value)}
          placeholder={isHindi ? 'शहर फ़िल्टर (जैसे Bhopal)' : 'Filter City (e.g. Bhopal)'}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
        />
        <input
          value={pincode}
          onChange={(e) => setPincode(e.target.value)}
          placeholder={isHindi ? '6-अंकीय पिनकोड फ़िल्टर' : 'Filter 6-digit Pincode'}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
        >
          <option value="">{isHindi ? 'सभी ऑर्डर स्थितियाँ' : 'All Order Statuses'}</option>
          <option value="pending">{translateStatus('pending', t)}</option>
          <option value="accepted">{translateStatus('accepted', t)}</option>
          <option value="dispatched">{translateStatus('dispatched', t)}</option>
          <option value="delivered">{translateStatus('delivered', t)}</option>
          <option value="cancelled">{translateStatus('cancelled', t)}</option>
        </select>
        <select
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
        >
          <option value="">{isHindi ? 'सभी भुगतान स्थितियाँ' : 'All Payment Statuses'}</option>
          <option value="paid">{translateStatus('paid', t)}</option>
          <option value="pending">{translateStatus('pending', t)}</option>
          <option value="failed">{translateStatus('failed', t)}</option>
          <option value="refunded">{translateStatus('refunded', t)}</option>
        </select>
      </div>

      {/* Report Data Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        {repQ.isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">{t('common:states.loading')}</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {isHindi ? 'चयनित फ़िल्टर के लिए कोई रिपोर्ट डेटा नहीं मिला।' : 'No report rows found for selected filters.'}
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              {reportType === 'financial' && (
                <tr>
                  <th className="p-2.5 text-left">{isHindi ? 'ऑर्डर #' : 'Order #'}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'चैनल' : 'Channel'}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'शहर / पिन' : 'City / Pin'}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'भुगतान' : 'Payment'}</th>
                  <th className="p-2.5 text-left">{t('common:labels.status')}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'सकल' : 'Gross'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'कमीशन' : 'Commission'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'कर' : 'Tax'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'विक्रेता देय' : 'Seller Payable'}</th>
                </tr>
              )}
              {reportType === 'customers' && (
                <tr>
                  <th className="p-2.5 text-left">{isHindi ? 'ग्राहक' : 'Customer'}</th>
                  <th className="p-2.5 text-left">{t('common:labels.mobile')}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'शहर / पिन' : 'City / Pin'}</th>
                  <th className="p-2.5 text-left">{t('common:labels.status')}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'ऑर्डर' : 'Orders'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'कुल खर्च' : 'Total Spend'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'क्रेडिट बकाया' : 'Credit Due'}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'पंजीकरण' : 'Registered'}</th>
                </tr>
              )}
              {(reportType === 'retailers' || reportType === 'wholesalers') && (
                <tr>
                  <th className="p-2.5 text-left">{isHindi ? 'विक्रेता नाम' : 'Seller Name'}</th>
                  <th className="p-2.5 text-left">{isHindi ? 'शहर / पिन' : 'City / Pin'}</th>
                  <th className="p-2.5 text-left">{t('common:labels.status')}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'ऑर्डर' : 'Orders'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'सकल बिक्री' : 'GMV / Rev'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'कमीशन' : 'Commission'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'निपटान' : 'Settled'}</th>
                  <th className="p-2.5 text-right">{isHindi ? 'क्रेडिट सीमा' : 'Credit Issued'}</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => {
                if (reportType === 'financial') {
                  return (
                    <tr key={i}>
                      <td className="p-2.5 font-bold">{String(r.orderNumber)}</td>
                      <td className="p-2.5 uppercase">{String(r.orderType)}</td>
                      <td className="p-2.5">{String(r.city)} ({String(r.pincode)})</td>
                      <td className="p-2.5">{translatePaymentMode(String(r.paymentMode), t)} • {translateStatus(String(r.paymentStatus), t)}</td>
                      <td className="p-2.5"><Badge tone="blue">{translateStatus(String(r.status), t)}</Badge></td>
                      <td className="p-2.5 text-right font-bold">{formatINR(Number(r.grossPaise || 0))}</td>
                      <td className="p-2.5 text-right text-blue-700">{formatINR(Number(r.commissionPaise || 0))}</td>
                      <td className="p-2.5 text-right">{formatINR(Number(r.taxPaise || 0))}</td>
                      <td className="p-2.5 text-right text-emerald-700 font-bold">{formatINR(Number(r.sellerPayablePaise || 0))}</td>
                    </tr>
                  );
                }
                if (reportType === 'customers') {
                  return (
                    <tr key={i}>
                      <td className="p-2.5 font-bold">{String(r.name)}</td>
                      <td className="p-2.5 font-mono">{String(r.mobile)}</td>
                      <td className="p-2.5">{String(r.city)} ({String(r.pincode)})</td>
                      <td className="p-2.5"><Badge tone={r.status === 'active' ? 'green' : 'red'}>{translateStatus(String(r.status), t)}</Badge></td>
                      <td className="p-2.5 text-right">{Number(r.ordersCount || 0)}</td>
                      <td className="p-2.5 text-right font-bold">{formatINR(Number(r.totalSpendPaise || 0))}</td>
                      <td className="p-2.5 text-right text-rose-700">{formatINR(Number(r.creditOutstandingPaise || 0))}</td>
                      <td className="p-2.5">{formatDateIST(String(r.registeredAt))}</td>
                    </tr>
                  );
                }
                return (
                  <tr key={i}>
                    <td className="p-2.5 font-bold">{String(r.name)}</td>
                    <td className="p-2.5">{String(r.city)} ({String(r.pincode)})</td>
                    <td className="p-2.5"><Badge tone={r.approvalStatus === 'approved' ? 'green' : 'amber'}>{translateStatus(String(r.approvalStatus), t)}</Badge></td>
                    <td className="p-2.5 text-right">{Number(r.ordersCount || 0)}</td>
                    <td className="p-2.5 text-right font-bold">{formatINR(Number(r.gmvPaise ?? r.revenuePaise ?? 0))}</td>
                    <td className="p-2.5 text-right text-blue-700">{formatINR(Number(r.commissionPaise || 0))}</td>
                    <td className="p-2.5 text-right text-emerald-700 font-bold">{formatINR(Number(r.settledPaise || 0))}</td>
                    <td className="p-2.5 text-right">{formatINR(Number(r.creditIssuedPaise || 0))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}
