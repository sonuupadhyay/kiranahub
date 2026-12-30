import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge } from './Primitives';

export interface BankDirectoryEntry {
  code: string;
  name: string;
  popular?: boolean;
}

export interface IfscLookupResult {
  ifsc: string;
  bankName: string;
  bankCode: string;
  branch?: string;
  address?: string;
  city?: string;
  district?: string;
  state?: string;
  micr?: string;
  contact?: string;
  centre?: string;
  upi?: boolean;
  rtgs?: boolean;
  neft?: boolean;
  imps?: boolean;
  swift?: string;
  lookupSource?: string;
  verifiedAt?: string;
}

export type IfscState =
  | 'idle'
  | 'incomplete'
  | 'invalid_format'
  | 'loading'
  | 'verified'
  | 'not_found'
  | 'unavailable';

export interface BankFormValue {
  accountHolderName: string;
  accountNumber: string;
  confirmAccountNumber: string;
  bankName: string;
  bankCode?: string;
  ifscCode: string;
  upiId?: string;
  ifscDetails?: IfscLookupResult | null;
}

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

const BANK_ALIASES: Record<string, string> = {
  sbi: 'state bank of india',
  pnb: 'punjab national bank',
  bob: 'bank of baroda',
  boi: 'bank of india',
  cbi: 'central bank of india',
  iob: 'indian overseas bank',
  rbl: 'rbl bank',
};

function normalizeBankToken(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|bank|the|of|india|coop|co-operative|cooperative|small|finance)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function doesSelectedBankMatchIfsc(
  bankName: string,
  bankCode: string | undefined,
  ifscData: IfscLookupResult | null | undefined
): boolean {
  if (!ifscData) return true;
  if (bankCode && ifscData.bankCode && bankCode.toUpperCase() === ifscData.bankCode.toUpperCase()) {
    return true;
  }
  const a = String(bankName || '').trim().toLowerCase();
  const b = String(ifscData.bankName || '').trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const na = normalizeBankToken(a);
  const nb = normalizeBankToken(b);
  return Boolean(na && nb && (na === nb || na.includes(nb) || nb.includes(na)));
}

export function isBankFormStepValid(value: BankFormValue, ifscState: IfscState): { valid: boolean; reason?: string } {
  if (!value.accountHolderName.trim()) {
    return { valid: false, reason: 'Account holder name is required.' };
  }
  if (!/^\d{9,18}$/.test(value.accountNumber.trim())) {
    return { valid: false, reason: 'Account number must be 9 to 18 digits.' };
  }
  if (value.accountNumber.trim() !== value.confirmAccountNumber.trim()) {
    return { valid: false, reason: 'Account number and confirmation do not match.' };
  }
  if (!value.bankName.trim()) {
    return { valid: false, reason: 'Please select your bank.' };
  }
  if (ifscState !== 'verified' || !value.ifscDetails) {
    return { valid: false, reason: 'A verified 11-character IFSC code is required.' };
  }
  if (!doesSelectedBankMatchIfsc(value.bankName, value.bankCode, value.ifscDetails)) {
    return { valid: false, reason: 'The selected bank does not match the bank associated with this IFSC code.' };
  }
  return { valid: true };
}

