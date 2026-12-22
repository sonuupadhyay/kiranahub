import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileCheck2, ShieldCheck, XCircle } from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card } from './ui/Primitives';
import { formatDateIST } from '../utils/format';

export function AssignedAgreementsPanel({ onNotify }: { onNotify?: (msg: string) => void }) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['my-assigned-agreements'],
    queryFn: async () => (await api.get('/agreements/my')).data.data,
  });

  const items: any[] = q.data?.items || [];
  const defaultDecl = isHindi
    ? q.data?.defaultDeclarationTextHi ||
      'मैंने इस कानूनी समझौते की सभी शर्तें पढ़ी, समझी हैं और पोर्टल सत्र के माध्यम से डिजिटल स्वीकृति देता/देती हूँ।'
    : q.data?.defaultDeclarationText ||
      'I confirm that I have read, understood, and digitally agree to the terms of this agreement version.';

  const respond = async (agId: string, decision: 'accepted' | 'declined') => {
    setBusyId(agId);
    try {
      let declineReason: string | undefined;
      if (decision === 'declined') {
        const r = window.prompt(isHindi ? 'अस्वीकार करने का कारण लिखें:' : 'Enter reason for declining:');
        if (!r || !r.trim()) {
          setBusyId(null);
          return;
        }
        declineReason = r.trim();
      }
      await api.post(`/agreements/my/${agId}/respond`, {
        decision,
        declarationChecked: decision === 'accepted' ? Boolean(checkedMap[agId]) : undefined,
        declineReason,
      });
      await qc.invalidateQueries({ queryKey: ['my-assigned-agreements'] });
      onNotify?.(
        decision === 'accepted'
          ? isHindi
            ? 'समझौता डिजिटल रूप से स्वीकार किया गया।'
            : 'Agreement accepted and recorded with SHA-256 verification hash.'
          : isHindi
          ? 'समझौता अस्वीकृत किया गया।'
          : 'Agreement declined and logged.'
      );
    } catch (err) {
      onNotify?.(getApiError(err));
    } finally {
      setBusyId(null);
    }
  };

  const downloadPdf = async (agId: string, ref: string, ver: number) => {
    try {
      const res = await api.get(`/agreements/my/${agId}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${ref}-v${ver}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify?.(getApiError(err));
    }
  };

  return (
    <Card className="p-5 space-y-3 border-slate-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCheck2 className="w-4 h-4 text-blue-600" />
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'जारी किए गए कानूनी समझौते एवं स्वीकृति' : 'Issued Legal Agreements & Digital Acceptance'}
          </h3>
        </div>
        <Badge tone="blue">{items.length}</Badge>
      </div>

      {q.isLoading ? (
        <p className="text-xs text-slate-500">{isHindi ? 'समझौते लोड हो रहे हैं...' : 'Loading agreements...'}</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500">
          {isHindi ? 'अभी आपके खाते के लिए कोई जारी कानूनी समझौता नहीं है।' : 'No legal agreements have been issued to your account yet.'}
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((ag) => {
            const isOpen = expandedId === ag._id;
            const awaitingAction = ['issued', 'pending_acceptance'].includes(ag.status) && !ag.myAcceptance;
            return (
              <div key={ag._id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-bold text-blue-700">
                      {ag.agreementRef} • v{ag.version}
                    </div>
                    <div className="font-extrabold text-slate-900">{ag.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {isHindi ? 'प्रभावी:' : 'Effective:'}{' '}
                      {ag.effectiveDate ? String(ag.effectiveDate).slice(0, 10) : '-'} •{' '}
                      {isHindi ? 'समाप्ति:' : 'Expiry:'}{' '}
                      {ag.expiryDate ? String(ag.expiryDate).slice(0, 10) : isHindi ? 'सीमित नहीं' : 'No Fixed Expiry'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      tone={
                        ['active', 'accepted'].includes(ag.status)
                          ? 'green'
                          : ['expired', 'rejected', 'terminated'].includes(ag.status)
                          ? 'red'
                          : 'amber'
                      }
                    >
                      {ag.status}
                    </Badge>
                    <Button size="sm" variant="outline" onClick={() => setExpandedId(isOpen ? null : ag._id)}>
                      {isOpen ? (isHindi ? 'बंद करें' : 'Hide') : isHindi ? 'पढ़ें' : 'View Terms'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => downloadPdf(ag._id, ag.agreementRef, ag.version)}>
                      <Download className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {isOpen && (
                  <pre className="p-3 rounded-xl bg-white border text-[11px] whitespace-pre-wrap font-sans max-h-56 overflow-y-auto">
                    {isHindi && ag.immutableSnapshotHi ? ag.immutableSnapshotHi : ag.immutableSnapshot}
                  </pre>
                )}

                {ag.myAcceptance && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {ag.myAcceptance.acceptanceRef} • {ag.myAcceptance.acceptanceStatus.toUpperCase()} ({formatDateIST(ag.myAcceptance.acceptedAt)})
                    </span>
                    <span className="font-mono text-[10px]">
                      Hash: {String(ag.myAcceptance.contentHash || '').slice(0, 16)}…
                    </span>
                  </div>
                )}

                {awaitingAction && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(checkedMap[ag._id])}
                        onChange={(e) => setCheckedMap({ ...checkedMap, [ag._id]: e.target.checked })}
                        className="mt-0.5"
                      />
                      <span className="text-[11px] font-semibold text-amber-950">{defaultDecl}</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={!checkedMap[ag._id] || busyId === ag._id}
                        onClick={() => respond(ag._id, 'accepted')}
                      >
                        <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                        {isHindi ? 'डिजिटल स्वीकृति दें' : 'Confirm Digital Acceptance'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === ag._id}
                        onClick={() => respond(ag._id, 'declined')}
                      >
                        <XCircle className="w-3.5 h-3.5 mr-1" />
                        {isHindi ? 'अस्वीकार करें' : 'Decline'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
