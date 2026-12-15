import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, X } from 'lucide-react';
import { Button, Card } from '../../components/ui/Primitives';

export function ToolbarBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search records...',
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
  return (
    <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
        {onSearchChange !== undefined && (
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search || ''}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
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
            <Download className="w-3.5 h-3.5" /> Export CSV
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
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-600">
      <span>
        Page <b>{page}</b> of <b>{Math.max(1, totalPages)}</b> • {total} total record(s)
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

export function DetailDrawer({
  open,
  title,
  record,
  onClose,
}: {
  open: boolean;
  title: string;
  record: Record<string, unknown> | null;
  onClose: () => void;
}) {
  if (!open || !record) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-950/50" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white h-full shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-extrabold text-sm text-slate-900">{title}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {Object.entries(record).map(([key, val]) => (
            <div key={key} className="border-b border-slate-100 pb-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{key}</p>
              <pre className="mt-0.5 text-xs text-slate-800 whitespace-pre-wrap break-all font-sans">
                {typeof val === 'object' && val !== null ? JSON.stringify(val, null, 2) : String(val ?? '—')}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  requireReason,
  confirmLabel = 'Confirm',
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
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Audit Reason / Notes</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Enter mandatory audit note..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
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
            {confirmLabel}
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
