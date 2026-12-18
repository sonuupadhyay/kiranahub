import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Badge, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, localizeField } from '../../i18n/helpers';

export function CmsPageView() {
  const { isHindi, language } = useLanguage();
  const { slug } = useParams();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['cms-page', slug],
    queryFn: async () => (await api.get(`/cms/${slug}`)).data.data,
  });

  if (isLoading)
    return <div className="max-w-4xl mx-auto p-6">{isHindi ? 'पृष्ठ लोड हो रहा है...' : 'Loading page...'}</div>;
  if (isError || !data)
    return <div className="max-w-4xl mx-auto p-6">{isHindi ? 'पृष्ठ नहीं मिला।' : 'Page not found.'}</div>;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Card className="p-6 sm:p-10 space-y-4">
        <Badge tone={data.sectionType === 'legal' ? 'amber' : 'green'}>
          {data.sectionType === 'legal'
            ? isHindi
              ? 'कानूनी एवं नीति प्रकटीकरण'
              : 'LEGAL & POLICY DISCLOSURE'
            : isHindi
              ? 'जानकारी'
              : 'INFORMATION'}
        </Badge>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
          {localizeField(data.title, data.titleI18n, language)}
        </h1>
        <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
          {localizeField(data.content, data.contentI18n, language)}
        </div>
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
          {isHindi
            ? 'B2C किराना, B2B थोक सप्लाई, डिजिटल खाता और ऋणदाता वित्तपोषण से जुड़ी सभी जानकारी'
            : 'Everything about B2C groceries, B2B bulk supply, Digital Khata & Lender Financing'}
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
