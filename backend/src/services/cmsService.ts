import fs from 'fs/promises';
import path from 'path';
import { Types } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { ensureCloudinaryConfigured, uploadImageBuffer } from '../integrations/cloudinary.js';
import {
  CMSApproval,
  CMSAuditLog,
  CMSContentVersion,
  CMSGlobalSettings,
  CMSMedia,
  CMSScheduledPublication,
} from '../models/CmsManagement.js';
import { LenderAgreement } from '../models/LenderManagement.js';
import { CMSPage, FAQ } from '../models/Platform.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { publishDomainEvent } from './events.js';

export const CMS_MEDIA_STORAGE_DIR = path.resolve(process.cwd(), 'private_cms_media');

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'hr',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'span',
  'div',
]);

export function sanitizeUrl(raw: string, allowRelative = true): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  const lower = val.replace(/[\s\u0000-\u001F]+/g, '').toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:text/html')) {
    return '';
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$/i.test(val)) {
    return val;
  }
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('mailto:') || lower.startsWith('tel:')) {
    return val;
  }
  if (allowRelative && (val.startsWith('/') || val.startsWith('#'))) {
    return val;
  }
  return '';
}

function sanitizeInlineStyle(raw: string): string {
  const allowedProps = new Set(['color', 'background-color', 'font-size', 'text-align', 'padding-left', 'margin-left']);
  const parts = String(raw || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const safeParts: string[] = [];
  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!allowedProps.has(prop)) continue;
    if (/expression|url\(|javascript:|behavior|@import/i.test(val)) continue;
    if (/^[a-z0-9#(),.%-\s]+$/i.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    }
  }
  return safeParts.join('; ');
}

export function sanitizeCmsHtml(rawInput: string): string {
  let html = String(rawInput || '').trim();
  if (!html) return '';

  // Remove dangerous block tags and their inner contents
  html = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(script|style|iframe|object|embed|form|svg|math|noscript|meta|link|base)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|form|svg|math|meta|link|base|input|button|textarea|select)[^>]*\/?>/gi, '');

  // If plain text without HTML tags was entered, wrap paragraphs cleanly
  if (!/<[a-z][\s\S]*>/i.test(html)) {
    const escaped = html
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return escaped
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/\n/g, '<br />')}</p>`)
      .join('');
  }

  // Strip disallowed tags & unsafe attributes tag-by-tag
  html = html.replace(/<\/?([a-z0-9]+)(\s+[^>]*)?>/gi, (full, rawTag: string, rawAttrs = '') => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrs: string[] = [];
    const attrRe = /([a-z0-9:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(rawAttrs)) !== null) {
      const attr = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      if (attr.startsWith('on') || attr === 'srcdoc' || attr === 'formaction') continue;

      if (tag === 'a') {
        if (attr === 'href') {
          const safe = sanitizeUrl(val, true);
          if (safe) safeAttrs.push(`href="${safe.replace(/"/g, '&quot;')}"`);
        } else if (attr === 'target' && val === '_blank') {
          safeAttrs.push('target="_blank"');
        }
      } else if (tag === 'img') {
        if (attr === 'src') {
          const safe = sanitizeUrl(val, true);
          if (safe) safeAttrs.push(`src="${safe.replace(/"/g, '&quot;')}"`);
        } else if (attr === 'alt' || attr === 'title') {
          safeAttrs.push(`${attr}="${val.replace(/"/g, '&quot;')}"`);
        } else if ((attr === 'width' || attr === 'height') && /^\d{1,4}(%|px)?$/i.test(val)) {
          safeAttrs.push(`${attr}="${val}"`);
        }
      } else if (attr === 'style') {
        const cleanStyle = sanitizeInlineStyle(val);
        if (cleanStyle) safeAttrs.push(`style="${cleanStyle}"`);
      } else if ((attr === 'colspan' || attr === 'rowspan') && /^\d{1,2}$/.test(val)) {
        safeAttrs.push(`${attr}="${val}"`);
      }
    }

    if (tag === 'a' && !safeAttrs.some((a) => a.startsWith('rel='))) {
      safeAttrs.push('rel="noopener noreferrer"');
    }
    if (tag === 'img' && !safeAttrs.some((a) => a.startsWith('src='))) {
      return '';
    }

    const selfClose = tag === 'br' || tag === 'hr' || tag === 'img';
    const attrStr = safeAttrs.length ? ` ${safeAttrs.join(' ')}` : '';
    return selfClose ? `<${tag}${attrStr} />` : `<${tag}${attrStr}>`;
  });

  return html;
}

