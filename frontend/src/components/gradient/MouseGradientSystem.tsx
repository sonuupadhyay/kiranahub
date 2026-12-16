import React, { createContext, useContext, useEffect, useRef } from 'react';

interface MouseGradientContextValue {
  isInteractive: boolean;
}

const MouseGradientContext = createContext<MouseGradientContextValue>({ isInteractive: false });

/**
 * Global zero-rerender pointer-easing provider.
 * Uses a single passive pointermove listener + requestAnimationFrame lerp loop (ease 0.14)
 * to smoothly animate --rh-page-x, --rh-page-y, --rh-shift-x, --rh-shift-y globally,
 * and --mouse-x / --mouse-y / data-rh-active on the hovered [data-rh-glow] container.
 * Stops RAF cleanly once settled to burn 0 CPU while idle, and auto-disables on touch / reduced-motion.
 */
export function MouseGradientProvider({ children }: { children: React.ReactNode }) {
  const isInteractive =
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (!isInteractive) return;

    let rafId = 0;
    let targetClientX = window.innerWidth * 0.5;
    let targetClientY = window.innerHeight * 0.22;
    let curClientX = targetClientX;
    let curClientY = targetClientY;
    let activeEl: HTMLElement | null = null;
    const EASE = 0.15;

    const tick = () => {
      const dx = targetClientX - curClientX;
      const dy = targetClientY - curClientY;
      const settled = Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35;

      curClientX = settled ? targetClientX : curClientX + dx * EASE;
      curClientY = settled ? targetClientY : curClientY + dy * EASE;

      const root = document.documentElement;
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const pctX = (curClientX / vw) * 100;
      const pctY = (curClientY / vh) * 100;

      root.style.setProperty('--rh-page-x', `${pctX.toFixed(2)}%`);
      root.style.setProperty('--rh-page-y', `${pctY.toFixed(2)}%`);
      root.style.setProperty('--rh-shift-x', `${(((pctX - 50) / 50) * 14).toFixed(2)}px`);
      root.style.setProperty('--rh-shift-y', `${(((pctY - 50) / 50) * 10).toFixed(2)}px`);

      const under = document.elementFromPoint(curClientX, curClientY) as HTMLElement | null;
      const nextEl = under?.closest<HTMLElement>('[data-rh-glow]') || null;

      if (activeEl && activeEl !== nextEl) {
        activeEl.removeAttribute('data-rh-active');
      }

      if (nextEl) {
        const rect = nextEl.getBoundingClientRect();
        const relX = curClientX - rect.left;
        const relY = curClientY - rect.top;
        nextEl.style.setProperty('--mouse-x', `${relX.toFixed(1)}px`);
        nextEl.style.setProperty('--mouse-y', `${relY.toFixed(1)}px`);
        if (nextEl.getAttribute('data-rh-active') !== 'true') {
          nextEl.setAttribute('data-rh-active', 'true');
        }
      }
      activeEl = nextEl;

      if (!settled) {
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
      targetClientX = e.clientX;
      targetClientY = e.clientY;
      scheduleTick();
    };

    const onPointerLeave = () => {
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
    <MouseGradientContext.Provider value={{ isInteractive }}>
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
