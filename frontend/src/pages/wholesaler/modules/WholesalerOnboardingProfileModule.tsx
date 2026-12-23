import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, FileCheck2, Landmark, Lock, ShieldCheck, UploadCloud } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { ServiceablePincodeInput } from '../../../components/ui/ServiceablePincodeInput';
import { formatDateIST } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';
import { AssignedAgreementsPanel } from '../../../components/AssignedAgreementsPanel';

export function WholesalerOnboardingProfileModule({
  mode,
  notify,
}: {
  mode: 'onboarding' | 'profile';
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const { data: profile, isLoading } = useQuery({
    queryKey: ['ws-profile'],
    queryFn: async () => (await api.get('/wholesalers/profile')).data.data,
  });

  const { data: serviceAreaData } = useQuery({
    queryKey: ['ws-service-pincodes'],
    queryFn: async () => (await api.get('/wholesalers/serviceable-pincodes')).data.data,
  });

  const [profileForm, setProfileForm] = useState({
    description: '',
    address: '',
    warehouseAddress: '',
    city: '',
    state: '',
    email: '',
    dispatchTimeHours: 24,
    deliveryRadiusKm: 25,
    minOrderRupees: 2500,
    deliveryChargeRupees: 150,
    freeDeliveryAboveRupees: 15000,
    deliveryAvailable: true,
    supplierCreditEnabled: true,
    requireRetailerApproval: false,
  });
  const [servicePins, setServicePins] = useState<string[]>([]);
  const [businessPinDraft, setBusinessPinDraft] = useState('');
  const [bankForm, setBankForm] = useState({
    holderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    branchName: '',
  });
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [uploadingDocType, setUploadingDocType] = useState<string | null>(null);

  const { data: secData } = useQuery({
    queryKey: ['ws-profile-security-sessions'],
    queryFn: async () => (await api.get('/wholesalers/security/sessions')).data.data,
    enabled: mode === 'profile',
  });

  useEffect(() => {
    if (profile) {
      setProfileForm({
        description: profile.description || '',
        address: profile.address || '',
        warehouseAddress: profile.warehouseAddress || profile.address || '',
        city: profile.city || 'Bhopal',
        state: profile.state || 'Madhya Pradesh',
        email: profile.email || '',
        dispatchTimeHours: profile.dispatchTimeHours || 24,
        deliveryRadiusKm: profile.deliveryRadiusKm || 25,
        minOrderRupees: Math.round((profile.minOrderPaise || 250000) / 100),
        deliveryChargeRupees: Math.round((profile.deliveryChargePaise || 0) / 100),
        freeDeliveryAboveRupees: Math.round((profile.freeDeliveryAbovePaise || 0) / 100),
        deliveryAvailable: profile.deliveryAvailable ?? true,
        supplierCreditEnabled: profile.supplierCreditEnabled ?? true,
        requireRetailerApproval: profile.requireRetailerApproval ?? false,
      });
      if (profile.bankDetails) {
        setBankForm((b) => ({
          ...b,
          holderName: profile.bankDetails.holderName || '',
          bankName: profile.bankDetails.bankName || '',
          ifscCode: profile.bankDetails.ifscCode || '',
          branchName: profile.bankDetails.branchName || '',
        }));
      }
    }
  }, [profile]);

  useEffect(() => {
    if (serviceAreaData) {
      setServicePins(serviceAreaData.serviceablePincodes || []);
      setBusinessPinDraft(serviceAreaData.businessPincode || '');
    }
  }, [serviceAreaData]);

  const handleDocUpload = async (docType: string, file: File) => {
    setUploadingDocType(docType);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('docType', docType);
      const up = await api.post('/wholesalers/upload-kyc', fd);
      const doc = up.data.data;
      await api.put('/wholesalers/documents', {
        documents: [
          {
            docType,
            name: doc.name || file.name,
            url: doc.url,
            fileKey: doc.fileKey,
            publicId: doc.publicId,
            storageType: doc.storageType || 'local_private',
            mimeType: doc.mimeType || file.type,
            sizeBytes: doc.sizeBytes || file.size,
          },
        ],
      });
      await qc.invalidateQueries({ queryKey: ['ws-profile'] });
      notify(isHindi ? `${docType} सुरक्षित रूप से अपलोड किया गया` : `${docType} uploaded securely`);
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setUploadingDocType(null);
    }
  };

  if (isLoading || !profile) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'व्यवसाय प्रोफ़ाइल लोड हो रही है...' : 'Loading business profile...'}
      </Card>
    );
  }

  if (mode === 'onboarding') {
    const docSlots = [
      { id: 'gstCertificate', label: isHindi ? 'GST प्रमाणपत्र' : 'GST Certificate' },
      { id: 'panProof', label: isHindi ? 'PAN दस्तावेज़' : 'PAN Document' },
      { id: 'businessCertificate', label: isHindi ? 'व्यवसाय पंजीकरण प्रमाणपत्र' : 'Business Registration' },
      { id: 'ownerIdProof', label: isHindi ? 'स्वामी पहचान प्रमाण' : 'Owner Identity Proof' },
      { id: 'companyPhoto', label: isHindi ? 'गोदाम / कंपनी फ़ोटो' : 'Warehouse Photos' },
      { id: 'bankProof', label: isHindi ? 'बैंक प्रमाण' : 'Bank Proof' },
      { id: 'cancelledCheque', label: isHindi ? 'रद्द चेक' : 'Cancelled Cheque' },
      { id: 'fssaiCertificate', label: isHindi ? 'FSSAI लाइसेंस' : 'FSSAI Certificate' },
    ];
    const uploadedByType = new Map<string, { name: string; previewUrl?: string; url: string; uploadedAt?: string }>(
      (profile.documents || []).map((d: { docType: string; name: string; previewUrl?: string; url: string; uploadedAt?: string }) => [d.docType, d])
    );

    return (
      <div className="space-y-5">
        <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-blue-600" />
              <h2 className="text-lg font-black text-slate-900">{profile.companyName}</h2>
              <Badge tone="blue">{profile.wholesalerCode}</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {profile.businessType} · {profile.registrationType} · {isHindi ? 'सबमिट तिथि:' : 'Submitted:'}{' '}
              {profile.submittedAt ? formatDateIST(profile.submittedAt) : '—'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusPill status={profile.approvalStatus} />
            <Link to="/registration-status">
              <Button size="sm" variant="secondary">
                <ExternalLink className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्थिति पृष्ठ' : 'Status View'}
              </Button>
            </Link>
          </div>
        </Card>

        {/* Verification Stages */}
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'एडमिन सत्यापन वर्कफ़्लो' : 'Admin Verification & Compliance Pipeline'}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              { key: 'pending', label: isHindi ? 'सबमिट / प्रतीक्षित' : 'Submitted / Pending' },
              { key: 'under_review', label: isHindi ? 'एडमिन समीक्षाधीन' : 'Under Review' },
              { key: 'approved', label: isHindi ? 'स्वीकृत (लाइव)' : 'Approved & Live' },
              { key: 'rejected', label: isHindi ? 'अस्वीकृत / अतिरिक्त दस्तावेज़' : 'Rejected / Docs Req' },
            ].map((st) => {
              const current = profile.approvalStatus === st.key;
              return (
                <div
                  key={st.key}
                  className={`p-3 rounded-xl border font-bold ${
                    current ? 'bg-blue-50 border-blue-500 text-blue-900' : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  {st.label}
                </div>
              );
            })}
          </div>
        </Card>

        {/* Secure Document Vault & Re-upload */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-blue-600" />
                {isHindi ? 'सुरक्षित KYC, बैंक और गोदाम दस्तावेज़' : 'Private KYC, Bank & Warehouse Document Vault'}
              </h3>
              <p className="text-xs text-slate-500">
                PAN: <b>{profile.panNumber || '—'}</b> · GSTIN: <b>{profile.gstin || 'Optional'}</b> · FSSAI: <b>{profile.fssaiNumber || '—'}</b>
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {docSlots.map((slot) => {
              const existing = uploadedByType.get(slot.id);
              return (
                <div key={slot.id} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">{slot.label}</span>
                    {existing ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <FileCheck2 className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </div>
                  {existing ? (
                    <a
                      href={existing.previewUrl || existing.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-[11px] font-semibold text-blue-700 hover:underline truncate"
                    >
                      {existing.name}
                    </a>
                  ) : (
                    <p className="text-[11px] text-slate-400">{isHindi ? 'अपलोड नहीं किया गया' : 'Not uploaded yet'}</p>
                  )}
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-blue-500 cursor-pointer font-semibold text-[11px]">
                    <UploadCloud className="w-3.5 h-3.5 text-blue-600" />
                    {uploadingDocType === slot.id
                      ? isHindi
                        ? 'अपलोड हो रहा है...'
                        : 'Uploading...'
                      : existing
                      ? isHindi
                        ? 'दस्तावेज़ बदलें'
                        : 'Replace'
                      : isHindi
                      ? 'अपलोड करें'
                      : 'Upload'}
                    <input
                      type="file"
                      className="hidden"
                      accept=".jpg,.jpeg,.png,.webp,.pdf"
                      disabled={uploadingDocType === slot.id}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleDocUpload(slot.id, f);
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Business Details & Service Coverage */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-black text-slate-900">{profile.companyName}</h2>
            <p className="text-xs text-slate-500">
              {profile.wholesalerCode} · {profile.businessType} · +91 {profile.mobile}
            </p>
          </div>
          <StatusPill status={profile.approvalStatus} />
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.patch('/wholesalers/profile', {
                description: profileForm.description,
                address: profileForm.address,
                warehouseAddress: profileForm.warehouseAddress,
                city: profileForm.city,
                state: profileForm.state,
                email: profileForm.email || undefined,
                dispatchTimeHours: Number(profileForm.dispatchTimeHours),
                deliveryRadiusKm: Number(profileForm.deliveryRadiusKm),
                minOrderPaise: Math.max(0, Number(profileForm.minOrderRupees)) * 100,
                deliveryChargePaise: Math.max(0, Number(profileForm.deliveryChargeRupees)) * 100,
                freeDeliveryAbovePaise: Math.max(0, Number(profileForm.freeDeliveryAboveRupees)) * 100,
                deliveryAvailable: profileForm.deliveryAvailable,
                supplierCreditEnabled: profileForm.supplierCreditEnabled,
                requireRetailerApproval: profileForm.requireRetailerApproval,
              });
              if (servicePins.length > 0) {
                await api.put('/wholesalers/serviceable-pincodes', {
                  serviceablePincodes: servicePins,
                  businessPincode: /^\d{6}$/.test(businessPinDraft) ? businessPinDraft : undefined,
                });
              }
              await Promise.all([
                qc.invalidateQueries({ queryKey: ['ws-profile'] }),
                qc.invalidateQueries({ queryKey: ['ws-service-pincodes'] }),
              ]);
              notify(isHindi ? 'व्यवसाय प्रोफ़ाइल और सेवा कवरेज सहेजा गया!' : 'Business profile & service coverage saved!');
            } catch (err) {
              notify(getApiError(err));
            }
          }}
          className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs"
        >
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'ईमेल' : 'Email Address'}</label>
            <input
              type="email"
              value={profileForm.email}
              onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'शहर' : 'City'}</label>
            <input
              value={profileForm.city}
              onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'राज्य' : 'State'}</label>
            <input
              value={profileForm.state}
              onChange={(e) => setProfileForm({ ...profileForm, state: e.target.value })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'मुख्य गोदाम पता' : 'Warehouse Address'}</label>
            <input
              value={profileForm.warehouseAddress}
              onChange={(e) => setProfileForm({ ...profileForm, warehouseAddress: e.target.value })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'डिस्पैच SLA (घंटे)' : 'Dispatch Time (Hours)'}</label>
            <input
              type="number"
              value={profileForm.dispatchTimeHours}
              onChange={(e) => setProfileForm({ ...profileForm, dispatchTimeHours: Number(e.target.value) })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'डिलीवरी दायरा (किमी)' : 'Delivery Radius (km)'}</label>
            <input
              type="number"
              value={profileForm.deliveryRadiusKm}
              onChange={(e) => setProfileForm({ ...profileForm, deliveryRadiusKm: Number(e.target.value) })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'न्यूनतम ऑर्डर राशि (₹)' : 'Minimum Order Amount (₹)'}</label>
            <input
              type="number"
              value={profileForm.minOrderRupees}
              onChange={(e) => setProfileForm({ ...profileForm, minOrderRupees: Number(e.target.value) })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'डिलीवरी शुल्क (₹)' : 'Delivery Charge (₹)'}</label>
            <input
              type="number"
              value={profileForm.deliveryChargeRupees}
              onChange={(e) => setProfileForm({ ...profileForm, deliveryChargeRupees: Number(e.target.value) })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'मुफ़्त डिलीवरी सीमा (₹)' : 'Free Delivery Above (₹)'}</label>
            <input
              type="number"
              value={profileForm.freeDeliveryAboveRupees}
              onChange={(e) => setProfileForm({ ...profileForm, freeDeliveryAboveRupees: Number(e.target.value) })}
              className="w-full h-10 px-3 border rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'मुख्यालय पिनकोड' : 'HQ Pincode'}</label>
            <input
              maxLength={6}
              value={businessPinDraft}
              onChange={(e) => setBusinessPinDraft(e.target.value.replace(/\D/g, ''))}
              className="w-full h-10 px-3 border rounded-xl font-mono"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'व्यापार विवरण' : 'Business Description'}</label>
            <textarea
              rows={2}
              value={profileForm.description}
              onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })}
              className="w-full p-2.5 border rounded-xl"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <ServiceablePincodeInput businessPincode={businessPinDraft} pincodes={servicePins} onChange={setServicePins} />
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={profileForm.deliveryAvailable}
                onChange={(e) => setProfileForm({ ...profileForm, deliveryAvailable: e.target.checked })}
              />
              {isHindi ? 'सीधी थोक डिलीवरी सक्रिय' : 'Direct Wholesale Delivery Active'}
            </label>
            <label className="inline-flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={profileForm.supplierCreditEnabled}
                onChange={(e) => setProfileForm({ ...profileForm, supplierCreditEnabled: e.target.checked })}
              />
              {isHindi ? 'आपूर्तिकर्ता उधार / क्रेडिट सक्षम' : 'Supplier Credit Terms Enabled'}
            </label>
            <label className="inline-flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={profileForm.requireRetailerApproval}
                onChange={(e) => setProfileForm({ ...profileForm, requireRetailerApproval: e.target.checked })}
              />
              {isHindi ? 'थोक ऑर्डर के लिए खुदरा विक्रेता स्वीकृति अनिवार्य करें' : 'Require Wholesaler Approval Before Retailer Orders'}
            </label>
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit">{isHindi ? 'व्यवसाय प्रोफ़ाइल और कवरेज सहेजें' : 'Save Business Profile & Coverage'}</Button>
          </div>
        </form>
      </Card>

      {/* Encrypted Bank Details */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-blue-600" />
            {isHindi ? 'बैंक खाता और सेटलमेंट विवरण (एन्क्रिप्टेड)' : 'Settlement Bank Information (AES Encrypted)'}
          </h3>
          {profile.bankDetails?.accountNumberMasked && (
            <Badge tone="blue">{profile.bankDetails.accountNumberMasked}</Badge>
          )}
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.put('/wholesalers/bank-details', bankForm);
              setBankForm((b) => ({ ...b, accountNumber: '' }));
              await qc.invalidateQueries({ queryKey: ['ws-profile'] });
              notify(isHindi ? 'बैंक खाता सुरक्षित रूप से एन्क्रिप्ट कर सहेजा गया' : 'Bank details encrypted & saved securely');
            } catch (err) {
              notify(getApiError(err));
            }
          }}
          className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs"
        >
          <input
            required
            placeholder={isHindi ? 'खाताधारक का नाम' : 'Account Holder Name'}
            value={bankForm.holderName}
            onChange={(e) => setBankForm({ ...bankForm, holderName: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <input
            required
            placeholder={isHindi ? 'बैंक का नाम' : 'Bank Name'}
            value={bankForm.bankName}
            onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <input
            required
            placeholder={isHindi ? 'खाता संख्या दर्ज करें' : 'Account Number'}
            value={bankForm.accountNumber}
            onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })}
            className="h-10 px-3 border rounded-xl font-mono"
          />
          <input
            required
            placeholder="IFSC Code (e.g. SBIN0001234)"
            value={bankForm.ifscCode}
            onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase() })}
            className="h-10 px-3 border rounded-xl font-mono uppercase"
          />
          <input
            required
            placeholder={isHindi ? 'शाखा का नाम' : 'Branch Name'}
            value={bankForm.branchName}
            onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <div className="sm:col-span-2 lg:col-span-5">
            <Button type="submit">{isHindi ? 'बैंक विवरण अपडेट करें' : 'Update Encrypted Bank Details'}</Button>
          </div>
        </form>
      </Card>

      {/* Account Password, Logout All Devices & Login History */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-blue-600" />
            {isHindi ? 'पासवर्ड और डिवाइस सुरक्षा सत्र' : 'Account Security, Password & Login Sessions'}
          </h3>
          <Button
            size="sm"
            variant="danger"
            onClick={async () => {
              try {
                await api.post('/auth/logout-all');
                notify(isHindi ? 'सभी डिवाइस से सत्र सफलतापूर्वक बंद कर दिए गए' : 'All active sessions across all devices terminated');
                await qc.invalidateQueries({ queryKey: ['ws-profile-security-sessions'] });
              } catch (err) {
                notify(getApiError(err));
              }
            }}
          >
            {isHindi ? 'सभी डिवाइस से लॉगआउट करें' : 'Logout All Devices'}
          </Button>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (pwdForm.newPassword.length < 6) {
              notify(isHindi ? 'नया पासवर्ड कम से कम 6 अक्षरों का होना चाहिए' : 'New password must be at least 6 characters');
              return;
            }
            if (pwdForm.newPassword !== pwdForm.confirmPassword) {
              notify(isHindi ? 'नया पासवर्ड और पुष्टि मेल नहीं खाते' : 'New passwords do not match');
              return;
            }
            try {
              await api.post('/auth/change-password', {
                currentPassword: pwdForm.currentPassword || undefined,
                newPassword: pwdForm.newPassword,
              });
              setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
              notify(isHindi ? 'पासवर्ड सफलतापूर्वक बदल दिया गया' : 'Account password updated cleanly');
            } catch (err) {
              notify(getApiError(err));
            }
          }}
          className="grid sm:grid-cols-4 gap-3 text-xs"
        >
          <input
            type="password"
            placeholder={isHindi ? 'वर्तमान पासवर्ड (वैकल्पिक)' : 'Current Password (if set)'}
            value={pwdForm.currentPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder={isHindi ? 'नया पासवर्ड *' : 'New Password (min 6) *'}
            value={pwdForm.newPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder={isHindi ? 'पासवर्ड की पुष्टि करें *' : 'Confirm New Password *'}
            value={pwdForm.confirmPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
            className="h-10 px-3 border rounded-xl"
          />
          <Button type="submit">{isHindi ? 'पासवर्ड बदलें' : 'Update Password'}</Button>
        </form>

        <div className="space-y-1.5 text-xs">
          <div className="font-bold text-slate-700">{isHindi ? 'हालिया लॉगिन और डिवाइस गतिविधि' : 'Recent Login & Device Activity'}</div>
          {(secData?.deviceLoginHistory || secData?.loginHistory || []).slice(0, 6).map((item: { _id: string; action?: string; method?: string; ipAddress?: string; userAgent?: string; deviceLabel?: string; createdAt: string }) => (
            <div key={item._id} className="p-2.5 rounded-xl bg-slate-50 border flex flex-wrap justify-between items-center gap-2">
              <span>
                <b>{item.action || item.method || 'LOGIN'}</b>
                {item.deviceLabel || item.userAgent ? ` · ${item.deviceLabel || item.userAgent}` : ''}
                {item.ipAddress ? ` · IP ${item.ipAddress}` : ''}
              </span>
              <span className="text-slate-500">{formatDateIST(item.createdAt)}</span>
            </div>
          ))}
        </div>
      </Card>

      <AssignedAgreementsPanel onNotify={notify} />
    </div>
  );
}
