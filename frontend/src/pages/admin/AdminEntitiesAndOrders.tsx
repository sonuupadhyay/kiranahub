import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { AdminPagination, ConfirmDialog, ToolbarBar, downloadRowsAsCsv } from './AdminShared';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatus } from '../../i18n/helpers';

export function AdminEntitiesAndOrders({
  tab,
  onNotify,
}: {
  tab: string;
  onNotify: (msg: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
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
  const [pinForm, setPinForm] = useState({ pincode: '', areaName: '', city: 'Bhopal', state: 'Madhya Pradesh', deliveryRadiusKm: '5', zoneName: '' });
  const [catForm, setCatForm] = useState({ name: '', nameHi: '', slug: '', description: '', parentCategoryId: '' });
  const [customerViewTab, setCustomerViewTab] = useState<'all' | 'active' | 'inactive' | 'blocked' | 'pending_verif'>('all');
  const [maskPii, setMaskPii] = useState(true);

  useEffect(() => {
    const paramView = searchParams.get('view');
    const paramStatus = searchParams.get('status') || '';
    setStatusFilter(paramStatus);
    if (tab === 'customers' && (paramView === 'active' || paramView === 'inactive' || paramView === 'blocked' || paramView === 'pending_verif' || paramView === 'all')) {
      setCustomerViewTab(paramView);
    } else {
      setCustomerViewTab('all');
    }
    setPage(1);
  }, [tab, searchParams]);

  // Location Hierarchy & Seller Service Mapping
  const [locTab, setLocTab] = useState<'pincodes' | 'hierarchy' | 'mapping'>('pincodes');
  const [locForm, setLocForm] = useState({ level: 'city', code: '', name: '', nameHi: '', country: 'India', state: 'Madhya Pradesh', city: 'Bhopal', areaName: '', zoneName: '', pincodesCsv: '' });
  const [sellerMapForm, setSellerMapForm] = useState({ sellerType: 'shop', sellerId: '', pincodesCsv: '' });

  // Master Catalogue Taxonomy & Admin Product Form
  const [taxTab, setTaxTab] = useState<'brand' | 'attribute' | 'unit' | 'packaging'>('brand');
  const [taxForm, setTaxForm] = useState({ code: '', name: '', nameHi: '' });
  const [showProdForm, setShowProdForm] = useState(false);
  const [prodForm, setProdForm] = useState({
    id: '',
    sellerType: 'shop' as 'shop' | 'wholesaler',
    categoryId: '',
    name: '',
    nameHi: '',
    brand: '',
    sku: '',
    barcode: '',
    unit: 'kg',
    packSize: '1 kg',
    packagingType: 'pouch',
    hsnCode: '',
    taxClass: 'GST 5%',
    mrpPaise: '12000',
    sellingPricePaise: '10500',
    wholesalePricePaise: '9500',
    initialStock: '50',
  });

  // Order Status Intervention & Returns/Disputes
  const [ordersSubTab, setOrdersSubTab] = useState<'orders' | 'returns'>('orders');
  const [orderIntervention, setOrderIntervention] = useState<{
    orderId: string;
    orderNumber: string;
    status: string;
    deliveryPartnerId: string;
    note: string;
  } | null>(null);

  // 2. Customer Management
  const usersQ = useQuery({
    queryKey: ['admin-users', search, statusFilter, customerViewTab, page],
    queryFn: async () =>
      (
        await api.get('/admin/users', {
          params: {
            role: 'customer',
            search,
            status: statusFilter || (customerViewTab === 'active' || customerViewTab === 'inactive' || customerViewTab === 'blocked' ? customerViewTab : undefined),
            verificationStatus: customerViewTab === 'pending_verif' ? 'pending' : undefined,
            page,
            limit: 15,
            paginated: 1,
          },
        })
      ).data.data,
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

  // 8-9. Pincodes & Service Areas + Location Hierarchy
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
  const locationsQ = useQuery({
    queryKey: ['admin-locations'],
    queryFn: async () => (await api.get('/admin/locations')).data.data,
    enabled: tab === 'pincodes' || tab === 'service-areas',
  });
  const sellerListForMapQ = useQuery({
    queryKey: ['admin-map-sellers', sellerMapForm.sellerType],
    queryFn: async () =>
      (
        await api.get(
          `/admin/entities/${
            sellerMapForm.sellerType === 'shop' ? 'shops' : sellerMapForm.sellerType === 'wholesaler' ? 'wholesalers' : 'delivery'
          }`,
          { params: { limit: 100 } }
        )
      ).data.data,
    enabled: (tab === 'pincodes' || tab === 'service-areas') && locTab === 'mapping',
  });

  // 10. Categories & Master Taxonomy
  const catsQ = useQuery({
    queryKey: ['admin-categories'],
    queryFn: async () => (await api.get('/admin/categories')).data.data,
    enabled: tab === 'categories' || tab === 'product-moderation',
  });
  const taxonomyQ = useQuery({
    queryKey: ['admin-taxonomy', taxTab],
    queryFn: async () => (await api.get('/admin/taxonomy', { params: { kind: taxTab } })).data.data,
    enabled: tab === 'categories',
  });

  // 11. Product Moderation
  const prodsQ = useQuery({
    queryKey: ['admin-products', search, statusFilter],
    queryFn: async () =>
      (await api.get('/admin/products', { params: { search: search || undefined, moderationStatus: statusFilter || undefined } })).data.data,
    enabled: tab === 'product-moderation',
  });

  // 12-13. B2C & B2B Orders + Returns + Delivery Partners for Assignment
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
  const returnsQ = useQuery({
    queryKey: ['admin-returns'],
    queryFn: async () => (await api.get('/admin/returns')).data.data,
    enabled: (tab === 'b2c-orders' || tab === 'b2b-orders') && ordersSubTab === 'returns',
  });
  const deliveryPartnersQ = useQuery({
    queryKey: ['admin-delivery-for-orders'],
    queryFn: async () => (await api.get('/admin/entities/delivery', { params: { limit: 50 } })).data.data,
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: isHindi ? 'सभी ग्राहक' : 'All Customers' },
                  { id: 'active', label: isHindi ? 'सक्रिय' : 'Active' },
                  { id: 'inactive', label: isHindi ? 'निष्क्रिय' : 'Inactive' },
                  { id: 'blocked', label: isHindi ? 'ब्लॉक' : 'Blocked' },
                  { id: 'pending_verif', label: isHindi ? 'लंबित सत्यापन' : 'Pending Verification' },
                ] as const
              ).map((cv) => (
                <button
                  key={cv.id}
                  onClick={() => {
                    setCustomerViewTab(cv.id);
                    setStatusFilter('');
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                    customerViewTab === cv.id ? 'bg-blue-700 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {cv.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setMaskPii((m) => !m)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              {maskPii ? (isHindi ? 'PII छिपा है (दिखाएं)' : 'PII Masked (Reveal)') : (isHindi ? 'PII दृश्यमान (छिपाएं)' : 'PII Visible (Mask)')}
            </button>
          </div>
          <ToolbarBar
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder={isHindi ? 'ग्राहक नाम, मोबाइल, ईमेल खोजें...' : 'Search customer name, mobile, email...'}
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: isHindi ? 'सभी स्थितियाँ' : 'All Statuses', value: '' },
              { label: translateStatus('active', t), value: 'active' },
              { label: translateStatus('inactive', t), value: 'inactive' },
              { label: translateStatus('blocked', t), value: 'blocked' },
              { label: translateStatus('suspended', t), value: 'suspended' },
            ]}
            onExportCsv={() => downloadRowsAsCsv('customers.csv', usersQ.data?.items || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'नाम' : 'Name'}</th>
                  <th>{t('common:labels.mobile')}</th>
                  <th>{isHindi ? 'सत्यापन' : 'Verification'}</th>
                  <th>{t('common:labels.status')}</th>
                  <th>{isHindi ? 'जुड़े' : 'Joined'}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(usersQ.data?.items || []).map((u: { _id: string; fullName: string; mobile: string; roles: string[]; status: string; verificationStatus?: string; createdAt: string }) => {
                  const displayMobile = maskPii && u.mobile?.length >= 8 ? `${u.mobile.slice(0, 2)}******${u.mobile.slice(-2)}` : u.mobile;
                  const verif = u.verificationStatus || 'approved';
                  return (
                  <tr key={u._id}>
                    <td className="py-2.5 font-semibold">{u.fullName}</td>
                    <td className="font-mono">{displayMobile}</td>
                    <td>
                      <Badge tone={verif === 'approved' ? 'green' : verif === 'pending' ? 'amber' : 'red'}>
                        {translateStatus(verif, t)}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={u.status === 'active' ? 'green' : 'red'}>{translateStatus(u.status, t)}</Badge>
                    </td>
                    <td>{formatDateIST(u.createdAt)}</td>
                    <td className="flex flex-wrap gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/customer/${u._id}?from=customers`)}
                      >
                        {t('common:actions.viewDetails')}
                      </Button>
                      {verif !== 'approved' && (
                        <Button
                          size="sm"
                          onClick={async () => {
                            await api.patch(`/admin/users/${u._id}/verification`, { verificationStatus: 'approved' });
                            qc.invalidateQueries({ queryKey: ['admin-users'] });
                            onNotify(isHindi ? 'ग्राहक सत्यापित किया गया' : 'Customer verified');
                          }}
                        >
                          {isHindi ? 'सत्यापित करें' : 'Verify'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={u.status === 'active' ? 'danger' : 'primary'}
                        onClick={() =>
                          setConfirmState({
                            title: u.status === 'active'
                              ? (isHindi ? 'ग्राहक खाता निलंबित करें?' : 'Suspend Customer Account?')
                              : (isHindi ? 'ग्राहक खाता पुनः सक्रिय करें?' : 'Reactivate Customer Account?'),
                            desc: `${isHindi ? 'लक्ष्य' : 'Target'}: ${u.fullName} (${displayMobile})`,
                            tone: u.status === 'active' ? 'danger' : 'primary',
                            action: async () => {
                              await api.patch(`/admin/users/${u._id}/status`, {
                                status: u.status === 'active' ? 'suspended' : 'active',
                              });
                              qc.invalidateQueries({ queryKey: ['admin-users'] });
                              onNotify(isHindi ? 'ग्राहक स्थिति अपडेट हुई' : 'Customer status updated');
                            },
                          })
                        }
                      >
                        {u.status === 'active' ? t('admin:records.suspendBtn') : (isHindi ? 'पुनः सक्रिय करें' : 'Reactivate')}
                      </Button>
                    </td>
                  </tr>
                  );
                })}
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
            searchPlaceholder={isHindi ? `${t(`admin:modules.${tab}`, { defaultValue: tab })} खोजें...` : `Search ${tab.replace('-', ' ')}...`}
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: isHindi ? 'सभी सत्यापन स्थितियाँ' : 'All Verification Status', value: '' },
              { label: translateStatus('approved', t), value: 'approved' },
              { label: translateStatus('pending', t), value: 'pending' },
              { label: translateStatus('suspended', t), value: 'suspended' },
              { label: translateStatus('rejected', t), value: 'rejected' },
            ]}
            onExportCsv={() => downloadRowsAsCsv(`${tab}.csv`, entityQ.data?.items || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'व्यापार / साझेदार' : 'Business / Partner'}</th>
                  <th>{isHindi ? 'मालिक / संपर्क' : 'Owner / Contact'}</th>
                  <th>{isHindi ? 'पिनकोड / शहर' : 'Pincode / City'}</th>
                  <th>{isHindi ? 'सत्यापन' : 'Verification'}</th>
                  <th>{t('common:labels.actions')}</th>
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
                        <Badge tone={verif === 'approved' ? 'green' : verif === 'pending' ? 'amber' : 'red'}>{translateStatus(verif, t)}</Badge>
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
                          {t('common:actions.viewDetails')}
                        </Button>
                        {verif !== 'approved' && (
                          <Button
                            size="sm"
                            onClick={() =>
                              setConfirmState({
                                title: isHindi ? 'खाता स्वीकृत करें?' : 'Approve Account?',
                                desc: isHindi ? `रशनहब पर संचालन के लिए ${title} को स्वीकृत करें।` : `Approve ${title} to operate on RashanHub.`,
                                action: async (reason) => {
                                  await api.patch(`/admin/verifications/${entityType === 'businesses' ? 'business' : entityType === 'shops' ? 'shop' : entityType === 'wholesalers' ? 'wholesaler' : 'delivery'}/${row._id}`, {
                                    status: 'approved',
                                    notes: reason,
                                  });
                                  qc.invalidateQueries({ queryKey: ['admin-entity'] });
                                  onNotify(isHindi ? `${title} स्वीकृत` : `${title} approved`);
                                },
                              })
                            }
                          >
                            {t('admin:records.approveBtn')}
                          </Button>
                        )}
                        {verif === 'approved' && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() =>
                              setConfirmState({
                                title: isHindi ? 'खाता निलंबित करें?' : 'Suspend Account?',
                                desc: isHindi ? `अस्थायी रूप से ${title} को निलंबित करें।` : `Temporarily suspend ${title}.`,
                                tone: 'danger',
                                action: async (reason) => {
                                  await api.patch(`/admin/verifications/${entityType === 'businesses' ? 'business' : entityType === 'shops' ? 'shop' : entityType === 'wholesalers' ? 'wholesaler' : 'delivery'}/${row._id}`, {
                                    status: 'suspended',
                                    notes: reason,
                                  });
                                  qc.invalidateQueries({ queryKey: ['admin-entity'] });
                                  onNotify(isHindi ? `${title} निलंबित` : `${title} suspended`);
                                },
                              })
                            }
                          >
                            {t('admin:records.suspendBtn')}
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
            { key: 'shops', label: isHindi ? 'खुदरा दुकानों की कतार' : 'Retail Shops Queue', apiType: 'shop' },
            { key: 'wholesalers', label: isHindi ? 'थोक विक्रेताओं की कतार' : 'Wholesalers Queue', apiType: 'wholesaler' },
            { key: 'businesses', label: isHindi ? 'बिज़नेस खरीदारों की कतार' : 'Business Buyers Queue', apiType: 'business' },
            { key: 'deliveryPartners', label: isHindi ? 'डिलीवरी पार्टनर्स की कतार' : 'Delivery Partners Queue', apiType: 'delivery' },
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
                        <Badge tone={st === 'approved' ? 'green' : st === 'pending' ? 'amber' : 'red'}>{translateStatus(st, t)}</Badge>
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
                          {t('common:actions.viewDetails')}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            setConfirmState({
                              title: isHindi ? `${title} स्वीकृत करें?` : `Approve ${title}?`,
                              desc: isHindi ? 'तुरंत लाइव बिक्री/खरीद/डिलीवरी अनुमतियाँ प्रदान करता है।' : 'Grants live selling/buying/delivery permissions immediately.',
                              action: async (reason) => {
                                await api.patch(`/admin/verifications/${grp.apiType}/${item._id}`, { status: 'approved', notes: reason });
                                qc.invalidateQueries({ queryKey: ['admin-verifications'] });
                                onNotify(isHindi ? `${title} सत्यापित व स्वीकृत` : `${title} verified & approved`);
                              },
                            })
                          }
                        >
                          {t('admin:records.approveBtn')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            setConfirmState({
                              title: isHindi ? `${title} अस्वीकृत करें?` : `Reject ${title}?`,
                              desc: isHindi ? 'ऑनबोर्डिंग आवेदन अस्वीकृत करता है।' : 'Rejects onboarding application.',
                              tone: 'danger',
                              action: async (reason) => {
                                await api.patch(`/admin/verifications/${grp.apiType}/${item._id}`, { status: 'rejected', notes: reason });
                                qc.invalidateQueries({ queryKey: ['admin-verifications'] });
                                onNotify(isHindi ? `${title} अस्वीकृत` : `${title} rejected`);
                              },
                            })
                          }
                        >
                          {t('admin:records.rejectBtn')}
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
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'pincodes', label: isHindi ? 'पिनकोड और ज़ोन' : 'Pincodes & Coverage' },
                { id: 'hierarchy', label: isHindi ? 'स्थान पदानुक्रम (देश/राज्य/शहर/क्षेत्र)' : 'Location Hierarchy (Country/State/City/Zone)' },
                { id: 'mapping', label: isHindi ? 'विक्रेता सेवा पिनकोड मैपिंग' : 'Seller Service Area Mapping' },
              ] as const
            ).map((lt) => (
              <button
                key={lt.id}
                onClick={() => setLocTab(lt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                  locTab === lt.id ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {lt.label}
              </button>
            ))}
          </div>

          {locTab === 'pincodes' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-3">
                <h3 className="font-extrabold text-sm">
                  {tab === 'pincodes'
                    ? (isHindi ? 'सेवा योग्य पिनकोड जोड़ें' : 'Add Serviceable Pincode')
                    : (isHindi ? 'सेवा क्षेत्र ज़ोन कॉन्फ़िगर करें' : 'Configure Service Area Zone')}
                </h3>
                <input
                  value={pinForm.pincode}
                  onChange={(e) => setPinForm({ ...pinForm, pincode: e.target.value })}
                  placeholder={isHindi ? '6-अंकीय पिनकोड (जैसे 462003)' : '6-digit Pincode (e.g. 462003)'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <input
                  value={pinForm.areaName}
                  onChange={(e) => setPinForm({ ...pinForm, areaName: e.target.value })}
                  placeholder={isHindi ? 'क्षेत्र / मोहल्ला नाम' : 'Area / Locality Name'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <input
                  value={pinForm.zoneName}
                  onChange={(e) => setPinForm({ ...pinForm, zoneName: e.target.value })}
                  placeholder={isHindi ? 'डिलीवरी ज़ोन नाम (वैकल्पिक)' : 'Delivery Zone Name (Optional)'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={pinForm.city}
                    onChange={(e) => setPinForm({ ...pinForm, city: e.target.value })}
                    placeholder={isHindi ? 'शहर' : 'City'}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                  <input
                    type="number"
                    value={pinForm.deliveryRadiusKm}
                    onChange={(e) => setPinForm({ ...pinForm, deliveryRadiusKm: e.target.value })}
                    placeholder={isHindi ? 'त्रिज्या (किमी)' : 'Radius (km)'}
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
                      setPinForm({ pincode: '', areaName: '', city: 'Bhopal', state: 'Madhya Pradesh', deliveryRadiusKm: '5', zoneName: '' });
                      onNotify(isHindi ? 'सेवा योग्य पिनकोड सहेजा गया' : 'Serviceable pincode saved');
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'पिनकोड क्षेत्र सहेजें' : 'Save Pincode Area'}
                </Button>
              </Card>

              <Card className="p-4 lg:col-span-2 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'पिनकोड' : 'Pincode'}</th>
                      <th>{isHindi ? 'सेवा क्षेत्र' : 'Service Area'}</th>
                      <th>{isHindi ? 'शहर / राज्य' : 'City / State'}</th>
                      <th>{isHindi ? 'त्रिज्या' : 'Radius'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{isHindi ? 'टॉगल' : 'Toggle'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(pincodesQ.data || []).map((p: { _id: string; pincode: string; areaName: string; city: string; state: string; deliveryRadiusKm?: number; isActive: boolean }) => (
                      <tr key={p._id}>
                        <td className="py-2 font-bold">{p.pincode}</td>
                        <td>{p.areaName}</td>
                        <td>{p.city}, {p.state}</td>
                        <td>{p.deliveryRadiusKm || 5} {isHindi ? 'किमी' : 'km'}</td>
                        <td><Badge tone={p.isActive ? 'green' : 'red'}>{p.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'अक्षम' : 'Disabled')}</Badge></td>
                        <td>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await api.patch(`/admin/pincodes/${p._id}`, { isActive: !p.isActive });
                              qc.invalidateQueries({ queryKey: ['admin-pincodes'] });
                              onNotify(`${p.pincode} ${p.isActive ? (isHindi ? 'अक्षम' : 'disabled') : (isHindi ? 'सक्रिय' : 'enabled')}`);
                            }}
                          >
                            {p.isActive ? (isHindi ? 'अक्षम करें' : 'Disable') : (isHindi ? 'सक्रिय करें' : 'Enable')}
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
                    {isHindi
                      ? `थोक विक्रेता डिलीवरी कवरेज व ओवरलैपिंग पिनकोड (${wsPincodesQ.data?.totalUniquePincodes || 0} पिनकोड)`
                      : `Wholesaler Delivery Coverage & Overlapping Pincodes (${wsPincodesQ.data?.totalUniquePincodes || 0} Pincodes)`}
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

          {locTab === 'hierarchy' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-4 space-y-2.5">
                <h3 className="font-extrabold text-sm">{isHindi ? 'स्थान नोड जोड़ें' : 'Add Location Hierarchy Node'}</h3>
                <select
                  value={locForm.level}
                  onChange={(e) => setLocForm({ ...locForm, level: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="country">{isHindi ? 'देश' : 'Country'}</option>
                  <option value="state">{isHindi ? 'राज्य' : 'State'}</option>
                  <option value="city">{isHindi ? 'शहर' : 'City'}</option>
                  <option value="area">{isHindi ? 'क्षेत्र' : 'Area'}</option>
                  <option value="zone">{isHindi ? 'डिलीवरी ज़ोन' : 'Delivery Zone'}</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={locForm.code}
                    onChange={(e) => setLocForm({ ...locForm, code: e.target.value })}
                    placeholder={isHindi ? 'कोड (जैसे MP-BPL)' : 'Code (e.g. MP-BPL)'}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                  <input
                    value={locForm.name}
                    onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
                    placeholder={isHindi ? 'नाम (English)' : 'Name (English)'}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
                <input
                  value={locForm.nameHi}
                  onChange={(e) => setLocForm({ ...locForm, nameHi: e.target.value })}
                  placeholder={isHindi ? 'हिंदी नाम (वैकल्पिक)' : 'Hindi Name (Optional)'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={locForm.state}
                    onChange={(e) => setLocForm({ ...locForm, state: e.target.value })}
                    placeholder={isHindi ? 'राज्य' : 'State'}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                  <input
                    value={locForm.city}
                    onChange={(e) => setLocForm({ ...locForm, city: e.target.value })}
                    placeholder={isHindi ? 'शहर' : 'City'}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200"
                  />
                </div>
                <input
                  value={locForm.pincodesCsv}
                  onChange={(e) => setLocForm({ ...locForm, pincodesCsv: e.target.value })}
                  placeholder={isHindi ? 'पिनकोड (कॉमा से अलग: 462001, 462011)' : 'Pincodes (comma-separated: 462001, 462011)'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
                <Button
                  size="sm"
                  className="w-full"
                  onClick={async () => {
                    try {
                      await api.post('/admin/locations', {
                        level: locForm.level,
                        code: locForm.code,
                        name: locForm.name,
                        nameHi: locForm.nameHi || undefined,
                        country: locForm.country,
                        state: locForm.state,
                        city: locForm.city,
                        pincodes: locForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      });
                      qc.invalidateQueries({ queryKey: ['admin-locations'] });
                      setLocForm({ ...locForm, code: '', name: '', nameHi: '', pincodesCsv: '' });
                      onNotify(isHindi ? 'स्थान नोड सहेजा गया' : 'Location node saved');
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'स्थान नोड सहेजें' : 'Save Location Node'}
                </Button>
              </Card>

              <Card className="p-4 lg:col-span-2 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'स्तर' : 'Level'}</th>
                      <th>{isHindi ? 'कोड' : 'Code'}</th>
                      <th>{isHindi ? 'नाम' : 'Name'}</th>
                      <th>{isHindi ? 'पिनकोड' : 'Pincodes'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{t('common:labels.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(locationsQ.data?.nodes || []).map((n: { _id: string; level: string; code: string; name: string; nameHi?: string; pincodes?: string[]; isActive: boolean }) => (
                      <tr key={n._id}>
                        <td className="py-2"><Badge tone="blue">{n.level}</Badge></td>
                        <td className="font-mono font-bold">{n.code}</td>
                        <td className="font-semibold">{isHindi && n.nameHi ? n.nameHi : n.name}</td>
                        <td className="font-mono">{(n.pincodes || []).join(', ') || '—'}</td>
                        <td><Badge tone={n.isActive ? 'green' : 'red'}>{n.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'निष्क्रिय' : 'Disabled')}</Badge></td>
                        <td className="flex gap-1.5 py-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await api.patch(`/admin/locations/${n._id}`, { isActive: !n.isActive });
                              qc.invalidateQueries({ queryKey: ['admin-locations'] });
                            }}
                          >
                            {n.isActive ? (isHindi ? 'अक्षम' : 'Disable') : (isHindi ? 'सक्रिय' : 'Enable')}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              await api.delete(`/admin/locations/${n._id}`);
                              qc.invalidateQueries({ queryKey: ['admin-locations'] });
                            }}
                          >
                            {isHindi ? 'हटाएं' : 'Delete'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {locTab === 'mapping' && (
            <Card className="p-4 space-y-3 max-w-2xl">
              <h3 className="font-extrabold text-sm">{isHindi ? 'विक्रेता / डिलीवरी सेवा पिनकोड मैप करें' : 'Map Seller / Delivery Partner to Serviceable Pincodes'}</h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <select
                  value={sellerMapForm.sellerType}
                  onChange={(e) => setSellerMapForm({ ...sellerMapForm, sellerType: e.target.value, sellerId: '' })}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="shop">{isHindi ? 'खुदरा दुकान (Shopkeeper)' : 'Retail Shop (Shopkeeper)'}</option>
                  <option value="wholesaler">{isHindi ? 'थोक विक्रेता (Wholesaler)' : 'Wholesaler'}</option>
                  <option value="delivery">{isHindi ? 'डिलीवरी पार्टनर' : 'Delivery Partner'}</option>
                </select>
                <select
                  value={sellerMapForm.sellerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    const found = (sellerListForMapQ.data?.items || []).find((x: { _id: string; serviceablePincodes?: string[]; servicePincodes?: string[] }) => x._id === id);
                    const pins = found?.serviceablePincodes || found?.servicePincodes || [];
                    setSellerMapForm({ ...sellerMapForm, sellerId: id, pincodesCsv: pins.join(', ') });
                  }}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">{isHindi ? 'विक्रेता चुनें...' : 'Select seller/partner...'}</option>
                  {(sellerListForMapQ.data?.items || []).map((s: { _id: string; name?: string; companyName?: string; userId?: { fullName?: string }; pincode?: string }) => (
                    <option key={s._id} value={s._id}>
                      {s.name || s.companyName || s.userId?.fullName || s._id} ({s.pincode || '—'})
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={sellerMapForm.pincodesCsv}
                onChange={(e) => setSellerMapForm({ ...sellerMapForm, pincodesCsv: e.target.value })}
                placeholder={isHindi ? '6-अंकीय पिनकोड कॉमा से अलग (जैसे 462001, 462002, 462011)' : 'Comma-separated 6-digit pincodes (e.g. 462001, 462002, 462011)'}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const serviceablePincodes = sellerMapForm.pincodesCsv.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s));
                    await api.patch('/admin/locations/assign-seller', {
                      sellerType: sellerMapForm.sellerType,
                      sellerId: sellerMapForm.sellerId,
                      serviceablePincodes,
                    });
                    qc.invalidateQueries({ queryKey: ['admin-ws-pincodes-tab'] });
                    qc.invalidateQueries({ queryKey: ['admin-map-sellers'] });
                    onNotify(isHindi ? 'विक्रेता सेवा पिनकोड अपडेट हुए' : 'Seller serviceable pincodes updated');
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {isHindi ? 'सेवा पिनकोड लागू करें' : 'Apply Serviceable Pincodes'}
              </Button>
            </Card>
          )}
        </div>
      )}

      {/* MODULE 10: Categories, Subcategories & Master Catalogue Taxonomy */}
      {tab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">{isHindi ? 'श्रेणी / उप-श्रेणी बनाएं' : 'Create Category / Subcategory'}</h3>
            <input
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-') })}
              placeholder={isHindi ? 'श्रेणी नाम (English)' : 'Category Name (English)'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <input
              value={catForm.nameHi}
              onChange={(e) => setCatForm({ ...catForm, nameHi: e.target.value })}
              placeholder={isHindi ? 'हिंदी नाम (उदा. आटा और अनाज)' : 'Hindi Name (Optional)'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <input
              value={catForm.slug}
              onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })}
              placeholder={isHindi ? 'स्लग-नाम (URL कोड)' : 'slug-name'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
            <select
              value={catForm.parentCategoryId}
              onChange={(e) => setCatForm({ ...catForm, parentCategoryId: e.target.value })}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'मुख्य श्रेणी (कोई अभिभावक नहीं)' : 'Top-Level Category (No Parent)'}</option>
              {(catsQ.data || []).map((c: { _id: string; name: string }) => (
                <option key={c._id} value={c._id}>{isHindi ? `उप-श्रेणी: ${c.name}` : `Subcategory of: ${c.name}`}</option>
              ))}
            </select>
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/categories', {
                    name: catForm.name,
                    slug: catForm.slug,
                    description: catForm.description,
                    parentCategoryId: catForm.parentCategoryId || undefined,
                    nameI18n: { en: catForm.name, hi: catForm.nameHi || catForm.name },
                  });
                  qc.invalidateQueries({ queryKey: ['admin-categories'] });
                  setCatForm({ name: '', nameHi: '', slug: '', description: '', parentCategoryId: '' });
                  onNotify(isHindi ? 'श्रेणी B2C/B2B में प्रकाशित हुई' : 'Category published across B2C/B2B');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {isHindi ? 'श्रेणी जोड़ें' : 'Add Category'}
            </Button>
          </Card>
          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'नाम' : 'Name'}</th>
                  <th>{isHindi ? 'स्लग' : 'Slug'}</th>
                  <th>{isHindi ? 'प्रकार' : 'Hierarchy'}</th>
                  <th>{t('common:labels.status')}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(catsQ.data || []).map((c: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string; parentCategoryId?: string; isActive: boolean }) => (
                  <tr key={c._id}>
                    <td className="py-2 font-bold">{isHindi && c.nameI18n?.hi ? c.nameI18n.hi : c.name}</td>
                    <td>{c.slug}</td>
                    <td><Badge tone={c.parentCategoryId ? 'slate' : 'blue'}>{c.parentCategoryId ? (isHindi ? 'उप-श्रेणी' : 'Subcategory') : (isHindi ? 'मुख्य श्रेणी' : 'Root')}</Badge></td>
                    <td><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? (isHindi ? 'सक्रिय' : 'Active') : (isHindi ? 'छुपा हुआ' : 'Hidden')}</Badge></td>
                    <td>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.patch(`/admin/categories/${c._id}`, { isActive: !c.isActive });
                          qc.invalidateQueries({ queryKey: ['admin-categories'] });
                        }}
                      >
                        {c.isActive ? (isHindi ? 'छुपाएं' : 'Hide') : (isHindi ? 'सक्रिय करें' : 'Activate')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Master Catalogue Taxonomy: Brands, Attributes, Units, Packaging */}
          <Card className="p-4 lg:col-span-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm">{isHindi ? 'मास्टर कैटलॉग टैक्सोनॉमी (ब्रांड / गुण / इकाइयाँ / पैकेजिंग)' : 'Master Catalogue Taxonomy (Brands / Attributes / Units / Packaging)'}</h3>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'brand', label: isHindi ? 'ब्रांड' : 'Brands' },
                    { id: 'attribute', label: isHindi ? 'उत्पाद गुण' : 'Attributes' },
                    { id: 'unit', label: isHindi ? 'इकाइयाँ' : 'Units' },
                    { id: 'packaging', label: isHindi ? 'पैकेजिंग प्रकार' : 'Packaging Types' },
                  ] as const
                ).map((tk) => (
                  <button
                    key={tk.id}
                    onClick={() => setTaxTab(tk.id)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold ${
                      taxTab === tk.id ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tk.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid sm:grid-cols-4 gap-2">
              <input
                value={taxForm.code}
                onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value })}
                placeholder={isHindi ? 'कोड (जैसे AASHIRVAAD)' : 'Code (e.g. AASHIRVAAD)'}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
              <input
                value={taxForm.name}
                onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })}
                placeholder={isHindi ? 'नाम (English)' : 'Name (English)'}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
              <input
                value={taxForm.nameHi}
                onChange={(e) => setTaxForm({ ...taxForm, nameHi: e.target.value })}
                placeholder={isHindi ? 'हिंदी नाम' : 'Hindi Name'}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/taxonomy', { kind: taxTab, ...taxForm });
                    qc.invalidateQueries({ queryKey: ['admin-taxonomy'] });
                    setTaxForm({ code: '', name: '', nameHi: '' });
                    onNotify(isHindi ? 'टैक्सोनॉमी आइटम सहेजा गया' : 'Taxonomy item saved');
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                {isHindi ? '+ जोड़ें' : '+ Add Entry'}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {(taxonomyQ.data || []).map((tx: { _id: string; code: string; name: string; nameHi?: string; isActive: boolean }) => (
                <div key={tx._id} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
                  <span className="font-bold">{isHindi && tx.nameHi ? tx.nameHi : tx.name}</span>
                  <span className="text-[10px] font-mono text-slate-400">({tx.code})</span>
                  <button
                    onClick={async () => {
                      await api.delete(`/admin/taxonomy/${tx._id}`);
                      qc.invalidateQueries({ queryKey: ['admin-taxonomy'] });
                    }}
                    className="text-red-500 font-bold hover:text-red-700"
                    title={isHindi ? 'हटाएं' : 'Delete'}
                  >
                    ×
                  </button>
                </div>
              ))}
              {!(taxonomyQ.data || []).length && (
                <p className="text-xs text-slate-400">{isHindi ? 'अभी तक कोई प्रविष्टि नहीं।' : 'No entries yet for this taxonomy group.'}</p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* MODULE 11: Product Moderation & Master Catalogue CRUD */}
      {tab === 'product-moderation' && (
        <>
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => {
                setShowProdForm((s) => !s);
                setProdForm({
                  id: '',
                  sellerType: 'shop',
                  categoryId: (catsQ.data || [])[0]?._id || '',
                  name: '',
                  nameHi: '',
                  brand: '',
                  sku: `SKU-${Date.now().toString().slice(-6)}`,
                  barcode: '',
                  unit: 'kg',
                  packSize: '1 kg',
                  packagingType: 'pouch',
                  hsnCode: '',
                  taxClass: 'GST 5%',
                  mrpPaise: '12000',
                  sellingPricePaise: '10500',
                  wholesalePricePaise: '9500',
                  initialStock: '50',
                });
              }}
            >
              {showProdForm ? (isHindi ? 'फॉर्म बंद करें' : 'Close Product Form') : (isHindi ? '+ मास्टर उत्पाद जोड़ें' : '+ Add Master Product')}
            </Button>
          </div>
          {showProdForm && (
            <Card className="p-4 space-y-3 border-blue-200 bg-blue-50/30">
              <h3 className="font-extrabold text-sm">
                {prodForm.id ? (isHindi ? 'उत्पाद विवरण संपादित करें' : 'Edit Product Catalogue Entry') : (isHindi ? 'नया मास्टर उत्पाद बनाएं' : 'Create Master Catalogue Product')}
              </h3>
              <div className="grid sm:grid-cols-4 gap-2.5 text-xs">
                <input value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} placeholder={isHindi ? 'उत्पाद नाम (English)' : 'Product Name (EN)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.nameHi} onChange={(e) => setProdForm({ ...prodForm, nameHi: e.target.value })} placeholder={isHindi ? 'हिंदी नाम' : 'Product Name (HI)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.brand} onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })} placeholder={isHindi ? 'ब्रांड' : 'Brand'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} placeholder={isHindi ? 'SKU कोड' : 'SKU'} disabled={Boolean(prodForm.id)} className="px-3 py-2 rounded-xl border bg-white disabled:bg-slate-100" />
                <input value={prodForm.barcode} onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })} placeholder={isHindi ? 'बारकोड (EAN/UPC)' : 'Barcode (EAN/UPC)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.hsnCode} onChange={(e) => setProdForm({ ...prodForm, hsnCode: e.target.value })} placeholder={isHindi ? 'HSN कोड' : 'HSN Code'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.taxClass} onChange={(e) => setProdForm({ ...prodForm, taxClass: e.target.value })} placeholder={isHindi ? 'कर वर्ग (जैसे GST 5%)' : 'Tax Class (e.g. GST 5%)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input value={prodForm.packagingType} onChange={(e) => setProdForm({ ...prodForm, packagingType: e.target.value })} placeholder={isHindi ? 'पैकेजिंग (पॉच / बोरी)' : 'Packaging (pouch/sack)'} className="px-3 py-2 rounded-xl border bg-white" />
                {!prodForm.id && (
                  <>
                    <select value={prodForm.sellerType} onChange={(e) => setProdForm({ ...prodForm, sellerType: e.target.value as 'shop' | 'wholesaler' })} className="px-3 py-2 rounded-xl border bg-white">
                      <option value="shop">{isHindi ? 'B2C खुदरा दुकान' : 'B2C Retail Shop'}</option>
                      <option value="wholesaler">{isHindi ? 'B2B थोक विक्रेता' : 'B2B Wholesaler'}</option>
                    </select>
                    <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="px-3 py-2 rounded-xl border bg-white">
                      <option value="">{isHindi ? 'श्रेणी चुनें...' : 'Select Category...'}</option>
                      {(catsQ.data || []).map((c: { _id: string; name: string }) => (
                        <option key={c._id} value={c._id}>{c.name}</option>
                      ))}
                    </select>
                    <input value={prodForm.unit} onChange={(e) => setProdForm({ ...prodForm, unit: e.target.value })} placeholder={isHindi ? 'इकाई (kg/L/pkt)' : 'Unit (kg/L/pkt)'} className="px-3 py-2 rounded-xl border bg-white" />
                    <input value={prodForm.packSize} onChange={(e) => setProdForm({ ...prodForm, packSize: e.target.value })} placeholder={isHindi ? 'पैक आकार (1 kg)' : 'Pack Size (1 kg)'} className="px-3 py-2 rounded-xl border bg-white" />
                  </>
                )}
                <input type="number" value={prodForm.mrpPaise} onChange={(e) => setProdForm({ ...prodForm, mrpPaise: e.target.value })} placeholder={isHindi ? 'अधिकतम मूल्य MRP (पैसे)' : 'MRP (paise)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input type="number" value={prodForm.sellingPricePaise} onChange={(e) => setProdForm({ ...prodForm, sellingPricePaise: e.target.value })} placeholder={isHindi ? 'खुदरा मूल्य (पैसे)' : 'Selling Price (paise)'} className="px-3 py-2 rounded-xl border bg-white" />
                <input type="number" value={prodForm.wholesalePricePaise} onChange={(e) => setProdForm({ ...prodForm, wholesalePricePaise: e.target.value })} placeholder={isHindi ? 'थोक मूल्य (पैसे)' : 'Wholesale Price (paise)'} className="px-3 py-2 rounded-xl border bg-white" />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      if (prodForm.id) {
                        await api.patch(`/admin/products/${prodForm.id}`, {
                          name: prodForm.name,
                          nameHi: prodForm.nameHi || undefined,
                          brand: prodForm.brand,
                          barcode: prodForm.barcode || undefined,
                          hsnCode: prodForm.hsnCode || undefined,
                          taxClass: prodForm.taxClass || undefined,
                          packagingType: prodForm.packagingType || undefined,
                          mrpPaise: Number(prodForm.mrpPaise),
                          sellingPricePaise: Number(prodForm.sellingPricePaise),
                          wholesalePricePaise: Number(prodForm.wholesalePricePaise),
                        });
                        onNotify(isHindi ? 'उत्पाद अपडेट किया गया' : 'Product updated');
                      } else {
                        await api.post('/admin/products', {
                          sellerType: prodForm.sellerType,
                          categoryId: prodForm.categoryId,
                          name: prodForm.name,
                          nameHi: prodForm.nameHi || undefined,
                          brand: prodForm.brand,
                          sku: prodForm.sku,
                          barcode: prodForm.barcode || undefined,
                          unit: prodForm.unit,
                          packSize: prodForm.packSize,
                          packagingType: prodForm.packagingType || undefined,
                          hsnCode: prodForm.hsnCode || undefined,
                          taxClass: prodForm.taxClass || undefined,
                          mrpPaise: Number(prodForm.mrpPaise),
                          sellingPricePaise: Number(prodForm.sellingPricePaise),
                          wholesalePricePaise: Number(prodForm.wholesalePricePaise),
                          initialStock: Number(prodForm.initialStock) || 50,
                        });
                        onNotify(isHindi ? 'नया मास्टर उत्पाद जोड़ा गया' : 'Master product created');
                      }
                      setShowProdForm(false);
                      qc.invalidateQueries({ queryKey: ['admin-products'] });
                    } catch (e) {
                      onNotify(getApiError(e));
                    }
                  }}
                >
                  {isHindi ? 'उत्पाद सहेजें' : 'Save Product'}
                </Button>
              </div>
            </Card>
          )}
          <ToolbarBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder={isHindi ? 'उत्पाद नाम या SKU खोजें...' : 'Search product name or SKU...'}
            filterValue={statusFilter}
            onFilterChange={setStatusFilter}
            filterOptions={[
              { label: isHindi ? 'सभी मॉडरेशन स्थितियाँ' : 'All Moderation States', value: '' },
              { label: translateStatus('approved', t), value: 'approved' },
              { label: translateStatus('pending', t), value: 'pending' },
              { label: translateStatus('rejected', t), value: 'rejected' },
            ]}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'उत्पाद' : 'Product'}</th>
                  <th>{isHindi ? 'चैनल / मूल्य / HSN' : 'Channel / Price / HSN'}</th>
                  <th>{isHindi ? 'मॉडरेशन' : 'Moderation'}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(prodsQ.data || []).map((p: { _id: string; name: string; nameHi?: string; brand?: string; sku: string; barcode?: string; hsnCode?: string; taxClass?: string; packagingType?: string; channel: string; mrpPaise?: number; sellingPricePaise?: number; wholesalePricePaise?: number; moderationStatus: string }) => (
                  <tr key={p._id}>
                    <td className="py-2 font-bold">
                      {isHindi && p.nameHi ? p.nameHi : p.name} <span className="text-slate-400 font-normal">({p.sku})</span>
                    </td>
                    <td>
                      {p.channel?.toUpperCase()} • {formatINR(p.sellingPricePaise || p.wholesalePricePaise)}
                      {p.hsnCode ? <span className="text-slate-400 ml-1">• HSN {p.hsnCode}</span> : null}
                    </td>
                    <td><Badge tone={p.moderationStatus === 'approved' ? 'green' : p.moderationStatus === 'rejected' ? 'red' : 'amber'}>{translateStatus(p.moderationStatus, t)}</Badge></td>
                    <td className="flex flex-wrap gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/product/${p._id}?from=product-moderation`)}
                      >
                        {t('common:actions.viewDetails')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setShowProdForm(true);
                          setProdForm({
                            id: p._id,
                            sellerType: p.channel === 'b2b' ? 'wholesaler' : 'shop',
                            categoryId: '',
                            name: p.name || '',
                            nameHi: p.nameHi || '',
                            brand: p.brand || '',
                            sku: p.sku || '',
                            barcode: p.barcode || '',
                            unit: 'kg',
                            packSize: '1 kg',
                            packagingType: p.packagingType || '',
                            hsnCode: p.hsnCode || '',
                            taxClass: p.taxClass || '',
                            mrpPaise: String(p.mrpPaise || p.sellingPricePaise || 0),
                            sellingPricePaise: String(p.sellingPricePaise || 0),
                            wholesalePricePaise: String(p.wholesalePricePaise || 0),
                            initialStock: '50',
                          });
                        }}
                      >
                        {isHindi ? 'संपादित करें' : 'Edit'}
                      </Button>
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.patch(`/admin/products/${p._id}/moderate`, { moderationStatus: 'approved' });
                          qc.invalidateQueries({ queryKey: ['admin-products'] });
                          onNotify(isHindi ? `${p.name} स्वीकृत` : `${p.name} approved`);
                        }}
                      >
                        {t('admin:records.approveBtn')}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await api.patch(`/admin/products/${p._id}/moderate`, { moderationStatus: 'rejected', isAvailable: false });
                          qc.invalidateQueries({ queryKey: ['admin-products'] });
                          onNotify(isHindi ? `${p.name} अस्वीकृत` : `${p.name} rejected`);
                        }}
                      >
                        {isHindi ? 'ब्लॉक करें' : 'Block'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {/* MODULES 12 & 13: B2C & B2B Orders + Intervention + Returns & Disputes */}
      {(tab === 'b2c-orders' || tab === 'b2b-orders') && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setOrdersSubTab('orders')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${ordersSubTab === 'orders' ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              {tab === 'b2c-orders' ? (isHindi ? 'B2C ऑर्डर सूची' : 'B2C Orders') : (isHindi ? 'B2B थोक ऑर्डर सूची' : 'B2B Wholesale Orders')}
            </button>
            <button
              onClick={() => setOrdersSubTab('returns')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${ordersSubTab === 'returns' ? 'bg-blue-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              {isHindi ? 'रिटर्न और विवाद' : 'Returns & Disputes'}
            </button>
          </div>

          {ordersSubTab === 'orders' && (
            <>
              {orderIntervention && (
                <Card className="p-4 space-y-2.5 border-amber-200 bg-amber-50/50">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-xs text-slate-900">
                      {isHindi ? `ऑर्डर हस्तक्षेप व डिलीवरी असाइनमेंट: ${orderIntervention.orderNumber}` : `Order Status & Delivery Assignment: ${orderIntervention.orderNumber}`}
                    </h4>
                    <button onClick={() => setOrderIntervention(null)} className="text-xs text-slate-500">✕</button>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    {isHindi
                      ? 'सुरक्षा नियम: स्वीकृत B2B/B2C मूल्य और मात्रा अपरिवर्तनीय रहते हैं। केवल स्थिति और डिलीवरी साझेदार अपडेट किए जाते हैं।'
                      : 'Integrity lock: Approved line-item quantities & prices remain immutable. Only status transitions & delivery assignment are permitted.'}
                  </p>
                  <div className="grid sm:grid-cols-4 gap-2 text-xs">
                    <select
                      value={orderIntervention.status}
                      onChange={(e) => setOrderIntervention({ ...orderIntervention, status: e.target.value })}
                      className="px-3 py-2 rounded-xl border bg-white"
                    >
                      {['pending', 'accepted', 'packed', 'dispatched', 'out_for_delivery', 'delivered', 'cancelled'].map((st) => (
                        <option key={st} value={st}>{translateStatus(st, t)}</option>
                      ))}
                    </select>
                    <select
                      value={orderIntervention.deliveryPartnerId}
                      onChange={(e) => setOrderIntervention({ ...orderIntervention, deliveryPartnerId: e.target.value })}
                      className="px-3 py-2 rounded-xl border bg-white"
                    >
                      <option value="">{isHindi ? 'डिलीवरी पार्टनर (वैकल्पिक)' : 'Assign Delivery Partner (Optional)'}</option>
                      {(deliveryPartnersQ.data?.items || []).map((dp: { _id: string; userId?: { fullName?: string }; vehicleType?: string }) => (
                        <option key={dp._id} value={dp._id}>
                          {dp.userId?.fullName || dp._id} ({dp.vehicleType || 'bike'})
                        </option>
                      ))}
                    </select>
                    <input
                      value={orderIntervention.note}
                      onChange={(e) => setOrderIntervention({ ...orderIntervention, note: e.target.value })}
                      placeholder={isHindi ? 'ऑडिट कारण (आवश्यक)' : 'Audit note / reason (required)'}
                      className="px-3 py-2 rounded-xl border bg-white"
                    />
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await api.patch(`/admin/orders/${orderIntervention.orderId}/status`, {
                            status: orderIntervention.status,
                            deliveryPartnerId: orderIntervention.deliveryPartnerId || undefined,
                            note: orderIntervention.note,
                          });
                          qc.invalidateQueries({ queryKey: ['admin-orders'] });
                          setOrderIntervention(null);
                          onNotify(isHindi ? 'ऑर्डर स्थिति अपडेट की गई' : 'Order status updated');
                        } catch (e) {
                          onNotify(getApiError(e));
                        }
                      }}
                    >
                      {isHindi ? 'परिवर्तन लागू करें' : 'Apply Status'}
                    </Button>
                  </div>
                </Card>
              )}

              <ToolbarBar
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder={isHindi ? 'ऑर्डर नंबर खोजें...' : 'Search order number...'}
                filterValue={statusFilter}
                onFilterChange={setStatusFilter}
                filterOptions={[
                  { label: isHindi ? 'सभी ऑर्डर स्थिति' : 'All Order Status', value: '' },
                  { label: translateStatus('pending', t), value: 'pending' },
                  { label: translateStatus('accepted', t), value: 'accepted' },
                  { label: translateStatus('dispatched', t), value: 'dispatched' },
                  { label: translateStatus('delivered', t), value: 'delivered' },
                  { label: translateStatus('cancelled', t), value: 'cancelled' },
                ]}
                onExportCsv={() => downloadRowsAsCsv(`${tab}.csv`, ordersQ.data || [])}
              />
              <Card className="p-4 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2">{isHindi ? 'ऑर्डर #' : 'Order #'}</th>
                      <th>{isHindi ? 'खरीदार' : 'Buyer'}</th>
                      <th>{isHindi ? 'सकल / शुल्क / शुद्ध विक्रेता' : 'Gross / Fee / Net Seller'}</th>
                      <th>{isHindi ? 'भुगतान' : 'Payment'}</th>
                      <th>{t('common:labels.status')}</th>
                      <th>{t('common:labels.actions')}</th>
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
                          <td><Badge tone="blue">{translatePaymentMode(String(o.paymentMethod), t)} • {translateStatus(String(o.paymentStatus), t)}</Badge></td>
                          <td><Badge tone={o.status === 'delivered' ? 'green' : 'amber'}>{translateStatus(String(o.status), t)}</Badge></td>
                          <td className="flex flex-wrap gap-1.5 py-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => navigate(`/admin/records/order/${String(o._id)}?from=${tab}`)}
                            >
                              {t('common:actions.viewDetails')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setOrderIntervention({
                                  orderId: String(o._id),
                                  orderNumber: String(o.orderNumber),
                                  status: String(o.status || 'pending'),
                                  deliveryPartnerId: String(o.deliveryPartnerId || ''),
                                  note: '',
                                })
                              }
                            >
                              {isHindi ? 'स्थिति / असाइन' : 'Manage'}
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

          {ordersSubTab === 'returns' && (
            <Card className="p-4 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'रिटर्न / ऑर्डर #' : 'Return / Order #'}</th>
                    <th>{isHindi ? 'खरीदार / थोक विक्रेता' : 'Buyer / Wholesaler'}</th>
                    <th>{isHindi ? 'कारण' : 'Reason'}</th>
                    <th>{isHindi ? 'राशि' : 'Amount'}</th>
                    <th>{t('common:labels.status')}</th>
                    <th>{t('common:labels.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(returnsQ.data || []).map((ret: Record<string, unknown>) => (
                    <tr key={String(ret._id)}>
                      <td className="py-2 font-bold">{String(ret.returnNumber || ret._id)}</td>
                      <td>{(ret.buyerId as { fullName?: string })?.fullName || '—'} • {(ret.wholesalerId as { companyName?: string })?.companyName || '—'}</td>
                      <td>{String(ret.reason || '—')}</td>
                      <td className="font-bold">{formatINR(Number(ret.refundAmountPaise || ret.totalPaise || 0))}</td>
                      <td><Badge tone={ret.status === 'approved' || ret.status === 'refunded' ? 'green' : 'amber'}>{translateStatus(String(ret.status), t)}</Badge></td>
                      <td className="flex gap-1.5 py-2">
                        {ret.status === 'requested' && (
                          <>
                            <Button
                              size="sm"
                              onClick={async () => {
                                await api.patch(`/admin/returns/${String(ret._id)}`, { status: 'approved', resolutionNotes: 'Approved by Admin' });
                                qc.invalidateQueries({ queryKey: ['admin-returns'] });
                                onNotify(isHindi ? 'रिटर्न स्वीकृत' : 'Return approved');
                              }}
                            >
                              {isHindi ? 'स्वीकृत' : 'Approve'}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={async () => {
                                await api.patch(`/admin/returns/${String(ret._id)}`, { status: 'rejected', resolutionNotes: 'Rejected by Admin' });
                                qc.invalidateQueries({ queryKey: ['admin-returns'] });
                                onNotify(isHindi ? 'रिटर्न अस्वीकृत' : 'Return rejected');
                              }}
                            >
                              {isHindi ? 'अस्वीकार' : 'Reject'}
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!(returnsQ.data || []).length && (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-400">{isHindi ? 'कोई रिटर्न या विवाद अनुरोध नहीं।' : 'No return or dispute requests found.'}</td></tr>
                  )}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}

      {/* MODULE 14: Purchase Orders */}
      {tab === 'purchase-orders' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'PO #' : 'PO #'}</th>
                <th>{isHindi ? 'खरीदार' : 'Buyer'}</th>
                <th>{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</th>
                <th>{t('common:labels.total')}</th>
                <th>{isHindi ? 'शर्तें' : 'Terms'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'निरीक्षण' : 'Inspect'}</th>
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
                  <td><Badge tone="blue">{translateStatus(String(p.status), t)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/purchase_order/${String(p._id)}?from=purchase-orders`)}
                    >
                      {t('common:actions.viewDetails')}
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
                <th>{isHindi ? 'उत्पाद' : 'Product'}</th>
                <th>{isHindi ? 'मात्रा' : 'Qty'}</th>
                <th>{isHindi ? 'अपेक्षित / इकाई' : 'Expected / Unit'}</th>
                <th>{isHindi ? 'खरीदार' : 'Buyer'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'निरीक्षण' : 'Inspect'}</th>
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
                  <td><Badge tone="amber">{translateStatus(String(r.status), t)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/rfq/${String(r._id)}?from=rfqs`)}
                    >
                      {t('common:actions.viewDetails')}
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
