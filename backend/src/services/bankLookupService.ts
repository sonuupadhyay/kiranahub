import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { AppError } from '../utils/errors.js';
import { logger } from '../config/logger.js';

export interface IndianBankEntry {
  code: string;
  name: string;
  popular?: boolean;
}

export interface NormalizedIfscDetails {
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
  iso3166?: string;
  lookupSource: 'razorpay_ifsc';
  verifiedAt: string;
}

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

const POPULAR_BANK_CODES = [
  'SBIN',
  'HDFC',
  'ICIC',
  'UTIB',
  'PUNB',
  'BARB',
  'CNRB',
  'UBIN',
  'BKID',
  'IDIB',
  'CBIN',
  'IOBA',
  'UCBA',
  'MAHB',
  'PSIB',
  'IBKL',
  'KKBK',
  'INDB',
  'YESB',
  'FDRL',
  'IDFB',
  'AUBL',
  'BDBL',
  'SIBL',
  'KARB',
  'RATN',
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedBankDirectory: IndianBankEntry[] | null = null;
const ifscCache = new Map<string, { data: NormalizedIfscDetails; expiresAt: number }>();
const IFSC_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function loadRawBankDirectory(): Record<string, string> {
  const candidates = [
    path.resolve(__dirname, '../data/indianBanks.json'),
    path.resolve(process.cwd(), 'src/data/indianBanks.json'),
    path.resolve(process.cwd(), 'backend/src/data/indianBanks.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, string>;
      return raw;
    }
  }
  return {};
}

export function getAllIndianBanks(): IndianBankEntry[] {
  if (cachedBankDirectory) return cachedBankDirectory;

  const rawMap = loadRawBankDirectory();
  const seenNames = new Set<string>();
  const popularSet = new Set(POPULAR_BANK_CODES);
  const items: IndianBankEntry[] = [];

  for (const [rawCode, rawName] of Object.entries(rawMap)) {
    const code = String(rawCode || '').trim().toUpperCase();
    const name = String(rawName || '').trim();
    if (!code || !name) continue;
    const dedupeKey = `${name.toLowerCase()}::${code}`;
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);
    items.push({ code, name, popular: popularSet.has(code) });
  }

  // Sort: popular Indian banks first in canonical order, then alphabetical A-Z
  const popRank = new Map(POPULAR_BANK_CODES.map((c, idx) => [c, idx]));
  items.sort((a, b) => {
    const ra = popRank.get(a.code);
    const rb = popRank.get(b.code);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.name.localeCompare(b.name);
  });

  cachedBankDirectory = items;
  return items;
}

