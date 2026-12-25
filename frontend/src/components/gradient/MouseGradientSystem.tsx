import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';

interface MouseGradientContextValue {
  isInteractive: boolean;
}

const MouseGradientContext = createContext<MouseGradientContextValue>({ isInteractive: false });

/**
 * Global zero-rerender pointer-easing provider.
 * Tracks pointer targets passively without triggering synchronous layout reflows (no elementFromPoint in RAF)
 * and stops RAF cleanly once settled.
 */
export function MouseGradientProvider({ children }: { children: React.ReactNode }) {
  const isInteractive =
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const ctxVal = useMemo(() => ({ isInteractive }), [isInteractive]);

  useEffect(() => {
    if (!isInteractive) return;

    let rafId = 0;
    let targetClientX = window.innerWidth * 0.5;
    let targetClientY = window.innerHeight * 0.22;
    let curClientX = targetClientX;
    let curClientY = targetClientY;
    let activeEl: HTMLElement | null = null;
    let pendingGlowEl: HTMLElement | null = null;
    const EASE = 0.22;

    const tick = () => {
      const dx = targetClientX - curClientX;
      const dy = targetClientY - curClientY;
      const settled = Math.abs(dx) < 0.8 && Math.abs(dy) < 0.8;

      curClientX = settled ? targetClientX : curClientX + dx * EASE;
      curClientY = settled ? targetClientY : curClientY + dy * EASE;

      const nextEl = pendingGlowEl;
      if (activeEl && activeEl !== nextEl) {
        activeEl.removeAttribute('data-rh-active');
      }
      if (nextEl) {
        const rect = nextEl.getBoundingClientRect();
        nextEl.style.setProperty('--mouse-x', `${(curClientX - rect.left).toFixed(1)}px`);
        nextEl.style.setProperty('--mouse-y', `${(curClientY - rect.top).toFixed(1)}px`);
        if (nextEl.getAttribute('data-rh-active') !== 'true') {
          nextEl.setAttribute('data-rh-active', 'true');
        }
      }
      activeEl = nextEl;

      if (!settled && nextEl) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const scheduleTick = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      const glowTarget = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-rh-glow="card"]') || null;
      if (!glowTarget && !activeEl) return;
      targetClientX = e.clientX;
      targetClientY = e.clientY;
      pendingGlowEl = glowTarget;
      scheduleTick();
    };

    const onPointerLeave = () => {
      pendingGlowEl = null;
      if (activeEl) {
        activeEl.removeAttribute('data-rh-active');
        activeEl = null;
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
      if (activeEl) activeEl.removeAttribute('data-rh-active');
    };
  }, [isInteractive]);

  return (
    <MouseGradientContext.Provider value={ctxVal}>
      {children}
    </MouseGradientContext.Provider>
  );
}

/**
 * Attaches cursor-responsive ambient glow metadata cleanly to any container without adding extra listeners.
 */
export function useMouseGradient<T extends HTMLElement = HTMLDivElement>(
  glowRole: 'hero' | 'card' | 'sidebar' | 'panel' | 'section' = 'card',
  glowColor?: string
) {
  const ctx = useContext(MouseGradientContext);
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (ref.current && glowColor) {
      ref.current.style.setProperty('--rh-custom-glow', glowColor);
    }
  }, [glowColor]);

  return {
    ref,
    isInteractive: ctx.isInteractive,
    gradientProps: {
      'data-rh-glow': glowRole,
    } as const,
  };
}

export type DynamicGradientVariant =
  | 'atmosphere'
  | 'hero-blue'
  | 'hero-light'
  | 'promo-yellow'
  | 'navy'
  | 'sidebar'
  | 'ambient'
  | 'soft-blue';

const VARIANT_CLASSES: Record<DynamicGradientVariant, string> = {
  atmosphere: 'rh-atmosphere-hero text-slate-900',
  'hero-blue': 'rh-hero-blue-fade text-white',
  'hero-light': 'rh-hero-light-fade text-slate-900',
  'promo-yellow': 'rh-promo-yellow-fade text-slate-950',
  navy: 'rh-navy-fade text-white',
  sidebar: 'rh-sidebar-blue-fade text-white',
  ambient: 'rh-ambient-page',
  'soft-blue': 'rh-soft-blue-fade text-slate-900',
};

/**
 * Reusable cursor-responsive gradient canvas with feathered ambient radial glow and transparent fade endpoints.
 */
export function DynamicGradientBackground({
  variant = 'ambient',
  glowRole = 'hero',
  className = '',
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: DynamicGradientVariant;
  glowRole?: 'hero' | 'card' | 'sidebar' | 'panel' | 'section';
}) {
  return (
    <div
      data-rh-glow={glowRole}
      className={`${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * Semantic section wrapper featuring soft edge gradient blending and optional cursor ambient wash.
 */
export function GradientSection({
  variant = 'soft-blue',
  className = '',
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  variant?: DynamicGradientVariant;
}) {
  return (
    <section
      data-rh-glow="section"
      className={`${VARIANT_CLASSES[variant]} rh-section-feathered ${className}`}
      {...props}
    >
      {children}
    </section>
  );
}
