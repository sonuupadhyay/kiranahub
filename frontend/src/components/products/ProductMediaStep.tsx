import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  FileText,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  Video,
  X,
  ZoomIn,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button } from '../ui/Primitives';
import {
  AmazonProductFormState,
  ComplianceDocItem,
  MediaSlotItem,
  MediaSlotRole,
  compressAndMeasureImageFile,
} from './productListingTypes';

const MEDIA_ROLES: Array<{ id: MediaSlotRole; en: string; hi: string }> = [
  { id: 'main', en: 'Main Product Image', hi: 'मुख्य उत्पाद छवि' },
  { id: 'front', en: 'Front View', hi: 'सामने का दृश्य' },
  { id: 'back', en: 'Back View', hi: 'पीछे का दृश्य' },
  { id: 'side', en: 'Side View', hi: 'साइड दृश्य' },
  { id: 'packaging', en: 'Packaging Image', hi: 'पैकेजिंग छवि' },
  { id: 'ingredients', en: 'Ingredients Image', hi: 'सामग्री छवि' },
  { id: 'label', en: 'Label / Nutrition Image', hi: 'लेबल / पोषण छवि' },
  { id: 'in_use', en: 'Product-in-Use Image', hi: 'उपयोग दृश्य छवि' },
  { id: 'gallery', en: 'Additional Gallery Image', hi: 'अतिरिक्त गैलरी छवि' },
];

interface Props {
  form: AmazonProductFormState;
  setForm: React.Dispatch<React.SetStateAction<AmazonProductFormState>>;
  allowCustomImages?: boolean;
  isHindi: boolean;
  onError: (msg: string) => void;
}

