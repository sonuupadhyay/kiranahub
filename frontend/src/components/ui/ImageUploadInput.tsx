import React, { useState } from 'react';
import { Upload, CheckCircle2 } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';

export function ImageUploadInput({
  folder = 'kiranasetu/products',
  value,
  onUploaded,
  label,
}: {
  folder?: string;
  value?: string;
  onUploaded: (url: string) => void;
  label?: string;
}) {
  const { t, isHindi } = useLanguage();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', folder);
      const res = await api.post('/uploads/image', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onUploaded(res.data.data.url);
    } catch (err) {
      setError(getApiError(err, 'Image upload failed'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1">
      <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-300 bg-surface hover:bg-blue-50 text-xs font-bold text-slate-700 cursor-pointer">
        <Upload className="w-3.5 h-3.5 text-blue-600" />
        <span>
          {uploading ? t('common:actions.uploading') : label || t('common:actions.upload')}
        </span>
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFile} className="hidden" />
      </label>
      {value && (
        <div className="flex items-center gap-2 text-[11px] text-blue-700 font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <a href={value} target="_blank" rel="noreferrer" className="underline truncate max-w-[220px]">
            {isHindi ? 'क्लाउडिनरी पर अपलोड हो गया' : 'Uploaded to Cloudinary'}
          </a>
        </div>
      )}
      {error && <p className="text-[11px] text-rose-600 font-semibold">{error}</p>}
    </div>
  );
}