export function stripHtmlToText(html: string): string {
  return String(html || '')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function detectRealImageMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export async function getOrCreateCmsSettings() {
  let settings = await CMSGlobalSettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await CMSGlobalSettings.create({ key: 'default' });
    } catch {
      settings = await CMSGlobalSettings.findOne({ key: 'default' });
    }
  }
  return settings!;
}

const CORE_CMS_PAGES_DEFAULTS: Array<{
  slug: string;
  title: string;
  titleHi: string;
  sectionType: 'info' | 'legal';
  category: 'company' | 'legal' | 'policy' | 'credit' | 'seller' | 'lender' | 'general';
  audience: 'all' | 'customer' | 'retailer' | 'wholesaler' | 'business_buyer' | 'lender';
  content: string;
  contentHi: string;
  structuredData?: Record<string, unknown>;
}> = [
  {
    slug: 'about-us',
    title: 'About RashanHub',
    titleHi: 'रशनहब के बारे में',
    sectionType: 'info',
    category: 'company',
    audience: 'all',
    content:
      '<p>RashanHub connects neighborhoods across serviceable Indian pincodes with verified local Kirana retailers and wholesale suppliers for groceries, daily essentials, and transparent billing.</p>',
    contentHi:
      '<p>रशनहब सेवा योग्य पिनकोड में परिवारों को सत्यापित स्थानीय किराना दुकानों और थोक आपूर्तिकर्ताओं से जोड़ता है।</p>',
    structuredData: {
      mission: 'Empower neighborhood kirana stores and wholesalers with unified digital commerce and accountable credit.',
      vision: 'Trusted hyperlocal grocery and B2B trade across Indian pincodes.',
      values: ['Transparency', 'Local First', 'Accountable Credit'],
    },
  },
  {
    slug: 'contact-us',
    title: 'Contact & Support',
    titleHi: 'संपर्क और सहायता',
    sectionType: 'info',
    category: 'company',
    audience: 'all',
    content:
      '<p>Reach our Bhopal Customer & Partner Support Desk through the in-app Support tab or official channels listed below.</p>',
    contentHi:
      '<p>ग्राहक व पार्टनर सहायता के लिए ऐप के सहायता अनुभाग या नीचे दिए गए आधिकारिक माध्यमों से संपर्क करें।</p>',
    structuredData: {
      companyName: 'RasahanHub Commerce',
      supportEmail: 'support@rashanhub.local',
      supportPhone: '+91-755-400-0100',
      officeAddress: 'MP Nagar Zone 1, Bhopal, Madhya Pradesh 462011',
      businessHours: 'Mon–Sun, 08:00 AM – 10:00 PM IST',
    },
  },
  {
    slug: 'terms',
    title: 'Terms & Conditions',
    titleHi: 'नियम और शर्तें',
    sectionType: 'legal',
    category: 'legal',
    audience: 'all',
    content:
      '<p>RasahanHub operates as a marketplace technology platform connecting buyers with verified Kirana shops, wholesale suppliers, and regulated third-party lenders.</p>',
    contentHi:
      '<p>रशनहब खरीदारों को सत्यापित किराना दुकानों, थोक आपूर्तिकर्ताओं और विनियमित ऋणदाताओं से जोड़ने वाला एक मार्केटप्लेस प्लेटफ़ॉर्म है।</p>',
  },
  {
    slug: 'privacy',
    title: 'Privacy Policy',
    titleHi: 'गोपनीयता नीति',
    sectionType: 'legal',
    category: 'legal',
    audience: 'all',
    content:
      '<p>We collect only necessary account, delivery address, order, and KYC verification details under role-based access controls and encrypted credential storage.</p>',
    contentHi:
      '<p>हम केवल आवश्यक खाता, डिलीवरी पता, ऑर्डर और KYC सत्यापन जानकारी सुरक्षित और एन्क्रिप्टेड नियंत्रण के साथ संग्रहीत करते हैं।</p>',
  },
  {
    slug: 'refund-policy',
    title: 'Refund Policy',
    titleHi: 'रिफंड नीति',
    sectionType: 'legal',
    category: 'policy',
    audience: 'customer',
    content:
      '<p>Return requests are eligible for damaged, expired, or missing items after condition verification by the seller/operations team. Approved refunds are settled to the original payment method or wallet per gateway reconciliation.</p>',
    contentHi:
      '<p>क्षतिग्रस्त, समाप्त (एक्सपायर्ड) या कम प्राप्त वस्तुओं के लिए स्थिति सत्यापन के बाद रिफंड अनुरोध पात्र होते हैं। स्वीकृत रिफंड मूल भुगतान माध्यम या वॉलेट में वापस किए जाते हैं।</p>',
  },
  {
    slug: 'cancellation-policy',
    title: 'Cancellation Policy',
    titleHi: 'ऑर्डर रद्दीकरण नीति',
    sectionType: 'legal',
    category: 'policy',
    audience: 'customer',
    content:
      '<p>B2C and B2B orders may be cancelled prior to packing or dispatch with immediate stock reservation release. Once dispatched, cancellation is governed by condition-verified return workflows.</p>',
    contentHi:
      '<p>पैकिंग या डिस्पैच से पहले ऑर्डर रद्द किए जा सकते हैं जिससे स्टॉक तुरंत मुक्त हो जाता है। डिस्पैच के बाद रद्दीकरण सत्यापित रिटर्न प्रक्रिया के अधीन होता है।</p>',
  },
  {
    slug: 'customer-credit-info',
    title: 'Customer Credit Information',
    titleHi: 'ग्राहक क्रेडिट (डिजिटल खाता) जानकारी',
    sectionType: 'legal',
    category: 'credit',
    audience: 'customer',
    content:
      '<p>Digital Khata is an account-ledger credit facility offered bilaterally by participating local Kirana retailers. Credit limits, due dates, and repayment entries are governed by your approved Khata account ledger.</p>',
    contentHi:
      '<p>डिजिटल खाता सहभागी स्थानीय किराना दुकानदारों द्वारा प्रदान की जाने वाली खाता-आधारित क्रेडिट सुविधा है। क्रेडिट सीमा, देय तिथि और पुनर्भुगतान आपके अनुमोदित खाता लेजर द्वारा नियंत्रित होते हैं।</p>',
  },
  {
    slug: 'retailer-terms',
    title: 'Retailer Terms',
    titleHi: 'रिटेलर नियम और शर्तें',
    sectionType: 'legal',
    category: 'seller',
    audience: 'retailer',
    content:
      '<p>Retail Kirana partners must maintain accurate inventory, honor serviceable pincodes, pack verified orders within dispatch SLAs, and abide by published platform commission and settlement schedules.</p>',
    contentHi:
      '<p>रिटेल किराना भागीदारों को सटीक इन्वेंटरी बनाए रखनी होगी, सेवा योग्य पिनकोड पर ऑर्डर पूरे करने होंगे और प्लेटफ़ॉर्म कमीशन व निपटान नियमों का पालन करना होगा।</p>',
  },
  {
    slug: 'wholesaler-terms',
    title: 'Wholesaler Terms',
    titleHi: 'होलसेलर नियम और शर्तें',
    sectionType: 'legal',
    category: 'seller',
    audience: 'wholesaler',
    content:
      '<p>Verified B2B wholesalers and distributors must fulfill accepted purchase orders according to MOQ slabs, FSSAI/compliance documentation, invoice requirements, and bilateral Supplier Credit agreements.</p>',
    contentHi:
      '<p>सत्यापित B2B थोक विक्रेताओं को MOQ स्लैब, अनुपालन दस्तावेज़, चालान (इनवॉइस) आवश्यकताओं और आपूर्तिकर्ता क्रेडिट शर्तों के अनुसार स्वीकृत परचेज़ ऑर्डर पूरे करने होंगे।</p>',
  },
  {
    slug: 'lender-disclosures',
    title: 'Lender Disclosures',
    titleHi: 'ऋणदाता (Lender) प्रकटीकरण',
    sectionType: 'legal',
    category: 'lender',
    audience: 'lender',
    content:
      '<p>RasahanHub does not act as a direct lender. Credit underwriting, sanction letters, Key Fact Statements (KFS), APR disclosures, and disbursements are provided solely by approved third-party regulated lending partners.</p>',
    contentHi:
      '<p>रशनहब स्वयं प्रत्यक्ष ऋणदाता नहीं है। ऋण स्वीकृति, KFS, APR विवरण और संवितरण केवल अनुमोदित तृतीय-पक्ष विनियमित ऋणदाता भागीदारों द्वारा ही किए जाते हैं।</p>',
  },
];

