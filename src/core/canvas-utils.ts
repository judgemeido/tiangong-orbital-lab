import {
  drawBakedBackdrop,
  drawCinematicVignette,
} from './materials';
import { getModelSprite } from './model-sprites';
import { getCanvasDpr, isLowPerf, subscribePerf } from './perf-profile';

/** Crisp cross-platform font stacks (never fall back to bitmap SimSun on offline Windows PCs) */
export const FONT_MONO_CN =
  '"JetBrains Mono", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
export const FONT_UI_CN =
  '"Saira", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';

const textWidthCache = new Map<string, number>();
const MAX_TEXT_CACHE = 480;

/** Cached `ctx.measureText(text).width` keyed by font + text to eliminate hot-loop layout probes */
export function measureCachedText(
  ctx: CanvasRenderingContext2D,
  font: string,
  text: string
): number {
  const key = `${font}|${text}`;
  const cached = textWidthCache.get(key);
  if (cached !== undefined) return cached;
  const prevFont = ctx.font;
  if (prevFont !== font) ctx.font = font;
  const w = ctx.measureText(text).width;
  if (prevFont !== font) ctx.font = prevFont;
  if (textWidthCache.size >= MAX_TEXT_CACHE) {
    textWidthCache.clear();
  }
  textWidthCache.set(key, w);
  return w;
}

/** Shared HUD-safe viewport bounds tuned for 1366x768 (compact) and 1920x1080 (spacious) */
export interface SafeViewportBounds {
  compact: boolean;
  inset: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  leftHudRight: number;
  rightHudLeft: number;
}

