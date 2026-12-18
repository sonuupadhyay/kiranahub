import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Badge, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField } from '../../i18n/helpers';
import { CURRENT_PORTAL } from '../../utils/portal';

const FALLBACK_PAGES: Record<string, { titleEn: string; titleHi: string; contentEn: string; contentHi: string; type: 'legal' | 'info' }> = {
  'about-us': {
    titleEn: 'About RashanHub',
    titleHi: 'रशनहब के बारे में',
    type: 'info',
    contentEn:
      'RashanHub connects households across serviceable Indian pincodes with verified local Kirana retailers for fast 18-minute grocery delivery, transparent MRP discounts, and trusted neighborhood Digital Khata credit.',
    contentHi:
      'रशनहब सेवा योग्य भारतीय पिनकोड में परिवारों को 18 मिनट की तेज़ किराना डिलीवरी, पारदर्शी MRP छूट और भरोसेमंद डिजिटल खाता क्रेडिट के लिए सत्यापित स्थानीय किराना दुकानों से जोड़ता है।',
  },
  'contact-us': {
    titleEn: 'Contact Customer Support',
    titleHi: 'ग्राहक सहायता से संपर्क करें',
    type: 'info',
    contentEn:
      'Need help with an order, delivery slot, Digital Khata account, or refund? Raise a ticket directly inside your Customer Dashboard > Support tab for fast resolution, or reach our Bhopal support desk 24×7.',
    contentHi:
      'ऑर्डर, डिलीवरी स्लॉट, डिजिटल खाता या रिफंड में सहायता चाहिए? त्वरित समाधान के लिए अपने ग्राहक डैशबोर्ड > सहायता टैब में टिकट दर्ज करें।',
  },
  terms: {
    titleEn: 'Terms of Service',
    titleHi: 'सेवा की शर्तें',
    type: 'legal',
    contentEn:
      'All orders placed on RashanHub are fulfilled by verified retail Kirana partners serving your selected delivery pincode. Prices, taxes, and stock availability are validated server-side at checkout.',
    contentHi:
      'रशनहब पर दिए गए सभी ऑर्डर आपके चुने हुए पिनकोड में सेवा देने वाले सत्यापित किराना भागीदारों द्वारा पूरे किए जाते हैं। कीमतें, कर और स्टॉक की उपलब्धता चेकआउट पर सर्वर-सत्यापित होती है।',
  },
  privacy: {
    titleEn: 'Privacy Policy',
    titleHi: 'गोपनीयता नीति',
    type: 'legal',
    contentEn:
      'RashanHub protects your account credentials, saved addresses, and financial records with encrypted storage and isolated role-based access control. Your personal order and credit data is never shared with unauthorized users.',
    contentHi:
      'रशनहब आपके खाते, पतों और वित्तीय रिकॉर्ड को एन्क्रिप्टेड स्टोरेज और रोल-आधारित एक्सेस नियंत्रण से सुरक्षित रखता है।',
  },
  'refund-policy': {
    titleEn: 'Returns & Refund Policy',
    titleHi: 'रिटर्न और रिफंड नीति',
    type: 'legal',
    contentEn:
      'Orders can be cancelled prior to packing/dispatch for immediate inventory release. Delivered items with damage, expiry, or missing quantity can be submitted for return/refund from your Customer Dashboard.',
    contentHi:
      'पैकिंग या डिस्पैच से पहले ऑर्डर रद्द किए जा सकते हैं। डिलीवर किए गए ऑर्डर में क्षति या कमी होने पर ग्राहक डैशबोर्ड से रिटर्न/रिफंड अनुरोध दर्ज किया जा सकता है।',
  },
};

export function CmsPageView({ defaultSlug }: { defaultSlug?: string }) {
  const { isHindi, language } = useLanguage();
  const { slug: paramSlug } = useParams();
  const slug = paramSlug || defaultSlug || 'about-us';
  const { data, isLoading } = useQuery({
    queryKey: ['cms-page', slug],
    queryFn: async () => (await api.get(`/cms/${slug}`)).data.data,
    retry: false,
  });

  if (isLoading)
    return <div className="max-w-4xl mx-auto p-6">{isHindi ? 'पृष्ठ लोड हो रहा है...' : 'Loading page...'}</div>;

  const fallback = FALLBACK_PAGES[slug];
  if (!data && !fallback)
    return <div className="max-w-4xl mx-auto p-6">{isHindi ? 'पृष्ठ नहीं मिला।' : 'Page not found.'}</div>;

  const title = data ? localizeField(data.title, data.titleI18n, language) : isHindi ? fallback.titleHi : fallback.titleEn;
  const content = data ? localizeField(data.content, data.contentI18n, language) : isHindi ? fallback.contentHi : fallback.contentEn;
  const sectionType = data?.sectionType || fallback?.type || 'info';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Card className="p-6 sm:p-10 space-y-4">
        <Badge tone={sectionType === 'legal' ? 'amber' : 'green'}>
          {sectionType === 'legal'
            ? isHindi
              ? 'कानूनी एवं नीति प्रकटीकरण'
              : 'LEGAL & POLICY DISCLOSURE'
            : isHindi
              ? 'जानकारी'
              : 'INFORMATION'}
        </Badge>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{title}</h1>
        <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{content}</div>
      </Card>
    </div>
  );
}

export function FaqPage() {
  const { isHindi, language } = useLanguage();
  const { data: faqs = [] } = useQuery({
    queryKey: ['faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data,
  });

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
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
      <div className="space-y-3">
        {faqs.map(
          (f: {
            _id: string;
            question: string;
            questionI18n?: { en?: string; hi?: string };
            answer: string;
            answerI18n?: { en?: string; hi?: string };
            category: string;
          }) => (
            <Card key={f._id} className="p-5">
              <Badge tone="green" className="mb-2">
                {localizeCatalogText(f.category, language)}
              </Badge>
              <h3 className="font-bold text-slate-900">{localizeField(f.question, f.questionI18n, language)}</h3>
              <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                {localizeField(f.answer, f.answerI18n, language)}
              </p>
            </Card>
          )
        )}
      </div>
    </div>
  );
}