let cmsBootstrapPromise: Promise<void> | null = null;

export async function ensureDefaultCmsPagesAndSettings() {
  const settings = await getOrCreateCmsSettings();
  if (!cmsBootstrapPromise) {
    cmsBootstrapPromise = (async () => {
      const existingSlugs = new Set((await CMSPage.find().select('slug').lean()).map((p) => p.slug));
      for (const def of CORE_CMS_PAGES_DEFAULTS) {
        if (!existingSlugs.has(def.slug)) {
          await CMSPage.create({
            slug: def.slug,
            title: def.title,
            titleI18n: { en: def.title, hi: def.titleHi },
            content: stripHtmlToText(def.content),
            contentI18n: { en: stripHtmlToText(def.content), hi: stripHtmlToText(def.contentHi) },
            sanitizedHtml: sanitizeCmsHtml(def.content),
            sanitizedHtmlHi: sanitizeCmsHtml(def.contentHi),
            sectionType: def.sectionType,
            category: def.category,
            audience: def.audience,
            structuredData: def.structuredData || {},
            status: 'published',
            isPublished: true,
            version: 1,
            effectiveDate: new Date(),
            publishedAt: new Date(),
            publishedByName: 'System Seed',
          }).catch(() => undefined);
        }
      }
    })().finally(() => {
      cmsBootstrapPromise = null;
    });
  }
  await cmsBootstrapPromise;
  return settings;
}

