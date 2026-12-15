import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Badge, Card } from '../../components/ui/Primitives';

export function CmsPageView() {
  const { slug } = useParams();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['cms-page', slug],
    queryFn: async () => (await api.get(`/cms/${slug}`)).data.data,
  });

  if (isLoading) return <div className="max-w-4xl mx-auto p-6">Loading page...</div>;
  if (isError || !data) return <div className="max-w-4xl mx-auto p-6">Page not found.</div>;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Card className="p-6 sm:p-10 space-y-4">
        <Badge tone={data.sectionType === 'legal' ? 'amber' : 'green'}>
          {data.sectionType === 'legal' ? 'LEGAL & POLICY DISCLOSURE' : 'INFORMATION'}
        </Badge>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{data.title}</h1>
        <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{data.content}</div>
      </Card>
    </div>
  );
}

export function FaqPage() {
  const { data: faqs = [] } = useQuery({
    queryKey: ['faqs'],
    queryFn: async () => (await api.get('/faqs')).data.data,
  });

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold text-slate-900">Frequently Asked Questions</h1>
        <p className="text-sm text-slate-500 mt-1">Everything about B2C groceries, B2B bulk supply, Digital Khata & Lender Financing</p>
      </div>
      <div className="space-y-3">
        {faqs.map((f: { _id: string; question: string; answer: string; category: string }) => (
          <Card key={f._id} className="p-5">
            <Badge tone="green" className="mb-2">{f.category}</Badge>
            <h3 className="font-bold text-slate-900">{f.question}</h3>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{f.answer}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
