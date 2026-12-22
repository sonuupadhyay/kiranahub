import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Badge, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField } from '../../i18n/helpers';
import { formatDateIST } from '../../utils/format';
import { CURRENT_PORTAL } from '../../utils/portal';

const FALLBACK_PAGES: Record<string, { titleEn: string; titleHi: string; contentEn: string; contentHi: string; type: 'legal' | 'info' }> = {
  'about-us': {
    titleEn: 'About RashanHub',
    titleHi: 'रशनहब के बारे में',
    type: 'info',
    contentEn:
      'RashanHub connects households across serviceable Indian pincodes with verified local Kirana retailers for fast grocery delivery and transparent billing.',
    contentHi:
      'रशनहब सेवा योग्य भारतीय पिनकोड में परिवारों को सत्यापित स्थानीय किराना दुकानों से जोड़ता है।',
  },
  'contact-us': {
    titleEn: 'Contact Customer Support',
    titleHi: 'ग्राहक सहायता से संपर्क करें',
    type: 'info',
    contentEn:
      'Need help with an order, delivery slot, Digital Khata account, or refund? Raise a ticket directly inside your Customer Dashboard > Support tab.',
    contentHi:
      'ऑर्डर, डिलीवरी स्लॉट, डिजिटल खाता या रिफंड में सहायता चाहिए? अपने ग्राहक डैशबोर्ड > सहायता टैब में टिकट दर्ज करें।',
  },
  terms: {
    titleEn: 'Terms of Service',
    titleHi: 'सेवा की शर्तें',
    type: 'legal',
    contentEn:
      'All orders placed on RashanHub are fulfilled by verified retail Kirana partners serving your selected delivery pincode.',
    contentHi:
      'रशनहब पर दिए गए सभी ऑर्डर आपके चुने हुए पिनकोड में सेवा देने वाले सत्यापित किराना भागीदारों द्वारा पूरे किए जाते हैं।',
  },
  privacy: {
    titleEn: 'Privacy Policy',
    titleHi: 'गोपनीयता नीति',
    type: 'legal',
    contentEn:
      'RashanHub protects your account credentials, saved addresses, and financial records with encrypted storage and isolated role-based access control.',
    contentHi:
      'रशनहब आपके खाते, पतों और वित्तीय रिकॉर्ड को एन्क्रिप्टेड स्टोरेज और रोल-आधारित एक्सेस नियंत्रण से सुरक्षित रखता है।',
  },
  'refund-policy': {
    titleEn: 'Returns & Refund Policy',
    titleHi: 'रिटर्न और रिफंड नीति',
    type: 'legal',
    contentEn:
      'Delivered items with damage, expiry, or missing quantity can be submitted for condition-verified return and refund from your dashboard.',
    contentHi:
      'क्षति या कमी होने पर ग्राहक डैशबोर्ड से स्थिति-सत्यापित रिटर्न और रिफंड अनुरोध दर्ज किया जा सकता है।',
  },
};