export async function checkPolicyBackendAlignment(slug: string, plainText: string): Promise<string[]> {
  const flags: string[] = [];
  const lower = plainText.toLowerCase();
  if (slug === 'cancellation-policy') {
    if (/always free cancel after delivery|instant cancel after delivery/i.test(lower)) {
      flags.push('Backend order rules permit direct cancellation only before packing/dispatch; post-dispatch requires condition-verified return.');
    }
  }
  if (slug === 'refund-policy') {
    if (/without verification|instant unconditional cash refund/i.test(lower)) {
      flags.push('Backend refund engine requires seller/admin approval and verified gateway/wallet reconciliation.');
    }
  }
  if (slug === 'lender-disclosures') {
    const activeAgreements = await LenderAgreement.countDocuments({ status: 'approved' });
    if (activeAgreements === 0 && /0% guaranteed/i.test(lower)) {
      flags.push('No approved active lender agreements exist with guaranteed 0% promotional terms.');
    }
  }
  return flags;
}

export async function recordCmsAudit(params: {
  pageId?: Types.ObjectId | string;
  slug?: string;
  action: string;
  actorId?: Types.ObjectId | string;
  actorName?: string;
  actorRole?: string;
  summary: string;
  beforeSnapshot?: Record<string, unknown>;
  afterSnapshot?: Record<string, unknown>;
  ipAddress?: string;
}) {
  await CMSAuditLog.create({
    auditRef: generateRef('CMS-AUD'),
    pageId: params.pageId ? new Types.ObjectId(String(params.pageId)) : undefined,
    slug: params.slug,
    action: params.action,
    actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    actorName: params.actorName || 'Admin',
    actorRole: params.actorRole,
    summary: params.summary,
    beforeSnapshot: params.beforeSnapshot,
    afterSnapshot: params.afterSnapshot,
    ipAddress: params.ipAddress,
  });
}

