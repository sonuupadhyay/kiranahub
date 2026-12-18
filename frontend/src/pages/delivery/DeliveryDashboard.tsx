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

  const acceptJob = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/accept`);
      setMsg(isHindi ? 'डिलीवरी कार्य स्वीकार किया गया!' : 'Delivery job accepted!');
      await qc.invalidateQueries({ queryKey: ['delivery-available'] });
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
              {j.status !== 'delivered' && (
                <div className="flex flex-wrap gap-2 items-center">
                  <input
                    placeholder={isHindi ? 'डिलीवरी प्रूफ फ़ोटो URL (वैकल्पिक)' : 'Delivery proof photo URL (optional)'}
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
                  {j.status === 'accepted' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'picked_up')}>{t('delivery:actions.markPickedUp')}</Button>}
                  {j.status === 'picked_up' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'in_transit')}>{t('delivery:actions.markOutForDelivery')}</Button>}
                  {['picked_up', 'in_transit'].includes(j.status) && (
                    <Button size="sm" onClick={() => updateJobStatus(j._id, 'delivered')}>{t('delivery:actions.markDelivered')}</Button>
                  )}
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
