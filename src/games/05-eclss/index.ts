import {
  clamp,
  dist,
  lerp,
  ParticleSystem,
  setupHiDPICanvas,
  StarfieldRenderer,
} from '../../core/canvas-utils';
import type {
  GameHostAPI,
  GameInstance,
  GameMeta,
  GameModule,
  GameResult,
  MetricStatus,
} from '../../core/game-interface';
import { isLowPerf } from '../../core/perf-profile';

/**
 * 05 — 北斗高精度定位 (BEIDOU GNSS PRECISION)
 * Real-world satellite navigation game teaching trilateration, GDOP satellite geometry,
 * nanosecond atomic clock bias calibration, urban canyon multipath interference,
 * and dual-frequency (B1C + B2a) ionospheric correction.
 * Built with taste-skill visual discipline:
 * - Deep neutral obsidian cartographic backdrop (#070c12), crisp 1px contour & coordinate hairlines
 * - Zero violet/lavender; emerald (#22c55e) lock geometry, sky (#38bdf8) orbit signals, amber (#f59e0b) error cues
 * - Zero HUD overlap, crisp >=13px typography, tactile mouse + keyboard + wheel tuning
 */

interface GnssSat {
  id: string;
  label: string;
  orbitAngle: number; // radians around map center
  orbitSpeed: number;
  orbitRxFactor: number;
  orbitRyFactor: number;
  elevationDeg: number; // 18..82 deg
  selected: boolean;
  x: number;
  y: number;
  multipath: boolean;
  ionoAffected: boolean;
  multipathBiasPx: number;
  ionoBiasPx: number;
  reflectPt: { x: number; y: number } | null;
}

interface BuildingFootprint {
  nx: number; // 0..1 inside map rect
  ny: number;
  nw: number;
  nh: number;
  heightFloors: number;
  label?: string;
}

interface IonoFront {
  nx: number;
  ny: number;
  rxNorm: number;
  ryNorm: number;
  vx: number;
}

interface TargetMission {
  title: string;
  kind: 'hiker' | 'ship' | 'car' | 'drone';
  nx: number; // 0.22..0.78 inside map rect
  ny: number; // 0.24..0.76 inside map rect
  vx: number;
  vy: number;
  initialClockBiasNs: number; // e.g., -180 .. +180 ns
  maxPatience: number;
  patience: number;
}

interface FloatingNote {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface LevelConfig {
  targetFixes: number;
  timeLimit: number;
  satCount: number;
  satSpeedScale: number;
  hasBuildings: boolean;
  hasIono: boolean;
  movingTargets: boolean;
  lockToleranceMeters: number; // required residual error to lock
  gdopLimit: number;
  mapStyle: 'mountain' | 'cbd' | 'coastal-metro';
  missions: { title: string; kind: TargetMission['kind'] }[];
}

const LEVEL_CONFIGS: LevelConfig[] = [
  {
    targetFixes: 4,
    timeLimit: 120,
    satCount: 5,
    satSpeedScale: 0.55,
    hasBuildings: false,
    hasIono: false,
    movingTargets: false,
    lockToleranceMeters: 2.8,
    gdopLimit: 3.6,
    mapStyle: 'mountain',
    missions: [
      { title: '山区登山求救信标', kind: 'hiker' },
      { title: '浓雾进港货轮定位', kind: 'ship' },
      { title: '林区科考队员定位', kind: 'hiker' },
      { title: '急救无人机返航点', kind: 'drone' },
    ],
  },
  {
    targetFixes: 5,
    timeLimit: 130,
    satCount: 6,
    satSpeedScale: 0.78,
    hasBuildings: true,
    hasIono: false,
    movingTargets: true,
    lockToleranceMeters: 2.2,
    gdopLimit: 3.1,
    mapStyle: 'cbd',
    missions: [
      { title: 'CBD 高架自动驾驶车', kind: 'car' },
      { title: '楼宇间急救无人机', kind: 'drone' },
      { title: '城区网约车精准上车点', kind: 'car' },
      { title: '城市应急消防指挥车', kind: 'car' },
      { title: '高楼区快递无人机', kind: 'drone' },
    ],
  },
  {
    targetFixes: 6,
    timeLimit: 140,
    satCount: 6,
    satSpeedScale: 1.0,
    hasBuildings: true,
    hasIono: true,
    movingTargets: true,
    lockToleranceMeters: 1.6,
    gdopLimit: 2.8,
    mapStyle: 'coastal-metro',
    missions: [
      { title: '跨海大桥无人巡检车', kind: 'car' },
      { title: '台风前港口引航船', kind: 'ship' },
      { title: '低空医疗物资无人机', kind: 'drone' },
      { title: '海湾搜救快艇坐标', kind: 'ship' },
      { title: '海岸高速公路应急车', kind: 'car' },
      { title: '沿海气象浮标校位', kind: 'ship' },
    ],
  },
];

const CBD_BUILDINGS: BuildingFootprint[] = [
  { nx: 0.25, ny: 0.26, nw: 0.085, nh: 0.11, heightFloors: 52, label: 'T1' },
  { nx: 0.64, ny: 0.24, nw: 0.095, nh: 0.1, heightFloors: 68, label: 'T2' },
  { nx: 0.29, ny: 0.64, nw: 0.09, nh: 0.105, heightFloors: 48, label: 'T3' },
  { nx: 0.66, ny: 0.61, nw: 0.085, nh: 0.11, heightFloors: 58, label: 'T4' },
];

const META: GameMeta = {
  id: 'eclss',
  number: '05',
  shortTitle: '北斗定位',
  title: '北斗高精度定位',
  enTitle: 'BEIDOU GNSS PRECISION',
  moduleName: '核心舱时空定位终端',
  genre: '卫星几何交会定位',
  tagline: '选星构建三球交会、校准纳秒原子钟差、剔除高楼多径误差锁定精确坐标',
  accent: '#22c55e',
  hubAnchor: { x: 0.5, y: 0.78 },
  briefingSteps: [
    {
      title: '选 3 颗卫星构筑三球交会',
      desc: '点击地图外圈的北斗卫星发射测距信号；尽量挑选呈三角张开的 3 颗卫星（降低几何精度因子 GDOP），避免挤在同一侧。',
    },
    {
      title: '校准纳秒钟差 · 收拢定位三角',
      desc: '时钟偏差 1 微秒（1000 ns）定位就会偏 300 米！用滚轮、拖动底部钟差标尺或按 A/D 微调纳秒钟偏，亲眼看着三条测距弧收拢成唯一绿点。',
    },
    {
      title: '避开高楼多径 + 双频消电离层',
      desc: '高楼会反射低仰角卫星信号（琥珀折线），取消该星改选晴空高仰角星；L3 遇电离层扰动按 Q 开启双频校正（B1C+B2a），误差达标后按 Space 锁定坐标！',
    },
  ],
  controlsHint:
    '点击卫星选星/取消 · 滚轮 / A·D / 拖动标尺校准纳秒钟差 ｜ Space 锁定坐标 · Q 双频消电离层 · E 清空选星',
  levels: [
    {
      index: 0,
      name: '三球交会初体验',
      subtitle: '卫星构型选择与纳秒钟差收拢',
      objective: '选 3 颗呈三角分布的北斗卫星，微调钟差使测距弧精确交会（误差 < 2.8m），按 Space 锁定 4 个目标',
    },
    {
      index: 1,
      name: '城市峡谷抗多径',
      subtitle: '剔除高楼反射卫星并追踪移动目标',
      objective: '避开撞上高楼产生琥珀反射线的低仰角星，改选晴空高仰角星校准锁定 5 个城市目标（误差 < 2.2m）',
    },
    {
      index: 2,
      name: '双频厘米级精测',
      subtitle: 'B1C+B2a 双频消电离层与动态精测',
      objective: '结合双频消电离层 (Q)、无遮挡选星与高精度钟差同步，完成 6 次精密定位（误差 < 1.6m）',
    },
  ],
  codexIds: ['gnss-trilateration', 'gnss-atomic-clock', 'gnss-multipath'],
};

interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  vernierX: number;
  vernierY: number;
  vernierW: number;
  vernierH: number;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function segIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): { hit: boolean; x: number; y: number } {
  // Sample along segment for crisp building occlusion point
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) {
      return { hit: true, x: px, y: py };
    }
  }
  return { hit: false, x: 0, y: 0 };
}