export async function snapshotPageVersion(params: {
  page: InstanceType<typeof CMSPage>;
  changeSummary: string;
  actorId?: Types.ObjectId | string;
  actorName: string;
  publishedById?: Types.ObjectId | string;
  publishedByName?: string;
}) {
  const count = await CMSContentVersion.countDocuments({ pageId: params.page._id });
  const versionNumber = Math.max(params.page.version || 1, count + 1);
  return CMSContentVersion.create({
    versionRef: generateRef('VER'),
    pageId: params.page._id,
    slug: params.page.slug,
    versionNumber,
    title: params.page.title,
    titleHi: params.page.titleI18n?.hi || '',
    content: params.page.sanitizedHtml || params.page.content,
    contentHi: params.page.sanitizedHtmlHi || params.page.contentI18n?.hi || '',
    sanitizedHtml: params.page.sanitizedHtml || sanitizeCmsHtml(params.page.content),
    sanitizedHtmlHi: params.page.sanitizedHtmlHi || sanitizeCmsHtml(params.page.contentI18n?.hi || ''),
    structuredData: params.page.structuredData || {},
    seo: params.page.seo || {},
    status: params.page.status || 'draft',
    effectiveDate: params.page.effectiveDate,
    changeSummary: params.changeSummary,
    createdBy: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
    createdByName: params.actorName,
    publishedBy: params.publishedById ? new Types.ObjectId(String(params.publishedById)) : undefined,
    publishedByName: params.publishedByName,
    publishedAt: params.publishedById ? new Date() : undefined,
  });
}

export async function executePublishPage(params: {
  page: InstanceType<typeof CMSPage>;
  actorId?: Types.ObjectId | string;
  actorName: string;
  actorRole?: string;
  effectiveDate?: Date;
  changeSummary?: string;
  ipAddress?: string;
  skipApprovalCheck?: boolean;
}) {
  const settings = await getOrCreateCmsSettings();
  const { page } = params;
  if (settings.requireApprovalBeforePublish && !params.skipApprovalCheck && page.status !== 'approved' && page.status !== 'published') {
    throw new AppError(400, 'Approval is required before publishing under current CMS workflow policy', 'APPROVAL_REQUIRED');
  }

  page.sanitizedHtml = sanitizeCmsHtml(page.sanitizedHtml || page.content);
  page.content = stripHtmlToText(page.sanitizedHtml) || page.content;
  if (page.sanitizedHtmlHi || page.contentI18n?.hi) {
    page.sanitizedHtmlHi = sanitizeCmsHtml(page.sanitizedHtmlHi || page.contentI18n?.hi || '');
    page.contentI18n = {
      en: page.content,
      hi: stripHtmlToText(page.sanitizedHtmlHi) || page.contentI18n?.hi || '',
    };
  }

  page.policyMismatchFlags = await checkPolicyBackendAlignment(page.slug, page.content);
  page.version = (page.version || 0) + 1;
  page.status = 'published';
  page.isPublished = true;
  page.publishedAt = new Date();
  page.publishedBy = params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined;
  page.publishedByName = params.actorName;
  page.effectiveDate = params.effectiveDate || page.effectiveDate || new Date();
  page.scheduledAt = undefined;
  page.history = page.history || [];
  page.history.push({
    version: page.version,
    title: page.title,
    titleHi: page.titleI18n?.hi || '',
    content: page.content,
    contentHi: page.contentI18n?.hi || '',
    savedAt: new Date(),
    savedBy: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
  });
  await page.save();

  await snapshotPageVersion({
    page,
    changeSummary: params.changeSummary || `Published v${page.version}`,
    actorId: params.actorId,
    actorName: params.actorName,
    publishedById: params.actorId,
    publishedByName: params.actorName,
  });

  await recordCmsAudit({
    pageId: page._id,
    slug: page.slug,
    action: 'CMS_PAGE_PUBLISHED',
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    summary: `Published /page/${page.slug} v${page.version}`,
    ipAddress: params.ipAddress,
  });

  await publishDomainEvent({
    eventType: 'CMS_PAGE_PUBLISHED',
    aggregateType: 'CMSPage',
    aggregateId: String(page._id),
    payload: { slug: page.slug, version: page.version, publishedAt: page.publishedAt },
  });

  return page;
}

