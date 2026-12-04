/**
 * Hardware-aware Graphics & Performance Profile Controller
 * - Defaults to 'low' (极速清晰模式: zero heavy CSS blur/shadows, adaptive native DPR up to 1.5x within a 2.2M px budget)
 * - Allows user toggle between 'low' (极速) and 'high' (高清, up to 2.0x DPR within 3.8M px budget)
 * - Synchronizes `html.perf-low` class and notifies canvas resize listeners immediately
 */

export type PerfPreference = 'auto' | 'high' | 'low';
export type EffectiveQuality = 'high' | 'low';

let preference: PerfPreference = 'auto';
let effective: EffectiveQuality = 'low';

const listeners = new Set<(quality: EffectiveQuality, pref: PerfPreference) => void>();

function recompute(): void {
  // 'auto' defaults straight to 'low' (极速清晰模式) so dual-core 2.0GHz PCs stay locked at 60 FPS
  // while preserving native crispness on 1366x768 & 1920x1080 (including 125%/150% Windows scaling).
  const next: EffectiveQuality = preference === 'high' ? 'high' : 'low';
  const changed = next !== effective;
  effective = next;

  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('perf-low', effective === 'low');
  }

  if (changed) {
    listeners.forEach((fn) => fn(effective, preference));
  }
}

export function initPerfProfile(pref: PerfPreference = 'auto'): void {
  preference = pref;
  recompute();
}

export function setPerfPreference(pref: PerfPreference): void {
  preference = pref;
  const prev = effective;
  recompute();
  if (effective === prev) {
    listeners.forEach((fn) => fn(effective, preference));
  }
}

export function getPerfPreference(): PerfPreference {
  return preference;
}

export function getEffectiveQuality(): EffectiveQuality {
  return effective;
}

export function isLowPerf(): boolean {
  return effective === 'low';
}

export function getMaxDpr(): number {
  return effective === 'low' ? 1.5 : 2.0;
}

/**
 * Adaptive crisp DPR calculator:
 * Preserves native physical resolution (e.g. 1366x768 @ 1x, 1920x1080 @ 1x/1.25x/1.5x)
 * while preventing 4K/Retina displays from exceeding the fill-rate budget of a dual-core 2.0GHz PC.
 */
export function getCanvasDpr(cssWidth: number, cssHeight: number): number {
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const maxDpr = getMaxDpr();
  const maxPixels = effective === 'low' ? 2_200_000 : 3_800_000;
  const area = Math.max(1, cssWidth * cssHeight);
  const budgetDpr = Math.sqrt(maxPixels / area);
  const raw = Math.min(nativeDpr, maxDpr, budgetDpr);
  // Quantize to 0.25 steps (>= 1.0) so stroke widths and text hinting stay crisp
  return Math.max(1, Math.min(maxDpr, Math.floor(raw * 4 + 0.001) / 4));
}

export function reportFrameDelta(_dtMs: number): void {
  // Default profile is already ultra-low GPU compute; kept as no-op API compatibility hook
}

export function subscribePerf(
  listener: (quality: EffectiveQuality, pref: PerfPreference) => void
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

initPerfProfile('auto');