function segIntersectsEllipse(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): boolean {
  const sx1 = (x1 - cx) / rx;
  const sy1 = (y1 - cy) / ry;
  const sx2 = (x2 - cx) / rx;
  const sy2 = (y2 - cy) / ry;
  const dx = sx2 - sx1;
  const dy = sy2 - sy1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return sx1 * sx1 + sy1 * sy1 <= 1;
  const t = clamp((-(sx1 * dx + sy1 * dy)) / lenSq, 0, 1);
  const px = sx1 + t * dx;
  const py = sy1 + t * dy;
  return px * px + py * py <= 1;
}

export const eclssGame: GameModule = {
  meta: META,

  mount(canvasHost: HTMLElement, host: GameHostAPI): GameInstance {
    const hi = setupHiDPICanvas(canvasHost);
    const { canvas, ctx } = hi;
    const starfield = new StarfieldRenderer(60, 505);
    const particles = new ParticleSystem();

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    let levelIndex = host.getLevel();
    let paused = host.isPaused();
    let physicsOverlay = host.hud.isPhysicsOverlayEnabled();
    let finished = false;
    let destroyed = false;

    // Gameplay State
    let timeLeft = 120;
    let fixesDone = 0;
    let missedFixes = 0;
    let score = 0;
    let bestErrorMeters = 99;
    let combo = 0;
    let dualFreqEnabled = false; // Q: B1C + B2a ionospheric elimination
    let userClockOffsetNs = 0; // -240 .. +240 ns adjustable by player
    let computedErrorMeters = 99;
    let computedGdop = 9.9;
    let canLockNow = false;
    let estimatedFix = { x: 0, y: 0, valid: false };
    let lockFlashTimer = 0;

    let sats: GnssSat[] = [];
    let ionoFronts: IonoFront[] = [];
    let activeTarget: TargetMission | null = null;
    let missionCursor = 0;
    let notes: FloatingNote[] = [];

    // Interaction State
    let hoveredSatId: string | null = null;
    let draggingVernier = false;
    const keysHeld = new Set<string>();

    // Tactile Deck Buttons
    let btnClockMinus: HTMLButtonElement | null = null;
    let btnClockPlus: HTMLButtonElement | null = null;
    let btnDualFreq: HTMLButtonElement | null = null;
    let btnLock: HTMLButtonElement | null = null;
    let btnClear: HTMLButtonElement | null = null;

    const toastCooldowns = new Map<string, number>();

    function pushThrottledToast(
      key: string,
      text: string,
      tone: MetricStatus = 'info',
      tag = '北斗时空遥测',
      cooldown = 9
    ): void {
      const last = toastCooldowns.get(key) ?? -999;
      if (elapsed - last < cooldown) return;
      toastCooldowns.set(key, elapsed);
      host.hud.pushToast(text, tone, tag);
    }

    function getCfg(): LevelConfig {
      return LEVEL_CONFIGS[clamp(levelIndex, 0, LEVEL_CONFIGS.length - 1)];
    }

    function getMapRect(w: number, h: number): MapRect {
      const compact = h <= 760 || w <= 1440;
      const topSafe = compact ? 150 : 176;
      const botSafe = compact ? 94 : 108;
      const sidePad = clamp(w * 0.032, 22, 50);
      const pw = Math.max(580, w - sidePad * 2);
      const ph = Math.max(330, h - topSafe - botSafe);
      const vernierW = clamp(pw * 0.48, 340, 520);
      const vernierH = 44;
      return {
        x: sidePad,
        y: topSafe,
        w: pw,
        h: ph,
        cx: sidePad + pw * 0.5,
        cy: topSafe + (ph - 52) * 0.5,
        vernierX: sidePad + (pw - vernierW) * 0.5,
        vernierY: topSafe + ph - vernierH - 6,
        vernierW,
        vernierH,
      };
    }

    function addNote(x: number, y: number, text: string, color: string): void {
      notes.push({ x, y, vy: -24, text, color, life: 1.4, maxLife: 1.4 });
    }

    function spawnNextTarget(): void {
      const cfg = getCfg();
      const spec = cfg.missions[missionCursor % cfg.missions.length];
      missionCursor++;

      // Pick clean coordinates away from CBD building footprints so target sits on roads/channels
      let nx = 0.34 + Math.random() * 0.32;
      let ny = 0.32 + Math.random() * 0.34;
      if (cfg.hasBuildings) {
        const spots = [
          { nx: 0.48, ny: 0.46 },
          { nx: 0.48, ny: 0.28 },
          { nx: 0.48, ny: 0.66 },
          { nx: 0.39, ny: 0.48 },
          { nx: 0.58, ny: 0.48 },
          { nx: 0.42, ny: 0.36 },
        ];
        const s = spots[(missionCursor - 1) % spots.length];
        nx = s.nx + (Math.random() - 0.5) * 0.04;
        ny = s.ny + (Math.random() - 0.5) * 0.04;
      }

      // Non-zero real nanosecond clock bias (-165..-55 or +55..+165 ns) so calibration is genuinely meaningful!
      const sign = Math.random() < 0.5 ? -1 : 1;
      const biasNs = sign * Math.round(55 + Math.random() * 105);

      activeTarget = {
        title: spec.title,
        kind: spec.kind,
        nx,
        ny,
        vx: cfg.movingTargets ? (Math.random() < 0.5 ? 1 : -1) * 0.011 : 0,
        vy: cfg.movingTargets ? (Math.random() - 0.5) * 0.008 : 0,
        initialClockBiasNs: biasNs,
        maxPatience: levelIndex === 0 ? 48 : levelIndex === 1 ? 42 : 36,
        patience: levelIndex === 0 ? 48 : levelIndex === 1 ? 42 : 36,
      };
      userClockOffsetNs = 0;
    }

    function getTargetCanvasPos(mr: MapRect): { x: number; y: number } {
      if (!activeTarget) return { x: mr.cx, y: mr.cy };
      return {
        x: mr.x + activeTarget.nx * mr.w,
        y: mr.y + activeTarget.ny * (mr.h - 46),
      };
    }

    function computeFixAndMetrics(mr: MapRect): void {
      const cfg = getCfg();
      const targetPos = getTargetCanvasPos(mr);
      const mapInnerH = mr.h - 46;

      // 1. Evaluate each satellite's signal quality (building multipath + ionosphere front)
      for (const sat of sats) {
        sat.multipath = false;
        sat.multipathBiasPx = 0;
        sat.reflectPt = null;
        sat.ionoAffected = false;
        sat.ionoBiasPx = 0;

        if (cfg.hasBuildings && sat.elevationDeg < 54) {
          for (const b of CBD_BUILDINGS) {
            const bx = mr.x + b.nx * mr.w;
            const by = mr.y + b.ny * mapInnerH;
            const bw = b.nw * mr.w;
            const bh = b.nh * mapInnerH;
            const hit = segIntersectsRect(sat.x, sat.y, targetPos.x, targetPos.y, bx, by, bw, bh);
            if (hit.hit) {
              sat.multipath = true;
              sat.multipathBiasPx = 30;
              sat.reflectPt = { x: hit.x, y: hit.y };
              break;
            }
          }
        }

        if (cfg.hasIono) {
          for (const fr of ionoFronts) {
            const fx = mr.x + fr.nx * mr.w;
            const fy = mr.y + fr.ny * mapInnerH;
            const frx = fr.rxNorm * mr.w;
            const fry = fr.ryNorm * mapInnerH;
            if (segIntersectsEllipse(sat.x, sat.y, targetPos.x, targetPos.y, fx, fy, frx, fry)) {
              sat.ionoAffected = true;
              sat.ionoBiasPx = dualFreqEnabled ? 0 : 22;
              break;
            }
          }
        }
      }

      const selected = sats.filter((s) => s.selected);
      if (selected.length < 3 || !activeTarget) {
        computedGdop = 9.9;
        computedErrorMeters = 99;
        canLockNow = false;
        estimatedFix.valid = false;
        return;
      }

      // 2. Compute true geometric DOP (angular spread around target)
      const angles = selected
        .map((s) => Math.atan2(s.y - targetPos.y, s.x - targetPos.x))
        .sort((a, b) => a - b);
      let maxGap = 0;
      for (let i = 0; i < angles.length; i++) {
        const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + Math.PI * 2;
        maxGap = Math.max(maxGap, next - angles[i]);
      }
      // Ideal 3-sat spread has maxGap = 2.09 rad (120°); bunched sats have maxGap > 4.2 rad!
      const spreadPenalty = clamp((maxGap - 2.09) / 2.2, 0, 1.8);
      computedGdop = Number((1.35 + spreadPenalty * 2.6 + (selected.length === 4 ? -0.15 : 0)).toFixed(2));

      // 3. Residual clock bias (ns) -> meters (0.3 m/ns speed of light, scaled gently for fun precision)
      const residualClockNs = activeTarget.initialClockBiasNs + userClockOffsetNs;
      const clockErrM = Math.abs(residualClockNs) * 0.14;

      // Multipath & ionosphere residual penalties
      let mpErrM = 0;
      let ionoErrM = 0;
      let biasVecX = 0;
      let biasVecY = 0;
      for (const s of selected) {
        const dx = targetPos.x - s.x;
        const dy = targetPos.y - s.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        if (s.multipath) {
          mpErrM += 11.5;
          biasVecX += (dx / d) * 26;
          biasVecY += (dy / d) * 26;
        }
        if (s.ionoAffected && !dualFreqEnabled) {
          ionoErrM += 8.2;
          biasVecX += (dx / d) * 18;
          biasVecY += (dy / d) * 18;
        }
      }

      // Estimated fix position shifts smoothly toward true target as errors vanish!
      const clockShift = clamp(residualClockNs * 0.12, -26, 26);
      const meanAngle = angles[0] + maxGap * 0.5;
      estimatedFix.x = targetPos.x + biasVecX * 0.45 + Math.cos(meanAngle) * clockShift * 0.45;
      estimatedFix.y = targetPos.y + biasVecY * 0.45 + Math.sin(meanAngle) * clockShift * 0.45;
      estimatedFix.valid = true;

      computedErrorMeters = Number(
        Math.max(0.18, (clockErrM + mpErrM + ionoErrM) * (0.72 + computedGdop * 0.16)).toFixed(2)
      );

      canLockNow =
        selected.length >= 3 &&
        computedGdop <= cfg.gdopLimit &&
        computedErrorMeters <= cfg.lockToleranceMeters &&
        mpErrM === 0 &&
        ionoErrM === 0;
    }

    function attemptLockFix(): void {
      if (finished || paused || !activeTarget) return;
      const cfg = getCfg();
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);
      const tPos = getTargetCanvasPos(mr);
      const selected = sats.filter((s) => s.selected);

      if (selected.length < 3) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, '至少需要选中 3 颗北斗卫星才能交会定位！', '#fbbf24');
        return;
      }
      if (selected.some((s) => s.multipath)) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, '存在高楼多径反射星（琥珀折线），请换选晴空星！', '#f59e0b');
        pushThrottledToast(
          'mp-warn',
          '高楼反射的卫星信号会拉偏测距圆弧！点击取消带琥珀折线的低仰角星，改选高仰角无遮挡卫星。',
          'caution',
          '城市多径原理',
          10
        );
        return;
      }
      if (selected.some((s) => s.ionoAffected) && !dualFreqEnabled) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, '受电离层延迟影响，按 Q 开启双频校正 (B1C+B2a)！', '#f59e0b');
        return;
      }
      if (computedGdop > cfg.gdopLimit) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, `卫星太集中 (GDOP ${computedGdop})，请拉开三颗星夹角！`, '#fbbf24');
        return;
      }
      if (computedErrorMeters > cfg.lockToleranceMeters) {
        host.audio.playWarning();
        const hint =
          activeTarget.initialClockBiasNs + userClockOffsetNs > 0
            ? '测距圆偏大，按 A 或向左调钟差收拢圆弧！'
            : '测距圆偏小，按 D 或向右调钟差收拢圆弧！';
        addNote(tPos.x, tPos.y - 26, hint, '#fbbf24');
        return;
      }

      // SUCCESSFUL PRECISION GNSS FIX!
      fixesDone++;
      combo++;
      bestErrorMeters = Math.min(bestErrorMeters, computedErrorMeters);
      const precisionBonus = computedErrorMeters <= 0.8 ? 140 : 80;
      const gain = 200 + precisionBonus + Math.round(activeTarget.patience * 3) + (combo - 1) * 35;
      score += gain;
      lockFlashTimer = 0.8;

      host.audio.playLock();
      particles.burst(tPos.x, tPos.y, 20, '#22c55e', 110, 0.55);
      addNote(
        tPos.x,
        tPos.y - 30,
        computedErrorMeters <= 0.8
          ? `厘米级锁定 ${computedErrorMeters.toFixed(2)}m · +${gain}`
          : `精准锁定 ${computedErrorMeters.toFixed(2)}m · +${gain}`,
        '#4ade80'
      );

      if (fixesDone >= cfg.targetFixes) {
        finishLevel(true);
      } else {
        spawnNextTarget();
      }
    }

    function finishLevel(won: boolean, reason?: string): void {
      if (finished) return;
      finished = true;
      const cfg = getCfg();
      let stars: 0 | 1 | 2 | 3 = 0;
      if (won) {
        score += Math.round(timeLeft * 6);
        if (missedFixes === 0 && bestErrorMeters <= 1.2) {
          stars = 3;
        } else if (missedFixes <= 1) {
          stars = 2;
        } else {
          stars = 1;
        }
      }

      const cards = [
        {
          title: '三球交会与 GDOP：为什么至少需要 3–4 颗卫星？',
          gameAction:
            '你挑选了在天空均匀张开的 3 颗北斗卫星构建低 GDOP 三角构型，并调节钟差让三条测距圆弧严丝合缝交于目标点。',
          realStationFact:
            '每颗导航卫星播发精确时刻与轨道坐标，接收机通过信号飞行时间乘光速算出距离（画出一个球面）。3 颗卫星确定三维位置，第 4 颗卫星用来解算并消除手机石英钟的纳秒级偏差。',
          realData: '北斗三号星座 30 颗在轨组网 ｜ 亚太区可见星常年 ≥ 12 颗，GDOP < 2.0',
          codexId: 'gnss-trilateration',
        },
        {
          title: '一微秒差三百米：星载原子钟与相对论校正',
          gameAction:
            '你通过微调纳秒级钟差把原本张开的测距误差三角精准收拢到亚米级，成功为城市峡谷里的车辆和无人机上报精确坐标。',
          realStationFact:
            '电磁波每秒传播约 30 万公里，时间差 1 纳秒对应距离误差 0.3 米！北斗卫星搭载氢/铷原子钟并实时补偿狭义与广义相对论每天约 38 微秒的时钟漂移，确保手机导航精准到车道。',
          realData: '光速 c ≈ 0.3 m/ns ｜ 北斗星载原子钟天稳定度达 10⁻¹⁴ 量级',
          codexId: 'gnss-atomic-clock',
        },
        {
          title: '高楼多径反射与双频电离层消除（B1C + B2a）',
          gameAction:
            '你果断剔除了被高楼反射产生折线虚影的低仰角卫星，并开启 B1C+B2a 双频校正消除了电离层延迟，达成厘米级精准定位。',
          realStationFact:
            '在高楼林立的城区，低仰角卫星信号经玻璃幕墙反射后路径变长（多径误差），这就是手机导航偶尔漂到马路对面的原因；而双频接收机利用不同频率在电离层中延迟不同的特性，可将电离层误差几乎完全抵消！',
          realData: '北斗三号公开服务双频 B1C (1575.42 MHz) + B2a (1176.45 MHz) ｜ 消除 >95% 电离层误差',
          codexId: 'gnss-multipath',
        },
      ];

      const result: GameResult = {
        levelIndex,
        won,
        stars,
        score,
        summary: won
          ? `完成「${META.levels[levelIndex].name}」高精度时空定位！成功锁定 ${fixesDone}/${cfg.targetFixes} 个目标，最佳定位误差仅 ${bestErrorMeters.toFixed(2)} m。`
          : reason ?? `定位窗口超时：已完成 ${fixesDone}/${cfg.targetFixes} 个目标，选好三角分布卫星后快速收拢钟差即可秒锁！`,
        metrics: [
          {
            label: '完成精确定位',
            value: `${fixesDone} / ${cfg.targetFixes} 个`,
            status: won ? 'nominal' : 'caution',
          },
          {
            label: '最佳定位精度',
            value: bestErrorMeters < 50 ? `${bestErrorMeters.toFixed(2)} m` : '—',
            status: bestErrorMeters <= 1.2 ? 'nominal' : 'info',
          },
          {
            label: '当前卫星构型 GDOP',
            value: computedGdop < 9 ? computedGdop.toFixed(2) : '—',
            status: computedGdop <= cfg.gdopLimit ? 'nominal' : 'caution',
          },
          {
            label: '超时失联目标',
            value: `${missedFixes} 次`,
            status: missedFixes === 0 ? 'nominal' : 'caution',
          },
        ],
        scienceCard: cards[levelIndex] ?? cards[0],
      };
      host.completeLevel(result);
    }

    function buildTactileDeck(): void {
      host.hud.clearTactileDeck();
      const deck = host.hud.getTactileDeck();
      const cfg = getCfg();

      btnClockMinus = document.createElement('button');
      btnClockMinus.type = 'button';
      btnClockMinus.className = 'deck-ctrl-btn';
      btnClockMinus.textContent = '钟差收缩 A';
      btnClockMinus.title = '减小接收机时钟偏移，收紧测距圆弧 (长按 A 或向上滚轮)';
      btnClockMinus.addEventListener('pointerdown', () => keysHeld.add('a'));
      btnClockMinus.addEventListener('pointerup', () => keysHeld.delete('a'));
      btnClockMinus.addEventListener('pointerleave', () => keysHeld.delete('a'));

      btnClockPlus = document.createElement('button');
      btnClockPlus.type = 'button';
      btnClockPlus.className = 'deck-ctrl-btn';
      btnClockPlus.textContent = '钟差扩张 D';
      btnClockPlus.title = '增大接收机时钟偏移，外扩测距圆弧 (长按 D 或向下滚轮)';
      btnClockPlus.addEventListener('pointerdown', () => keysHeld.add('d'));
      btnClockPlus.addEventListener('pointerup', () => keysHeld.delete('d'));
      btnClockPlus.addEventListener('pointerleave', () => keysHeld.delete('d'));

      btnDualFreq = document.createElement('button');
      btnDualFreq.type = 'button';
      btnDualFreq.className = 'deck-ctrl-btn';
      btnDualFreq.textContent = '双频消电离层 Q';
      btnDualFreq.title = '开启北斗 B1C + B2a 双频校正，实时消除电离层信号延迟 (Q)';
      btnDualFreq.style.display = cfg.hasIono ? '' : 'none';
      btnDualFreq.addEventListener('click', () => {
        dualFreqEnabled = !dualFreqEnabled;
        host.audio.playSwitch();
        updateDeckButtons();
      });

      btnLock = document.createElement('button');
      btnLock.type = 'button';
      btnLock.className = 'deck-ctrl-btn is-gold';
      btnLock.textContent = '锁定上报坐标 Space';
      btnLock.title = '误差进入绿区后按 Space 上报精确北斗坐标';
      btnLock.addEventListener('click', () => attemptLockFix());

      btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.className = 'deck-ctrl-btn';
      btnClear.textContent = '清空选星 E';
      btnClear.title = '取消全部已选卫星重新构建几何构型 (E)';
      btnClear.addEventListener('click', () => {
        sats.forEach((s) => (s.selected = false));
        host.audio.playSwitch();
      });

      deck.append(btnClockMinus, btnClockPlus, btnDualFreq, btnLock, btnClear);
      updateDeckButtons();
    }

    function updateDeckButtons(): void {
      if (btnDualFreq) {
        btnDualFreq.className = dualFreqEnabled ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        btnDualFreq.textContent = dualFreqEnabled ? '双频 B1C+B2a 已启 Q' : '双频消电离层 Q';
      }
      if (btnLock) {
        btnLock.className = canLockNow ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn is-gold';
        btnLock.textContent = canLockNow ? '精度达标 · 锁定 Space' : '锁定上报坐标 Space';
      }
    }

    function initLevel(idx: number): void {
      levelIndex = clamp(idx, 0, LEVEL_CONFIGS.length - 1);
      const cfg = getCfg();

      finished = false;
      timeLeft = cfg.timeLimit;
      fixesDone = 0;
      missedFixes = 0;
      score = 0;
      bestErrorMeters = 99;
      combo = 0;
      dualFreqEnabled = false;
      userClockOffsetNs = 0;
      lockFlashTimer = 0;
      missionCursor = 0;
      notes = [];
      toastCooldowns.clear();
      keysHeld.clear();

      // Build orbiting BeiDou satellites evenly distributed around sky projection ring
      sats = [];
      for (let i = 0; i < cfg.satCount; i++) {
        const angle = -Math.PI * 0.88 + (i / cfg.satCount) * Math.PI * 2;
        const highElev = i % 2 === 0;
        sats.push({
          id: `bd-${i + 1}`,
          label: `BD-0${i + 1}`,
          orbitAngle: angle,
          orbitSpeed: (highElev ? 0.095 : -0.072) * cfg.satSpeedScale,
          orbitRxFactor: highElev ? 0.43 : 0.45,
          orbitRyFactor: highElev ? 0.41 : 0.43,
          elevationDeg: highElev ? 66 + (i % 3) * 5 : 26 + (i % 3) * 7,
          selected: levelIndex === 0 && i < 3 && i % 2 === 0 ? true : false,
          x: 0,
          y: 0,
          multipath: false,
          ionoAffected: false,
          multipathBiasPx: 0,
          ionoBiasPx: 0,
          reflectPt: null,
        });
      }
      // In L1 pre-select 2 well-spaced satellites so player immediately sees partial circles & just clicks 1 more!
      if (levelIndex === 0 && sats.length >= 4) {
        sats.forEach((s) => (s.selected = false));
        sats[0].selected = true;
        sats[2].selected = true;
      }

      ionoFronts = cfg.hasIono
        ? [
            { nx: 0.34, ny: 0.38, rxNorm: 0.16, ryNorm: 0.18, vx: 0.018 },
            { nx: 0.68, ny: 0.56, rxNorm: 0.15, ryNorm: 0.16, vx: -0.015 },
          ]
        : [];

      spawnNextTarget();

      host.hud.setMetrics([
        {
          id: 'm1',
          label: '已锁定目标',
          value: `0 / ${cfg.targetFixes}`,
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm2',
          label: '解算误差 (CEP)',
          value: '需选 3 星',
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm3',
          label: '构型因子 GDOP',
          value: '—',
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm4',
          label: '当前目标 / 剩余',
          value: `${Math.ceil(timeLeft)}s`,
          ratio: 1,
          status: 'nominal',
        },
      ]);

      buildTactileDeck();
    }

    // =========================================================================
    // INPUT HANDLERS (Click Satellites + Drag Vernier Clock Scale + Wheel + Keys)
    // =========================================================================

    function getCanvasPos(e: PointerEvent | WheelEvent): { x: number; y: number } {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    function updateVernierFromX(px: number, mr: MapRect): void {
      const t = clamp((px - (mr.vernierX + 18)) / (mr.vernierW - 36), 0, 1);
      userClockOffsetNs = Math.round((t * 2 - 1) * 220);
    }

    const onPointerDown = (e: PointerEvent) => {
      if (finished || paused) return;
      const { x, y } = getCanvasPos(e);
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);

      // 1. Check Vernier Clock Sync Ruler drag
      if (
        x >= mr.vernierX - 8 &&
        x <= mr.vernierX + mr.vernierW + 8 &&
        y >= mr.vernierY - 8 &&
        y <= mr.vernierY + mr.vernierH + 8
      ) {
        draggingVernier = true;
        updateVernierFromX(x, mr);
        host.audio.playClick();
        return;
      }

      // 2. Check clicking a BeiDou satellite
      for (const sat of sats) {
        if (dist(x, y, sat.x, sat.y) <= 32) {
          if (sat.selected) {
            sat.selected = false;
            host.audio.playSwitch();
          } else {
            const curSel = sats.filter((s) => s.selected).length;
            if (curSel >= 4) {
              host.audio.playWarning();
              addNote(sat.x, sat.y - 24, '最多同时追踪 4 颗星，先取消一颗', '#fbbf24');
            } else {
              sat.selected = true;
              host.audio.playClick();
            }
          }
          return;
        }
      }

      // 3. Clicking the locked emerald target crosshair also triggers lock!
      if (canLockNow && activeTarget) {
        const tp = getTargetCanvasPos(mr);
        if (dist(x, y, tp.x, tp.y) <= 44) {
          attemptLockFix();
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const { x, y } = getCanvasPos(e);
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);

      if (draggingVernier) {
        updateVernierFromX(x, mr);
        return;
      }

      hoveredSatId = null;
      for (const sat of sats) {
        if (dist(x, y, sat.x, sat.y) <= 32) {
          hoveredSatId = sat.id;
          break;
        }
      }
      const onVernier =
        x >= mr.vernierX &&
        x <= mr.vernierX + mr.vernierW &&
        y >= mr.vernierY &&
        y <= mr.vernierY + mr.vernierH;
      canvas.style.cursor = hoveredSatId ? 'pointer' : onVernier ? 'ew-resize' : 'default';
    };

    const onPointerUp = () => {
      draggingVernier = false;
    };

    const onWheel = (e: WheelEvent) => {
      if (finished || paused) return;
      e.preventDefault();
      const step = e.deltaY > 0 ? 7 : -7;
      userClockOffsetNs = clamp(userClockOffsetNs + step, -220, 220);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (finished || paused) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      keysHeld.add(k);
      if (k === ' ') {
        e.preventDefault();
        attemptLockFix();
      } else if (!e.repeat && (k === 'a' || k === 'arrowleft')) {
        userClockOffsetNs = clamp(userClockOffsetNs - 10, -220, 220);
      } else if (!e.repeat && (k === 'd' || k === 'arrowright')) {
        userClockOffsetNs = clamp(userClockOffsetNs + 10, -220, 220);
      } else if (k === 'q' && getCfg().hasIono) {
        e.preventDefault();
        dualFreqEnabled = !dualFreqEnabled;
        host.audio.playSwitch();
        updateDeckButtons();
      } else if (k === 'e') {
        e.preventDefault();
        sats.forEach((s) => (s.selected = false));
        host.audio.playSwitch();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeld.delete(e.key.toLowerCase());
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // =========================================================================
    // SIMULATION UPDATE
    // =========================================================================

    function stepSimulation(dt: number): void {
      if (finished || paused) return;
      const cfg = getCfg();
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);

      elapsed += dt;
      timeLeft = Math.max(0, timeLeft - dt);
      if (lockFlashTimer > 0) lockFlashTimer = Math.max(0, lockFlashTimer - dt);

      if (timeLeft <= 0) {
        finishLevel(false);
        return;
      }

      // Smooth keyboard clock-bias tuning (A/Left = shrink, D/Right = expand)
      const tuneRate = 115; // ns per second
      if (keysHeld.has('a') || keysHeld.has('arrowleft')) {
        userClockOffsetNs = clamp(userClockOffsetNs - tuneRate * dt, -220, 220);
      }
      if (keysHeld.has('d') || keysHeld.has('arrowright')) {
        userClockOffsetNs = clamp(userClockOffsetNs + tuneRate * dt, -220, 220);
      }

      // Advance orbiting BeiDou satellites smoothly around map perimeter
      const rx = mr.w * 0.44;
      const ry = (mr.h - 52) * 0.43;
      for (const sat of sats) {
        sat.orbitAngle += sat.orbitSpeed * dt;
        sat.x = mr.cx + Math.cos(sat.orbitAngle) * rx * (sat.orbitRxFactor / 0.44);
        sat.y = mr.cy + Math.sin(sat.orbitAngle) * ry * (sat.orbitRyFactor / 0.42);
        // Smooth elevation variation (24°..78°)
        sat.elevationDeg = Math.round(50 + 27 * Math.sin(sat.orbitAngle * 1.5 + sat.orbitSpeed * 30));
      }

      // Advance ionosphere fronts in L3
      for (const fr of ionoFronts) {
        fr.nx += fr.vx * dt;
        if (fr.nx > 0.78) {
          fr.nx = 0.78;
          fr.vx = -Math.abs(fr.vx);
        } else if (fr.nx < 0.22) {
          fr.nx = 0.22;
          fr.vx = Math.abs(fr.vx);
        }
      }

      // Advance active target motion & patience
      if (activeTarget) {
        if (cfg.movingTargets) {
          activeTarget.nx += activeTarget.vx * dt;
          activeTarget.ny += activeTarget.vy * dt;
          if (activeTarget.nx < 0.35 || activeTarget.nx > 0.65) activeTarget.vx *= -1;
          if (activeTarget.ny < 0.32 || activeTarget.ny > 0.66) activeTarget.vy *= -1;
          activeTarget.nx = clamp(activeTarget.nx, 0.35, 0.65);
          activeTarget.ny = clamp(activeTarget.ny, 0.32, 0.66);
        }
        activeTarget.patience -= dt;
        if (activeTarget.patience <= 0) {
          missedFixes++;
          combo = 0;
          const tp = getTargetCanvasPos(mr);
          addNote(tp.x, tp.y - 24, `${activeTarget.title} 信标超时失联`, '#f87171');
          host.audio.playCritical();
          spawnNextTarget();
        }
      }

      const prevLock = canLockNow;
      computeFixAndMetrics(mr);
      if (!prevLock && canLockNow) {
        host.audio.playBeep(960, 0.08);
      }

      particles.update(dt);
      for (let i = notes.length - 1; i >= 0; i--) {
        notes[i].y += notes[i].vy * dt;
        notes[i].life -= dt;
        if (notes[i].life <= 0) notes.splice(i, 1);
      }

      // Update Top-Right Telemetry
      const selCnt = sats.filter((s) => s.selected).length;
      host.hud.updateMetric('m1', {
        value: `${fixesDone} / ${cfg.targetFixes}`,
        ratio: fixesDone / cfg.targetFixes,
        status: fixesDone >= cfg.targetFixes ? 'nominal' : 'info',
      });
      host.hud.updateMetric('m2', {
        value: selCnt < 3 ? `已选 ${selCnt}/3 星` : `${computedErrorMeters.toFixed(2)} m`,
        ratio: selCnt < 3 ? selCnt / 3 : clamp(1 - computedErrorMeters / 18, 0.05, 1),
        status:
          selCnt < 3
            ? 'info'
            : canLockNow
            ? 'nominal'
            : computedErrorMeters <= cfg.lockToleranceMeters * 2
            ? 'caution'
            : 'critical',
      });
      host.hud.updateMetric('m3', {
        value: selCnt < 3 ? '—' : `${computedGdop.toFixed(2)}`,
        ratio: selCnt < 3 ? 0 : clamp(1 - (computedGdop - 1.2) / 4, 0.08, 1),
        status: selCnt < 3 ? 'info' : computedGdop <= cfg.gdopLimit ? 'nominal' : 'caution',
      });
      host.hud.updateMetric('m4', {
        value: `${activeTarget ? Math.ceil(activeTarget.patience) : 0}s / ${Math.ceil(timeLeft)}s`,
        ratio: timeLeft / cfg.timeLimit,
        status: timeLeft <= 20 ? 'critical' : timeLeft <= 38 ? 'caution' : 'nominal',
      });
      updateDeckButtons();
    }

    // =========================================================================
    // CANVAS RENDERING — TASTE-SKILL CARTOGRAPHIC GNSS RADAR COMMAND
    // =========================================================================

    function drawCartographicMap(w: number, h: number, mr: MapRect): void {
      const cfg = getCfg();
      const mapH = mr.h - 54;

      // Deep neutral obsidian canvas ground (zero violet)
      ctx.fillStyle = '#060a10';
      ctx.fillRect(0, 0, w, h);
      if (!isLowPerf()) {
        starfield.draw(ctx, w, h, elapsed, elapsed * 0.3, 0);
      }

      // Main Architectural Map Viewport
      ctx.save();
      roundedRect(ctx, mr.x, mr.y, mr.w, mapH, 4);
      ctx.fillStyle = '#091019';
      ctx.fill();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.save();
      ctx.clip();

      // Subtle cool studio radial glow centered on map
      const glow = ctx.createRadialGradient(mr.cx, mr.cy, 20, mr.cx, mr.cy, mr.w * 0.56);
      glow.addColorStop(0, 'rgba(34, 197, 94, 0.065)');
      glow.addColorStop(0.5, 'rgba(14, 34, 54, 0.16)');
      glow.addColorStop(1, 'rgba(9, 16, 25, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(mr.x, mr.y, mr.w, mapH);

      // Precision Lat/Lon Grid & `+` Registration Marks
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.075)';
      ctx.lineWidth = 1;
      const gStep = 64;
      for (let gx = mr.x + gStep; gx < mr.x + mr.w; gx += gStep) {
        ctx.beginPath();
        ctx.moveTo(gx, mr.y);
        ctx.lineTo(gx, mr.y + mapH);
        ctx.stroke();
      }
      for (let gy = mr.y + gStep; gy < mr.y + mapH; gy += gStep) {
        ctx.beginPath();
        ctx.moveTo(mr.x, gy);
        ctx.lineTo(mr.x + mr.w, gy);
        ctx.stroke();
      }

      // Map Environment Features
      if (cfg.mapStyle === 'mountain') {
        // Topographic Contour Loops (Mountain Ridge + Coastal Bay)
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.14)';
        ctx.lineWidth = 1;
        const peaks = [
          { x: mr.x + mr.w * 0.28, y: mr.y + mapH * 0.36, r: 96 },
          { x: mr.x + mr.w * 0.7, y: mr.y + mapH * 0.62, r: 108 },
        ];
        for (const pk of peaks) {
          for (let ring = 1; ring <= 4; ring++) {
            ctx.beginPath();
            ctx.ellipse(pk.x, pk.y, pk.r * (ring / 4), pk.r * 0.68 * (ring / 4), 0.35, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        // Coastal channel
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mr.x, mr.y + mapH * 0.78);
        ctx.bezierCurveTo(
          mr.x + mr.w * 0.3,
          mr.y + mapH * 0.66,
          mr.x + mr.w * 0.65,
          mr.y + mapH * 0.86,
          mr.x + mr.w,
          mr.y + mapH * 0.72
        );
        ctx.stroke();
      } else {
        // City Road Arterials & CBD High-Rise Towers (real multipath obstacles!)
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mr.x + mr.w * 0.48, mr.y);
        ctx.lineTo(mr.x + mr.w * 0.48, mr.y + mapH);
        ctx.moveTo(mr.x, mr.y + mapH * 0.48);
        ctx.lineTo(mr.x + mr.w, mr.y + mapH * 0.48);
        ctx.stroke();

        for (const b of CBD_BUILDINGS) {
          const bx = mr.x + b.nx * mr.w;
          const by = mr.y + b.ny * mapH;
          const bw = b.nw * mr.w;
          const bh = b.nh * mapH;

          // Architectural 3D-hint offset roof + crisp hairline
          ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          ctx.fillRect(bx + 5, by + 5, bw, bh);
          ctx.fillStyle = '#152030';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(bx, by, bw, bh);

          ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
          ctx.font = '700 14px "Saira", "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`高楼 ${b.heightFloors}F`, bx + bw * 0.5, by + bh * 0.5);
        }
      }

      // Ionosphere Disturbance Fronts (Level 3)
      for (const fr of ionoFronts) {
        const fx = mr.x + fr.nx * mr.w;
        const fy = mr.y + fr.ny * mapH;
        const frx = fr.rxNorm * mr.w;
        const fry = fr.ryNorm * mapH;
        const grad = ctx.createRadialGradient(fx, fy, 4, fx, fy, frx);
        grad.addColorStop(
          0,
          dualFreqEnabled ? 'rgba(34, 197, 94, 0.1)' : 'rgba(245, 158, 11, 0.24)'
        );
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(fx, fy, frx, fry, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = dualFreqEnabled
          ? 'rgba(74, 222, 128, 0.35)'
          : 'rgba(245, 158, 11, 0.55)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(fx, fy, frx, fry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = dualFreqEnabled ? '#86efac' : '#fde68a';
        ctx.font = '700 14px "Saira", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          dualFreqEnabled ? '双频已消除电离层延迟' : '电离层延迟区 (按 Q 开双频)',
          fx,
          fy - fry - 6
        );
      }

      // Sky-View Satellite Orbital Track Ring
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.ellipse(mr.cx, mr.cy, mr.w * 0.44, (mr.h - 52) * 0.43, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // ---- Draw Trilateration Ranging Circles & Signal Lines for Selected Satellites ----
      const tPos = getTargetCanvasPos(mr);
      const residualClockNs = activeTarget ? activeTarget.initialClockBiasNs + userClockOffsetNs : 0;
      const clockPxOffset = residualClockNs * 0.28; // visual radius expansion/contraction

      for (const sat of sats) {
        if (!sat.selected) continue;
        const trueDist = dist(sat.x, sat.y, tPos.x, tPos.y);
        const measuredR = Math.max(24, trueDist + clockPxOffset + sat.multipathBiasPx + sat.ionoBiasPx);
        const hasIssue = sat.multipath || (sat.ionoAffected && !dualFreqEnabled);

        // Signal line (straight or bent multipath reflection!)
        ctx.save();
        if (sat.multipath && sat.reflectPt) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(sat.x, sat.y);
          ctx.lineTo(sat.reflectPt.x, sat.reflectPt.y);
          ctx.lineTo(tPos.x, tPos.y);
          ctx.stroke();
          ctx.setLineDash([]);
          // Reflection bounce spark marker
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(sat.reflectPt.x, sat.reflectPt.y, 4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = hasIssue
            ? 'rgba(245, 158, 11, 0.42)'
            : canLockNow
            ? 'rgba(34, 197, 94, 0.45)'
            : 'rgba(56, 189, 248, 0.3)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 5]);
          ctx.beginPath();
          ctx.moveTo(sat.x, sat.y);
          ctx.lineTo(tPos.x, tPos.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // THE TRILATERATION RANGING CIRCLE (centered at Satellite, radius = measured pseudorange!)
        ctx.strokeStyle = hasIssue
          ? 'rgba(245, 158, 11, 0.85)'
          : canLockNow
          ? 'rgba(34, 197, 94, 0.92)'
          : 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = canLockNow ? 2.1 : 1.5;
        ctx.beginPath();
        ctx.arc(sat.x, sat.y, measuredR, 0, Math.PI * 2);
        ctx.stroke();

        // Physics overlay: Range distance annotation along line
        if (physicsOverlay) {
          const mx = lerp(sat.x, tPos.x, 0.42);
          const my = lerp(sat.y, tPos.y, 0.42);
          const txt = sat.multipath
            ? '多径反射 +30m'
            : sat.ionoAffected && !dualFreqEnabled
            ? '电离层延迟 +22m'
            : `ρ ${(20200 + measuredR * 0.4).toFixed(0)}km`;
          ctx.font = '700 14px "Saira", "Noto Sans SC", sans-serif';
          const tw = ctx.measureText(txt).width + 14;
          roundedRect(ctx, mx - tw * 0.5, my - 11.5, tw, 23, 2);
          ctx.fillStyle = 'rgba(9, 16, 25, 0.9)';
          ctx.fill();
          ctx.strokeStyle = hasIssue ? '#f59e0b' : 'rgba(56, 189, 248, 0.4)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = hasIssue ? '#fde68a' : '#bae6fd';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, mx, my);
        }
        ctx.restore();
      }

      // ---- Draw Active Distress / Navigation Target & Estimated GNSS Fix Reticle ----
      if (activeTarget) {
        // Subtle distress ping area around true target
        const pingR = 14 + ((elapsed * 20) % 24);
        const pingA = clamp(1 - (pingR - 14) / 24, 0, 1);
        ctx.strokeStyle = canLockNow
          ? `rgba(34, 197, 94, ${(pingA * 0.85).toFixed(2)})`
          : `rgba(248, 250, 252, ${(pingA * 0.45).toFixed(2)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(tPos.x, tPos.y, pingR, 0, Math.PI * 2);
        ctx.stroke();

        // True target icon marker
        ctx.fillStyle = canLockNow ? '#22c55e' : '#e2e8f0';
        ctx.beginPath();
        ctx.arc(tPos.x, tPos.y, 5, 0, Math.PI * 2);
        ctx.fill();

        // Target mission pill cleanly underneath
        const missionLabel = `${activeTarget.title} · ${Math.ceil(activeTarget.patience)}s`;
        ctx.font = '700 15.5px "Saira", "Noto Sans SC", sans-serif';
        const mw = ctx.measureText(missionLabel).width + 22;
        roundedRect(ctx, tPos.x - mw * 0.5, tPos.y + 16, mw, 28, 2);
        ctx.fillStyle = 'rgba(9, 16, 25, 0.94)';
        ctx.fill();
        ctx.strokeStyle = canLockNow ? '#22c55e' : 'rgba(226, 232, 240, 0.36)';
        ctx.lineWidth = canLockNow ? 1.6 : 1;
        ctx.stroke();
        ctx.fillStyle = canLockNow ? '#86efac' : '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(missionLabel, tPos.x, tPos.y + 30);

        // Computed GNSS Fix Crosshair + Error Circle
        if (estimatedFix.valid) {
          const errR = clamp(computedErrorMeters * 4.5, 8, 56);
          ctx.save();
          ctx.translate(estimatedFix.x, estimatedFix.y);
          ctx.strokeStyle = canLockNow ? '#22c55e' : '#f59e0b';
          ctx.lineWidth = canLockNow ? 2 : 1.4;
          ctx.beginPath();
          ctx.arc(0, 0, errR, 0, Math.PI * 2);
          ctx.stroke();
          // Crosshair ticks
          ctx.beginPath();
          ctx.moveTo(-errR - 6, 0);
          ctx.lineTo(-4, 0);
          ctx.moveTo(4, 0);
          ctx.lineTo(errR + 6, 0);
          ctx.moveTo(0, -errR - 6);
          ctx.lineTo(0, -4);
          ctx.moveTo(0, 4);
          ctx.lineTo(0, errR + 6);
          ctx.stroke();

          if (canLockNow) {
            const lockTxt = `误差 ${computedErrorMeters.toFixed(2)}m · 点击/按Space锁定`;
            ctx.font = '800 15.5px "Saira", "Noto Sans SC", sans-serif';
            const lw = ctx.measureText(lockTxt).width + 20;
            roundedRect(ctx, -lw * 0.5, -errR - 36, lw, 28, 2);
            ctx.fillStyle = '#14532d';
            ctx.fill();
            ctx.strokeStyle = '#22c55e';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.fillStyle = '#dcfce7';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(lockTxt, 0, -errR - 22);
          }
          ctx.restore();
        }
      }

      // ---- Draw Orbiting BeiDou Satellites ----
      for (const sat of sats) {
        const isHov = sat.id === hoveredSatId;
        const issue = sat.selected && (sat.multipath || (sat.ionoAffected && !dualFreqEnabled));
        ctx.save();
        ctx.translate(sat.x, sat.y);

        if (sat.selected || isHov) {
          ctx.strokeStyle = issue ? '#f59e0b' : sat.selected ? '#22c55e' : '#fffa00';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(0, 0, 23, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Gridded Solar Wings
        for (const sx of [-22, 8]) {
          ctx.fillStyle = '#0f294a';
          ctx.fillRect(sx, -5, 14, 10);
          ctx.strokeStyle = sat.selected ? '#4ade80' : '#38bdf8';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx, -5, 14, 10);
        }
        // Gold-titanium BeiDou Bus
        ctx.fillStyle = sat.selected ? '#14532d' : '#1e293b';
        ctx.strokeStyle = issue ? '#f59e0b' : sat.selected ? '#22c55e' : '#94a3b8';
        ctx.lineWidth = 1.5;
        roundedRect(ctx, -7.5, -7.5, 15, 15, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = issue ? '#f59e0b' : sat.selected ? '#4ade80' : '#cbd5e1';
        ctx.beginPath();
        ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
        ctx.fill();

        // Satellite Name + Elevation Badge
        const label = `${sat.label} · 仰角${sat.elevationDeg}°`;
        ctx.font = '700 14.5px "Saira", "Noto Sans SC", sans-serif';
        const tw = ctx.measureText(label).width + 14;
        const ly = sat.y > mr.cy ? 24 : -24;
        roundedRect(ctx, -tw * 0.5, ly - 11.5, tw, 23, 2);
        ctx.fillStyle = 'rgba(9, 16, 25, 0.94)';
        ctx.fill();
        ctx.strokeStyle = issue ? '#f59e0b' : sat.selected ? '#22c55e' : 'rgba(148, 163, 184, 0.32)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = issue ? '#fde68a' : sat.selected ? '#86efac' : '#e2e8f0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, ly);

        ctx.restore();
      }

      // Centered Top Skyplot Watermark (clean open space between left objective & right telemetry)
      ctx.fillStyle = 'rgba(148, 163, 184, 0.62)';
      ctx.font = '600 13.5px "Saira", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('BEIDOU-3 MEO/IGSO SKYPLOT · 39.92°N 116.40°E', mr.cx, mr.y + 10);

      ctx.restore(); // end map clip

      // ---- Precision Nanosecond Clock-Bias Vernier Calibration Bar (Below Map, Above Endfield Deck) ----
      roundedRect(ctx, mr.vernierX, mr.vernierY, mr.vernierW, mr.vernierH, 3);
      ctx.fillStyle = 'rgba(13, 20, 30, 0.94)';
      ctx.fill();
      ctx.strokeStyle = canLockNow ? '#22c55e' : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = canLockNow ? 1.5 : 1;
      ctx.stroke();

      // Track & Ticks
      const trackX = mr.vernierX + 18;
      const trackW = mr.vernierW - 36;
      const trackY = mr.vernierY + 31;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trackX, trackY);
      ctx.lineTo(trackX + trackW, trackY);
      ctx.stroke();

      for (let t = -4; t <= 4; t++) {
        const tx = trackX + ((t + 4) / 8) * trackW;
        ctx.strokeStyle = t === 0 ? '#94a3b8' : 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, trackY - 5);
        ctx.lineTo(tx, trackY + 5);
        ctx.stroke();
      }

      // Movable Vernier Thumb
      const norm = clamp((userClockOffsetNs + 220) / 440, 0, 1);
      const thumbX = trackX + norm * trackW;
      ctx.fillStyle = canLockNow ? '#22c55e' : '#38bdf8';
      ctx.fillRect(thumbX - 6, trackY - 8, 12, 16);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(thumbX - 6, trackY - 8, 12, 16);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 14.5px "Saira", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('原子钟纳秒校准（拖动 / 滚轮 / A·D）', mr.vernierX + 12, mr.vernierY + 5);

      ctx.textAlign = 'right';
      ctx.fillStyle = canLockNow ? '#4ade80' : '#7dd3fc';
      const signStr = userClockOffsetNs >= 0 ? '+' : '';
      ctx.fillText(`补偿 ${signStr}${Math.round(userClockOffsetNs)} ns`, mr.vernierX + mr.vernierW - 12, mr.vernierY + 5);

      ctx.restore();
    }

    function drawNotes(): void {
      particles.draw(ctx);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 16px "Saira", "Noto Sans SC", sans-serif';
      for (const n of notes) {
        const a = clamp(n.life / (n.maxLife * 0.45), 0, 1);
        ctx.globalAlpha = a;
        const tw = ctx.measureText(n.text).width + 24;
        roundedRect(ctx, n.x - tw * 0.5, n.y - 16, tw, 32, 2);
        ctx.fillStyle = 'rgba(9, 14, 23, 0.94)';
        ctx.fill();
        ctx.strokeStyle = n.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = n.color;
        ctx.fillText(n.text, n.x, n.y);
      }
      ctx.restore();
    }

    function renderFrame(): void {
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);
      drawCartographicMap(width, height, mr);
      drawNotes();
    }

    function loop(now: number): void {
      if (destroyed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      stepSimulation(dt);
      renderFrame();
      rafId = requestAnimationFrame(loop);
    }

    initLevel(levelIndex);
    rafId = requestAnimationFrame(loop);

    return {
      destroy(): void {
        destroyed = true;
        cancelAnimationFrame(rafId);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('wheel', onWheel);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        hi.destroy();
      },
      setLevel(nextLevel: number): void {
        initLevel(nextLevel);
      },
      restart(): void {
        initLevel(levelIndex);
      },
      setPaused(p: boolean): void {
        paused = p;
      },
      setPhysicsOverlay(enabled: boolean): void {
        physicsOverlay = enabled;
      },
    };
  },
};
