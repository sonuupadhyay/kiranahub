import React, { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { Badge } from '../components/ui/Primitives';

export interface NavTab {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: string | number;
}

export function DashboardShell({
  title,
  subtitle,
  roleBadge,
  tabs,
  activeTab,
  onTabChange,
  children,
}: {
  title: string;
  subtitle?: string;
  roleBadge: string;
  tabs: NavTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-6">
      <div className="flex items-center justify-between gap-4 mb-5 lg:hidden">
        <div>
          <Badge tone="green">{roleBadge}</Badge>
          <h1 className="text-xl font-extrabold text-slate-900 mt-1">{title}</h1>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="p-2.5 rounded-xl border border-slate-200 bg-white"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <aside className={`lg:col-span-3 ${mobileOpen ? 'block' : 'hidden lg:block'}`}>
          <div
            data-rh-glow="panel"
            className="rh-card-interactive bg-gradient-to-b from-white via-blue-50/35 to-amber-50/20 rounded-2xl border border-slate-200/80 shadow-card p-3 sticky top-20"
          >
            <div className="hidden lg:block px-3 py-2 mb-2 border-b border-slate-100">
              <Badge tone="green">{roleBadge}</Badge>
              <h1 className="text-lg font-extrabold text-slate-900 mt-1.5">{title}</h1>
              {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
            </div>
            <nav className="space-y-1 max-h-[72vh] overflow-y-auto pr-1">
              {tabs.map((t) => {
                const isActive = t.id === activeTab;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onTabChange(t.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 via-blue-600 to-blue-700 text-white shadow-sm shadow-blue-600/20'
                        : 'text-slate-700 hover:bg-gradient-to-r hover:from-blue-50/80 hover:to-amber-50/50 hover:text-blue-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      {t.icon}
                      <span className="truncate">{t.label}</span>
                    </span>
                    {t.badge !== undefined && t.badge !== 0 && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isActive ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        <main className="lg:col-span-9 space-y-5 min-w-0">{children}</main>
      </div>
    </div>
  );
}