export function computeSafeViewport(
  w: number,
  h: number,
  options?: { deckRows?: 1 | 2; extraTop?: number; extraBottom?: number }
): SafeViewportBounds {
  const compact = w <= 1480 || h <= 780;
  const inset = compact ? 14 : 24;
  const deckRows = options?.deckRows ?? 1;
  const top = (compact ? 162 : 196) + (options?.extraTop ?? 0);
  const botReserve =
    (compact ? (deckRows === 2 ? 114 : 96) : deckRows === 2 ? 132 : 114) +
    (options?.extraBottom ?? 0);
  const bottom = Math.max(top + 180, h - botReserve);
  const left = compact ? 18 : 28;
  const right = w - left;
  const leftHudRight = inset + (compact ? 316 : 380);
  const rightHudLeft = w - inset - (compact ? 326 : 380);
  return {
    compact,
    inset,
    top,
    bottom,
    left,
    right,
    width: Math.max(320, right - left),
    height: Math.max(180, bottom - top),
    leftHudRight,
    rightHudLeft,
  };
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

/** Shortest signed angle difference in radians (-PI..PI) */
export function angleDiff(target: number, current: number): number {
  let d = (target - current) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export interface HiDPICanvasHandle {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  getSize: () => { width: number; height: number };
  getDpr: () => number;
  getRect: () => DOMRect;
  destroy: () => void;
}

/**
 * Creates a crisp devicePixelRatio-aware Canvas 2D bound to a container's ResizeObserver.
 * Reuses the size object and caches DOMRect to avoid per-frame allocations and forced reflows.
 */
export function setupHiDPICanvas(
  container: HTMLElement,
  onResize?: (width: number, height: number) => void
): HiDPICanvasHandle {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.innerHTML = '';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d', { alpha: false })!;
  const sizeObj = {
    width: Math.max(320, container.clientWidth || window.innerWidth),
    height: Math.max(240, container.clientHeight || window.innerHeight),
  };
  let currentDpr = 1;
  let cachedRect: DOMRect = container.getBoundingClientRect();

  const resize = () => {
    cachedRect = container.getBoundingClientRect();
    sizeObj.width = Math.max(320, Math.floor(cachedRect.width));
    sizeObj.height = Math.max(240, Math.floor(cachedRect.height));
    currentDpr = getCanvasDpr(sizeObj.width, sizeObj.height);
    const pw = Math.floor(sizeObj.width * currentDpr);
    const ph = Math.floor(sizeObj.height * currentDpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    onResize?.(sizeObj.width, sizeObj.height);
  };

  const refreshRect = () => {
    cachedRect = container.getBoundingClientRect();
  };

  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  window.addEventListener('scroll', refreshRect, { passive: true });
  const unsubPerf = subscribePerf(() => resize());

  return {
    canvas,
    ctx,
    getSize: () => sizeObj,
    getDpr: () => currentDpr,
    getRect: () => cachedRect,
    destroy: () => {
      window.removeEventListener('scroll', refreshRect);
      unsubPerf();
      ro.disconnect();
      canvas.remove();
    },
  };
}

interface Star {
  x: number;
  y: number;
  r: number;
  alpha: number;
  twinklePhase: number;
  twinkleSpeed: number;
  tint: string;
  depth: number;
  flare: boolean;
}

/** Lightweight starfield fallback rendered as solid dark void + max 45 fast fillRect stars */
export class StarfieldRenderer {
  private stars: Star[] = [];

  constructor(count = 175, seed = 42) {
    const cap = Math.min(count, 45);
    let s = seed;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
    const tints = ['#ffffff', '#e0f2fe', '#bae6fd', '#fef3c7'];
    for (let i = 0; i < cap; i++) {
      this.stars.push({
        x: rand(),
        y: rand(),
        r: 0.7 + rand() * 1.1,
        alpha: 0.4 + rand() * 0.55,
        twinklePhase: 0,
        twinkleSpeed: 0,
        tint: tints[Math.floor(rand() * tints.length)],
        depth: 0.25 + rand() * 0.65,
        flare: false,
      });
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    _time: number,
    offsetX = 0,
    offsetY = 0,
    clearBg = true
  ): void {
    if (clearBg) {
      ctx.fillStyle = '#090B0E';
      ctx.fillRect(0, 0, w, h);
    }

    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      const px = (((st.x * w + offsetX * st.depth) % w) + w) % w;
      const py = (((st.y * h + offsetY * st.depth) % h) + h) % h;
      ctx.globalAlpha = st.alpha;
      ctx.fillStyle = st.tint;
      ctx.fillRect(px, py, st.r * 1.6, st.r * 1.6);
    }
    ctx.globalAlpha = 1;
  }
}

/**
 * Low-Earth-Orbit horizon renderer:
 * Uses pre-baked 1:1 offscreen backdrop cache (1 integer drawImage per frame).
 */
export function drawEarthHorizon(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  _time: number,
  options?: { yRatio?: number; radiusScale?: number; sunPhase?: number; nightMode?: boolean; darken?: number }
): void {
  const nightMode = options?.nightMode ?? false;
  const backdropId = nightMode ? 'earth-night' : 'leo-earth';
  const painted = drawBakedBackdrop(
    ctx,
    backdropId,
    w,
    h,
    options?.darken ?? (nightMode ? 0.14 : 0.16),
    0.32
  );
  if (painted) return;

  const time = _time;
  const yRatio = options?.yRatio ?? 1.72;
  const radius = Math.max(w, h) * (options?.radiusScale ?? 1.15);
  const cx = w * 0.5;
  const cy = h * yRatio;
  const sunPhase = options?.sunPhase ?? 0.25;

  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.96, cx, cy, radius * 1.14);
  halo.addColorStop(0, 'rgba(56, 189, 248, 0.65)');
  halo.addColorStop(0.32, 'rgba(14, 165, 233, 0.25)');
  halo.addColorStop(1, 'rgba(3, 7, 18, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.14, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();

  const ocean = ctx.createLinearGradient(cx - radius * 0.6, cy - radius, cx + radius * 0.6, cy - radius * 0.35);
  ocean.addColorStop(0, '#072448');
  ocean.addColorStop(0.45, '#0b5394');
  ocean.addColorStop(0.75, '#093464');
  ocean.addColorStop(1, '#031224');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, cy - radius - 20, w, radius + 40);

  ctx.strokeStyle = 'rgba(224, 242, 254, 0.26)';
  for (let i = 0; i < 7; i++) {
    const aStart = Math.PI * 1.12 + ((time * 0.008 + i * 0.18) % 0.85) - 0.15;
    ctx.lineWidth = 5 + (i % 3) * 5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - 14 - i * 16, aStart, aStart + 0.2 + (i % 2) * 0.1);
    ctx.stroke();
  }

  const termX = cx + Math.cos(sunPhase) * radius * 0.55;
  const night = ctx.createLinearGradient(termX - 240, cy - radius, termX + 260, cy - radius + 120);
  night.addColorStop(0, 'rgba(2, 6, 15, 0)');
  night.addColorStop(0.55, 'rgba(2, 6, 15, 0.5)');
  night.addColorStop(1, 'rgba(2, 6, 15, 0.88)');
  ctx.fillStyle = night;
  ctx.fillRect(0, cy - radius - 20, w, radius + 40);

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 1.5, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();
  ctx.restore();

  drawCinematicVignette(ctx, w, h, 0.35);
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind?: 'dot' | 'ring' | 'glow';
}

export class ParticleSystem {
  particles: Particle[] = [];

  spawn(p: Omit<Particle, 'maxLife'> & { maxLife?: number }): void {
    const cap = isLowPerf() ? 36 : 64;
    if (this.particles.length >= cap) this.particles.shift();
    this.particles.push({ ...p, maxLife: p.maxLife ?? p.life });
  }

  burst(
    x: number,
    y: number,
    count: number,
    color: string,
    speed = 70,
    size = 3,
    life = 0.6
  ): void {
    const n = isLowPerf() ? Math.min(count, 6) : Math.min(count, 10);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.85);
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: life * (0.6 + Math.random() * 0.6),
        size: size * (0.6 + Math.random() * 0.7),
        color,
        kind: 'dot',
      });
    }
  }

  update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0) return;
    ctx.save();
    for (const p of this.particles) {
      const t = clamp(p.life / p.maxLife, 0, 1);
      if (p.kind === 'ring') {
        ctx.globalAlpha = t * 0.85;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (2.0 - t * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const s = Math.max(1.5, p.size * t * 1.9);
        ctx.globalAlpha = t * 0.9;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - s * 0.5, p.y - s * 0.5, s, s);
      }
    }
    ctx.restore();
  }

  clear(): void {
    this.particles.length = 0;
  }
}