export function BankIfscSelector({
  value,
  onChange,
  onIfscStateChange,
  onValidityChange,
}: {
  value: BankFormValue;
  onChange: (next: BankFormValue) => void;
  onIfscStateChange?: (state: IfscState) => void;
  onValidityChange?: (valid: boolean, reason?: string) => void;
}) {
  const { isHindi } = useLanguage();
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const lookupSeqRef = useRef(0);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [bankQuery, setBankQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [showAcct, setShowAcct] = useState(false);
  const [ifscState, setIfscState] = useState<IfscState>(() =>
    value.ifscDetails?.ifsc && value.ifscDetails.ifsc === value.ifscCode.toUpperCase() ? 'verified' : 'idle'
  );
  const [ifscErrorMsg, setIfscErrorMsg] = useState('');

  const { data: banksPayload, isLoading: loadingBanks } = useQuery({
    queryKey: ['indian-banks-directory'],
    queryFn: async () => (await api.get('/banks?limit=2000')).data.data as { total: number; banks: BankDirectoryEntry[] },
    staleTime: 60 * 60 * 1000,
  });

  const allBanks = useMemo(() => banksPayload?.banks || [], [banksPayload]);

  const filteredBanks = useMemo(() => {
    const q = bankQuery.trim().toLowerCase();
    if (!q) return allBanks.slice(0, 120);
    const expanded = BANK_ALIASES[q] || q;
    const out: BankDirectoryEntry[] = [];
    for (const b of allBanks) {
      const n = b.name.toLowerCase();
      const c = b.code.toLowerCase();
      if (n.includes(q) || n.includes(expanded) || c.includes(q)) {
        out.push(b);
        if (out.length >= 120) break;
      }
    }
    return out;
  }, [allBanks, bankQuery]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Debounced live IFSC lookup with AbortController + stale-response guard
  useEffect(() => {
    const clean = value.ifscCode.trim().toUpperCase().replace(/\s+/g, '');

    if (!clean) {
      setIfscState('idle');
      setIfscErrorMsg('');
      onIfscStateChange?.('idle');
      return;
    }

    if (clean.length < 11) {
      setIfscState('incomplete');
      setIfscErrorMsg('');
      onIfscStateChange?.('incomplete');
      return;
    }

    if (!IFSC_REGEX.test(clean)) {
      setIfscState('invalid_format');
      setIfscErrorMsg(
        isHindi
          ? 'अमान्य IFSC प्रारूप (पहला 4 अक्षर + 0 + 6 ब्रांच कोड, जैसे SBIN0001234)।'
          : 'Invalid IFSC format (4 letters bank code + 0 + 6-character branch code, e.g., SBIN0001234).'
      );
      onIfscStateChange?.('invalid_format');
      return;
    }

    // Already verified for this exact IFSC
    if (value.ifscDetails && value.ifscDetails.ifsc === clean) {
      setIfscState('verified');
      setIfscErrorMsg('');
      onIfscStateChange?.('verified');
      return;
    }

    const seq = ++lookupSeqRef.current;
    const controller = new AbortController();
    setIfscState('loading');
    setIfscErrorMsg('');
    onIfscStateChange?.('loading');

    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get(`/banks/ifsc/${encodeURIComponent(clean)}`, {
          signal: controller.signal,
        });
        if (seq !== lookupSeqRef.current) return;
        const details = res.data?.data as IfscLookupResult;
        setIfscState('verified');
        setIfscErrorMsg('');
        onIfscStateChange?.('verified');
        onChange({
          ...value,
          ifscCode: details.ifsc,
          bankName: details.bankName,
          bankCode: details.bankCode,
          ifscDetails: details,
        });
      } catch (err: unknown) {
        if (seq !== lookupSeqRef.current) return;
        const axiosErr = err as { code?: string; name?: string; response?: { status?: number; data?: { code?: string } } };
        if (axiosErr?.code === 'ERR_CANCELED' || axiosErr?.name === 'CanceledError') return;
        const code = axiosErr?.response?.data?.code;
        if (code === 'IFSC_NOT_FOUND' || axiosErr?.response?.status === 404) {
          setIfscState('not_found');
          setIfscErrorMsg(isHindi ? 'इस IFSC कोड के लिए कोई बैंक शाखा नहीं मिली।' : 'Bank details not found for this IFSC code.');
          onIfscStateChange?.('not_found');
        } else if (code === 'INVALID_IFSC_FORMAT') {
          setIfscState('invalid_format');
          setIfscErrorMsg(getApiError(err));
          onIfscStateChange?.('invalid_format');
        } else {
          setIfscState('unavailable');
          setIfscErrorMsg(isHindi ? 'IFSC सत्यापन सेवा अभी उपलब्ध नहीं है।' : 'Lookup service unavailable. Please retry shortly.');
          onIfscStateChange?.('unavailable');
        }
      }
    }, 380);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.ifscCode]);

  const bankMismatch =
    ifscState === 'verified' &&
    Boolean(value.ifscDetails) &&
    Boolean(value.bankName) &&
    !doesSelectedBankMatchIfsc(value.bankName, value.bankCode, value.ifscDetails);

  useEffect(() => {
    const check = isBankFormStepValid(value, ifscState);
    onValidityChange?.(check.valid, check.reason);
  }, [value, ifscState, onValidityChange]);

  const selectBank = (bank: BankDirectoryEntry) => {
    onChange({
      ...value,
      bankName: bank.name,
      bankCode: bank.code,
    });
    setDropdownOpen(false);
    setBankQuery('');
  };

  const handleBankKeyDown = (e: React.KeyboardEvent) => {
    if (!dropdownOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setDropdownOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filteredBanks.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredBanks[highlightIdx];
      if (target) selectBank(target);
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    }
  };

  const acctDigitsOk = /^\d{9,18}$/.test(value.accountNumber.trim());
  const acctMismatch =
    Boolean(value.confirmAccountNumber) &&
    value.accountNumber.trim() !== value.confirmAccountNumber.trim();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Account Holder Name */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            {isHindi ? 'खाताधारक का नाम *' : 'Account Holder Name *'}
          </label>
          <input
            required
            value={value.accountHolderName}
            onChange={(e) => onChange({ ...value, accountHolderName: e.target.value })}
            placeholder={isHindi ? 'बैंक पासबुक के अनुसार नाम' : 'As per bank account / passbook'}
            className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        {/* Searchable Indian Bank Dropdown */}
        <div ref={dropdownRef} className="relative">
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-700">
              {isHindi ? 'बैंक चुनें *' : 'Bank Name *'}
            </label>
            {ifscState === 'verified' && !bankMismatch && value.bankName && (
              <span className="text-[10px] font-extrabold text-emerald-700 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> {isHindi ? 'IFSC से सिंक' : 'Verified via IFSC'}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={dropdownOpen}
            onClick={() => {
              setDropdownOpen((o) => !o);
              setHighlightIdx(0);
            }}
            onKeyDown={handleBankKeyDown}
            className={`w-full h-11 px-3.5 rounded-xl border text-sm bg-white flex items-center justify-between gap-2 text-left transition ${
              bankMismatch
                ? 'border-rose-500 ring-2 ring-rose-200'
                : dropdownOpen
                ? 'border-blue-600 ring-2 ring-blue-500/20'
                : 'border-slate-300'
            }`}
          >
            <span className={`truncate flex items-center gap-2 ${value.bankName ? 'text-slate-900 font-semibold' : 'text-slate-400'}`}>
              <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="truncate">{value.bankName || (isHindi ? 'भारतीय बैंक खोजें व चुनें...' : 'Search & select Indian bank...')}</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              {value.bankCode && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono font-bold text-slate-700">
                  {value.bankCode}
                </span>
              )}
              <ChevronDown className="w-4 h-4 text-slate-400" />
            </span>
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-2xl z-50 overflow-hidden">
              <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  autoFocus
                  type="text"
                  value={bankQuery}
                  onChange={(e) => {
                    setBankQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={handleBankKeyDown}
                  placeholder={isHindi ? 'बैंक का नाम या कोड (जैसे SBI, HDFC, PUNB)...' : 'Search bank name or code (e.g. SBI, HDFC, PNB)...'}
                  className="w-full h-8 text-xs bg-transparent outline-none"
                />
                {allBanks.length > 0 && (
                  <span className="text-[10px] text-slate-400 whitespace-nowrap">{allBanks.length} banks</span>
                )}
              </div>

              <div role="listbox" className="max-h-60 overflow-y-auto divide-y divide-slate-50">
                {loadingBanks ? (
                  <div className="p-4 text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> {isHindi ? 'बैंक सूची लोड हो रही है...' : 'Loading Indian bank directory...'}
                  </div>
                ) : filteredBanks.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 text-center">
                    {isHindi ? 'कोई मिलान वाला बैंक नहीं मिला।' : 'No matching bank found.'}
                  </div>
                ) : (
                  filteredBanks.map((b, idx) => {
                    const selected = value.bankCode === b.code || value.bankName.toLowerCase() === b.name.toLowerCase();
                    const active = idx === highlightIdx;
                    return (
                      <button
                        key={`${b.code}-${b.name}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onClick={() => selectBank(b)}
                        className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition ${
                          selected
                            ? 'bg-blue-50 text-blue-900 font-bold'
                            : active
                            ? 'bg-slate-100 text-slate-900'
                            : 'hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <span className="truncate">{b.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-slate-600 shrink-0">
                          {b.code}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {bankMismatch && (
            <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {isHindi
                ? 'चयनित बैंक इस IFSC कोड से जुड़े बैंक से मेल नहीं खाता।'
                : 'The selected bank does not match the bank associated with this IFSC code.'}
            </p>
          )}
        </div>

        {/* Account Number */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-700">
              {isHindi ? 'बैंक खाता संख्या (9–18 अंक) *' : 'Account Number (9–18 digits) *'}
            </label>
            <button
              type="button"
              onClick={() => setShowAcct((s) => !s)}
              className="text-[11px] font-semibold text-blue-700 flex items-center gap-1"
            >
              {showAcct ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              {showAcct ? (isHindi ? 'छुपाएँ' : 'Mask') : isHindi ? 'दिखाएँ' : 'Show'}
            </button>
          </div>
          <input
            required
            type={showAcct ? 'text' : 'password'}
            inputMode="numeric"
            maxLength={18}
            autoComplete="off"
            value={value.accountNumber}
            onChange={(e) => onChange({ ...value, accountNumber: e.target.value.replace(/\D/g, '') })}
            placeholder="9–18 digit bank account number"
            className={`w-full h-11 px-3.5 rounded-xl border text-sm font-mono bg-white ${
              value.accountNumber && !acctDigitsOk ? 'border-amber-400' : 'border-slate-300'
            }`}
          />
          {value.accountNumber && !acctDigitsOk && (
            <p className="text-[11px] text-amber-700 font-semibold mt-1">
              {isHindi ? 'खाता संख्या 9 से 18 अंकों की होनी चाहिए।' : 'Account number must be between 9 and 18 digits.'}
            </p>
          )}
        </div>

        {/* Confirm Account Number */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            {isHindi ? 'खाता संख्या पुनः दर्ज करें *' : 'Confirm Account Number *'}
          </label>
          <input
            required
            inputMode="numeric"
            maxLength={18}
            autoComplete="off"
            value={value.confirmAccountNumber}
            onChange={(e) => onChange({ ...value, confirmAccountNumber: e.target.value.replace(/\D/g, '') })}
            placeholder="Re-enter account number"
            className={`w-full h-11 px-3.5 rounded-xl border text-sm font-mono bg-white ${
              acctMismatch ? 'border-rose-500 ring-2 ring-rose-200' : 'border-slate-300'
            }`}
          />
          {acctMismatch && (
            <p className="text-[11px] font-bold text-rose-600 mt-1">
              {isHindi ? 'बैंक खाता संख्या मेल नहीं खाती।' : 'Account number and confirmation do not match.'}
            </p>
          )}
        </div>

        {/* IFSC Code with Automatic Lookup */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-700">IFSC Code *</label>
            {ifscState === 'idle' && <Badge tone="slate">{isHindi ? 'IFSC दर्ज करें' : 'Enter IFSC code'}</Badge>}
            {ifscState === 'incomplete' && <Badge tone="amber">{isHindi ? 'प्रारूप जांच...' : 'Validating IFSC'}</Badge>}
            {ifscState === 'loading' && (
              <Badge tone="blue">
                <Loader2 className="w-3 h-3 animate-spin mr-1 inline" />
                {isHindi ? 'बैंक खोज रहा है...' : 'Fetching bank details'}
              </Badge>
            )}
            {ifscState === 'verified' && (
              <Badge tone="green">
                <CheckCircle2 className="w-3 h-3 mr-1 inline" />
                {isHindi ? 'IFSC सत्यापित' : 'IFSC verified'}
              </Badge>
            )}
            {ifscState === 'invalid_format' && (
              <Badge tone="red">
                <XCircle className="w-3 h-3 mr-1 inline" />
                {isHindi ? 'अमान्य IFSC' : 'Invalid IFSC'}
              </Badge>
            )}
            {ifscState === 'not_found' && <Badge tone="red">{isHindi ? 'शाखा नहीं मिली' : 'Bank details not found'}</Badge>}
            {ifscState === 'unavailable' && <Badge tone="amber">{isHindi ? 'सेवा अनुपलब्ध' : 'Lookup service unavailable'}</Badge>}
          </div>
          <input
            required
            maxLength={11}
            value={value.ifscCode}
            onChange={(e) => {
              const nextIfsc = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11);
              // Invalidate previously retrieved branch details whenever IFSC text changes
              onChange({
                ...value,
                ifscCode: nextIfsc,
                ifscDetails: value.ifscDetails?.ifsc === nextIfsc ? value.ifscDetails : null,
              });
            }}
            placeholder="SBIN0001234"
            className={`w-full h-11 px-3.5 rounded-xl border text-sm font-mono uppercase bg-white ${
              ifscState === 'verified'
                ? 'border-emerald-500 ring-2 ring-emerald-100'
                : ifscState === 'invalid_format' || ifscState === 'not_found'
                ? 'border-rose-500 ring-2 ring-rose-100'
                : 'border-slate-300'
            }`}
          />
          {ifscErrorMsg && <p className="text-[11px] font-bold text-rose-600 mt-1">{ifscErrorMsg}</p>}
          {ifscState === 'incomplete' && (
            <p className="text-[11px] text-slate-500 mt-1">
              {isHindi ? '11 अक्षर दर्ज करें (4 अक्षर + 0 + 6 शाखा कोड)' : 'Enter all 11 characters (4 letters + 0 + 6-character branch code)'}
            </p>
          )}
        </div>

        {/* UPI ID */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            {isHindi ? 'व्यापार UPI ID (वैकल्पिक)' : 'Settlement UPI ID (Optional)'}
          </label>
          <input
            value={value.upiId || ''}
            onChange={(e) => onChange({ ...value, upiId: e.target.value })}
            placeholder="store@upi"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm bg-white"
          />
        </div>
      </div>

      {/* Automatic Retrieved Bank & Branch Information Panel */}
      {value.ifscDetails && ifscState === 'verified' && (
        <div className="p-4 rounded-2xl bg-emerald-50/75 border border-emerald-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-black text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              {isHindi ? 'बैंक और शाखा विवरण सत्यापित' : 'Bank Details Verified'}
            </div>
            <div className="flex flex-wrap gap-1">
              {value.ifscDetails.upi && <Badge tone="green">UPI</Badge>}
              {value.ifscDetails.imps && <Badge tone="green">IMPS</Badge>}
              {value.ifscDetails.neft && <Badge tone="blue">NEFT</Badge>}
              {value.ifscDetails.rtgs && <Badge tone="blue">RTGS</Badge>}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-emerald-200/80 bg-white">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-3 py-2 font-semibold text-slate-500 w-36">{isHindi ? 'बैंक' : 'Bank'}</td>
                  <td className="px-3 py-2 font-bold text-slate-900">
                    {value.ifscDetails.bankName} ({value.ifscDetails.bankCode})
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-semibold text-slate-500">IFSC</td>
                  <td className="px-3 py-2 font-mono font-bold text-slate-900">{value.ifscDetails.ifsc}</td>
                </tr>
                {value.ifscDetails.branch && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'शाखा' : 'Branch'}</td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{value.ifscDetails.branch}</td>
                  </tr>
                )}
                {value.ifscDetails.address && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'पता' : 'Address'}</td>
                    <td className="px-3 py-2 text-slate-800">{value.ifscDetails.address}</td>
                  </tr>
                )}
                {value.ifscDetails.city && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'शहर' : 'City'}</td>
                    <td className="px-3 py-2 text-slate-800">{value.ifscDetails.city}</td>
                  </tr>
                )}
                {value.ifscDetails.district && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'जिला' : 'District'}</td>
                    <td className="px-3 py-2 text-slate-800">{value.ifscDetails.district}</td>
                  </tr>
                )}
                {value.ifscDetails.state && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'राज्य' : 'State'}</td>
                    <td className="px-3 py-2 text-slate-800">{value.ifscDetails.state}</td>
                  </tr>
                )}
                {value.ifscDetails.micr && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">MICR</td>
                    <td className="px-3 py-2 font-mono text-slate-800">{value.ifscDetails.micr}</td>
                  </tr>
                )}
                {value.ifscDetails.contact && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-slate-500">{isHindi ? 'संपर्क' : 'Contact'}</td>
                    <td className="px-3 py-2 text-slate-800">{value.ifscDetails.contact}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-emerald-900">
            {isHindi
              ? 'IFSC सत्यापन केवल बैंक शाखा की पुष्टि करता है; खाता स्वामित्व सत्यापन एडमिन द्वारा अलग से किया जाएगा।'
              : 'IFSC lookup verifies the bank & branch only. Settlement account ownership verification is performed separately by Admin Finance.'}
          </p>
        </div>
      )}
    </div>
  );
}
