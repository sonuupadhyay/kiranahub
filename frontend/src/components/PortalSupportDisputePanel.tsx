import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Download, HelpCircle, History, MessageSquare, Paperclip, RotateCcw, ShieldAlert, Star } from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card, StatusPill } from './ui/Primitives';
import { formatDateIST, formatINR } from '../utils/format';
import { translateRole, translateStatus } from '../i18n/helpers';

export function PortalSupportDisputePanel({
  portalRole,
  onNotify,
}: {
  portalRole: 'customer' | 'retailer' | 'wholesaler' | 'business_buyer';
  onNotify?: (msg: string) => void;
}) {
  const { isHindi, t } = useLanguage();
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<'tickets' | 'resolution' | 'disputes'>('tickets');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState<Record<string, string>>({});
  const [feedbackDraft, setFeedbackDraft] = useState<Record<string, { rating: number; comment: string }>>({});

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

  const ticketHistoryQ = useQuery({
    queryKey: ['support-ticket-history', selectedTicketId],
    queryFn: async () => (await api.get(`/support/${selectedTicketId}/history`)).data.data,
    enabled: Boolean(selectedTicketId),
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
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={subTab === 'tickets' ? 'primary' : 'outline'} onClick={() => setSubTab('tickets')}>
          <HelpCircle className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'सहायता टिकट' : 'Support Tickets'} ({(ticketsQ.data || []).length})
        </Button>
        <Button size="sm" variant={subTab === 'resolution' ? 'primary' : 'outline'} onClick={() => setSubTab('resolution')}>
          <History className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'समाधान ट्रैक करें' : 'Track Resolution'} ({(ticketsQ.data || []).length})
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

      {subTab === 'resolution' && (
        <div className="space-y-4">
          <Card className="p-4 bg-blue-50/70 border-blue-200 text-xs text-blue-950">
            <div className="font-extrabold text-sm">
              {isHindi ? 'टिकट समाधान ट्रैकिंग' : 'Support Ticket Track Resolution'}
            </div>
            <p className="text-slate-600 mt-0.5">
              {isHindi
                ? 'प्रत्येक शिकायत की वर्तमान स्थिति, असाइन की गई टीम, टाइमलाइन, उत्तर, पुनः खोलने और फ़ीडबैक की जानकारी वास्तविक समय में देखें।'
                : 'Monitor real-time status transitions, assigned support agents, official expected resolution dates, follow-up replies, and ticket reopening.'}
            </p>
          </Card>

          {(ticketsQ.data || []).length === 0 ? (
            <Card className="p-6 text-center text-xs text-slate-500">
              {isHindi ? 'अभी तक कोई सहायता टिकट नहीं है।' : 'No support tickets submitted yet.'}
            </Card>
          ) : (
            (ticketsQ.data || []).map((tk: any) => {
              const latestMsg = (tk.messages || [])[(tk.messages || []).length - 1];
              const isExpanded = selectedTicketId === tk._id;
              const histData = isExpanded ? ticketHistoryQ.data : null;
              const historyEntries = histData?.statusHistory || tk.statusHistory || [];
              const fb = feedbackDraft[tk._id] || { rating: 5, comment: '' };
              return (
                <Card key={tk._id} className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-sm text-slate-900">
                        <span className="font-mono text-blue-700">{tk.ticketNumber}</span> — {tk.subject}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                        <span>{isHindi ? 'बनाया गया:' : 'Created:'} {formatDateIST(tk.createdAt)}</span>
                        {(tk.relatedOrderNumber || tk.orderId) && (
                          <span className="font-semibold text-blue-700">
                            • {isHindi ? 'ऑर्डर:' : 'Order:'} {tk.relatedOrderNumber || tk.orderId}
                          </span>
                        )}
                        {(tk.assignedToName || tk.assignedTeam || tk.department) && (
                          <span>
                            • {isHindi ? 'असाइन:' : 'Team/Agent:'} {tk.assignedToName || tk.assignedTeam || tk.department}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="blue">{tk.priority}</Badge>
                      <StatusPill status={tk.status} />
                      <Button
                        size="sm"
                        variant={isExpanded ? 'secondary' : 'outline'}
                        onClick={() => setSelectedTicketId(isExpanded ? null : tk._id)}
                      >
                        <History className="w-3.5 h-3.5 mr-1" />
                        {isExpanded
                          ? isHindi ? 'टाइमलाइन बंद करें' : 'Hide Timeline'
                          : isHindi ? 'समाधान टाइमलाइन देखें' : 'View Resolution Timeline'}
                      </Button>
                    </div>
                  </div>

                  {tk.expectedResolutionAt && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isHindi ? 'आधिकारिक अनुमानित समाधान समय:' : 'Official Expected Resolution:'}{' '}
                        <strong>{formatDateIST(tk.expectedResolutionAt)}</strong>
                      </span>
                    </div>
                  )}

                  {latestMsg && (
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px]">
                      <span className="font-bold text-slate-800">{isHindi ? 'नवीनतम उत्तर:' : 'Latest Response:'}</span>{' '}
                      <span className="font-semibold">{latestMsg.senderName}:</span> {latestMsg.body}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="pt-3 border-t border-slate-100 space-y-4">
                      <div>
                        <h4 className="font-extrabold text-slate-900 mb-2">
                          {isHindi ? 'स्थिति प्रगति इतिहास' : 'Resolution Status Timeline'}
                        </h4>
                        <div className="space-y-2 pl-3 border-l-2 border-blue-200">
                          {historyEntries.length === 0 ? (
                            <p className="text-slate-400">{isHindi ? 'कोई इतिहास प्रविष्टि नहीं।' : 'Submitted and awaiting initial review.'}</p>
                          ) : (
                            historyEntries.map((h: any, idx: number) => (
                              <div key={idx} className="p-2.5 rounded-xl bg-white border border-slate-200 flex flex-wrap justify-between gap-2">
                                <div>
                                  <span className="font-extrabold text-slate-900">{translateStatus(h.newStatus, t)}</span>
                                  {h.previousStatus && (
                                    <span className="text-slate-400 ml-1">({translateStatus(h.previousStatus, t)} →)</span>
                                  )}
                                  {h.notes && <p className="text-slate-600 mt-0.5">{h.notes}</p>}
                                </div>
                                <div className="text-right text-[10px] text-slate-500">
                                  <div>{formatDateIST(h.timestamp)}</div>
                                  {(h.actorName || h.actorRole) && (
                                    <div>
                                      {h.actorName || ''} {h.actorRole ? `(${translateRole(h.actorRole, t)})` : ''}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      {tk.resolutionNotes && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950">
                          <span className="font-extrabold">{isHindi ? 'समाधान नोट:' : 'Resolution Notes:'}</span> {tk.resolutionNotes}
                        </div>
                      )}

                      {(tk.messages || []).length > 0 && (
                        <div className="space-y-1.5">
                          <h4 className="font-extrabold text-slate-900">{isHindi ? 'वार्तालाप' : 'Support Conversation'}</h4>
                          {tk.messages.map((m: any) => (
                            <div key={m._id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                              <span className="font-bold">{m.senderName}:</span> {m.body}{' '}
                              <span className="text-[10px] text-slate-400">({formatDateIST(m.createdAt)})</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {(tk.attachmentsMeta || []).map((att: any) => (
                          <Button key={att._id} size="sm" variant="outline" onClick={() => downloadAttachment(att._id, att.originalName)}>
                            <Download className="w-3 h-3 mr-1" /> {att.originalName}
                          </Button>
                        ))}
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 border rounded-xl cursor-pointer hover:bg-slate-50">
                          <Paperclip className="w-3 h-3" />
                          <span>{isHindi ? 'दस्तावेज़ अपलोड करें' : 'Upload Supporting Doc'}</span>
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
                          placeholder={isHindi ? 'अतिरिक्त जानकारी या उत्तर लिखें...' : 'Reply to support or provide requested info...'}
                          className="flex-1 px-3 py-1.5 border rounded-xl"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            if (!replyDraft[tk._id]?.trim()) return;
                            try {
                              await api.post(`/support/${tk._id}/reply`, { message: replyDraft[tk._id] });
                              setReplyDraft({ ...replyDraft, [tk._id]: '' });
                              await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                              await qc.invalidateQueries({ queryKey: ['support-ticket-history', tk._id] });
                              onNotify?.(isHindi ? 'उत्तर भेजा गया' : 'Reply sent to support');
                            } catch (err) {
                              onNotify?.(getApiError(err));
                            }
                          }}
                        >
                          <MessageSquare className="w-3 h-3 mr-1" /> {isHindi ? 'उत्तर भेजें' : 'Send Reply'}
                        </Button>
                      </div>

                      {['resolved', 'closed', 'rejected'].includes(tk.status) && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                            <div className="font-bold text-amber-950 flex items-center gap-1">
                              <RotateCcw className="w-3.5 h-3.5" /> {isHindi ? 'टिकट पुनः खोलें' : 'Reopen Ticket'}
                            </div>
                            <div className="flex gap-2">
                              <input
                                value={reopenReason[tk._id] || ''}
                                onChange={(e) => setReopenReason({ ...reopenReason, [tk._id]: e.target.value })}
                                placeholder={isHindi ? 'पुनः खोलने का कारण...' : 'Reason to reopen...'}
                                className="flex-1 px-2.5 py-1.5 border rounded-lg bg-white"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={async () => {
                                  if (!reopenReason[tk._id]?.trim() || reopenReason[tk._id].trim().length < 5) {
                                    onNotify?.(isHindi ? 'कृपया कम से कम 5 अक्षरों का कारण लिखें।' : 'Enter at least 5 characters explaining reopen reason.');
                                    return;
                                  }
                                  try {
                                    await api.post(`/support/${tk._id}/reopen`, { reason: reopenReason[tk._id].trim() });
                                    setReopenReason({ ...reopenReason, [tk._id]: '' });
                                    await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                                    await qc.invalidateQueries({ queryKey: ['support-ticket-history', tk._id] });
                                    onNotify?.(isHindi ? 'टिकट पुनः खोला गया' : 'Ticket reopened');
                                  } catch (err) {
                                    onNotify?.(getApiError(err));
                                  }
                                }}
                              >
                                {isHindi ? 'पुनः खोलें' : 'Reopen'}
                              </Button>
                            </div>
                          </div>

                          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                            <div className="font-bold text-emerald-950 flex items-center gap-1">
                              <Star className="w-3.5 h-3.5" /> {isHindi ? 'समाधान फ़ीडबैक दें' : 'Post-Resolution Feedback'}
                            </div>
                            {tk.customerFeedback?.rating ? (
                              <p className="text-emerald-800 font-semibold">
                                {isHindi ? 'आपकी रेटिंग:' : 'Submitted Rating:'} {tk.customerFeedback.rating}/5{' '}
                                {tk.customerFeedback.comment ? `— ${tk.customerFeedback.comment}` : ''}
                              </p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                <select
                                  value={fb.rating}
                                  onChange={(e) => setFeedbackDraft({ ...feedbackDraft, [tk._id]: { ...fb, rating: Number(e.target.value) } })}
                                  className="px-2 py-1 border rounded-lg bg-white"
                                >
                                  {[5, 4, 3, 2, 1].map((n) => (
                                    <option key={n} value={n}>{n} ★</option>
                                  ))}
                                </select>
                                <input
                                  value={fb.comment}
                                  onChange={(e) => setFeedbackDraft({ ...feedbackDraft, [tk._id]: { ...fb, comment: e.target.value } })}
                                  placeholder={isHindi ? 'टिप्पणी (वैकल्पिक)' : 'Optional comment...'}
                                  className="flex-1 px-2.5 py-1 border rounded-lg bg-white"
                                />
                                <Button
                                  size="sm"
                                  onClick={async () => {
                                    try {
                                      await api.post(`/support/${tk._id}/feedback`, fb);
                                      await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                                      onNotify?.(isHindi ? 'फ़ीडबैक सहेजा गया' : 'Feedback submitted');
                                    } catch (err) {
                                      onNotify?.(getApiError(err));
                                    }
                                  }}
                                >
                                  {isHindi ? 'सबमिट करें' : 'Submit'}
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              );
            })
          )}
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