/** Draws a crisp physics vector arrow without shadowBlur overhead */
export function drawVectorArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  label?: string,
  lineWidth = 2,
  labelFont = `700 14px ${FONT_MONO_CN}`
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 3) return;
  const ang = Math.atan2(dy, dx);
  const head = Math.min(10, len * 0.35);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - Math.cos(ang - 0.42) * head, y2 - Math.sin(ang - 0.42) * head);
  ctx.lineTo(x2 - Math.cos(ang + 0.42) * head, y2 - Math.sin(ang + 0.42) * head);
  ctx.closePath();
  ctx.fill();

  if (label) {
    ctx.font = labelFont;
    const tw = measureCachedText(ctx, labelFont, label);
    const boxW = tw + 10;
    const boxH = 19;
    const bx = x2 + 6;
    const by = y2 - boxH + 4;
    ctx.fillStyle = 'rgba(9, 11, 14, 0.84)';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx, y2 + 4);
    ctx.lineTo(bx + boxW, y2 + 4);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, bx + 5, y2 + 2);
  }
  ctx.restore();
}

export const FUI_SAFE_MARGIN = 24;
export const FUI_DASH_NONE: number[] = [];
export const FUI_DASH_FINE: number[] = [4, 6];
export const FUI_DASH_SHORT: number[] = [4, 4];
export const FUI_DASH_ISO_OUTER: number[] = [6, 4];
export const FUI_DASH_ISO_INNER: number[] = [3, 3];
export const FUI_DASH_MED: number[] = [7, 5];
export const FUI_DASH_LONG: number[] = [7, 6];
export const FUI_DASH_TETHER_A: number[] = [4.5, 3.5];
export const FUI_DASH_TETHER_B: number[] = [2.5, 5.5];
export const FUI_DASH_PULSE: number[] = [8, 16];
export const FUI_DASH_ALERT: number[] = [5, 5];