export async function processDueScheduledPublications() {
  const now = new Date();
  const dueJobs = await CMSScheduledPublication.find({
    status: 'scheduled',
    scheduledAt: { $lte: now },
  }).lean();

  const results: Array<{ jobRef: string; slug: string; status: string; error?: string }> = [];
  for (const job of dueJobs) {
    try {
      const page = await CMSPage.findById(job.pageId);
      if (!page) {
        await CMSScheduledPublication.findByIdAndUpdate(job._id, {
          status: 'failed',
          executedAt: new Date(),
          failureReason: 'Target CMS page not found',
        });
        results.push({ jobRef: job.jobRef, slug: job.slug, status: 'failed', error: 'Page missing' });
        continue;
      }
      await executePublishPage({
        page,
        actorId: job.createdBy,
        actorName: `Scheduler (${job.createdByName})`,
        changeSummary: `Scheduled publication ${job.jobRef}`,
        skipApprovalCheck: true,
      });
      await CMSScheduledPublication.findByIdAndUpdate(job._id, {
        status: 'executed',
        executedAt: new Date(),
      });
      results.push({ jobRef: job.jobRef, slug: job.slug, status: 'executed' });
    } catch (err) {
      const msg = (err as Error)?.message || 'Scheduled publication failed';
      await CMSScheduledPublication.findByIdAndUpdate(job._id, {
        status: 'failed',
        executedAt: new Date(),
        failureReason: msg,
      });
      results.push({ jobRef: job.jobRef, slug: job.slug, status: 'failed', error: msg });
    }
  }
  return results;
}

export async function storeCmsMediaAsset(params: {
  buffer: Buffer;
  originalName: string;
  altText?: string;
  altTextHi?: string;
  folder?: string;
  actorId: Types.ObjectId | string;
  actorName: string;
  maxMb?: number;
}) {
  const limitBytes = (params.maxMb || 5) * 1024 * 1024;
  if (params.buffer.length > limitBytes) {
    throw new AppError(400, `Media file exceeds ${params.maxMb || 5}MB limit`, 'FILE_TOO_LARGE');
  }
  const realMime = detectRealImageMime(params.buffer);
  if (!realMime) {
    throw new AppError(400, 'Invalid image signature: only authentic JPEG, PNG, or WEBP images are permitted', 'INVALID_MEDIA_FILE');
  }

  const cleanOrig = path.basename(params.originalName || 'asset').replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = realMime === 'image/png' ? '.png' : realMime === 'image/webp' ? '.webp' : '.jpg';

  let url = '';
  let publicId: string | undefined;
  let storageType: 'cloudinary' | 'local' = 'local';
  let localKey: string | undefined;

  if (ensureCloudinaryConfigured()) {
    try {
      const res = await uploadImageBuffer(params.buffer, 'kiranasetu/cms');
      url = res.url;
      publicId = res.publicId;
      storageType = 'cloudinary';
    } catch {
      storageType = 'local';
    }
  }

  if (storageType === 'local') {
    await fs.mkdir(CMS_MEDIA_STORAGE_DIR, { recursive: true });
    localKey = `${uuidv4()}${ext}`;
    await fs.writeFile(path.join(CMS_MEDIA_STORAGE_DIR, localKey), params.buffer);
    url = `/api/cms/media/${localKey}`;
  }

  return CMSMedia.create({
    mediaRef: generateRef('MEDIA'),
    fileName: localKey || cleanOrig,
    originalName: cleanOrig,
    mimeType: realMime,
    sizeBytes: params.buffer.length,
    url,
    publicId,
    storageType,
    localKey,
    altText: params.altText || cleanOrig,
    altTextHi: params.altTextHi || '',
    folder: params.folder || 'cms',
    uploadedBy: new Types.ObjectId(String(params.actorId)),
    uploadedByName: params.actorName,
  });
}

