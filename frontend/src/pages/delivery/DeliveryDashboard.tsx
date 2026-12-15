import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MapPin, Package, Truck, Wallet } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Button, Card, EmptyState, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatINR } from '../../utils/format';

export function DeliveryDashboard() {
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
    { id: 'available', label: 'Available Deliveries', icon: <MapPin className="w-4 h-4" />, badge: available.length },
    { id: 'my-jobs', label: 'My Assigned Jobs', icon: <Truck className="w-4 h-4" />, badge: myJobs.length },
    { id: 'earnings', label: 'Earnings & Profile', icon: <Wallet className="w-4 h-4" /> },
  ];

  const acceptJob = async (id: string) => {
    try {
      await api.post(`/delivery/${id}/accept`);
      setMsg('Delivery job accepted!');
      await qc.invalidateQueries({ queryKey: ['delivery-available'] });
      await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  const updateJobStatus = async (id: string, status: 'picked_up' | 'in_transit' | 'delivered') => {
    await api.patch(`/delivery/${id}/status`, { status, proofUrl: proofUrls[id] || undefined });
    setMsg(`Delivery status updated to ${status}`);
    await qc.invalidateQueries({ queryKey: ['delivery-my-jobs'] });
    await qc.invalidateQueries({ queryKey: ['delivery-profile'] });
  };

  return (
    <DashboardShell
      title="Delivery Partner Portal"
      subtitle={`Vehicle: ${profile?.vehicleNumber || 'MP04'}`}
      roleBadge="DELIVERY PARTNER"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 text-xs font-bold text-blue-900">{msg}</div>}

      <div className="grid grid-cols-3 gap-4">
        <StatCard label="Completed" value={profile?.totalDeliveries || 0} icon={<CheckCircle2 className="w-5 h-5" />} />
        <StatCard label="Total Earnings" value={formatINR(profile?.totalEarningsPaise)} tone="blue" icon={<Wallet className="w-5 h-5" />} />
        <StatCard label="Active Pincodes" value={profile?.serviceablePincodes?.length || 0} icon={<Package className="w-5 h-5" />} />
      </div>

      {activeTab === 'available' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">Available Deliveries in Your Pincodes</h2>
          {available.length === 0 ? (
            <EmptyState title="No unassigned deliveries right now" description="New B2C & B2B dispatches in Bhopal will appear here." />
          ) : (
            available.map((j: { _id: string; deliveryRef: string; orderType: string; pickupAddress: string; dropAddress: string; partnerEarningPaise: number }) => (
              <Card key={j._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div className="text-xs space-y-1">
                  <div className="font-extrabold text-sm">{j.deliveryRef} ({j.orderType.toUpperCase()})</div>
                  <div><strong>Pickup:</strong> {j.pickupAddress}</div>
                  <div><strong>Drop:</strong> {j.dropAddress}</div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-black text-blue-700">Earn {formatINR(j.partnerEarningPaise)}</span>
                  <Button size="sm" onClick={() => acceptJob(j._id)}>Accept Delivery</Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {activeTab === 'my-jobs' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">My Delivery Queue</h2>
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
                    placeholder="Delivery proof photo URL (optional)"
                    value={proofUrls[j._id] || ''}
                    onChange={(e) => setProofUrls({ ...proofUrls, [j._id]: e.target.value })}
                    className="flex-1 px-3 py-1.5 border rounded-xl text-xs"
                  />
                  <ImageUploadInput
                    folder="kiranasetu/delivery-proofs"
                    value={proofUrls[j._id]}
                    onUploaded={(url) => setProofUrls({ ...proofUrls, [j._id]: url })}
                    label="Upload Proof"
                  />
                  {j.status === 'accepted' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'picked_up')}>Picked Up</Button>}
                  {j.status === 'picked_up' && <Button size="sm" onClick={() => updateJobStatus(j._id, 'in_transit')}>Out for Delivery</Button>}
                  {['picked_up', 'in_transit'].includes(j.status) && (
                    <Button size="sm" onClick={() => updateJobStatus(j._id, 'delivered')}>Mark Delivered</Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'earnings' && profile && (
        <Card className="p-5 text-sm space-y-2">
          <h3 className="font-extrabold text-base">Partner Verification & Vehicle Details</h3>
          <p><strong>Vehicle:</strong> {profile.vehicleType} ({profile.vehicleNumber})</p>
          <p><strong>License:</strong> {profile.licenseNumber}</p>
          <p><strong>Serviceable Pincodes:</strong> {profile.serviceablePincodes?.join(', ')}</p>
        </Card>
      )}
    </DashboardShell>
  );
}
