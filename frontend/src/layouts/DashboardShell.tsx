import React, { useState } from 'react';
import { Menu, Sparkles, X } from 'lucide-react';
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
  sidebarProfile,
  sidebarFooter,
  children,
}: {
  title: string;
  subtitle?: string;
  roleBadge: string;
  tabs: NavTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
  sidebarProfile?: React.ReactNode;
  sidebarFooter?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="w-full px-3 sm:px-5 lg:pl-2 lg:pr-6 pt-4 pb-6 lg:pt-0">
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

      <div className="flex flex-col lg:flex-row lg:items-start gap-5">
        <aside className={`w-full lg:w-[272px] xl:w-[288px] lg:shrink-0 lg:sticky lg:top-[91px] ${mobileOpen ? 'block' : 'hidden lg:block'}`}>
          <div
            data-rh-glow="panel"
            className="rh-card-interactive bg-gradient-to-b from-white via-sky-50/35 to-amber-50/25 rounded-2xl lg:rounded-t-none lg:border-t-0 border border-blue-100/90 shadow-card p-3 overflow-hidden"
          >
            {sidebarProfile ? (
              <div className="mb-3">{sidebarProfile}</div>
            ) : (
              <div className="hidden lg:block relative overflow-hidden rounded-xl bg-gradient-to-br from-blue-50/95 via-sky-50/80 to-amber-50/65 border border-blue-100/80 p-3.5 mb-3">
                <div className="absolute top-0 inset-x-0 h-[2px] rh-fade-bar-blue" />
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="green">{roleBadge}</Badge>
                  <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-amber-300/80 to-yellow-400/80 text-amber-950 flex items-center justify-center shadow-xs">
                    <Sparkles className="w-3.5 h-3.5" />
                  </span>
                </div>
                <h1 className="text-base font-extrabold text-slate-900 mt-2.5 leading-snug break-words">{title}</h1>
                {subtitle && (
                  <p className="text-[11px] font-medium text-slate-600 mt-1.5 leading-relaxed line-clamp-2 bg-white/70 border border-blue-100/70 rounded-lg px-2 py-1">
                    {subtitle}
                  </p>
                )}
              </div>
            )}
            <nav className="rh-light-sidebar-scroll space-y-1 max-h-[calc(100vh-13.5rem)] overflow-y-auto pr-1">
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
                    className={`group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs sm:text-[13px] font-semibold transition-all duration-200 ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 via-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/20'
                        : 'text-slate-700 hover:bg-gradient-to-r hover:from-blue-50/90 hover:to-amber-50/50 hover:text-blue-800 hover:translate-x-0.5'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100/80 text-slate-600 group-hover:bg-blue-100/80 group-hover:text-blue-700'
                        }`}
                      >
                        {t.icon}
                      </span>
                      <span className="truncate">{t.label}</span>
                    </span>
                    {t.badge !== undefined && t.badge !== 0 && (
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                          isActive ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700 border border-blue-100'
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            {sidebarFooter && <div className="mt-3 pt-3 border-t border-blue-100/80">{sidebarFooter}</div>}
          </div>
        </aside>

        <main className="flex-1 space-y-5 min-w-0 lg:pt-4">{children}</main>
      </div>
    </div>
  );
}