export async function getCmsDashboardData() {
  const settings = await ensureDefaultCmsPagesAndSettings();
  await processDueScheduledPublications();

  const since7d = new Date(Date.now() - 7 * 86400000);
  const reviewCutoff = new Date(Date.now() - (settings.reviewReminderDays || 180) * 86400000);

  const [pages, faqsCount, mediaCount, versionsCount, scheduledJobs, approvalsPending] = await Promise.all([
    CMSPage.find().sort({ updatedAt: -1 }).lean(),
    FAQ.countDocuments(),
    CMSMedia.countDocuments(),
    CMSContentVersion.countDocuments(),
    CMSScheduledPublication.find().sort({ scheduledAt: 1 }).limit(30).lean(),
    CMSApproval.find({ status: 'pending_review' }).sort({ submittedAt: -1 }).lean(),
  ]);

  const scheduledPageIds = new Set(scheduledJobs.filter((j) => j.status === 'scheduled').map((j) => String(j.pageId)));
  const publishedPages = pages.filter((p) => p.isPublished && p.status !== 'unpublished' && p.status !== 'archived');
  const draftPages = pages.filter((p) => p.status === 'draft');
  const unpublishedPages = pages.filter((p) => p.status === 'unpublished');
  const archivedPages = pages.filter((p) => p.status === 'archived');
  const recentlyUpdated = pages.filter((p) => new Date((p as any).updatedAt || 0) >= since7d);
  const outdatedReviewPages = publishedPages.filter(
    (p) => (p.reviewDate && new Date(p.reviewDate) < new Date()) || (p.publishedAt && new Date(p.publishedAt) < reviewCutoff)
  );

  return {
    kpis: {
      totalPages: pages.length,
      publishedPages: publishedPages.length,
      draftPages: draftPages.length,
      scheduledPages: scheduledPageIds.size,
      unpublishedPages: unpublishedPages.length,
      recentlyUpdatedPages: recentlyUpdated.length,
      pendingApproval: approvalsPending.length,
      archivedVersions: versionsCount + archivedPages.length,
      totalFaqs: faqsCount,
      mediaAssets: mediaCount,
    },
    pages: pages.map((p) => ({
      _id: String(p._id),
      slug: p.slug,
      title: p.title,
      titleHi: p.titleI18n?.hi || '',
      category: p.category || p.sectionType || 'general',
      audience: p.audience || 'all',
      status: scheduledPageIds.has(String(p._id)) && !p.isPublished ? 'scheduled' : p.status || (p.isPublished ? 'published' : 'draft'),
      isPublished: p.isPublished,
      version: p.version || 1,
      updatedAt: (p as any).updatedAt,
      updatedByName: p.updatedByName || 'Admin',
      publishedAt: p.publishedAt || null,
      publishedByName: p.publishedByName || '—',
      scheduledAt: p.scheduledAt || null,
      effectiveDate: p.effectiveDate || null,
    })),
    recentlyUpdated: recentlyUpdated.slice(0, 8),
    recentlyPublished: publishedPages.slice(0, 8),
    pendingApprovals: approvalsPending,
    scheduledJobs,
    draftsAttention: draftPages.slice(0, 8),
    outdatedReviews: outdatedReviewPages.slice(0, 8),
  };
}
