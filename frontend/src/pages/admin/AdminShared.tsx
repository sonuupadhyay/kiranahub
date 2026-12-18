import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { Button, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';

export function ToolbarBar({
  search,
  onSearchChange,
  searchPlaceholder,
  filterValue,
  onFilterChange,
  filterOptions,
  onExportCsv,
  actions,
}: {
  search?: string;
  onSearchChange?: (v: string) => void;
  searchPlaceholder?: string;
  filterValue?: string;
  onFilterChange?: (v: string) => void;
  filterOptions?: { label: string; value: string }[];
  onExportCsv?: () => void;
  actions?: React.ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
        {onSearchChange !== undefined && (
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search || ''}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder || t('common:actions.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-600"
            />
          </div>
        )}
        {filterOptions && onFilterChange && (
          <select
            value={filterValue || ''}
            onChange={(e) => onFilterChange(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-medium"
          >
            {filterOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onExportCsv && (
          <Button variant="outline" size="sm" onClick={onExportCsv}>
            <Download className="w-3.5 h-3.5" /> {t('common:actions.exportCsv')}
          </Button>
        )}
        {actions}
      </div>
    </Card>
  );
}

export function AdminPagination({
  page,
  totalPages,
  total,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (p: number) => void;
}) {
  const { t, isHindi } = useLanguage();
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-600">
      <span>
        {isHindi
          ? `पृष्ठ ${page} / ${Math.max(1, totalPages)} • कुल ${total} रिकॉर्ड`
          : <>{t('common:states.pageOf', { page, total: Math.max(1, totalPages) })} • {total} total record(s)</>}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  requireReason,
  confirmLabel,
  tone = 'primary',
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  requireReason?: boolean;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const [reason, setReason] = useState('');
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-950/60" onClick={onCancel} />
      <Card className="relative z-10 w-full max-w-md p-5 space-y-4">
        <h3 className="text-base font-extrabold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-600">{description}</p>
        {requireReason && (
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              {isHindi ? 'ऑडिट कारण / टिप्पणियाँ' : 'Audit Reason / Notes'}
            </label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isHindi ? 'अनिवार्य ऑडिट टिप्पणी दर्ज करें...' : 'Enter mandatory audit note...'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            size="sm"
            disabled={requireReason && reason.trim().length < 3}
            onClick={() => {
              onConfirm(reason);
              setReason('');
            }}
          >
            {confirmLabel || t('common:actions.confirm')}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export function downloadRowsAsCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const csv = [
    headers.join(','),
    ...rows.map((r) =>
      headers
        .map((h) => {
          const raw = r[h];
          const str = typeof raw === 'object' && raw !== null ? JSON.stringify(raw) : String(raw ?? '');
          return `"${str.replace(/"/g, '""')}"`;
        })
        .join(',')
    ),
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
