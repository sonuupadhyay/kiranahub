import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, HelpCircle, MailCheck, Search, Send } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField } from '../../i18n/helpers';
import { formatDateIST } from '../../utils/format';
import { CURRENT_PORTAL } from '../../utils/portal';
import { useAppStore } from '../../store/useAppStore';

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
  const { user } = useAppStore();
  const { slug: paramSlug } = useParams();
  const slug = (paramSlug || defaultSlug || 'about-us').toLowerCase();
  const { data, isLoading } = useQuery({
    queryKey: ['cms-page', slug],
    queryFn: async () => (await api.get(`/cms/${slug}`)).data.data,
    retry: false,
  });
  const [contactForm, setContactForm] = useState({
    name: user?.fullName || '',
    email: user?.email || '',
    phone: user?.mobile || '',
    subject: '',
    message: '',
    _hpWebsite: '',
  });
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactDone, setContactDone] = useState<{ enquiryNumber: string } | null>(null);
  const [contactErr, setContactErr] = useState('');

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

        {Array.isArray(data?.versionHistory) && data.versionHistory.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              {isHindi ? 'प्रकाशन संस्करण इतिहास' : 'Published Version History'}
            </h3>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {data.versionHistory.map((vh: { versionNumber: number; effectiveDate?: string; changeSummary?: string }) => (
                <span key={vh.versionNumber} className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-600">
                  v{vh.versionNumber}
                  {vh.effectiveDate ? ` • ${formatDateIST(vh.effectiveDate)}` : ''}
                  {vh.changeSummary ? ` (${vh.changeSummary})` : ''}
                </span>
              ))}
            </div>
          </div>
        )}

        {slug === 'contact-us' && (
          <div className="pt-6 border-t border-slate-200 space-y-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                {isHindi ? 'संपर्क पूछताछ फ़ॉर्म' : 'Send Us an Enquiry'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isHindi
                  ? 'आपकी पूछताछ सीधे सहायता टीम के पास सुरक्षित रूप से दर्ज होती है।'
                  : 'Submitted enquiries are recorded securely and routed directly to our authorized support team.'}
              </p>
            </div>
            {contactDone && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
                <MailCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <div className="font-extrabold">
                    {isHindi ? 'पूछताछ सफलतापूर्वक सबमिट हो गई!' : 'Enquiry Submitted Successfully'}
                  </div>
                  <p className="mt-0.5">
                    {isHindi ? 'संदर्भ संख्या:' : 'Reference Number:'}{' '}
                    <span className="font-mono font-bold">{contactDone.enquiryNumber}</span>
                  </p>
                </div>
              </div>
            )}
            {contactErr && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
                {contactErr}
              </div>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setContactErr('');
                setContactSubmitting(true);
                try {
                  const res = await api.post('/contact-enquiries', contactForm);
                  setContactDone({ enquiryNumber: res.data.data.enquiryNumber });
                  setContactForm({ ...contactForm, subject: '', message: '', _hpWebsite: '' });
                } catch (err) {
                  setContactErr(getApiError(err));
                } finally {
                  setContactSubmitting(false);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            >
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={contactForm._hpWebsite}
                onChange={(e) => setContactForm({ ...contactForm, _hpWebsite: e.target.value })}
                className="hidden"
              />
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'पूरा नाम' : 'Full Name'} *</label>
                <input
                  required
                  minLength={2}
                  value={contactForm.name}
                  onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'ईमेल पता' : 'Email Address'} *</label>
                <input
                  required
                  type="email"
                  value={contactForm.email}
                  onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'मोबाइल नंबर (वैकल्पिक)' : 'Phone Number (Optional)'}</label>
                <input
                  pattern="^[6-9]\d{9}$"
                  placeholder="10-digit mobile"
                  value={contactForm.phone}
                  onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'विषय' : 'Subject'} *</label>
                <input
                  required
                  minLength={3}
                  value={contactForm.subject}
                  onChange={(e) => setContactForm({ ...contactForm, subject: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'संदेश' : 'Message'} *</label>
                <textarea
                  required
                  minLength={10}
                  rows={4}
                  value={contactForm.message}
                  onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                <Button type="submit" disabled={contactSubmitting}>
                  <Send className="w-3.5 h-3.5 mr-1.5" />
                  {contactSubmitting ? (isHindi ? 'भेजा जा रहा है...' : 'Submitting...') : isHindi ? 'संदेश भेजें' : 'Submit Enquiry'}
                </Button>
                <Link to="/dashboard/customer?tab=support" className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'ऑर्डर टिकट की स्थिति देखें →' : 'Track existing support ticket →'}
                </Link>
              </div>
            </form>
          </div>
        )}
      </Card>
    </div>
  );
}