export function searchIndianBanks(query: string, limit = 100): IndianBankEntry[] {
  const all = getAllIndianBanks();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return all.slice(0, limit);

  // Support common aliases like SBI -> State Bank of India, PNB -> Punjab National Bank
  const aliasMap: Record<string, string> = {
    sbi: 'state bank of india',
    pnb: 'punjab national bank',
    bob: 'bank of baroda',
    boi: 'bank of india',
    cbi: 'central bank of india',
    iob: 'indian overseas bank',
    cub: 'city union bank',
    kvb: 'karur vysya bank',
    rbl: 'rbl bank',
  };
  const expanded = aliasMap[q] || q;

  const matches: IndianBankEntry[] = [];
  for (const bank of all) {
    const nameL = bank.name.toLowerCase();
    const codeL = bank.code.toLowerCase();
    if (nameL.includes(q) || nameL.includes(expanded) || codeL.includes(q)) {
      matches.push(bank);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

export function normalizeIfsc(input: string): string {
  return String(input || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function validateIfscFormat(ifsc: string): boolean {
  return IFSC_REGEX.test(ifsc);
}

export function normalizeBankToken(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|bank|the|of|india|coop|co-operative|cooperative|small|finance)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function doesBankMatchIfsc(params: {
  selectedBankName?: string;
  selectedBankCode?: string;
  ifscData: Pick<NormalizedIfscDetails, 'bankName' | 'bankCode' | 'ifsc'>;
}): boolean {
  const expectedCode = String(params.ifscData.bankCode || params.ifscData.ifsc.slice(0, 4)).toUpperCase();
  if (params.selectedBankCode && params.selectedBankCode.trim().toUpperCase() === expectedCode) {
    return true;
  }
  const selName = String(params.selectedBankName || '').trim().toLowerCase();
  const expName = String(params.ifscData.bankName || '').trim().toLowerCase();
  if (!selName || !expName) return false;
  if (selName === expName) return true;

  const normSel = normalizeBankToken(selName);
  const normExp = normalizeBankToken(expName);
  if (normSel && normExp && (normSel === normExp || normSel.includes(normExp) || normExp.includes(normSel))) {
    return true;
  }
  return false;
}

export async function lookupIfscDetails(rawIfsc: string): Promise<NormalizedIfscDetails> {
  const ifsc = normalizeIfsc(rawIfsc);
  if (!validateIfscFormat(ifsc)) {
    throw new AppError(
      400,
      'Invalid IFSC format. Expected 11 characters: 4 letters bank code, 0 as 5th character, and 6-character branch code (e.g., SBIN0001234).',
      'INVALID_IFSC_FORMAT'
    );
  }

  const cached = ifscCache.get(ifsc);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const baseUrl = (process.env.IFSC_LOOKUP_BASE_URL || 'https://ifsc.razorpay.com').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const resp = await fetch(`${baseUrl}/${encodeURIComponent(ifsc)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (resp.status === 404) {
      throw new AppError(404, `No bank branch found for IFSC code ${ifsc}.`, 'IFSC_NOT_FOUND');
    }
    if (!resp.ok) {
      throw new AppError(503, `IFSC lookup provider returned HTTP ${resp.status}. Please try again shortly.`, 'BANK_LOOKUP_UNAVAILABLE');
    }

    const raw = (await resp.json()) as Record<string, unknown>;
    if (!raw || !raw.BANK || !raw.IFSC) {
      throw new AppError(503, 'IFSC lookup returned an incomplete response.', 'BANK_LOOKUP_UNAVAILABLE');
    }

    const bankCode = String(raw.BANKCODE || String(raw.IFSC).slice(0, 4)).trim().toUpperCase();
    const normalized: NormalizedIfscDetails = {
      ifsc: String(raw.IFSC).trim().toUpperCase(),
      bankName: String(raw.BANK).trim(),
      bankCode,
      ...(raw.BRANCH ? { branch: String(raw.BRANCH).trim() } : {}),
      ...(raw.ADDRESS ? { address: String(raw.ADDRESS).trim() } : {}),
      ...(raw.CITY ? { city: String(raw.CITY).trim() } : {}),
      ...(raw.DISTRICT ? { district: String(raw.DISTRICT).trim() } : {}),
      ...(raw.STATE ? { state: String(raw.STATE).trim() } : {}),
      ...(raw.MICR ? { micr: String(raw.MICR).trim() } : {}),
      ...(raw.CONTACT && String(raw.CONTACT).trim() ? { contact: String(raw.CONTACT).trim() } : {}),
      ...(raw.CENTRE ? { centre: String(raw.CENTRE).trim() } : {}),
      ...(typeof raw.UPI === 'boolean' ? { upi: raw.UPI } : {}),
      ...(typeof raw.RTGS === 'boolean' ? { rtgs: raw.RTGS } : {}),
      ...(typeof raw.NEFT === 'boolean' ? { neft: raw.NEFT } : {}),
      ...(typeof raw.IMPS === 'boolean' ? { imps: raw.IMPS } : {}),
      ...(raw.SWIFT ? { swift: String(raw.SWIFT).trim() } : {}),
      ...(raw.ISO3166 ? { iso3166: String(raw.ISO3166).trim() } : {}),
      lookupSource: 'razorpay_ifsc',
      verifiedAt: new Date().toISOString(),
    };

    ifscCache.set(ifsc, { data: normalized, expiresAt: Date.now() + IFSC_CACHE_TTL_MS });
    return normalized;
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.warn({ err: (err as Error)?.message, ifsc }, 'Upstream IFSC lookup error');
    throw new AppError(
      503,
      'Bank IFSC lookup service is temporarily unavailable. Please verify connectivity or try again shortly.',
      'BANK_LOOKUP_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

export function clearIfscCacheForTesting() {
  ifscCache.clear();
}