/** Draws a sharp-edged matte FUI text label with dark backing plate (zero rounded bubble, zero GC). */
export function drawFuiTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color = '#FFFFFF',
  align: CanvasTextAlign = 'left',
  font = `700 13.5px ${FONT_MONO_CN}`,
  bgAlpha = 0.84,
  underlineColor?: string
): void {
  const prevFont = ctx.font;
  const prevAlign = ctx.textAlign;
  const prevBase = ctx.textBaseline;
  ctx.font = font;
  const tw = measureCachedText(ctx, font, text);
  const padX = 6;
  const boxW = tw + padX * 2;
  const boxH = 20;
  let bx = x;
  if (align === 'center') bx = x - boxW * 0.5;
  else if (align === 'right') bx = x - boxW;
  const by = y - boxH * 0.5;

  if (bgAlpha > 0) {
    ctx.fillStyle = bgAlpha >= 0.84 ? 'rgba(9, 11, 14, 0.86)' : `rgba(9, 11, 14, ${bgAlpha})`;
    ctx.fillRect(bx, by, boxW, boxH);
  }
  if (underlineColor) {
    ctx.strokeStyle = underlineColor;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx, by + boxH);
    ctx.lineTo(bx + boxW, by + boxH);
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX, y + 0.5);

  ctx.font = prevFont;
  ctx.textAlign = prevAlign;
  ctx.textBaseline = prevBase;
}

/** Draws crisp 1px FUI corner locking brackets around a centered entity. */
export function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  hw: number,
  hh: number,
  len: number,
  color: string,
  lineWidth = 1
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(-hw, -hh + len);
  ctx.lineTo(-hw, -hh);
  ctx.lineTo(-hw + len, -hh);
  ctx.moveTo(hw - len, -hh);
  ctx.lineTo(hw, -hh);
  ctx.lineTo(hw, -hh + len);
  ctx.moveTo(hw, hh - len);
  ctx.lineTo(hw, hh);
  ctx.lineTo(hw - len, hh);
  ctx.moveTo(-hw + len, hh);
  ctx.lineTo(-hw, hh);
  ctx.lineTo(-hw, hh - len);
  ctx.stroke();
}

/** Draws a subtle radar perimeter ring with radial degree ticks around origin. */
export function drawRadarTickRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  ringColor: string,
  tickColor: string,
  ticks = 16
): void {
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = tickColor;
  ctx.beginPath();
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const inner = i % 4 === 0 ? radius - 4 : radius - 2;
    ctx.moveTo(cos * inner, sin * inner);
    ctx.lineTo(cos * radius, sin * radius);
  }
  ctx.stroke();
}

/**
 * Draws an FUI 45-degree elbow leader callout with crisp matte contrast backing strip
 * and auto-fitted horizontal baseline. Preserves canvas textAlign & textBaseline!
 */