export function ProductMediaStep({
  form,
  setForm,
  allowCustomImages = true,
  isHindi,
  onError,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<Array<{ name: string; pct: number; status: 'uploading' | 'done' | 'error'; err?: string }>>([]);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [activeUploadRole, setActiveUploadRole] = useState<MediaSlotRole>('gallery');
  const [docType, setDocType] = useState('FSSAI_LICENSE');
  const [docLabel, setDocLabel] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const uploadImageFiles = async (files: FileList | File[], roleOverride?: MediaSlotRole, replaceIdx?: number) => {
    if (!allowCustomImages) {
      onError(isHindi ? 'एडमिन नीति द्वारा कस्टम छवि अपलोड प्रतिबंधित है।' : 'Admin catalogue policy restricts custom seller images.');
      return;
    }
    const arr = Array.from(files || []);
    if (!arr.length) return;

    for (const rawFile of arr) {
      const qIdx = Date.now() + Math.random();
      setUploadQueue((prev) => [...prev, { name: `${rawFile.name}#${qIdx}`, pct: 10, status: 'uploading' }]);
      try {
        const { file, width, height } = await compressAndMeasureImageFile(rawFile);
        const fd = new FormData();
        fd.append('file', file);
        fd.append('folder', 'kiranasetu/products');
        const res = await api.post('/uploads/product-media', fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (evt) => {
            if (evt.total) {
              const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
              setUploadQueue((prev) => prev.map((x) => (x.name === `${rawFile.name}#${qIdx}` ? { ...x, pct } : x)));
            }
          },
        });
        const uploaded = res.data?.data;
        if (!uploaded?.url) throw new Error('Storage did not confirm uploaded URL');

        setUploadQueue((prev) =>
          prev.map((x) => (x.name === `${rawFile.name}#${qIdx}` ? { ...x, pct: 100, status: 'done' } : x))
        );

        setForm((prev) => {
          const slots = [...prev.mediaSlots];
          const chosenRole = roleOverride || (slots.length === 0 ? 'main' : activeUploadRole);
          const nextItem: MediaSlotItem = {
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            url: uploaded.url,
            fileKey: uploaded.fileKey || uploaded.publicId,
            role: chosenRole,
            filename: uploaded.filename || file.name,
            mimeType: uploaded.mimeType || file.type,
            width,
            height,
            isPrimary: replaceIdx !== undefined ? slots[replaceIdx]?.isPrimary : slots.length === 0,
            sortOrder: replaceIdx !== undefined ? replaceIdx : slots.length,
          };
          if (typeof replaceIdx === 'number' && slots[replaceIdx]) {
            slots[replaceIdx] = { ...nextItem, role: slots[replaceIdx].role };
          } else {
            slots.push(nextItem);
          }
          return { ...prev, mediaSlots: slots };
        });
      } catch (err) {
        const message = err instanceof Error && !('response' in (err as object)) ? err.message : getApiError(err, 'Image upload failed');
        setUploadQueue((prev) =>
          prev.map((x) => (x.name === `${rawFile.name}#${qIdx}` ? { ...x, status: 'error', err: message } : x))
        );
        onError(message);
      }
    }
  };

  const setPrimarySlot = (idx: number) => {
    setForm((prev) => {
      const next = prev.mediaSlots.map((m, i) => ({ ...m, isPrimary: i === idx }));
      const [chosen] = next.splice(idx, 1);
      if (chosen) next.unshift({ ...chosen, isPrimary: true, role: chosen.role === 'gallery' ? 'main' : chosen.role });
      return { ...prev, mediaSlots: next.map((m, i) => ({ ...m, sortOrder: i })) };
    });
  };

  const moveSlot = (idx: number, dir: -1 | 1) => {
    setForm((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.mediaSlots.length) return prev;
      const copy = [...prev.mediaSlots];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return { ...prev, mediaSlots: copy.map((m, i) => ({ ...m, sortOrder: i })) };
    });
  };

  const removeSlot = (idx: number) => {
    setForm((prev) => {
      const next = prev.mediaSlots.filter((_, i) => i !== idx);
      if (next.length > 0 && !next.some((m) => m.isPrimary)) {
        next[0] = { ...next[0], isPrimary: true };
      }
      return { ...prev, mediaSlots: next.map((m, i) => ({ ...m, sortOrder: i })) };
    });
  };

  const uploadComplianceDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/uploads/document', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data?.data;
      if (!d?.fileKey) throw new Error('Private document upload did not confirm storage key');
      const entry: ComplianceDocItem = {
        docId: `doc-${Date.now()}`,
        label: docLabel.trim() || file.name,
        docType,
        fileKey: d.fileKey,
        filename: d.name || file.name,
        mimeType: d.mimeType || file.type,
      };
      setForm((prev) => ({ ...prev, complianceDocs: [...prev.complianceDocs, entry] }));
      setDocLabel('');
    } catch (err) {
      onError(getApiError(err, 'Compliance document upload failed'));
    } finally {
      setUploadingDoc(false);
      e.target.value = '';
    }
  };

  const viewPrivateDoc = async (doc: ComplianceDocItem) => {
    try {
      const res = await api.get(`/uploads/document/${encodeURIComponent(doc.fileKey)}`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      onError(getApiError(err, 'Unable to preview private document'));
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* Drag & Drop Multi-Image Uploader */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-black text-slate-900">
              {isHindi ? 'उत्पाद छवियाँ व गैलरी प्रबंधन' : 'Product Images & Multi-Angle Gallery'}
            </h4>
            <p className="text-[11px] text-slate-500">
              {isHindi
                ? 'JPG, PNG, WEBP अपलोड करें (ऑटो-कम्प्रेशन व डाइमेंशन सत्यापन सहित)। मुख्य, सामने, पीछे, पैकेजिंग व सामग्री के दृश्य चुनें।'
                : 'Upload JPG, PNG, or WEBP with automatic client optimization, angle role tagging, reorder & primary selection.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-600">{isHindi ? 'अगला छवि कोण:' : 'Next Image Angle:'}</span>
            <select
              value={activeUploadRole}
              onChange={(e) => setActiveUploadRole(e.target.value as MediaSlotRole)}
              className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              {MEDIA_ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {isHindi ? r.hi : r.en}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files?.length) void uploadImageFiles(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${
            dragging ? 'border-blue-600 bg-blue-50/70' : 'border-slate-300 bg-slate-50/60 hover:border-blue-400'
          }`}
        >
          <ImageIcon className="w-8 h-8 text-blue-600 mx-auto mb-2" />
          <div className="font-extrabold text-slate-800">
            {isHindi ? 'यहाँ एक या अधिक छवियाँ खींचें और छोड़ें' : 'Drag & drop one or more product images here'}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 mb-3">
            {isHindi ? 'JPG, PNG, WEBP • अधिकतम 5 MB प्रति छवि • मोबाइल गैलरी/कैमरा समर्थित' : 'JPG, PNG, WEBP • Max 5 MB per image • Supports desktop & mobile uploads'}
          </p>
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer shadow-sm">
            <Upload className="w-3.5 h-3.5" />
            <span>{isHindi ? 'फ़ाइलें चुनें' : 'Browse Images'}</span>
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                if (e.target.files?.length) void uploadImageFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>

        {/* Upload Progress Feed */}
        {uploadQueue.length > 0 && (
          <div className="space-y-1.5">
            {uploadQueue.slice(-4).map((q) => (
              <div key={q.name} className="p-2.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700 truncate">{q.name.split('#')[0]}</span>
                {q.status === 'uploading' && (
                  <div className="flex items-center gap-2 w-40">
                    <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className="h-full bg-blue-600 transition-all" style={{ width: `${q.pct}%` }} />
                    </div>
                    <span className="text-[10px] font-bold text-blue-700">{q.pct}%</span>
                  </div>
                )}
                {q.status === 'done' && (
                  <span className="text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {isHindi ? 'सहेजा गया' : 'Stored'}
                  </span>
                )}
                {q.status === 'error' && <span className="text-[11px] font-bold text-rose-600">{q.err}</span>}
              </div>
            ))}
          </div>
        )}

        {/* Uploaded Gallery Grid */}
        {form.mediaSlots.length > 0 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {form.mediaSlots.map((slot, idx) => (
              <div
                key={slot.id}
                className={`p-3 rounded-2xl border bg-white space-y-2.5 ${
                  slot.isPrimary ? 'border-blue-500 ring-1 ring-blue-500/30' : 'border-slate-200'
                }`}
              >
                <div className="relative h-36 rounded-xl bg-slate-50 border border-slate-100 overflow-hidden flex items-center justify-center group">
                  <img src={slot.url} alt={slot.filename || 'Product'} className="max-h-full max-w-full object-contain" />
                  {slot.isPrimary && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-extrabold inline-flex items-center gap-1">
                      <Star className="w-2.5 h-2.5 fill-white" /> Primary
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setZoomUrl(slot.url)}
                    className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-white/90 border border-slate-200 text-slate-700 hover:bg-blue-50"
                    title="Zoom Preview"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-slate-700 truncate">{slot.filename || `Image #${idx + 1}`}</span>
                    {slot.width && slot.height && (
                      <span className="text-slate-400 shrink-0">{slot.width}×{slot.height}</span>
                    )}
                  </div>
                  <select
                    value={slot.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as MediaSlotRole;
                      setForm((prev) => ({
                        ...prev,
                        mediaSlots: prev.mediaSlots.map((m, i) => (i === idx ? { ...m, role: nextRole } : m)),
                      }));
                    }}
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 text-[11px] bg-slate-50 font-semibold"
                  >
                    {MEDIA_ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {isHindi ? r.hi : r.en}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-100">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveSlot(idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-35"
                      title="Move Up"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSlot(idx, 1)}
                      disabled={idx === form.mediaSlots.length - 1}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-35"
                      title="Move Down"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    {!slot.isPrimary && (
                      <Button size="sm" variant="outline" onClick={() => setPrimarySlot(idx)}>
                        {isHindi ? 'मुख्य बनाएं' : 'Set Primary'}
                      </Button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <label className="p-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 text-blue-700 cursor-pointer" title="Replace">
                      <RefreshCw className="w-3 h-3" />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          if (e.target.files?.length) void uploadImageFiles(e.target.files, slot.role, idx);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeSlot(idx)}
                      className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                      title="Delete"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Product Videos */}
      <div className="grid sm:grid-cols-2 gap-3 p-4 rounded-2xl border border-slate-200 bg-slate-50/50">
        <div>
          <label className="font-bold text-slate-700 flex items-center gap-1.5 mb-1">
            <Video className="w-3.5 h-3.5 text-blue-600" />
            {isHindi ? 'उत्पाद डेमो वीडियो URL (वैकल्पिक)' : 'Product Demonstration Video URL (Optional)'}
          </label>
          <input
            type="url"
            value={form.videoUrl}
            onChange={(e) => setForm((p) => ({ ...p, videoUrl: e.target.value }))}
            placeholder="https://..."
            className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
          />
        </div>
        <div>
          <label className="font-bold text-slate-700 flex items-center gap-1.5 mb-1">
            <Video className="w-3.5 h-3.5 text-indigo-600" />
            {isHindi ? 'उपयोग निर्देश वीडियो URL (वैकल्पिक)' : 'Instructional / How-to-Use Video URL (Optional)'}
          </label>
          <input
            type="url"
            value={form.instructionVideoUrl}
            onChange={(e) => setForm((p) => ({ ...p, instructionVideoUrl: e.target.value }))}
            placeholder="https://..."
            className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
          />
        </div>
      </div>

      {/* Private Compliance & PDF Specifications Vault */}
      <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-slate-900 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-amber-700" />
              {isHindi ? 'निजी अनुपालन व प्रमाणन दस्तावेज़ (PDF / छवि)' : 'Private Compliance Documents, Lab Reports & PDF Manuals'}
            </h4>
            <p className="text-[11px] text-amber-900">
              {isHindi
                ? 'ये दस्तावेज़ केवल एडमिन समीक्षा के लिए निजी रूप से संग्रहीत रहते हैं और सार्वजनिक ग्राहक पृष्ठ पर कभी नहीं दिखते।'
                : 'Stored privately for Admin compliance verification only — strictly never exposed via public product URLs.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value)}
            className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
          >
            <option value="FSSAI_LICENSE">FSSAI License</option>
            <option value="BRAND_AUTH">Brand Authorization</option>
            <option value="MFG_LICENSE">Manufacturer License</option>
            <option value="SAFETY_CERT">Safety / ISO Certificate</option>
            <option value="PDF_SPEC_SHEET">PDF Spec / User Manual</option>
          </select>
          <input
            value={docLabel}
            onChange={(e) => setDocLabel(e.target.value)}
            placeholder={isHindi ? 'दस्तावेज़ लेबल (उदा. FSSAI Cert 2026)' : 'Document label (e.g. FSSAI Cert 2026)'}
            className="h-9 px-3 rounded-xl border border-slate-300 bg-white flex-1 min-w-[180px]"
          />
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-400 bg-white hover:bg-amber-50 font-bold text-amber-900 cursor-pointer">
            <FileText className="w-3.5 h-3.5" />
            <span>{uploadingDoc ? (isHindi ? 'अपलोड...' : 'Uploading...') : isHindi ? 'निजी फ़ाइल चुनें' : 'Upload Private Doc'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={uploadComplianceDoc} className="hidden" />
          </label>
        </div>

        {form.complianceDocs.length > 0 && (
          <div className="space-y-1.5">
            {form.complianceDocs.map((d, idx) => (
              <div key={d.docId} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-amber-200">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{d.label}</div>
                  <div className="text-[10px] text-slate-500">{d.docType} • {d.filename || d.fileKey}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => void viewPrivateDoc(d)}>
                    <Eye className="w-3 h-3 mr-1" /> {isHindi ? 'देखें' : 'View'}
                  </Button>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        complianceDocs: prev.complianceDocs.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Image Zoom Lightbox */}
      {zoomUrl && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4" onClick={() => setZoomUrl(null)}>
          <div className="relative max-w-2xl w-full bg-white rounded-2xl p-4" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomUrl(null)}
              className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-100 hover:bg-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
            <img src={zoomUrl} alt="Zoom preview" className="w-full max-h-[75vh] object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
