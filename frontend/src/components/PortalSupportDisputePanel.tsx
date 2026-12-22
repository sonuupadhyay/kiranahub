import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, HelpCircle, MessageSquare, Paperclip, ShieldAlert } from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card, StatusPill } from './ui/Primitives';
import { formatDateIST, formatINR } from '../utils/format';

export function PortalSupportDisputePanel({
  portalRole,
  onNotify,
}: {
  portalRole: 'customer' | 'retailer' | 'wholesaler' | 'business_buyer';
  onNotify?: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<'tickets' | 'disputes'>('tickets');

  const [ticketForm, setTicketForm] = useState({
    category: portalRole === 'customer' ? 'order_issue' : 'seller',
    subject: '',
    description: '',
    relatedOrderNumber: '',
    preferredContactMethod: 'in_app' as 'in_app' | 'email' | 'sms' | 'phone',
    priority: 'medium' as 'low' | 'medium' | 'high',
  });
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});

  const [disputeForm, setDisputeForm] = useState({
    disputeKind: 'order' as 'payment' | 'credit' | 'order' | 'refund',
    subType: 'wrong_item',
    creditSystem:
      portalRole === 'wholesaler' || portalRole === 'retailer' || portalRole === 'business_buyer'
        ? 'retailer_wholesaler'
        : ('customer_retailer' as 'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender'),
    transactionRef: '',
    orderNumber: '',
    refundNumber: '',
    disputedAmountRupees: '',
    description: '',
  });

  const ticketsQ = useQuery({
    queryKey: ['support-tickets'],
    queryFn: async () => (await api.get('/support')).data.data,
  });

  const disputesQ = useQuery({
    queryKey: ['portal-my-disputes'],
    queryFn: async () => (await api.get('/support/disputes/my')).data.data.items,
  });

  const uploadAttachment = async (ticketId: string, file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post(`/support/${ticketId}/attachments`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      await qc.invalidateQueries({ queryKey: ['support-tickets'] });
      onNotify?.(isHindi ? 'फ़ाइल सुरक्षित रूप से अपलोड हुई' : 'Attachment uploaded securely');
    } catch (err) {
      onNotify?.(getApiError(err));
    }
  };

  const downloadAttachment = async (attId: string, filename: string) => {
    try {
      const res = await api.get(`/support/attachments/${attId}/download`, { responseType: 'blob' });
      const href = URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (err) {
      onNotify?.(getApiError(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button size="sm" variant={subTab === 'tickets' ? 'primary' : 'outline'} onClick={() => setSubTab('tickets')}>
          <HelpCircle className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'सहायता टिकट' : 'Support Tickets'} ({(ticketsQ.data || []).length})
        </Button>
        <Button size="sm" variant={subTab === 'disputes' ? 'primary' : 'outline'} onClick={() => setSubTab('disputes')}>
          <ShieldAlert className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'भुगतान / ऑर्डर / क्रेडिट विवाद' : 'Disputes'} ({(disputesQ.data || []).length})
        </Button>
      </div>

      {subTab === 'tickets' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-base font-extrabold mb-3">
              {isHindi ? 'नया सहायता टिकट दर्ज करें' : 'Raise Support Ticket / Grievance'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/support', ticketForm);
                  setTicketForm({
                    category: portalRole === 'customer' ? 'order_issue' : 'seller',
                    subject: '',
                    description: '',
                    relatedOrderNumber: '',
                    preferredContactMethod: 'in_app',
                    priority: 'medium',
                  });
                  await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                  onNotify?.(isHindi ? 'सहायता टिकट बनाया गया' : 'Support ticket created');
                } catch (err) {
                  onNotify?.(getApiError(err));
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            >
              <select
                value={ticketForm.category}
                onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="order_issue">Order Issue</option>
                <option value="delivery_issue">Delivery Issue</option>
                <option value="payment_issue">Payment Issue</option>
                <option value="refund_issue">Refund Issue</option>
                <option value="credit_issue">Credit / Khata Issue</option>
                <option value="account_issue">Account / Onboarding</option>
                {portalRole !== 'customer' && <option value="commission">Commission / Payouts</option>}
                <option value="technical">Technical Issue</option>
                <option value="other">Other</option>
              </select>
              <select
                value={ticketForm.priority}
                onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value as any })}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
              </select>
              <input
                required
                placeholder={isHindi ? 'विषय' : 'Ticket Subject'}
                value={ticketForm.subject}
                onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                placeholder={isHindi ? 'संबंधित ऑर्डर नंबर (वैकल्पिक)' : 'Related Order / PO Ref (Optional)'}
                value={ticketForm.relatedOrderNumber}
                onChange={(e) => setTicketForm({ ...ticketForm, relatedOrderNumber: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <textarea
                required
                rows={3}
                placeholder={isHindi ? 'अपनी समस्या विस्तार से लिखें...' : 'Describe your issue clearly...'}
                value={ticketForm.description}
                onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
                className="px-3 py-2 border rounded-xl sm:col-span-2"
              />
              <div>
                <Button type="submit" size="sm">
                  {isHindi ? 'टिकट सबमिट करें' : 'Submit Support Ticket'}
                </Button>
              </div>
            </form>
          </Card>

          {(ticketsQ.data || []).map((tk: any) => (
            <Card key={tk._id} className="p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="font-bold text-sm">
                  <span className="font-mono text-blue-700">{tk.ticketNumber}</span> — {tk.subject}
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="blue">{tk.priority}</Badge>
                  <StatusPill status={tk.status} />
                </div>
              </div>
              <p className="text-slate-600 whitespace-pre-line">{tk.description}</p>

              {(tk.messages || []).length > 0 && (
                <div className="space-y-1.5 pl-3 border-l-2 border-blue-200">
                  {tk.messages.map((m: any) => (
                    <div key={m._id} className="p-2 rounded-lg bg-slate-50">
                      <span className="font-bold">{m.senderName}:</span> {m.body}{' '}
                      <span className="text-[10px] text-slate-400">({formatDateIST(m.createdAt)})</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(tk.attachmentsMeta || []).map((att: any) => (
                  <Button
                    key={att._id}
                    size="sm"
                    variant="outline"
                    onClick={() => downloadAttachment(att._id, att.originalName)}
                  >
                    <Download className="w-3 h-3 mr-1" />
                    {att.originalName}
                  </Button>
                ))}
                <label className="inline-flex items-center gap-1 px-2.5 py-1.5 border rounded-xl cursor-pointer hover:bg-slate-50">
                  <Paperclip className="w-3 h-3" />
                  <span>{isHindi ? 'फ़ाइल जोड़ें' : 'Attach PDF/Image'}</span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadAttachment(tk._id, f);
                    }}
                  />
                </label>
              </div>

              <div className="flex gap-2">
                <input
                  value={replyDraft[tk._id] || ''}
                  onChange={(e) => setReplyDraft({ ...replyDraft, [tk._id]: e.target.value })}
                  placeholder={isHindi ? 'जवाब लिखें...' : 'Add follow-up message...'}
                  className="flex-1 px-3 py-1.5 border rounded-xl"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (!replyDraft[tk._id]?.trim()) return;
                    try {
                      await api.post(`/support/${tk._id}/reply`, { message: replyDraft[tk._id] });
                      setReplyDraft({ ...replyDraft, [tk._id]: '' });
                      await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                    } catch (err) {
                      onNotify?.(getApiError(err));
                    }
                  }}
                >
                  <MessageSquare className="w-3 h-3 mr-1" />
                  {isHindi ? 'भेजें' : 'Reply'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {subTab === 'disputes' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-base font-extrabold mb-3">
              {isHindi ? 'भुगतान, क्रेडिट, ऑर्डर या रिफंड विवाद दर्ज करें' : 'Raise Payment, Credit, Order or Refund Dispute'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/support/disputes', {
                    ...disputeForm,
                    disputedAmountRupees: Number(disputeForm.disputedAmountRupees || 0),
                  });
                  setDisputeForm({
                    disputeKind: 'order',
                    subType: 'wrong_item',
                    creditSystem: portalRole === 'customer' ? 'customer_retailer' : 'retailer_wholesaler',
                    transactionRef: '',
                    orderNumber: '',
                    refundNumber: '',
                    disputedAmountRupees: '',
                    description: '',
                  });
                  await qc.invalidateQueries({ queryKey: ['portal-my-disputes'] });
                  onNotify?.(isHindi ? 'विवाद सफलतापूर्वक दर्ज किया गया' : 'Dispute recorded cleanly');
                } catch (err) {
                  onNotify?.(getApiError(err));
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            >
              <select
                value={disputeForm.disputeKind}
                onChange={(e) => setDisputeForm({ ...disputeForm, disputeKind: e.target.value as any })}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="order">Order Dispute</option>
                <option value="payment">Payment Dispute</option>
                <option value="credit">Credit Dispute</option>
                <option value="refund">Refund Dispute</option>
              </select>
              <input
                value={disputeForm.orderNumber}
                onChange={(e) => setDisputeForm({ ...disputeForm, orderNumber: e.target.value })}
                placeholder="Order / PO Number (if applicable)"
                className="px-3 py-2 border rounded-xl"
              />
              {disputeForm.disputeKind === 'payment' && (
                <input
                  value={disputeForm.transactionRef}
                  onChange={(e) => setDisputeForm({ ...disputeForm, transactionRef: e.target.value })}
                  placeholder="Transaction / Payment Ref"
                  className="px-3 py-2 border rounded-xl"
                />
              )}
              {disputeForm.disputeKind === 'refund' && (
                <input
                  value={disputeForm.refundNumber}
                  onChange={(e) => setDisputeForm({ ...disputeForm, refundNumber: e.target.value })}
                  placeholder="Refund Reference (e.g. RFD-...)"
                  className="px-3 py-2 border rounded-xl"
                />
              )}
              {disputeForm.disputeKind === 'credit' && (
                <select
                  value={disputeForm.creditSystem}
                  onChange={(e) => setDisputeForm({ ...disputeForm, creditSystem: e.target.value as any })}
                  className="px-3 py-2 border rounded-xl bg-white"
                >
                  <option value="customer_retailer">Customer–Retailer Khata</option>
                  <option value="retailer_wholesaler">Retailer–Wholesaler Credit</option>
                  <option value="third_party_lender">Third-Party Lender Credit</option>
                </select>
              )}
              <input
                type="number"
                value={disputeForm.disputedAmountRupees}
                onChange={(e) => setDisputeForm({ ...disputeForm, disputedAmountRupees: e.target.value })}
                placeholder="Disputed Amount (₹)"
                className="px-3 py-2 border rounded-xl"
              />
              <textarea
                required
                rows={3}
                value={disputeForm.description}
                onChange={(e) => setDisputeForm({ ...disputeForm, description: e.target.value })}
                placeholder="Describe exact discrepancy..."
                className="px-3 py-2 border rounded-xl sm:col-span-2"
              />
              <div>
                <Button type="submit" size="sm">
                  {isHindi ? 'विवाद सबमिट करें' : 'Submit Dispute'}
                </Button>
              </div>
            </form>
          </Card>

          {(disputesQ.data || []).map((d: any) => (
            <Card key={d._id} className="p-4 space-y-1.5 text-xs">
              <div className="flex justify-between items-center">
                <div className="font-mono font-bold text-blue-700">
                  {d.disputeRef} • {d.disputeKind.toUpperCase()}
                </div>
                <StatusPill status={d.status} />
              </div>
              <p className="text-slate-700">{d.description}</p>
              <div className="text-[11px] text-slate-500">
                Claimed: {formatINR(d.disputedAmountPaise || 0)} • Verification: {d.verifiedStatusSnapshot}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
