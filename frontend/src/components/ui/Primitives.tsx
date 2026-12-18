import React from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateStatus } from '../../i18n/helpers';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'accent' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const variants = {
    primary:
      'bg-gradient-to-r from-blue-600 via-blue-600 to-blue-700 text-white hover:from-blue-600 hover:via-blue-700 hover:to-indigo-700 shadow-sm hover:shadow-[0_6px_20px_rgba(37,99,235,0.26)] active:scale-[0.985]',
    accent:
      'bg-gradient-to-r from-[#F8CB46] via-yellow-300 to-[#F8CB46] text-slate-950 hover:from-yellow-300 hover:via-[#F8CB46] hover:to-amber-300 shadow-sm hover:shadow-[0_6px_18px_rgba(248,203,70,0.34)] font-extrabold active:scale-[0.985]',
    secondary:
      'bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white hover:from-slate-800 hover:to-slate-950 shadow-sm active:scale-[0.985]',
    outline:
      'border border-blue-600/80 text-blue-600 bg-gradient-to-b from-white to-blue-50/40 hover:from-blue-50 hover:to-blue-100/60 hover:border-blue-600 hover:shadow-[0_4px_14px_rgba(37,99,235,0.12)] active:scale-[0.985]',
    ghost: 'text-slate-700 hover:bg-gradient-to-r hover:from-slate-100/90 hover:to-blue-50/60 active:scale-[0.985]',
    danger:
      'bg-gradient-to-r from-rose-600 via-rose-600 to-rose-700 text-white hover:from-rose-600 hover:to-rose-800 hover:shadow-[0_6px_18px_rgba(225,29,72,0.24)] active:scale-[0.985]',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-lg',
    md: 'px-4 py-2.5 text-sm rounded-xl',
    lg: 'px-6 py-3 text-base rounded-xl',
  };
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = 'green',
  className = '',
}: {
  children: React.ReactNode;
  tone?: 'green' | 'amber' | 'red' | 'blue' | 'slate';
  className?: string;
}) {
  const tones = {
    green: 'bg-blue-50 text-blue-700 border-blue-200',
    amber: 'bg-[#FEF9C3] text-amber-950 border-[#F8CB46]',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    blue: 'bg-sky-50 text-sky-700 border-sky-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-full border ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Card({
  children,
  className = '',
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { children: React.ReactNode; className?: string }) {
  return (
    <div
      data-rh-glow="card"
      className={`rh-card-interactive bg-gradient-to-br from-white via-white to-sky-50/35 rounded-2xl border border-sky-100/90 shadow-card hover:shadow-hover ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  icon,
  tone = 'green',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  tone?: 'green' | 'amber' | 'blue' | 'slate';
}) {
  const iconBg = {
    green: 'bg-gradient-to-br from-blue-50 to-sky-100/90 text-blue-600 ring-1 ring-inset ring-blue-200/70 shadow-sm',
    amber: 'bg-gradient-to-br from-amber-50 to-yellow-100/90 text-amber-600 ring-1 ring-inset ring-amber-200/80 shadow-sm',
    blue: 'bg-gradient-to-br from-sky-50 to-blue-100/90 text-blue-600 ring-1 ring-inset ring-sky-200/70 shadow-sm',
    slate: 'bg-gradient-to-br from-slate-100 to-slate-200/80 text-slate-700 ring-1 ring-inset ring-slate-200 shadow-sm',
  };
  const topFade = {
    green: 'rh-fade-bar-blue',
    amber: 'rh-fade-bar-amber',
    blue: 'rh-fade-bar-blue',
    slate: 'rh-fade-bar-orange',
  };
  return (
    <Card className="p-4 sm:p-5 overflow-hidden bg-gradient-to-br from-white via-white to-slate-50/80 hover:-translate-y-0.5">
      <div className={`absolute top-0 inset-x-0 h-[2.5px] ${topFade[tone]}`} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate">{label}</p>
          <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums tracking-tight">{value}</p>
          {subtext && <p className="mt-1 text-[11px] font-medium text-slate-500 truncate">{subtext}</p>}
        </div>
        {icon && <div className={`p-2.5 rounded-xl shrink-0 ${iconBg[tone]}`}>{icon}</div>}
      </div>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="text-center py-12 px-4 bg-surface rounded-2xl border border-dashed border-slate-200">
      <p className="text-base font-bold text-slate-800">{title}</p>
      <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const { t } = useTranslation();
  const s = (status || '').toLowerCase();
  const tone =
    ['approved', 'active', 'delivered', 'paid', 'verified', 'disbursed', 'settled', 'accepted', 'closed'].includes(s)
      ? 'green'
      : ['pending', 'processing', 'packed', 'quoted', 'agreement_pending', 'requested', 'in_transit', 'dispatched'].includes(s)
      ? 'amber'
      : ['rejected', 'cancelled', 'failed', 'suspended', 'blocked'].includes(s)
      ? 'red'
      : 'blue';
  return <Badge tone={tone}>{translateStatus(status, t)}</Badge>;
}
