import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Hash,
  IndianRupee,
  Loader2,
  Palette,
  Percent,
  RefreshCw,
  Search,
  Send,
  Settings,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';

export type InvoiceSubmenuMode =
  | 'invoices_dashboard'
  | 'invoices_all'
  | 'invoices_tax'
  | 'invoices_proforma'
  | 'invoices_challans'
  | 'invoices_credit_notes'
  | 'invoices_debit_notes'
  | 'invoices_gst'
  | 'invoices_series'
  | 'invoices_pending'
  | 'invoices_paid'
  | 'invoices_unpaid'
  | 'invoices_partial'
  | 'invoices_overdue'
  | 'invoices_cancelled'
  | 'invoices_templates'
  | 'invoices_reports'
  | 'invoices_settings';

const SUBMENU_TABS: Array<{ id: InvoiceSubmenuMode; en: string; hi: string }> = [
  { id: 'invoices_dashboard', en: 'Invoice Dashboard', hi: 'चालान डैशबोर्ड' },
  { id: 'invoices_all', en: 'All Invoices', hi: 'सभी चालान' },
  { id: 'invoices_tax', en: 'Tax Invoices', hi: 'टैक्स चालान' },
  { id: 'invoices_proforma', en: 'Proforma Invoices', hi: 'प्रोफ़ॉर्मा चालान' },
  { id: 'invoices_challans', en: 'Delivery Challans', hi: 'डिलीवरी चालान' },
  { id: 'invoices_credit_notes', en: 'Credit Notes', hi: 'क्रेडिट नोट' },
  { id: 'invoices_debit_notes', en: 'Debit Notes', hi: 'डेबिट नोट' },
  { id: 'invoices_gst', en: 'GST Management', hi: 'GST प्रबंधन' },
  { id: 'invoices_series', en: 'Number Series', hi: 'संख्या श्रृंखला' },
  { id: 'invoices_pending', en: 'Pending Generation', hi: 'लंबित निर्माण' },
  { id: 'invoices_paid', en: 'Paid Invoices', hi: 'भुगतान पूर्ण' },
  { id: 'invoices_unpaid', en: 'Unpaid Invoices', hi: 'अवैतनिक चालान' },
  { id: 'invoices_partial', en: 'Partially Paid', hi: 'आंशिक भुगतान' },
  { id: 'invoices_overdue', en: 'Overdue Invoices', hi: 'अतिदेय चालान' },
  { id: 'invoices_cancelled', en: 'Cancelled', hi: 'रद्द चालान' },
  { id: 'invoices_templates', en: 'Templates', hi: 'टेम्पलेट्स' },
  { id: 'invoices_reports', en: 'Tax Reports', hi: 'कर रिपोर्ट' },
  { id: 'invoices_settings', en: 'Invoice Settings', hi: 'चालान सेटिंग्स' },
];

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: string | Date): string {
  if (!d) return '—';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

interface InvRow {
  _id: string;
  invoiceNumber: string;
  documentType: string;
  orderNumber?: string;
  orderId?: string;
  supplyType?: string;
  placeOfSupply?: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  amountPaidPaise?: number;
  remainingPaise?: number;
  status: string;
  effectivePaymentStatus?: string;
  convertedToTaxInvoiceId?: string;
  dueDate?: string;
  createdAt: string;
  buyerTaxInfo?: { name?: string; gstin?: string; mobile?: string };
}

export function WholesalerInvoicesModule({
  mode = 'invoices_dashboard',
  onNavigateTab,
  notify,
}: {
  mode?: InvoiceSubmenuMode;
  onNavigateTab?: (nextTab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const L = (en: string, hi: string) => (isHindi ? hi : en);
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [buyerFilter, setBuyerFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteModal, setNoteModal] = useState<{ kind: 'credit' | 'debit'; originalInvoiceId: string; invoiceNumber: string; taxableInr: string; gstRateBps: string; reason: string } | null>(null);
  const [payModal, setPayModal] = useState<{ invoiceId: string; invoiceNumber: string; remainingInr: string; amountInr: string; ref: string } | null>(null);
  const [gstForm, setGstForm] = useState({ supplierGstin: '', legalName: '', registeredAddress: '', state: '', stateCode: '', registrationType: 'regular' as 'regular' | 'composition' | 'unregistered', blockIssueOnMissingHsn: false });
  const [hsnForm, setHsnForm] = useState({ code: '', description: '', gstBps: '500', cessBps: '0', taxCategory: 'taxable' as 'taxable' | 'exempt' | 'nil_rated' | 'non_gst' });
  const [seriesForm, setSeriesForm] = useState({ documentType: 'tax_invoice' as const, prefix: 'RH-INV', suffix: '', financialYear: '2026-27', startingNumber: '1001', padding: '4' });

  const apiFilters = useMemo(() => {
    const p: Record<string, string> = {};
    if (mode === 'invoices_tax') p.documentType = 'tax_invoice';
    else if (mode === 'invoices_proforma') p.documentType = 'proforma_invoice';
    else if (mode === 'invoices_challans') p.documentType = 'delivery_challan';
    else if (mode === 'invoices_credit_notes') p.documentType = 'credit_note';
    else if (mode === 'invoices_debit_notes') p.documentType = 'debit_note';
    else if (mode === 'invoices_paid') p.paymentStatus = 'paid';
    else if (mode === 'invoices_unpaid') p.paymentStatus = 'unpaid';
    else if (mode === 'invoices_partial') p.paymentStatus = 'partially_paid';
    else if (mode === 'invoices_overdue') p.paymentStatus = 'overdue';
    else if (mode === 'invoices_cancelled') p.status = 'cancelled';
    if (search.trim()) p.search = search.trim();
    if (buyerFilter) p.buyerId = buyerFilter;
    if (fromDate) p.from = fromDate;
    if (toDate) p.to = toDate;
    return p;
  }, [mode, search, buyerFilter, fromDate, toDate]);

  const { data: dashData, isLoading, refetch } = useQuery({
    queryKey: ['ws-invoices', apiFilters],
    queryFn: async () => (await api.get('/wholesalers/invoices/dashboard', { params: apiFilters })).data.data,
    refetchInterval: 25_000,
  });

  const { data: pendingOrders = [], refetch: refetchPending } = useQuery({
    queryKey: ['ws-invoices', 'pending-orders'],
    queryFn: async () => (await api.get('/wholesalers/invoices/pending-orders')).data.data,
    enabled: ['invoices_pending', 'invoices_dashboard', 'invoices_tax', 'invoices_proforma', 'invoices_challans'].includes(mode),
  });

  const { data: gstReport } = useQuery({
    queryKey: ['ws-invoices', 'gst-report'],
    queryFn: async () => (await api.get('/wholesalers/invoices/reports/gst')).data.data,
    enabled: mode === 'invoices_reports',
  });

  const { data: detailData, isLoading: detailLoading } = useQuery({
    queryKey: ['ws-invoices', 'detail', selectedId],
    queryFn: async () => (await api.get(`/wholesalers/invoices/${selectedId}`)).data.data,
    enabled: !!selectedId,
  });

  const taxCfg = dashData?.taxConfig;
  React.useEffect(() => {
    if (!taxCfg) return;
    setGstForm({
      supplierGstin: taxCfg.supplierGstin || '',
      legalName: taxCfg.legalName || '',
      registeredAddress: taxCfg.registeredAddress || '',
      state: taxCfg.state || '',
      stateCode: taxCfg.stateCode || '',
      registrationType: taxCfg.registrationType || 'regular',
      blockIssueOnMissingHsn: Boolean(taxCfg.settings?.blockIssueOnMissingHsn),
    });
  }, [taxCfg?._id, taxCfg?.updatedAt]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['ws-invoices'] });
    qc.invalidateQueries({ queryKey: ['ws-erp-invoices'] });
    qc.invalidateQueries({ queryKey: ['ws-b2b-orders'] });
  };

  const downloadBlob = async (url: string, filename: string) => {
    try {
      const res = await api.get(url, { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch {
      notify(L('Download failed', 'डाउनलोड विफल'));
    }
  };

  const k = dashData?.kpis;
  const kpiCards = useMemo(() => {
    if (!k) return [];
    return [
      { id: 'tot', label: L('Total Invoices', 'कुल चालान'), val: String(k.totalInvoices), tab: 'invoices_tax' as InvoiceSubmenuMode, tone: 'from-blue-50 to-indigo-50 border-blue-200 text-blue-900' },
      { id: 'tod', label: L("Today's Invoices", 'आज के चालान'), val: String(k.todaysInvoices), tab: 'invoices_tax' as InvoiceSubmenuMode, tone: 'from-sky-50 to-cyan-50 border-sky-200 text-sky-900' },
      { id: 'val', label: L('Total Invoice Value', 'कुल चालान मूल्य'), val: fmtInr(k.totalInvoiceValuePaise), tab: 'invoices_all' as InvoiceSubmenuMode, tone: 'from-emerald-50 to-teal-50 border-emerald-200 text-emerald-950' },
      { id: 'taxable', label: L('Taxable Amount', 'कर योग्य राशि'), val: fmtInr(k.taxableAmountPaise), tab: 'invoices_reports' as InvoiceSubmenuMode, tone: 'from-slate-50 to-gray-100 border-slate-200 text-slate-900' },
      { id: 'gst', label: L('Total GST Charged', 'कुल GST राशि'), val: fmtInr(k.totalGstPaise), tab: 'invoices_gst' as InvoiceSubmenuMode, tone: 'from-indigo-50 to-violet-50 border-indigo-200 text-indigo-900' },
      { id: 'paid', label: L('Paid Amount', 'प्राप्त भुगतान'), val: fmtInr(k.paidAmountPaise), tab: 'invoices_paid' as InvoiceSubmenuMode, tone: 'from-green-50 to-emerald-50 border-green-200 text-green-900' },
      { id: 'unpaid', label: L('Unpaid Amount', 'अवैतनिक राशि'), val: fmtInr(k.unpaidAmountPaise), tab: 'invoices_unpaid' as InvoiceSubmenuMode, tone: 'from-amber-50 to-yellow-50 border-amber-200 text-amber-900' },
      { id: 'part', label: L('Partially Paid Due', 'आंशिक बकाया'), val: fmtInr(k.partiallyPaidAmountPaise), tab: 'invoices_partial' as InvoiceSubmenuMode, tone: 'from-orange-50 to-amber-50 border-orange-200 text-orange-900' },
      { id: 'over', label: L('Overdue Amount', 'अतिदेय राशि'), val: fmtInr(k.overdueAmountPaise), tab: 'invoices_overdue' as InvoiceSubmenuMode, tone: 'from-rose-50 to-red-50 border-rose-200 text-rose-900' },
      { id: 'cn', label: L('Credit Notes', 'क्रेडिट नोट'), val: String(k.totalCreditNotes), tab: 'invoices_credit_notes' as InvoiceSubmenuMode, tone: 'from-pink-50 to-rose-50 border-pink-200 text-pink-900' },
      { id: 'dn', label: L('Debit Notes', 'डेबिट नोट'), val: String(k.totalDebitNotes), tab: 'invoices_debit_notes' as InvoiceSubmenuMode, tone: 'from-purple-50 to-violet-50 border-purple-200 text-purple-900' },
      { id: 'dc', label: L('Delivery Challans', 'डिलीवरी चालान'), val: String(k.totalDeliveryChallans), tab: 'invoices_challans' as InvoiceSubmenuMode, tone: 'from-cyan-50 to-sky-50 border-cyan-200 text-cyan-900' },
      { id: 'pend', label: L('Pending Generation', 'निर्माण लंबित'), val: String(k.pendingInvoiceGeneration), tab: 'invoices_pending' as InvoiceSubmenuMode, tone: 'from-yellow-50 to-orange-50 border-yellow-200 text-yellow-900' },
    ];
  }, [k, isHindi]);

  const invoices: InvRow[] = dashData?.invoices || [];

  return (
    <div className="space-y-5">
      {/* 18 Submenu Pills */}
      <div className="bg-white/90 backdrop-blur rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => onNavigateTab?.(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                mode === t.id ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {L(t.en, t.hi)}
            </button>
          ))}
        </div>
      </div>

      {/* 13 Live KPIs */}
      {kpiCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {kpiCards.map((c) => (
            <button
              key={c.id}
              onClick={() => onNavigateTab?.(c.tab)}
              className={`text-left p-3.5 rounded-2xl border bg-gradient-to-br ${c.tone} hover:shadow-md transition-all`}
            >
              <div className="text-[11px] font-semibold opacity-80 truncate">{c.label}</div>
              <div className="text-lg font-extrabold mt-1">{c.val}</div>
            </button>
          ))}
        </div>
      )}

      {/* GST MANAGEMENT */}
      {(mode === 'invoices_gst' || mode === 'invoices_settings') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Percent className="w-4 h-4 text-blue-600" />
              {mode === 'invoices_settings' ? L('Invoice & Tax Policy Settings', 'चालान व कर नीति सेटिंग्स') : L('GST Registration & Supply Configuration', 'GST पंजीकरण व आपूर्ति नियम')}
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div><label className="font-bold block mb-1">{L('Supplier GSTIN', 'सप्लायर GSTIN')}</label><input value={gstForm.supplierGstin} onChange={(e) => setGstForm({ ...gstForm, supplierGstin: e.target.value })} className="w-full px-3 py-2 rounded-xl border uppercase font-mono" /></div>
              <div><label className="font-bold block mb-1">{L('Registration Type', 'पंजीकरण प्रकार')}</label><select value={gstForm.registrationType} onChange={(e) => setGstForm({ ...gstForm, registrationType: e.target.value as typeof gstForm.registrationType })} className="w-full px-3 py-2 rounded-xl border bg-white"><option value="regular">Regular GST</option><option value="composition">Composition</option><option value="unregistered">Unregistered</option></select></div>
              <div><label className="font-bold block mb-1">{L('Legal Name', 'कानूनी नाम')}</label><input value={gstForm.legalName} onChange={(e) => setGstForm({ ...gstForm, legalName: e.target.value })} className="w-full px-3 py-2 rounded-xl border" /></div>
              <div><label className="font-bold block mb-1">{L('Registered State & Code', 'राज्य व कोड')}</label><div className="flex gap-1.5"><input value={gstForm.state} onChange={(e) => setGstForm({ ...gstForm, state: e.target.value })} className="flex-1 px-2.5 py-2 rounded-xl border" /><input value={gstForm.stateCode} onChange={(e) => setGstForm({ ...gstForm, stateCode: e.target.value })} className="w-16 px-2.5 py-2 rounded-xl border" /></div></div>
            </div>
            <input value={gstForm.registeredAddress} onChange={(e) => setGstForm({ ...gstForm, registeredAddress: e.target.value })} placeholder={L('Registered Business Address', 'पंजीकृत पता')} className="w-full px-3 py-2 rounded-xl border" />
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={gstForm.blockIssueOnMissingHsn} onChange={(e) => setGstForm({ ...gstForm, blockIssueOnMissingHsn: e.target.checked })} />
              {L('Block Tax Invoice issuance if HSN/SAC code missing', 'HSN/SAC कोड न होने पर टैक्स चालान रोकें')}
            </label>
            <button
              onClick={async () => {
                try {
                  await api.patch('/wholesalers/invoices/tax/config', {
                    supplierGstin: gstForm.supplierGstin,
                    legalName: gstForm.legalName,
                    registeredAddress: gstForm.registeredAddress,
                    state: gstForm.state,
                    stateCode: gstForm.stateCode,
                    registrationType: gstForm.registrationType,
                    settings: { blockIssueOnMissingHsn: gstForm.blockIssueOnMissingHsn },
                  });
                  invalidateAll();
                  notify(L('GST configuration saved', 'GST कॉन्फ़िगरेशन सहेजा गया'));
                } catch (e: unknown) {
                  const err = e as { response?: { data?: { message?: string } } };
                  notify(err.response?.data?.message || L('Invalid GST configuration', 'अमान्य GST कॉन्फ़िगरेशन'));
                }
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold"
            >
              <Settings className="w-3.5 h-3.5 inline mr-1" /> {L('Save GST Config', 'GST नियम सहेजें')}
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">{L('HSN / SAC Tax Classification Master', 'HSN / SAC कर मास्टर')}</h3>
            <div className="grid grid-cols-5 gap-2">
              <input value={hsnForm.code} onChange={(e) => setHsnForm({ ...hsnForm, code: e.target.value })} placeholder="HSN" className="px-2.5 py-2 rounded-xl border" />
              <input value={hsnForm.description} onChange={(e) => setHsnForm({ ...hsnForm, description: e.target.value })} placeholder={L('Description', 'विवरण')} className="col-span-2 px-2.5 py-2 rounded-xl border" />
              <select value={hsnForm.gstBps} onChange={(e) => setHsnForm({ ...hsnForm, gstBps: e.target.value })} className="px-2 py-2 rounded-xl border bg-white"><option value="0">0%</option><option value="500">5%</option><option value="1200">12%</option><option value="1800">18%</option><option value="2800">28%</option></select>
              <button
                onClick={async () => {
                  await api.post('/wholesalers/invoices/tax/hsn', { ...hsnForm, gstBps: Number(hsnForm.gstBps), cessBps: Number(hsnForm.cessBps || 0) });
                  setHsnForm({ code: '', description: '', gstBps: '500', cessBps: '0', taxCategory: 'taxable' });
                  invalidateAll();
                  notify(L('HSN rule saved', 'HSN नियम सहेजा गया'));
                }}
                className="px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold"
              >
                {L('Save', 'जोड़ें')}
              </button>
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5">
              {(taxCfg?.hsnMaster || []).map((h: { code: string; description: string; gstBps: number; taxCategory: string }) => (
                <div key={h.code} className="p-2 rounded-xl bg-slate-50 border flex justify-between">
                  <span><b>{h.code}</b> — {h.description}</span>
                  <span className="font-bold">{h.gstBps / 100}% ({h.taxCategory})</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* INVOICE NUMBER SERIES */}
      {mode === 'invoices_series' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><Hash className="w-4 h-4 text-blue-600" /> {L('Concurrency-Safe Invoice Number Series', 'चालान संख्या श्रृंखला')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <select value={seriesForm.documentType} onChange={(e) => setSeriesForm({ ...seriesForm, documentType: e.target.value as typeof seriesForm.documentType })} className="px-3 py-2 rounded-xl border bg-white">
              <option value="tax_invoice">Tax Invoice</option>
              <option value="proforma_invoice">Proforma Invoice</option>
              <option value="delivery_challan">Delivery Challan</option>
              <option value="credit_note">Credit Note</option>
              <option value="debit_note">Debit Note</option>
            </select>
            <input value={seriesForm.prefix} onChange={(e) => setSeriesForm({ ...seriesForm, prefix: e.target.value })} placeholder="Prefix" className="px-3 py-2 rounded-xl border uppercase" />
            <input value={seriesForm.financialYear} onChange={(e) => setSeriesForm({ ...seriesForm, financialYear: e.target.value })} placeholder="2026-27" className="px-3 py-2 rounded-xl border" />
            <input value={seriesForm.startingNumber} onChange={(e) => setSeriesForm({ ...seriesForm, startingNumber: e.target.value })} type="number" placeholder="Start #" className="px-3 py-2 rounded-xl border" />
            <input value={seriesForm.padding} onChange={(e) => setSeriesForm({ ...seriesForm, padding: e.target.value })} type="number" placeholder="Pad" className="px-3 py-2 rounded-xl border" />
            <button
              onClick={async () => {
                await api.post('/wholesalers/invoices/series', {
                  ...seriesForm,
                  startingNumber: Number(seriesForm.startingNumber || 1),
                  padding: Number(seriesForm.padding || 4),
                });
                invalidateAll();
                notify(L('Number series activated', 'नई संख्या श्रृंखला सक्रिय'));
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold"
            >
              {L('Activate Series', 'सक्रिय करें')}
            </button>
          </div>
          <div className="space-y-1.5">
            {(dashData?.seriesList || []).map((s: { _id: string; documentType: string; prefix: string; financialYear: string; currentSeq: number; padding: number; isActive: boolean }) => (
              <div key={s._id} className="p-2.5 rounded-xl bg-slate-50 border flex justify-between items-center">
                <span><b className="uppercase">{s.documentType.replace(/_/g, ' ')}</b> · {s.prefix}-{s.financialYear.replace('-', '')}-{String(s.currentSeq).padStart(s.padding || 4, '0')}</span>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${s.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>{s.isActive ? 'ACTIVE' : 'HISTORICAL'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* INVOICE TEMPLATES */}
      {mode === 'invoices_templates' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          {(taxCfg?.invoiceTemplates || []).map((tpl: { templateCode: string; name: string; accentColor: string; declarationText: string; isDefault: boolean }) => (
            <div key={tpl.templateCode} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
              <div className="flex justify-between items-center">
                <h4 className="font-extrabold text-sm flex items-center gap-2"><Palette className="w-4 h-4 text-blue-600" /> {tpl.name}</h4>
                {tpl.isDefault && <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">DEFAULT</span>}
              </div>
              <div className="text-slate-500">Code: {tpl.templateCode}</div>
              <div className="p-3 rounded-xl bg-slate-50 border text-slate-700">{tpl.declarationText}</div>
            </div>
          ))}
        </div>
      )}

      {/* GST TAX REPORTS */}
      {mode === 'invoices_reports' && gstReport && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><BarChart3 className="w-4 h-4 text-blue-600" /> {L('GST Outward Supply & HSN Summary Report', 'GST आउटवर्ड सप्लाई व HSN रिपोर्ट')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border"><div>Taxable Value</div><b className="text-sm">{fmtInr(gstReport.grossOutwardSupplyTaxablePaise)}</b></div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-100"><div>CGST</div><b className="text-sm">{fmtInr(gstReport.grossOutwardCgstPaise)}</b></div>
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100"><div>SGST</div><b className="text-sm">{fmtInr(gstReport.grossOutwardSgstPaise)}</b></div>
            <div className="p-3 rounded-xl bg-violet-50 border border-violet-100"><div>IGST</div><b className="text-sm">{fmtInr(gstReport.grossOutwardIgstPaise)}</b></div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><div>CN Reduction</div><b className="text-sm">{fmtInr(gstReport.creditNoteTaxReductionPaise)}</b></div>
          </div>
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b"><tr><th className="p-2.5">HSN</th><th className="p-2.5">Qty</th><th className="p-2.5">Taxable</th><th className="p-2.5">CGST</th><th className="p-2.5">SGST</th><th className="p-2.5">IGST</th></tr></thead>
            <tbody className="divide-y">
              {(gstReport.hsnSummary || []).map((h: { hsnCode: string; quantity: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }) => (
                <tr key={h.hsnCode}><td className="p-2.5 font-bold">{h.hsnCode}</td><td className="p-2.5">{h.quantity}</td><td className="p-2.5">{fmtInr(h.taxablePaise)}</td><td className="p-2.5">{fmtInr(h.cgstPaise)}</td><td className="p-2.5">{fmtInr(h.sgstPaise)}</td><td className="p-2.5">{fmtInr(h.igstPaise)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* PENDING INVOICE GENERATION */}
      {mode === 'invoices_pending' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-extrabold text-slate-900">{L('Confirmed B2B Orders Pending Tax Invoice', 'टैक्स चालान लंबित B2B ऑर्डर')}</h3>
            <button onClick={() => refetchPending()} className="px-3 py-1 rounded-lg bg-slate-100 font-bold"><RefreshCw className="w-3.5 h-3.5 inline mr-1" /> {L('Refresh', 'रीफ़्रेश')}</button>
          </div>
          {pendingOrders.length === 0 ? (
            <div className="py-8 text-center text-slate-500">{L('All eligible B2B orders have invoices.', 'सभी पात्र ऑर्डर का चालान बन चुका है।')}</div>
          ) : (
            <div className="space-y-2">
              {pendingOrders.map((o: { _id: string; orderNumber: string; status: string; totalPaise: number; buyerId?: { fullName?: string } }) => (
                <div key={o._id} className="p-3 rounded-xl bg-slate-50 border flex flex-wrap justify-between items-center gap-2">
                  <div><b>{o.orderNumber}</b> · {o.buyerId?.fullName || 'Retailer'} · {fmtInr(o.totalPaise)} · <span className="uppercase text-slate-500">{o.status}</span></div>
                  <div className="flex gap-1.5">
                    <button onClick={async () => { await api.post('/wholesalers/invoices/proforma', { orderId: o._id }); invalidateAll(); notify(L('Proforma generated', 'प्रोफ़ॉर्मा बना')); }} className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-bold">{L('Proforma', 'प्रोफ़ॉर्मा')}</button>
                    <button onClick={async () => { await api.post('/wholesalers/invoices/tax-invoice', { orderId: o._id }); invalidateAll(); notify(L('Tax Invoice issued', 'टैक्स चालान जारी')); }} className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold"><FilePlus2 className="w-3.5 h-3.5 inline mr-1" /> {L('Issue Tax Invoice', 'टैक्स चालान जारी करें')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MAIN FILTERABLE DOCUMENTS TABLE */}
      {!['invoices_gst', 'invoices_settings', 'invoices_series', 'invoices_templates', 'invoices_reports', 'invoices_pending'].includes(mode) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                {L('Invoices, Proforma, Challans & GST Notes', 'चालान, प्रोफ़ॉर्मा, डिलीवरी चालान व GST नोट')}
              </h2>
              <div className="flex gap-2">
                <button onClick={() => refetch()} className="px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-bold"><RefreshCw className="w-3.5 h-3.5 inline mr-1" /> {L('Refresh', 'रीफ़्रेश')}</button>
                <button onClick={() => downloadBlob('/wholesalers/invoices/dashboard?export=csv', 'wholesaler-invoices.csv')} className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800"><Download className="w-3.5 h-3.5 inline mr-1" /> CSV</button>
                <button onClick={() => downloadBlob('/wholesalers/invoices/dashboard?export=xlsx', 'wholesaler-invoices.xlsx')} className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800"><FileSpreadsheet className="w-3.5 h-3.5 inline mr-1" /> Excel</button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="relative sm:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('Search Invoice No, Order ID, Retailer, GSTIN...', 'चालान नं, ऑर्डर ID, खुदरा विक्रेता खोजें...')} className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border" />
              </div>
              <select value={buyerFilter} onChange={(e) => setBuyerFilter(e.target.value)} className="px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="">{L('All Retailers', 'सभी खुदरा विक्रेता')}</option>
                {(dashData?.retailersMeta || []).map((r: { buyerId: string; businessName: string }) => <option key={r.buyerId} value={r.buyerId}>{r.businessName}</option>)}
              </select>
              <div className="flex gap-1.5">
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border" />
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border" />
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : invoices.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No invoice documents match these filters.', 'इन फ़िल्टर के लिए कोई दस्तावेज़ नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                  <tr>
                    <th className="px-4 py-3">{L('Document No & Type', 'दस्तावेज़ नं व प्रकार')}</th>
                    <th className="px-4 py-3">{L('Retailer & Supply', 'खुदरा विक्रेता व आपूर्ति')}</th>
                    <th className="px-4 py-3">{L('Taxable & GST', 'कर योग्य व GST')}</th>
                    <th className="px-4 py-3">{L('Total & Paid', 'कुल व भुगतान')}</th>
                    <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.map((inv) => (
                    <tr key={inv._id} className="hover:bg-blue-50/30">
                      <td className="px-4 py-3">
                        <button onClick={() => setSelectedId(inv._id)} className="font-extrabold text-blue-700 hover:underline">{inv.invoiceNumber}</button>
                        <div className="text-[11px] uppercase text-slate-500">{inv.documentType.replace(/_/g, ' ')} · {inv.orderNumber || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{inv.buyerTaxInfo?.name || 'Retailer'}</div>
                        <div className="text-[11px] text-slate-500">{inv.buyerTaxInfo?.gstin || 'Unreg'} · {inv.supplyType || 'intra_state'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{fmtInr(inv.subtotalPaise)}</div>
                        <div className="text-[11px] text-slate-500">GST {fmtInr(inv.taxPaise)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-extrabold">{fmtInr(inv.totalPaise)}</div>
                        <div className="text-[11px] text-emerald-700">{L('Paid', 'भुगतान')}: {fmtInr(inv.amountPaidPaise)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold uppercase bg-blue-50 text-blue-800 border border-blue-200">{inv.status}</span>{' '}
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">{inv.effectivePaymentStatus}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <button onClick={() => downloadBlob(`/wholesalers/invoices/${inv._id}/pdf`, `${inv.invoiceNumber}.pdf`)} className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold">PDF</button>
                          <button onClick={async () => { await api.post(`/wholesalers/invoices/${inv._id}/send`, { channel: 'in_app' }); invalidateAll(); notify(L('Invoice sent to retailer', 'चालान खुदरा विक्रेता को भेजा गया')); }} className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold"><Send className="w-3 h-3 inline mr-1" /> {L('Send', 'भेजें')}</button>
                          <button onClick={() => setSelectedId(inv._id)} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold"><Eye className="w-3 h-3 inline mr-1" /> {L('Details', 'विवरण')}</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Invoice Detail 14-Section Modal */}
      {selectedId && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-slate-50 rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 text-xs shadow-2xl border">
            <div className="flex justify-between items-center bg-white p-4 rounded-2xl border">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">{detailData?.invoice?.invoiceNumber || L('Loading...', 'लोड हो रहा है...')}</h3>
                <p className="text-slate-500">{detailData?.invoice?.documentType === 'proforma_invoice' ? 'PROFORMA INVOICE — NOT A TAX INVOICE' : detailData?.invoice?.documentType}</p>
              </div>
              <div className="flex gap-2">
                {detailData?.invoice && (
                  <button onClick={() => downloadBlob(`/wholesalers/invoices/${detailData.invoice._id}/pdf`, `${detailData.invoice.invoiceNumber}.pdf`)} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold"><Download className="w-3.5 h-3.5 inline mr-1" /> PDF</button>
                )}
                <button onClick={() => setSelectedId(null)} className="p-2 rounded-xl bg-slate-100"><X className="w-4 h-4" /></button>
              </div>
            </div>

            {detailLoading || !detailData?.invoice ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-white p-4 rounded-2xl border space-y-1">
                    <div className="font-extrabold">2. Wholesaler Details</div>
                    <div><b>{detailData.invoice.sellerTaxInfo?.companyName}</b></div>
                    <div>GSTIN: {detailData.invoice.sellerTaxInfo?.gstin || 'Unregistered'}</div>
                    <div>{detailData.invoice.sellerTaxInfo?.address} ({detailData.invoice.sellerTaxInfo?.state})</div>
                  </div>
                  <div className="bg-white p-4 rounded-2xl border space-y-1">
                    <div className="font-extrabold">3. Retailer Details</div>
                    <div><b>{detailData.invoice.buyerTaxInfo?.name}</b></div>
                    <div>GSTIN: {detailData.invoice.buyerTaxInfo?.gstin || 'Unregistered'}</div>
                    <div>{detailData.invoice.buyerTaxInfo?.address}</div>
                  </div>
                  <div className="bg-white p-4 rounded-2xl border space-y-1">
                    <div className="font-extrabold">5 & 7. Tax & Payment Summary</div>
                    <div>Supply: <b>{detailData.invoice.supplyType}</b> · Place: {detailData.invoice.placeOfSupply}</div>
                    <div>CGST {fmtInr(detailData.invoice.cgstPaise)} · SGST {fmtInr(detailData.invoice.sgstPaise)} · IGST {fmtInr(detailData.invoice.igstPaise)}</div>
                    <div className="text-sm font-extrabold text-emerald-700">Total {fmtInr(detailData.invoice.totalPaise)} · Paid {fmtInr(detailData.invoice.amountPaidPaise)}</div>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-2xl border overflow-x-auto">
                  <div className="font-extrabold mb-2">4. Product Lines & GST Breakdown</div>
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b"><tr><th className="p-2">Product</th><th className="p-2">HSN</th><th className="p-2">Qty</th><th className="p-2">Rate</th><th className="p-2">Taxable</th><th className="p-2">GST</th><th className="p-2">Total</th></tr></thead>
                    <tbody className="divide-y">
                      {(detailData.invoice.items || []).map((i: { name: string; hsnCode?: string; quantity: number; unit?: string; unitPricePaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; lineTotalPaise: number }, idx: number) => (
                        <tr key={idx}><td className="p-2 font-semibold">{i.name}</td><td className="p-2">{i.hsnCode || '-'}</td><td className="p-2">{i.quantity} {i.unit}</td><td className="p-2">{fmtInr(i.unitPricePaise)}</td><td className="p-2">{fmtInr(i.taxablePaise)}</td><td className="p-2">{fmtInr((i.cgstPaise || 0) + (i.sgstPaise || 0) + (i.igstPaise || 0))}</td><td className="p-2 font-bold">{fmtInr(i.lineTotalPaise)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Action Strip */}
                <div className="bg-white p-4 rounded-2xl border flex flex-wrap gap-2">
                  {detailData.invoice.documentType === 'proforma_invoice' && !detailData.invoice.convertedToTaxInvoiceId && (
                    <button onClick={async () => { await api.post(`/wholesalers/invoices/proforma/${detailData.invoice._id}/convert`); invalidateAll(); setSelectedId(null); notify(L('Converted to Tax Invoice', 'टैक्स चालान में बदला गया')); }} className="px-3 py-2 rounded-xl bg-blue-600 text-white font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" /> {L('Convert Proforma to Tax Invoice', 'टैक्स चालान में बदलें')}
                    </button>
                  )}
                  {detailData.invoice.documentType === 'tax_invoice' && detailData.invoice.status !== 'cancelled' && (
                    <>
                      <button onClick={() => setPayModal({ invoiceId: detailData.invoice._id, invoiceNumber: detailData.invoice.invoiceNumber, remainingInr: String(((detailData.invoice.totalPaise - (detailData.invoice.amountPaidPaise || 0)) / 100).toFixed(2)), amountInr: String(((detailData.invoice.totalPaise - (detailData.invoice.amountPaidPaise || 0)) / 100).toFixed(2)), ref: '' })} className="px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold"><IndianRupee className="w-3.5 h-3.5 inline mr-1" /> {L('Reconcile Payment', 'भुगतान जोड़ें')}</button>
                      <button onClick={() => setNoteModal({ kind: 'credit', originalInvoiceId: detailData.invoice._id, invoiceNumber: detailData.invoice.invoiceNumber, taxableInr: '500', gstRateBps: '500', reason: '' })} className="px-3 py-2 rounded-xl bg-amber-600 text-white font-bold">{L('Issue Credit Note', 'क्रेडिट नोट बनाएँ')}</button>
                      <button onClick={() => setNoteModal({ kind: 'debit', originalInvoiceId: detailData.invoice._id, invoiceNumber: detailData.invoice.invoiceNumber, taxableInr: '250', gstRateBps: '500', reason: '' })} className="px-3 py-2 rounded-xl bg-purple-600 text-white font-bold">{L('Issue Debit Note', 'डेबिट नोट बनाएँ')}</button>
                      <button onClick={async () => { await api.post(`/wholesalers/invoices/${detailData.invoice._id}/cancel`, { reason: 'Cancelled by wholesaler operator' }); invalidateAll(); notify(L('Invoice cancelled', 'चालान रद्द')); }} className="px-3 py-2 rounded-xl bg-rose-600 text-white font-bold"><XCircle className="w-3.5 h-3.5 inline mr-1" /> {L('Cancel Invoice', 'रद्द करें')}</button>
                    </>
                  )}
                </div>

                {/* Linked Challans, Credit/Debit Notes & Audit Timeline */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-white p-4 rounded-2xl border space-y-1.5">
                    <div className="font-extrabold">8–11. Related Order, Delivery, Credit & Debit Notes</div>
                    {detailData.order && <div><Truck className="w-3.5 h-3.5 inline mr-1" /> Order: <b>{detailData.order.orderNumber}</b> ({detailData.order.status})</div>}
                    {(detailData.creditNotes || []).map((cn: InvRow) => <div key={cn._id} className="p-2 rounded-lg bg-amber-50 border">CN: <b>{cn.invoiceNumber}</b> — {fmtInr(cn.totalPaise)}</div>)}
                    {(detailData.debitNotes || []).map((dn: InvRow) => <div key={dn._id} className="p-2 rounded-lg bg-purple-50 border">DN: <b>{dn.invoiceNumber}</b> — {fmtInr(dn.totalPaise)}</div>)}
                  </div>
                  <div className="bg-white p-4 rounded-2xl border space-y-1.5">
                    <div className="font-extrabold">13 & 14. Invoice Audit Timeline</div>
                    {(detailData.auditLogs || []).map((al: { _id: string; action: string; summary: string; actorName: string; createdAt: string }) => (
                      <div key={al._id} className="p-2 rounded-lg bg-slate-50 border"><b>{al.action}</b>: {al.summary} · <span className="text-slate-400">{fmtDate(al.createdAt)}</span></div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Credit / Debit Note Modal */}
      {noteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center"><h3 className="font-extrabold text-sm">{noteModal.kind === 'credit' ? L('Issue Credit Note', 'क्रेडिट नोट') : L('Issue Debit Note', 'डेबिट नोट')} · {noteModal.invoiceNumber}</h3><button onClick={() => setNoteModal(null)}><X className="w-4 h-4" /></button></div>
            <input type="number" value={noteModal.taxableInr} onChange={(e) => setNoteModal({ ...noteModal, taxableInr: e.target.value })} placeholder="Taxable Adjustment (INR)" className="w-full px-3 py-2 rounded-xl border" />
            <select value={noteModal.gstRateBps} onChange={(e) => setNoteModal({ ...noteModal, gstRateBps: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-white"><option value="0">0% GST</option><option value="500">5% GST</option><option value="1200">12% GST</option><option value="1800">18% GST</option></select>
            <textarea rows={2} value={noteModal.reason} onChange={(e) => setNoteModal({ ...noteModal, reason: e.target.value })} placeholder="Reason for note..." className="w-full px-3 py-2 rounded-xl border" />
            <button
              onClick={async () => {
                const url = noteModal.kind === 'credit' ? '/wholesalers/invoices/credit-notes' : '/wholesalers/invoices/debit-notes';
                await api.post(url, { originalInvoiceId: noteModal.originalInvoiceId, taxableAdjustmentPaise: Math.round(Number(noteModal.taxableInr) * 100), gstRateBps: Number(noteModal.gstRateBps), reason: noteModal.reason });
                setNoteModal(null);
                invalidateAll();
                notify(L('GST Note issued cleanly', 'GST नोट जारी किया गया'));
              }}
              className="w-full py-2 rounded-xl bg-blue-600 text-white font-bold"
            >
              {L('Submit GST Note', 'नोट जारी करें')}
            </button>
          </div>
        </div>
      )}

      {/* Reconcile Payment Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center"><h3 className="font-extrabold text-sm">{L('Reconcile Payment', 'भुगतान जोड़ें')} · {payModal.invoiceNumber}</h3><button onClick={() => setPayModal(null)}><X className="w-4 h-4" /></button></div>
            <input type="number" value={payModal.amountInr} onChange={(e) => setPayModal({ ...payModal, amountInr: e.target.value })} placeholder="Amount (INR)" className="w-full px-3 py-2 rounded-xl border" />
            <input value={payModal.ref} onChange={(e) => setPayModal({ ...payModal, ref: e.target.value })} placeholder="UTR / Receipt Reference" className="w-full px-3 py-2 rounded-xl border" />
            <button
              onClick={async () => {
                await api.post(`/wholesalers/invoices/${payModal.invoiceId}/payments`, {
                  amountPaise: Math.round(Number(payModal.amountInr) * 100),
                  sourceType: 'manual_verified',
                  sourceRef: payModal.ref || `REC-${Date.now()}`,
                });
                setPayModal(null);
                invalidateAll();
                notify(L('Payment reconciled', 'भुगतान समन्वित हुआ'));
              }}
              className="w-full py-2 rounded-xl bg-emerald-600 text-white font-bold"
            >
              {L('Verify & Reconcile', 'सत्यापित करें')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
