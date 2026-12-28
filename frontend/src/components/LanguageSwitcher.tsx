import React from 'react';
import { Globe } from 'lucide-react';
import { useLanguage } from '../hooks/useLanguage';

interface LanguageSwitcherProps {
  variant?: 'pill' | 'dark' | 'compact';
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  variant = 'pill',
  className = '',
}) => {
  const { language, changeLanguage, t } = useLanguage();

  const isDark = variant === 'dark';
  const isCompact = variant === 'compact';

  return (
    <div
      role="group"
      aria-label={t('common:language.label')}
      className={`inline-flex items-center rounded-xl border p-0.5 transition-colors ${
        isDark
          ? 'border-white/20 bg-white/10 text-white backdrop-blur-md'
          : 'border-sky-200 bg-sky-50/75 text-slate-700 shadow-sm'
      } ${className}`}
    >
      {!isCompact && (
        <span
          className={`hidden sm:inline-flex items-center pl-2 pr-1 text-[11px] font-medium ${
            isDark ? 'text-sky-200' : 'text-sky-700'
          }`}
          aria-hidden="true"
        >
          <Globe className="h-3.5 w-3.5" />
        </span>
      )}
      <button
        type="button"
        onClick={() => void changeLanguage('en')}
        aria-pressed={language === 'en'}
        data-testid="lang-switch-en"
        className={`rounded-lg px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-bold transition-all ${
          language === 'en'
            ? isDark
              ? 'bg-white text-blue-900 shadow-sm'
              : 'bg-blue-600 text-white shadow-sm'
            : isDark
              ? 'text-blue-100 hover:bg-white/15'
              : 'text-slate-600 hover:bg-white/80 hover:text-blue-700'
        }`}
      >
        EN
      </button>
      <span
        className={`mx-0.5 text-[10px] select-none ${
          isDark ? 'text-white/30' : 'text-slate-300'
        }`}
        aria-hidden="true"
      >
        |
      </span>
      <button
        type="button"
        onClick={() => void changeLanguage('hi')}
        aria-pressed={language === 'hi'}
        data-testid="lang-switch-hi"
        className={`rounded-lg px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-bold transition-all ${
          language === 'hi'
            ? isDark
              ? 'bg-amber-300 text-slate-900 shadow-sm'
              : 'bg-blue-600 text-white shadow-sm'
            : isDark
              ? 'text-blue-100 hover:bg-white/15'
              : 'text-slate-600 hover:bg-white/80 hover:text-blue-700'
        }`}
      >
        हिंदी
      </button>
    </div>
  );
};
