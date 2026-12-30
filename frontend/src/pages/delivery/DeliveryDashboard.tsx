import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MapPin, Package, Truck, Wallet } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Button, Card, EmptyState, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

export function DeliveryDashboard() {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('available');
  const [proofUrls, setProofUrls] = useState<Record<string, string>>({});
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [failReasons, setFailReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  const { data: profile } = useQuery({
    queryKey: ['delivery-profile'],
    queryFn: async () => (await api.get('/delivery/profile')).data.data,
  });
  const { data: available = [] } = useQuery({
    queryKey: ['delivery-available'],
    queryFn: async () => (await api.get('/delivery/available')).data.data,
  });
  const { data: myJobs = [] } = useQuery({
    queryKey: ['delivery-my-jobs'],
    queryFn: async () => (await api.get('/delivery/my-jobs')).data.data,
  });

  const tabs: NavTab[] = [
    { id: 'available', label: t('delivery:tabs.overview'), icon: <MapPin className="w-4 h-4" />, badge: available.length },
    { id: 'my-jobs', label: t('delivery:kpis.assigned'), icon: <Truck className="w-4 h-4" />, badge: myJobs.length },
    { id: 'earnings', label: t('delivery:tabs.earnings'), icon: <Wallet className="w-4 h-4" /> },
  ];

  const updateAvailability = async (availabilityStatus: 'available' | 'busy' | 'offline' | 'on_break') => {
    try {
      await api.patch('/delivery/availability', { availabilityStatus });
      setMsg(isHindi ? `उपलब्धता अपडेट: ${availabilityStatus}` : `Availability set to ${availabilityStatus}`);
      await qc.invalidateQueries({ queryKey: ['delivery-profile'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const acceptJob = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/accept`);
      setMsg(isHindi ? 'डिलीवरी कार्य स्वीकार किया गया!' : 'Delivery job accepted!');
      await qc.invalidateQueries({ queryKey: ['delivery-available'] });
      await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const rejectJob = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/reject`, { reason: failReasons[id] || 'Unavailable for this route' });
      setMsg(isHindi ? 'असाइनमेंट अस्वीकार किया गया' : 'Assignment rejected');
      await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
      await qc.invalidateQueries({ queryKey: ['delivery-available'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const shareGpsLocation = (id: string) => {
    if (!navigator.geolocation) {
      setMsg(isHindi ? 'इस ब्राउज़र में GPS उपलब्ध नहीं है' : 'Browser geolocation is not supported on this device');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api.post(`/delivery/${id}/location`, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy,
            source: 'browser_geolocation',
            consentGiven: true,
          });
          setMsg(isHindi ? 'वास्तविक GPS लोकेशन साझा की गई' : 'Verified device location shared');
          await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
        } catch (err) { setMsg(getApiError(err)); }
      },
      (geoErr) => {
        setMsg(geoErr.message || (isHindi ? 'लोकेशन अनुमति अस्वीकृत' : 'Location permission denied'));
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const verifyPodAndDeliver = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/verify-pod`, {
        verificationMethod: otpInputs[id] ? 'customer_otp' : 'delivery_photo',
        otpCode: otpInputs[id] || undefined,
        proofImageUrl: proofUrls[id] || undefined,
      });
      setMsg(isHindi ? 'डिलीवरी प्रमाण सत्यापित और पूर्ण!' : 'Proof of Delivery verified and order delivered!');
      await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
      await qc.invalidateQueries({ queryKey: ['delivery-profile'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const reportFailure = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/fail`, {
        failureReason: 'customer_unavailable',
        failureNotes: failReasons[id] || 'Marked failed by delivery partner',
        failureProofUrl: proofUrls[id] || undefined,
      });
      setMsg(isHindi ? 'डिलीवरी विफलता दर्ज की गई' : 'Delivery failure recorded');
      await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const updateJobStatus = async (id: string, status: 'picked_up' | 'in_transit' | 'delivered') => {
    await api.patch(`/delivery/${id}/status`, { status, proofUrl: proofUrls[id] || undefined });
    setMsg(isHindi ? 'डिलीवरी स्थिति अपडेट हो गई' : `Delivery status updated to ${status}`);
    await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
    await qc.invalidateQueries({ queryKey: ['delivery-profile'] });
  };

  return (
    <DashboardShell
      title={t('delivery:title')}
      subtitle={`${t('delivery:labels.vehicleInfo')}: ${profile?.vehicleNumber || '—'}`}
      roleBadge={t('common:roles.delivery_partner').toUpperCase()}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 text-xs font-bold text-blue-900">{msg}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-600">{isHindi ? 'मेरी उपलब्धता:' : 'My Availability:'}</span>
        {(['available', 'busy', 'on_break', 'offline'] as const).map((st) => (
          <Button
            key={st}
            size="sm"
            variant={profile?.availabilityStatus === st ? 'primary' : 'outline'}
            onClick={() => updateAvailability(st)}
          >
            {st.replace('_', ' ')}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-4">
        <StatCard label={t('delivery:kpis.completedToday')} value={profile?.totalDeliveries || 0} icon={<CheckCircle2 className="w-5 h-5" />} />
        <StatCard label={t('delivery:kpis.totalEarnings')} value={formatINR(profile?.totalEarningsPaise)} tone="blue" icon={<Wallet className="w-5 h-5" />} />
        <StatCard label={t('delivery:labels.servicePincodes')} value={profile?.serviceablePincodes?.length || 0} icon={<Package className="w-5 h-5" />} />
      </div>

      {activeTab === 'available' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{t('delivery:tabs.overview')}</h2>
          {available.length === 0 ? (
            <EmptyState
              title={t('common:states.emptyTitle')}
              description={isHindi ? 'नए B2C और B2B डिलीवरी कार्य यहाँ दिखाई देंगे।' : 'New B2C & B2B dispatches in Bhopal will appear here.'}
            />
          ) : (
            available.map((j: { _id: string; deliveryRef: string; orderType: string; pickupAddress: string; dropAddress: string; partnerEarningPaise: number }) => (
              <Card key={j._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div className="text-xs space-y-1">
                  <div className="font-extrabold text-sm">{j.deliveryRef} ({j.orderType.toUpperCase()})</div>
                  <div><strong>{t('delivery:labels.pickupLocation')}:</strong> {j.pickupAddress}</div>
                  <div><strong>{t('delivery:labels.dropLocation')}:</strong> {j.dropAddress}</div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-black text-blue-700">{isHindi ? 'कमाई' : 'Earn'} {formatINR(j.partnerEarningPaise)}</span>
                  <Button size="sm" onClick={() => acceptJob(j._id)}>
                    {isHindi ? 'डिलीवरी स्वीकार करें' : 'Accept Delivery'}
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {activeTab === 'my-jobs' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{t('delivery:kpis.assigned')}</h2>
          {myJobs.map((j: { _id: string; deliveryRef: string; status: string; pickupAddress: string; dropAddress: string }) => (
            <Card key={j._id} className="p-4 space-y-3">
              <div className="flex justify-between items-center">
                <span className="font-extrabold">{j.deliveryRef}</span>
                <StatusPill status={j.status} />
              </div>
              <p className="text-xs text-slate-600">{j.pickupAddress} → {j.dropAddress}</p>
              {j.status !== 'delivered' && j.status !== 'failed' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      placeholder={isHindi ? 'ग्राहक OTP दर्ज करें' : 'Customer OTP (if required)'}
                      value={otpInputs[j._id] || ''}
                      onChange={(e) => setOtpInputs({ ...otpInputs, [j._id]: e.target.value })}
                      className="w-40 px-3 py-1.5 border rounded-xl text-xs font-mono"
                    />
                    <input
                      placeholder={isHindi ? 'डिलीवरी प्रूफ फ़ोटो URL / विफल कारण' : 'Proof photo URL / failure note'}
                      value={proofUrls[j._id] || ''}
                      onChange={(e) => setProofUrls({ ...proofUrls, [j._id]: e.target.value })}
                      className="flex-1 px-3 py-1.5 border rounded-xl text-xs"
                    />
                    <ImageUploadInput
                      folder="kiranasetu/delivery-proofs"
                      value={proofUrls[j._id]}
                      onUploaded={(url) => setProofUrls({ ...proofUrls, [j._id]: url })}
                      label={t('common:actions.upload')}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    {j.status === 'assigned' && (
                      <>
                        <Button size="sm" onClick={() => acceptJob(j._id)}>{isHindi ? 'स्वीकार करें' : 'Accept Assignment'}</Button>
                        <Button size="sm" variant="outline" onClick={() => rejectJob(j._id)}>{isHindi ? 'अस्वीकार करें' : 'Reject'}</Button>
                      </>
                    )}
                    {j.status === 'accepted' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'picked_up')}>{t('delivery:actions.markPickedUp')}</Button>}
                    {j.status === 'picked_up' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'in_transit')}>{t('delivery:actions.markOutForDelivery')}</Button>}
                    {['accepted', 'picked_up', 'in_transit'].includes(j.status) && (
                      <Button size="sm" variant="outline" onClick={() => shareGpsLocation(j._id)}>{isHindi ? 'GPS लोकेशन साझा करें' : 'Share Live GPS'}</Button>
                    )}
                    {['picked_up', 'in_transit'].includes(j.status) && (
                      <>
                        <Button size="sm" onClick={() => verifyPodAndDeliver(j._id)}>{isHindi ? 'POD सत्यापित कर डिलीवर करें' : 'Verify POD & Deliver'}</Button>
                        <Button size="sm" variant="outline" onClick={() => reportFailure(j._id)}>{isHindi ? 'विफल चिह्नित करें' : 'Mark Failed'}</Button>
                      </>
                    )}
                    <input
                      placeholder={isHindi ? 'अस्वीकार/विफल कारण...' : 'Rejection/failure note...'}
                      value={failReasons[j._id] || ''}
                      onChange={(e) => setFailReasons({ ...failReasons, [j._id]: e.target.value })}
                      className="px-2.5 py-1 border rounded-xl text-xs"
                    />
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'earnings' && profile && (
        <Card className="p-5 text-sm space-y-2">
          <h3 className="font-extrabold text-base">{t('delivery:labels.vehicleInfo')}</h3>
          <p><strong>{t('delivery:labels.vehicleInfo')}:</strong> {profile.vehicleType} ({profile.vehicleNumber})</p>
          <p><strong>{isHindi ? 'लाइसेंस:' : 'License:'}</strong> {profile.licenseNumber}</p>
          <p><strong>{t('delivery:labels.servicePincodes')}:</strong> {profile.serviceablePincodes?.join(', ')}</p>
        </Card>
      )}
    </DashboardShell>
  );
}
