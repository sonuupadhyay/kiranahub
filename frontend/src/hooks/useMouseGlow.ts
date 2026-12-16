import { useRef } from 'react';
import { useMouseGradient } from '../components/gradient/MouseGradientSystem';

/**
 * Compatibility re-export: pointer tracking is now handled once at root by MouseGradientProvider
 * with smooth lerp easing, zero per-move React re-renders, and idle RAF shutdown.
 */
export function useGlobalMouseGlow() {
  // Handled centrally by <MouseGradientProvider> in App.tsx so no duplicate listeners are registered.
}

export function useMouseGlowProps(kind: 'card' | 'hero' | 'sidebar' | 'panel' = 'card') {
  const ref = useRef<HTMLDivElement>(null);
  return { ref, 'data-rh-glow': kind };
}

export { useMouseGradient };