export function drawFuiLeader(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  barLen: number,
  lineColor: string,
  title: string,
  titleColor = '#FFFFFF',
  font = `700 13.5px ${FONT_MONO_CN}`,
  subTitle?: string,
  subColor = 'rgba(255, 255, 255, 0.80)',
  subFont = `600 12.5px ${FONT_MONO_CN}`
): void {
  const prevAlign = ctx.textAlign;
  const prevBase = ctx.textBaseline;
  const prevFont = ctx.font;

  const ex = ax + dx;
  const ey = ay + dy;
  const flipLeft = dx < 0;

  const titleW = measureCachedText(ctx, font, title);
  const subW = subTitle ? measureCachedText(ctx, subFont, subTitle) : 0;
  const effBarLen = Math.max(barLen, Math.ceil(Math.max(titleW, subW)) + 10);
  const endX = ex + (flipLeft ? -effBarLen : effBarLen);

  // Subtle sharp-cornered matte FUI scrim so text never washes out over bright beams/hatches
  const scrimX = flipLeft ? endX : ex;
  ctx.fillStyle = 'rgba(9, 11, 14, 0.80)';
  ctx.fillRect(scrimX, ey - 19, effBarLen, 18);
  if (subTitle) {
    ctx.fillRect(scrimX, ey + 1, effBarLen, 17);
  }

  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(ex, ey);
  ctx.lineTo(endX, ey);
  ctx.stroke();

  ctx.fillStyle = lineColor;
  ctx.fillRect(ax - 1.5, ay - 1.5, 3, 3);

  const tx = ex + (flipLeft ? -4 : 4);
  ctx.fillStyle = titleColor;
  ctx.font = font;
  ctx.textAlign = flipLeft ? 'right' : 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(title, tx, ey - 2);

  if (subTitle) {
    ctx.fillStyle = subColor;
    ctx.font = subFont;
    ctx.textBaseline = 'top';
    ctx.fillText(subTitle, tx, ey + 3);
  }

  ctx.font = prevFont;
  ctx.textAlign = prevAlign;
  ctx.textBaseline = prevBase;
}

/** Draws a zero-shadowBlur 3-layer additive signal beam with animated dash pulses. */
export function drawFuiBeam3Layer(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  haloColor: string,
  coreColor: string,
  pulseColor: string,
  pulseSpeed: number,
  elapsed: number,
  haloWidth = 5.5,
  coreWidth = 1.2,
  pulseWidth = 2.2
): void {
  ctx.globalCompositeOperation = 'lighter';

  ctx.strokeStyle = haloColor;
  ctx.lineWidth = haloWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.strokeStyle = coreColor;
  ctx.lineWidth = coreWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  if (pulseSpeed > 0) {
    ctx.strokeStyle = pulseColor;
    ctx.lineWidth = pulseWidth;
    ctx.lineCap = 'round';
    ctx.setLineDash(FUI_DASH_PULSE);
    ctx.lineDashOffset = -elapsed * pulseSpeed;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash(FUI_DASH_NONE);
    ctx.lineDashOffset = 0;
    ctx.lineCap = 'butt';
  }

  ctx.globalCompositeOperation = 'source-over';
}

/**
 * Triple-Junction GaAs Photovoltaic Solar Wing Array:
 * Pure sprite blit + lightweight incidence dark overlay + 1px border (zero shadowBlur/gradients).
 */
export function drawSolarPanelRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  litRatio = 1
): void {
  const lit = clamp(litRatio, 0.14, 1.15);
  const wingImg = getModelSprite('solar-wing');

  if (wingImg) {
    if (h > w) {
      ctx.save();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.rotate(Math.PI * 0.5);
      ctx.drawImage(wingImg, -h * 0.5, -w * 0.5, h, w);
      ctx.restore();
    } else {
      ctx.drawImage(wingImg, x, y, w, h);
    }

    if (lit < 0.92) {
      ctx.fillStyle = `rgba(4, 10, 24, ${clamp((1 - lit) * 0.72, 0, 0.72).toFixed(2)})`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeStyle = `rgba(226, 238, 255, ${(0.36 + lit * 0.34).toFixed(2)})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    return;
  }

  ctx.save();
  ctx.fillStyle = lit > 0.6 ? '#1e3a5f' : '#0f1f38';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = `rgba(226, 236, 248, ${(0.55 + lit * 0.3).toFixed(2)})`;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}