export function FaqPage() {
  const { isHindi, language } = useLanguage();
  const [audienceFilter, setAudienceFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const { data: faqs = [], isLoading } = useQuery({
    queryKey: ['faqs', audienceFilter, searchQuery],
    queryFn: async () =>
      (
        await api.get('/faqs', {
          params: {
            ...(audienceFilter !== 'all' ? { audience: audienceFilter } : {}),
            ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
          },
        })
      ).data.data,
  });

  const categories = Array.from(new Set(faqs.map((f: { category: string }) => f.category).filter(Boolean))) as string[];
  const visibleFaqs =
    categoryFilter === 'all' ? faqs : faqs.filter((f: { category: string }) => f.category === categoryFilter);

  const toggleItem = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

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

      <Card className="p-3.5 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isHindi ? 'प्रश्न खोजें...' : 'Search FAQs by keyword...'}
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs"
          />
        </div>
        {categories.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-bold border ${
                categoryFilter === 'all' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  categoryFilter === cat ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {localizeCatalogText(cat, language)}
              </button>
            ))}
          </div>
        )}
      </Card>

      {isLoading ? (
        <div className="text-xs text-slate-500">{isHindi ? 'लोड हो रहा है...' : 'Loading FAQs...'}</div>
      ) : visibleFaqs.length === 0 ? (
        <Card className="p-6 text-center text-xs text-slate-500">
          {isHindi ? 'कोई मेल खाने वाला प्रश्न नहीं मिला।' : 'No matching FAQs found.'}
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleFaqs.map(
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
              const isOpen = openIds[f._id] !== false && Object.keys(openIds).length === 0 ? false : Boolean(openIds[f._id]);
              return (
                <Card key={f._id} className="p-4 sm:p-5">
                  <button
                    type="button"
                    onClick={() => toggleItem(f._id)}
                    aria-expanded={isOpen}
                    className="w-full text-left flex items-start justify-between gap-3"
                  >
                    <div>
                      <Badge tone="green" className="mb-1.5">
                        {localizeCatalogText(f.category, language)}
                      </Badge>
                      <h3 className="font-bold text-slate-900">{localizeField(f.question, f.questionI18n, language)}</h3>
                    </div>
                    {isOpen ? <ChevronUp className="w-4 h-4 text-slate-500 shrink-0 mt-1" /> : <ChevronDown className="w-4 h-4 text-slate-500 shrink-0 mt-1" />}
                  </button>
                  {isOpen && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      {ansHtml ? (
                        <div
                          className="prose prose-sm max-w-none text-slate-600 leading-relaxed"
                          dangerouslySetInnerHTML={{ __html: ansHtml }}
                        />
                      ) : (
                        <p className="text-sm text-slate-600 leading-relaxed">
                          {localizeField(f.answer, f.answerI18n, language)}
                        </p>
                      )}
                    </div>
                  )}
                </Card>
              );
            }
          )}
        </div>
      )}

      <Card className="p-5 bg-blue-50/70 border-blue-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          <HelpCircle className="w-5 h-5 text-blue-600 shrink-0" />
          <div>
            <div className="font-extrabold text-slate-900">{isHindi ? 'अभी भी सहायता चाहिए?' : 'Still need help?'}</div>
            <p className="text-slate-600">
              {isHindi ? 'हमारी सहायता टीम से सीधे संपर्क करें या टिकट दर्ज करें।' : 'Reach out directly via Contact Us or raise a Support Ticket.'}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link to="/contact-us" className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 hover:bg-slate-50">
            {isHindi ? 'संपर्क करें' : 'Contact Us'}
          </Link>
          <Link to="/dashboard/customer?tab=support" className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700">
            {isHindi ? 'सहायता टिकट' : 'Support Desk'}
          </Link>
        </div>
      </Card>
    </div>
  );
}
