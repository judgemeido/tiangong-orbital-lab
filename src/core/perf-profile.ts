/**
 * Hardware-aware Graphics & Visual Effects Profile Controller
 * - NEVER downscales font/Canvas DPR (always renders at native HiDPI up to 2x for razor-sharp text)
 * - 'low' (极速模式, default): trims particles, glows, screen shake, multi-pass strokes,
 *   hub idle animation, and CSS shadows/gradients/transitions for maximum smoothness
 * - 'high' (全效模式): full visual effects, particles, glows, and ambient animations
 */

export type PerfPreference = 'auto' | 'high' | 'low';
export type EffectiveQuality = 'high' | 'low';

let preference: PerfPreference = 'low';
let effective: EffectiveQuality = 'low';
let visualEpoch = 1;

export function bumpVisualEpoch(): void {
  visualEpoch++;
}

export function getVisualEpoch(): number {
  return visualEpoch;
}

const listeners = new Set<(quality: EffectiveQuality, pref: PerfPreference) => void>();

function recompute(): void {
  const next: EffectiveQuality = preference === 'high' ? 'high' : 'low';
  const changed = next !== effective;
  effective = next;

  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('perf-low', effective === 'low');
  }

  bumpVisualEpoch();
  if (changed) {
    listeners.forEach((fn) => fn(effective, preference));
  }
}

export function initPerfProfile(pref: PerfPreference = 'low'): void {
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

/** Always preserve native HiDPI (up to 2x) so Canvas & HUD fonts stay razor-sharp */
export function getMaxDpr(): number {
  return 2;
}

/** Always match native display DPR (capped at 2x) — never blur text to save GPU */
export function getCanvasRenderScale(_cssWidth: number, _cssHeight: number): number {
  const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return Math.max(1, Math.min(deviceDpr, getMaxDpr()));
}

export function reportFrameDelta(_dtMs: number): void {
  // Kept as compatibility hook
}

export function subscribePerf(
  listener: (quality: EffectiveQuality, pref: PerfPreference) => void
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

initPerfProfile('low');