export function CmsPageView({ defaultSlug }: { defaultSlug?: string }) {
  const { isHindi, language } = useLanguage();
  const { slug: paramSlug } = useParams();
  const slug = (paramSlug || defaultSlug || 'about-us').toLowerCase();
  const { data, isLoading } = useQuery({
    queryKey: ['cms-page', slug],
    queryFn: async () => (await api.get(`/cms/${slug}`)).data.data,
    retry: false,
  });

  useEffect(() => {
    if (!data) return;
    const seoTitle = isHindi && data.seo?.seoTitleHi ? data.seo.seoTitleHi : data.seo?.seoTitle || data.title;
    if (seoTitle) document.title = `${seoTitle} | RashanHub`;
    const metaDesc = isHindi && data.seo?.metaDescriptionHi ? data.seo.metaDescriptionHi : data.seo?.metaDescription || data.shortDescription;
    if (metaDesc) {
      let tag = document.querySelector('meta[name="description"]');
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('name', 'description');
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', metaDesc);
    }
  }, [data, isHindi]);

  if (isLoading)
    return <div className="max-w-4xl mx-auto p-6">{isHindi ? 'पृष्ठ लोड हो रहा है...' : 'Loading page...'}</div>;

  const fallback = FALLBACK_PAGES[slug];
  if (!data && !fallback)
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <Card className="p-8 text-center space-y-2">
          <h1 className="text-xl font-extrabold text-slate-900">{isHindi ? 'पृष्ठ उपलब्ध नहीं है' : 'Content Currently Unavailable'}</h1>
          <p className="text-xs text-slate-500">
            {isHindi ? 'यह सामग्री प्रकाशित नहीं है या हटा दी गई है।' : 'This CMS page is either unpublished or does not exist.'}
          </p>
        </Card>
      </div>
    );

  const title = data ? localizeField(data.title, data.titleI18n, language) : isHindi ? fallback.titleHi : fallback.titleEn;
  const htmlBody = data
    ? isHindi && data.sanitizedHtmlHi
      ? data.sanitizedHtmlHi
      : data.sanitizedHtml || ''
    : '';
  const plainFallback = data ? localizeField(data.content, data.contentI18n, language) : isHindi ? fallback.contentHi : fallback.contentEn;
  const missingHindiTranslation = Boolean(data && isHindi && !data.translationStatus?.hi && !data.sanitizedHtmlHi && !data.contentI18n?.hi);
  const sectionType = data?.sectionType || fallback?.type || 'info';
  const sd = data?.structuredData as Record<string, any> | undefined;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Card className="p-6 sm:p-10 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone={sectionType === 'legal' ? 'amber' : 'green'}>
            {sectionType === 'legal'
              ? isHindi
                ? 'कानूनी एवं नीति प्रकटीकरण'
                : 'LEGAL & POLICY DISCLOSURE'
              : isHindi
                ? 'जानकारी'
                : 'INFORMATION'}
          </Badge>
          {data?.version && (
            <span className="text-[11px] font-semibold text-slate-500">
              v{data.version}
              {data.effectiveDate ? ` • ${isHindi ? 'प्रभावी' : 'Effective'}: ${formatDateIST(data.effectiveDate)}` : ''}
            </span>
          )}
        </div>

        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{title}</h1>

        {missingHindiTranslation && (
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
            हिंदी अनुवाद अभी उपलब्ध नहीं है — मूल अंग्रेज़ी सामग्री दिखाई जा रही है।
          </div>
        )}

        {slug === 'about-us' && sd && (sd.mission || sd.vision) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {sd.mission && (
              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-100">
                <p className="text-[11px] font-bold uppercase text-blue-700">{isHindi ? 'हमारा मिशन' : 'Mission'}</p>
                <p className="text-xs text-slate-700 mt-1">{String(sd.mission)}</p>
              </div>
            )}
            {sd.vision && (
              <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-100">
                <p className="text-[11px] font-bold uppercase text-emerald-700">{isHindi ? 'हमारा विज़न' : 'Vision'}</p>
                <p className="text-xs text-slate-700 mt-1">{String(sd.vision)}</p>
              </div>
            )}
          </div>
        )}

        {slug === 'contact-us' && sd && (sd.supportEmail || sd.supportPhone || sd.officeAddress) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            {sd.companyName && <p><strong>{isHindi ? 'कंपनी' : 'Company'}:</strong> {String(sd.companyName)}</p>}
            {sd.supportEmail && <p><strong>{isHindi ? 'ईमेल' : 'Support Email'}:</strong> {String(sd.supportEmail)}</p>}
            {sd.supportPhone && <p><strong>{isHindi ? 'फ़ोन' : 'Helpline'}:</strong> {String(sd.supportPhone)}</p>}
            {sd.businessHours && <p><strong>{isHindi ? 'समय' : 'Business Hours'}:</strong> {String(sd.businessHours)}</p>}
            {sd.officeAddress && <p className="sm:col-span-2"><strong>{isHindi ? 'पता' : 'Office Address'}:</strong> {String(sd.officeAddress)}</p>}
          </div>
        )}

        {htmlBody ? (
          <div
            className="prose prose-sm max-w-none text-slate-700 leading-relaxed"
            dangerouslySetInnerHTML={{ __html: htmlBody }}
          />
        ) : (
          <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{plainFallback}</div>
        )}
      </Card>
    </div>
  );
}

export function FaqPage() {
  const { isHindi, language } = useLanguage();
  const [audienceFilter, setAudienceFilter] = useState('all');
  const { data: faqs = [] } = useQuery({
    queryKey: ['faqs', audienceFilter],
    queryFn: async () => (await api.get('/faqs', { params: audienceFilter !== 'all' ? { audience: audienceFilter } : {} })).data.data,
  });

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900">
            {isHindi ? 'अक्सर पूछे जाने वाले प्रश्न (FAQs)' : 'Frequently Asked Questions'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {CURRENT_PORTAL === 'customer'
              ? isHindi
                ? 'किराना डिलीवरी, ऑर्डर ट्रैकिंग, डिजिटल खाता और भुगतान से जुड़ी जानकारी'
                : 'Everything about local grocery delivery, order tracking, Digital Khata & payments'
              : isHindi
                ? 'किराना, थोक सप्लाई, डिजिटल खाता और ऋणदाता वित्तपोषण से जुड़ी सभी जानकारी'
                : 'Everything about groceries, wholesale supply, Digital Khata & Lender Financing'}
          </p>
        </div>
        <select
          value={audienceFilter}
          onChange={(e) => setAudienceFilter(e.target.value)}
          className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white font-semibold"
        >
          <option value="all">{isHindi ? 'सभी उपयोगकर्ता' : 'All Audiences'}</option>
          <option value="customer">{isHindi ? 'ग्राहक (Customer)' : 'Customers'}</option>
          <option value="retailer">{isHindi ? 'रिटेलर (Retailer)' : 'Retailers'}</option>
          <option value="wholesaler">{isHindi ? 'होलसेलर (Wholesaler)' : 'Wholesalers'}</option>
          <option value="business_buyer">{isHindi ? 'बिज़नेस खरीदार' : 'Business Buyers'}</option>
        </select>
      </div>
      <div className="space-y-3">
        {faqs.map(
          (f: {
            _id: string;
            question: string;
            questionI18n?: { en?: string; hi?: string };
            answer: string;
            answerI18n?: { en?: string; hi?: string };
            answerHtml?: string;
            answerHtmlHi?: string;
            category: string;
          }) => {
            const ansHtml = isHindi && f.answerHtmlHi ? f.answerHtmlHi : f.answerHtml;
            return (
              <Card key={f._id} className="p-5">
                <Badge tone="green" className="mb-2">
                  {localizeCatalogText(f.category, language)}
                </Badge>
                <h3 className="font-bold text-slate-900">{localizeField(f.question, f.questionI18n, language)}</h3>
                {ansHtml ? (
                  <div
                    className="prose prose-sm max-w-none text-slate-600 mt-1.5 leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: ansHtml }}
                  />
                ) : (
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                    {localizeField(f.answer, f.answerI18n, language)}
                  </p>
                )}
              </Card>
            );
          }
        )}
      </div>
    </div>
  );
}
