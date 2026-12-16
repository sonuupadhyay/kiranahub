import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { AdminPagination, ConfirmDialog, ToolbarBar, downloadRowsAsCsv } from './AdminShared';

export function AdminEntitiesAndOrders({
  tab,
  onNotify,
}: {
  tab: string;
  onNotify: (msg: string) => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    desc: string;
    tone?: 'primary' | 'danger';
    action: (reason: string) => Promise<void>;
  } | null>(null);

  // Forms for Pincode & Category creation
  const [pinForm, setPinForm] = useState({ pincode: '', areaName: '', city: 'Bhopal', state: 'Madhya Pradesh', deliveryRadiusKm: '5' });
  const [catForm, setCatForm] = useState({ name: '', slug: '', description: '' });

  // 2. Customer Management
  const usersQ = useQuery({
    queryKey: ['admin-users', search, statusFilter, page],
    queryFn: async () =>
      (await api.get('/admin/users', { params: { role: 'customer', search, status: statusFilter || undefined, page, limit: 15, paginated: 1 } })).data.data,
    enabled: tab === 'customers',
  });

  // 3-6. Entities: businesses | shops | wholesalers | delivery
  const entityMap: Record<string, string> = {
    'business-buyers': 'businesses',
    shops: 'shops',
    wholesalers: 'wholesalers',
    'delivery-partners': 'delivery',
  };
  const entityType = entityMap[tab];
  const entityQ = useQuery({
    queryKey: ['admin-entity', entityType, search, statusFilter, page],
    queryFn: async () =>
      (await api.get(`/admin/entities/${entityType}`, { params: { search, status: statusFilter || undefined, page, limit: 15 } })).data.data,
    enabled: Boolean(entityType),
  });

  // 7. Seller Verifications
  const verifQ = useQuery({
    queryKey: ['admin-verifications'],
    queryFn: async () => (await api.get('/admin/verifications')).data.data,
    enabled: tab === 'seller-verification',
  });

  // 8-9. Pincodes & Service Areas
  const pincodesQ = useQuery({
    queryKey: ['admin-pincodes'],
    queryFn: async () => (await api.get('/admin/pincodes')).data.data,
    enabled: tab === 'pincodes' || tab === 'service-areas',
  });
  const wsPincodesQ = useQuery({
    queryKey: ['admin-ws-pincodes-tab'],
    queryFn: async () => (await api.get('/admin/wholesalers/service-pincodes')).data.data,
    enabled: tab === 'pincodes' || tab === 'service-areas',
  });

  // 10. Categories
  const catsQ = useQuery({
    queryKey: ['admin-categories'],
    queryFn: async () => (await api.get('/admin/categories')).data.data,
    enabled: tab === 'categories',
  });

  // 11. Product Moderation
  const prodsQ = useQuery({
    queryKey: ['admin-products', search, statusFilter],
    queryFn: async () =>
      (await api.get('/admin/products', { params: { search: search || undefined, moderationStatus: statusFilter || undefined } })).data.data,
    enabled: tab === 'product-moderation',
  });

  // 12-13. B2C & B2B Orders
  const ordersQ = useQuery({
    queryKey: ['admin-orders', tab, search, statusFilter],
    queryFn: async () =>
      (
        await api.get('/admin/orders', {
          params: { orderType: tab === 'b2c-orders' ? 'b2c' : 'b2b', search: search || undefined, status: statusFilter || undefined },
        })
      ).data.data,
    enabled: tab === 'b2c-orders' || tab === 'b2b-orders',
  });

  // 14. Purchase Orders
  const posQ = useQuery({
    queryKey: ['admin-pos'],
    queryFn: async () => (await api.get('/admin/purchase-orders')).data.data,
    enabled: tab === 'purchase-orders',
  });

  // 15. RFQs
  const rfqsQ = useQuery({
    queryKey: ['admin-rfqs'],
    queryFn: async () => (await api.get('/admin/rfqs')).data.data,
    enabled: tab === 'rfqs',
  });

  const runConfirm = async (reason: string) => {
    if (!confirmState) return;
    try {
      await confirmState.action(reason);
      setConfirmState(null);
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  return (
    <div className="space-y-4">
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.desc || ''}
        requireReason
        tone={confirmState?.tone}
        onCancel={() => setConfirmState(null)}
        onConfirm={runConfirm}
      />

      {/* MODULE 2: Customers */}
      {tab === 'customers' && (
        <>
          <ToolbarBar
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder="Search customer name, mobile, email..."
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: 'All Statuses', value: '' },
              { label: 'Active', value: 'active' },
              { label: 'Suspended', value: 'suspended' },
            ]}
            onExportCsv={() => downloadRowsAsCsv('customers.csv', usersQ.data?.items || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Name</th>
                  <th>Mobile</th>
                  <th>Roles</th>
                  <th>Status</th>
                  <th>Joined</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(usersQ.data?.items || []).map((u: { _id: string; fullName: string; mobile: string; roles: string[]; status: string; createdAt: string }) => (
                  <tr key={u._id}>
                    <td className="py-2.5 font-semibold">{u.fullName}</td>
                    <td>{u.mobile}</td>
                    <td>{u.roles?.join(', ')}</td>
                    <td>
                      <Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status}</Badge>
                    </td>
                    <td>{formatDateIST(u.createdAt)}</td>
                    <td className="flex gap-2 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/customer/${u._id}?from=customers`)}
                      >
                        View Details
                      </Button>
                      <Button
                        size="sm"
                        variant={u.status === 'active' ? 'danger' : 'primary'}
                        onClick={() =>
                          setConfirmState({
                            title: u.status === 'active' ? 'Suspend Customer Account?' : 'Reactivate Customer Account?',
                            desc: `Target: ${u.fullName} (${u.mobile})`,
                            tone: u.status === 'active' ? 'danger' : 'primary',
                            action: async () => {
                              await api.patch(`/admin/users/${u._id}/status`, {
                                status: u.status === 'active' ? 'suspended' : 'active',
                              });
                              qc.invalidateQueries({ queryKey: ['admin-users'] });
                              onNotify('Customer status updated');
                            },
                          })
                        }
                      >
                        {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <AdminPagination
              page={usersQ.data?.pagination?.page || 1}
              totalPages={usersQ.data?.pagination?.totalPages || 1}
              total={usersQ.data?.pagination?.total || 0}
              onPageChange={setPage}
            />
          </Card>
        </>
      )}

      {/* MODULES 3-6: Entities */}
      {Boolean(entityType) && (
        <>
          <ToolbarBar
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder={`Search ${tab.replace('-', ' ')}...`}
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: 'All Verification Status', value: '' },
              { label: 'Approved', value: 'approved' },
              { label: 'Pending', value: 'pending' },
              { label: 'Suspended', value: 'suspended' },
              { label: 'Rejected', value: 'rejected' },
            ]}
            onExportCsv={() => downloadRowsAsCsv(`${tab}.csv`, entityQ.data?.items || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Business / Partner</th>
                  <th>Owner / Contact</th>
                  <th>Pincode / City</th>
                  <th>Verification</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(entityQ.data?.items || []).map((row: Record<string, unknown>) => {
                  const title = String(row.name || row.companyName || row.businessName || (row.userId as { fullName?: string })?.fullName || row._id);
                  const owner = row.ownerId as { fullName?: string; mobile?: string } | undefined;
                  const verif = String(row.verificationStatus || 'pending');
                  return (
                    <tr key={String(row._id)}>
                      <td className="py-2.5 font-semibold">{title}</td>
                      <td>{owner ? `${owner.fullName} (${owner.mobile})` : String(row.mobile || row.vehicleType || '—')}</td>
                      <td>{String(row.pincode || (Array.isArray(row.servicePincodes) ? row.servicePincodes.join(', ') : row.city) || '—')}</td>
                      <td>
                        <Badge tone={verif === 'approved' ? 'green' : verif === 'pending' ? 'amber' : 'red'}>{verif}</Badge>
                      </td>
                      <td className="flex flex-wrap gap-1.5 py-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const detailType =
                              entityType === 'businesses'
                                ? 'business_buyer'
                                : entityType === 'shops'
                                ? 'shop'
                                : entityType === 'wholesalers'
                                ? 'wholesaler'
                                : 'delivery';
                            navigate(`/admin/records/${detailType}/${String(row._id)}?from=${tab}`);
                          }}
                        >
                          View Details
                        </Button>
                        {verif !== 'approved' && (
                          <Button
                            size="sm"
                            onClick={() =>
                              setConfirmState({
                                title: 'Approve Account?',
                                desc: `Approve ${title} to operate on RashanHub.`,
                                action: async (reason) => {
                                  await api.patch(`/admin/verifications/${entityType === 'businesses' ? 'business' : entityType === 'shops' ? 'shop' : entityType === 'wholesalers' ? 'wholesaler' : 'delivery'}/${row._id}`, {
                                    status: 'approved',
                                    notes: reason,
                                  });
                                  qc.invalidateQueries({ queryKey: ['admin-entity'] });
                                  onNotify(`${title} approved`);
                                },
                              })
                            }
                          >
                            Approve
                          </Button>
                        )}
                        {verif === 'approved' && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() =>
                              setConfirmState({
                                title: 'Suspend Account?',
                                desc: `Temporarily suspend ${title}.`,
                                tone: 'danger',
                                action: async (reason) => {
                                  await api.patch(`/admin/verifications/${entityType === 'businesses' ? 'business' : entityType === 'shops' ? 'shop' : entityType === 'wholesalers' ? 'wholesaler' : 'delivery'}/${row._id}`, {
                                    status: 'suspended',
                                    notes: reason,
                                  });
                                  qc.invalidateQueries({ queryKey: ['admin-entity'] });
                                  onNotify(`${title} suspended`);
                                },
                              })
                            }
                          >
                            Suspend
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <AdminPagination
              page={entityQ.data?.pagination?.page || 1}
              totalPages={entityQ.data?.pagination?.totalPages || 1}
              total={entityQ.data?.pagination?.total || 0}
              onPageChange={setPage}
            />
          </Card>
        </>
      )}

      {/* MODULE 7: Seller Verification Queue */}
      {tab === 'seller-verification' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { key: 'shops', label: 'Retail Shops Queue', apiType: 'shop' },
            { key: 'wholesalers', label: 'Wholesalers Queue', apiType: 'wholesaler' },
            { key: 'businesses', label: 'Business Buyers Queue', apiType: 'business' },
            { key: 'deliveryPartners', label: 'Delivery Partners Queue', apiType: 'delivery' },
          ].map((grp) => (
            <Card key={grp.key} className="p-4 space-y-3">
              <h3 className="font-extrabold text-sm">{grp.label}</h3>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {(verifQ.data?.[grp.key] || []).map((item: Record<string, unknown>) => {
                  const title = String(item.name || item.companyName || item.businessName || (item.userId as { fullName?: string })?.fullName || item._id);
                  const st = String(item.verificationStatus || 'pending');
                  return (
                    <div key={String(item._id)} className="p-3 rounded-xl border border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-xs">{title}</p>
                        <Badge tone={st === 'approved' ? 'green' : st === 'pending' ? 'amber' : 'red'}>{st}</Badge>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const detailType = grp.apiType === 'business' ? 'business_buyer' : grp.apiType;
                            navigate(`/admin/records/${detailType}/${String(item._id)}?from=seller-verification`);
                          }}
                        >
                          View Details
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            setConfirmState({
                              title: `Approve ${title}?`,
                              desc: 'Grants live selling/buying/delivery permissions immediately.',
                              action: async (reason) => {
                                await api.patch(`/admin/verifications/${grp.apiType}/${item._id}`, { status: 'approved', notes: reason });
                                qc.invalidateQueries({ queryKey: ['admin-verifications'] });
                                onNotify(`${title} verified & approved`);
                              },
                            })
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            setConfirmState({
                              title: `Reject ${title}?`,
                              desc: 'Rejects onboarding application.',
                              tone: 'danger',
                              action: async (reason) => {
                                await api.patch(`/admin/verifications/${grp.apiType}/${item._id}`, { status: 'rejected', notes: reason });
                                qc.invalidateQueries({ queryKey: ['admin-verifications'] });
                                onNotify(`${title} rejected`);
                              },
                            })
                          }
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* MODULES 8 & 9: Pincode & Service Areas */}
      {(tab === 'pincodes' || tab === 'service-areas') && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">
              {tab === 'pincodes' ? 'Add Serviceable Pincode' : 'Configure Service Area Zone'}
            </h3>
            <input
              value={pinForm.pincode}
              onChange={(e) => setPinForm({ ...pinForm, pincode: e.target.value })}
              placeholder="6-digit Pincode (e.g. 462003)"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <input
              value={pinForm.areaName}
              onChange={(e) => setPinForm({ ...pinForm, areaName: e.target.value })}
              placeholder="Area / Locality Name"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={pinForm.city}
                onChange={(e) => setPinForm({ ...pinForm, city: e.target.value })}
                placeholder="City"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
              <input
                type="number"
                value={pinForm.deliveryRadiusKm}
                onChange={(e) => setPinForm({ ...pinForm, deliveryRadiusKm: e.target.value })}
                placeholder="Radius (km)"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/pincodes', {
                    ...pinForm,
                    deliveryRadiusKm: Number(pinForm.deliveryRadiusKm) || 5,
                    isActive: true,
                  });
                  qc.invalidateQueries({ queryKey: ['admin-pincodes'] });
                  setPinForm({ pincode: '', areaName: '', city: 'Bhopal', state: 'Madhya Pradesh', deliveryRadiusKm: '5' });
                  onNotify('Serviceable pincode saved');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Save Pincode Area
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Pincode</th>
                  <th>Service Area</th>
                  <th>City / State</th>
                  <th>Radius</th>
                  <th>Status</th>
                  <th>Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(pincodesQ.data || []).map((p: { _id: string; pincode: string; areaName: string; city: string; state: string; deliveryRadiusKm?: number; isActive: boolean }) => (
                  <tr key={p._id}>
                    <td className="py-2 font-bold">{p.pincode}</td>
                    <td>{p.areaName}</td>
                    <td>{p.city}, {p.state}</td>
                    <td>{p.deliveryRadiusKm || 5} km</td>
                    <td><Badge tone={p.isActive ? 'green' : 'red'}>{p.isActive ? 'Active' : 'Disabled'}</Badge></td>
                    <td>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.patch(`/admin/pincodes/${p._id}`, { isActive: !p.isActive });
                          qc.invalidateQueries({ queryKey: ['admin-pincodes'] });
                          onNotify(`Pincode ${p.pincode} ${p.isActive ? 'disabled' : 'enabled'}`);
                        }}
                      >
                        {p.isActive ? 'Disable' : 'Enable'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="p-4 lg:col-span-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">
                Wholesaler Delivery Coverage &amp; Overlapping Pincodes ({wsPincodesQ.data?.totalUniquePincodes || 0} Pincodes)
              </h3>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {(wsPincodesQ.data?.wholesalers || []).map(
                (w: {
                  _id: string;
                  companyName: string;
                  pincode: string;
                  serviceablePincodes: string[];
                  totalServiceablePincodes: number;
                }) => (
                  <div key={w._id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span className="truncate">{w.companyName}</span>
                      <Badge tone="blue">{w.totalServiceablePincodes}</Badge>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600">
                      {(w.serviceablePincodes || []).join(', ')}
                    </div>
                  </div>
                )
              )}
            </div>
          </Card>
        </div>
      )}

      {/* MODULE 10: Categories */}
      {tab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">Create Product Category</h3>
            <input
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-') })}
              placeholder="Category Name"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <input
              value={catForm.slug}
              onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })}
              placeholder="slug-name"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/categories', catForm);
                  qc.invalidateQueries({ queryKey: ['admin-categories'] });
                  setCatForm({ name: '', slug: '', description: '' });
                  onNotify('Category published across B2C/B2B');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Add Category
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Name</th>
                  <th>Slug</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(catsQ.data || []).map((c: { _id: string; name: string; slug: string; isActive: boolean }) => (
                  <tr key={c._id}>
                    <td className="py-2 font-bold">{c.name}</td>
                    <td>{c.slug}</td>
                    <td><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? 'Active' : 'Hidden'}</Badge></td>
                    <td>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.patch(`/admin/categories/${c._id}`, { isActive: !c.isActive });
                          qc.invalidateQueries({ queryKey: ['admin-categories'] });
                        }}
                      >
                        {c.isActive ? 'Hide' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="p-4 lg:col-span-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">
                Wholesaler Delivery Coverage &amp; Overlapping Pincodes ({wsPincodesQ.data?.totalUniquePincodes || 0} Pincodes)
              </h3>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {(wsPincodesQ.data?.wholesalers || []).map(
                (w: {
                  _id: string;
                  companyName: string;
                  pincode: string;
                  serviceablePincodes: string[];
                  totalServiceablePincodes: number;
                }) => (
                  <div key={w._id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span className="truncate">{w.companyName}</span>
                      <Badge tone="blue">{w.totalServiceablePincodes}</Badge>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600">
                      {(w.serviceablePincodes || []).join(', ')}
                    </div>
                  </div>
                )
              )}
            </div>
          </Card>
        </div>
      )}

      {/* MODULE 11: Product Moderation */}
      {tab === 'product-moderation' && (
        <>
          <ToolbarBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search product name or SKU..."
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: 'All Moderation States', value: '' },
              { label: 'Approved', value: 'approved' },
              { label: 'Pending', value: 'pending' },
              { label: 'Rejected', value: 'rejected' },
            ]}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Product</th>
                  <th>Channel / Price</th>
                  <th>Moderation</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(prodsQ.data || []).map((p: { _id: string; name: string; sku: string; channel: string; sellingPricePaise?: number; wholesalePricePaise?: number; moderationStatus: string }) => (
                  <tr key={p._id}>
                    <td className="py-2 font-bold">{p.name} <span className="text-slate-400 font-normal">({p.sku})</span></td>
                    <td>{p.channel?.toUpperCase()} • {formatINR(p.sellingPricePaise || p.wholesalePricePaise)}</td>
                    <td><Badge tone={p.moderationStatus === 'approved' ? 'green' : p.moderationStatus === 'rejected' ? 'red' : 'amber'}>{p.moderationStatus}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/product/${p._id}?from=product-moderation`)}
                      >
                        View Details
                      </Button>
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.patch(`/admin/products/${p._id}/moderate`, { moderationStatus: 'approved' });
                          qc.invalidateQueries({ queryKey: ['admin-products'] });
                          onNotify(`${p.name} approved`);
                        }}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await api.patch(`/admin/products/${p._id}/moderate`, { moderationStatus: 'rejected', isAvailable: false });
                          qc.invalidateQueries({ queryKey: ['admin-products'] });
                          onNotify(`${p.name} rejected`);
                        }}
                      >
                        Block
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {/* MODULES 12 & 13: B2C & B2B Orders */}
      {(tab === 'b2c-orders' || tab === 'b2b-orders') && (
        <>
          <ToolbarBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search order number..."
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: 'All Order Status', value: '' },
              { label: 'Pending', value: 'pending' },
              { label: 'Accepted', value: 'accepted' },
              { label: 'Dispatched', value: 'dispatched' },
              { label: 'Delivered', value: 'delivered' },
              { label: 'Cancelled', value: 'cancelled' },
            ]}
            onExportCsv={() => downloadRowsAsCsv(`${tab}.csv`, ordersQ.data || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Order #</th>
                  <th>Buyer</th>
                  <th>Gross / Fee / Net Seller</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(ordersQ.data || []).map((o: Record<string, unknown>) => {
                  const buyer = o.buyerId as { fullName?: string; mobile?: string } | undefined;
                  return (
                    <tr key={String(o._id)}>
                      <td className="py-2 font-bold">{String(o.orderNumber)}</td>
                      <td>{buyer ? `${buyer.fullName} (${buyer.mobile})` : '—'}</td>
                      <td>
                        {formatINR(Number(o.totalPaise || 0))} / {formatINR(Number(o.platformCommissionPaise || 0))} /{' '}
                        <b>{formatINR(Number(o.sellerPayablePaise || 0))}</b>
                      </td>
                      <td><Badge tone="blue">{String(o.paymentMethod)} • {String(o.paymentStatus)}</Badge></td>
                      <td><Badge tone={o.status === 'delivered' ? 'green' : 'amber'}>{String(o.status)}</Badge></td>
                      <td>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/admin/records/order/${String(o._id)}?from=${tab}`)}
                        >
                          View Details
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {/* MODULE 14: Purchase Orders */}
      {tab === 'purchase-orders' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">PO #</th>
                <th>Buyer</th>
                <th>Wholesaler</th>
                <th>Total</th>
                <th>Terms</th>
                <th>Status</th>
                <th>Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(posQ.data || []).map((p: Record<string, unknown>) => (
                <tr key={String(p._id)}>
                  <td className="py-2 font-bold">{String(p.poNumber)}</td>
                  <td>{(p.buyerId as { fullName?: string })?.fullName || '—'}</td>
                  <td>{(p.wholesalerId as { companyName?: string })?.companyName || '—'}</td>
                  <td className="font-bold">{formatINR(Number(p.totalPaise || 0))}</td>
                  <td>{String(p.paymentTerms || '—')}</td>
                  <td><Badge tone="blue">{String(p.status)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/purchase_order/${String(p._id)}?from=purchase-orders`)}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 15: RFQ Management */}
      {tab === 'rfqs' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">RFQ #</th>
                <th>Product</th>
                <th>Qty</th>
                <th>Expected / Unit</th>
                <th>Buyer</th>
                <th>Status</th>
                <th>Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(rfqsQ.data || []).map((r: Record<string, unknown>) => (
                <tr key={String(r._id)}>
                  <td className="py-2 font-bold">{String(r.rfqNumber)}</td>
                  <td>{String(r.productName)}</td>
                  <td>{String(r.requiredQuantity)} {String(r.unit)}</td>
                  <td>{formatINR(Number(r.expectedPricePaise || 0))}</td>
                  <td>{(r.buyerId as { fullName?: string })?.fullName || '—'}</td>
                  <td><Badge tone="amber">{String(r.status)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/rfq/${String(r._id)}?from=rfqs`)}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
