import {
  clamp,
  computeSafeViewport,
  dist,
  drawCornerBrackets,
  drawFuiBeam3Layer,
  drawFuiLeader,
  drawFuiTag,
  drawRadarTickRing,
  FONT_MONO_CN,
  FUI_DASH_ALERT,
  FUI_DASH_FINE,
  FUI_DASH_ISO_INNER,
  FUI_DASH_ISO_OUTER,
  FUI_DASH_NONE,
  FUI_SAFE_MARGIN,
  lerp,
  measureCachedText,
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
import { getHatchingPattern } from '../../core/materials';
import { isLowPerf } from '../../core/perf-profile';

const GNSS_CMP_NUM = (a: number, b: number) => a - b;
const GNSS_FONT_LAT = `600 13px ${FONT_MONO_CN}`;
const GNSS_FONT_TAG = `700 13.5px ${FONT_MONO_CN}`;
const GNSS_FONT_SUB = `600 12.5px ${FONT_MONO_CN}`;
const GNSS_FONT_VERNIER = `600 13px ${FONT_MONO_CN}`;
const GNSS_FONT_VERNIER_VAL = `700 14px ${FONT_MONO_CN}`;

/**
 * 05 — 北斗高精度定位 (BEIDOU GNSS PRECISION)
 * Endfield Industrial Sci-Fi + SpaceX Mission-Control FUI Edition:
 * - Matte deep-space charcoal (#090B0E), 85% monochrome cool gray/white, #FFE600 / #38BDF8 accents, #FF3B30 alerts
 * - Offscreen-cached 45° hatching zones, 3-layer 'lighter' signal beams, FUI 45° leader callouts & corner brackets
 * - Zero shadowBlur and zero per-frame GC allocation inside requestAnimationFrame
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
  terrainBlocked: boolean;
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
  routePenaltyPaid?: boolean;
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
  geometryScoreLimit: number;
  mapStyle: 'mountain' | 'cbd' | 'coastal-metro';
  missions: { title: string; kind: TargetMission['kind'] }[];
}

const LEVEL_CONFIGS: LevelConfig[] = [
  {
    targetFixes: 4,
    timeLimit: 120,
    satCount: 6,
    satSpeedScale: 0.55,
    hasBuildings: false,
    hasIono: false,
    movingTargets: false,
    lockToleranceMeters: 2.8,
    geometryScoreLimit: 3.6,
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
    geometryScoreLimit: 3.1,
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
    geometryScoreLimit: 2.8,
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

const MOUNTAIN_ROUTES = {
  valley: [
    { nx: 0.32, ny: 0.64 },
    { nx: 0.54, ny: 0.69 },
  ],
  ridge: [
    { nx: 0.32, ny: 0.43 },
    { nx: 0.54, ny: 0.38 },
  ],
} as const;

const META: GameMeta = {
  id: 'eclss',
  number: '05',
  shortTitle: '北斗定位',
  title: '北斗高精度定位',
  enTitle: 'BEIDOU GNSS PRECISION',
  moduleName: '核心舱时空定位终端',
  genre: '卫星几何交会定位',
  tagline: '配置足够且分布合理的卫星观测，处理钟差、地形遮挡与城市多径，交付可信坐标',
  accent: '#38BDF8',
  hubAnchor: { x: 0.5, y: 0.78 },
  briefingSteps: [
    {
      title: '选至少 4 颗卫星建立解算几何',
      desc: '点击地图外圈的北斗卫星加入观测；一般三维定位还要解算接收机钟差，至少需要 4 颗可用卫星。尽量让它们在天空中分布均匀。',
    },
    {
      title: '调节接收机钟差 · 检查定位质量',
      desc: '时间误差会转化为测距误差；用滚轮、拖动底部标尺或按 A/D 调整教学模型中的接收机钟差，再结合几何分布观察估计位置变化。',
    },
    {
      title: '识别多径 · 双频减弱一阶电离层项',
      desc: '城市关可启用异常观测筛查，再检查可用卫星数是否仍足够；L3 可在快速巡测与稳定精测间取舍，双频组合可减弱一阶电离层影响，但不会消除多径。',
    },
  ],
  controlsHint:
    '点击卫星选星/取消 · 滚轮 / A·D / 拖动标尺调节钟差 ｜ Space 提交坐标 · Q 双频组合 · E 清空选星',
  levels: [
    {
      index: 0,
      name: '山区失联搜救',
      subtitle: '路线取舍、地形遮挡与搜救定位',
      objective: '至少保留 4 颗可用卫星，选择快速谷地路线或耗时更长的开阔山脊路线，完成 4 个搜救定位点',
    },
    {
      index: 1,
      name: '城市峡谷抗多径',
      subtitle: '移动目标、异常观测筛查与星座几何',
      objective: '追踪 5 个城市移动目标；启用异常观测筛查后仍须保有至少 4 颗可用卫星，避免把多径测量纳入定位',
    },
    {
      index: 2,
      name: '港区应急测量',
      subtitle: '快速巡测与稳定观测的交付取舍',
      objective: '在 6 个动态港区目标间选择快速交付或稳定精测；精测需维持合格观测一段时间，双频组合仅用于减弱一阶电离层影响',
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

function segIntersectsRectInto(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  out: { x: number; y: number }
): boolean {
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) {
      out.x = px;
      out.y = py;
      return true;
    }
  }
  return false;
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
    let precisionFixes = 0;
    let rapidFixes = 0;
    let filteredObservationCount = 0;
    let routeMode: 'valley' | 'ridge' = 'valley';
    let ridgeRoutesUsed = 0;
    let routeChoiceLocked = false;
    let multipathFilterEnabled = false;
    let captureMode: 'rapid' | 'precision' = 'rapid';
    let precisionCaptureActive = false;
    let precisionCaptureProgress = 0;
    let dualFreqEnabled = false; // Q: B1C + B2a ionospheric elimination
    let userClockOffsetNs = 0; // -240 .. +240 ns adjustable by player
    let computedErrorMeters = 99;
    let computedGeometryScore = 9.9;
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
    let btnRoute: HTMLButtonElement | null = null;
    let btnMultipathFilter: HTMLButtonElement | null = null;
    let btnCaptureMode: HTMLButtonElement | null = null;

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

    // Pre-allocated layout, scratch buffers & map geometry (zero per-frame GC allocations)
    const cachedMr: MapRect = {
      x: FUI_SAFE_MARGIN,
      y: 176,
      w: 800,
      h: 400,
      cx: 424,
      cy: 350,
      vernierX: 200,
      vernierY: 520,
      vernierW: 440,
      vernierH: 44,
    };
    let lastMrW = -1;
    let lastMrH = -1;
    let needsRender = true;
    let hudSyncAccum = 0;
    let lastCursor = '';
    const tmpTargetPos = { x: 0, y: 0 };
    const selectedScratch: GnssSat[] = [];
    const anglesScratch: number[] = [];

    // Offscreen static map cache + cached iono patterns (zero per-frame static redraws!)
    let staticMapCache: HTMLCanvasElement | null = null;
    let staticMapKey = '';
    const ionoWarnHatch = getHatchingPattern(ctx, 'rgba(255, 59, 48, 0.34)', 9, 1.1, 'rgba(255, 59, 48, 0.04)');
    const ionoClearHatch = getHatchingPattern(ctx, 'rgba(56, 189, 248, 0.18)', 11, 1, 'rgba(56, 189, 248, 0.03)');

    // Dirty-checked tactile deck caches
    let lastDualCls = '';
    let lastDualTxt = '';
    let lastLockCls = '';
    let lastLockTxt = '';
    let lastRouteDis = false;
    let lastRouteTxt = '';
    let lastRouteCls = '';
    let lastMpCls = '';
    let lastMpTxt = '';
    let lastCapCls = '';
    let lastCapTxt = '';

    function getMapRect(w: number, h: number): MapRect {
      if (w === lastMrW && h === lastMrH) return cachedMr;
      lastMrW = w;
      lastMrH = h;
      const sv = computeSafeViewport(w, h, { deckRows: 1 });
      const topSafe = sv.top + (sv.compact ? 6 : 8);
      const botSafe = sv.compact ? 74 : 92;
      const sidePad = Math.max(sv.inset, clamp(w * 0.024, sv.inset, 44));
      const pw = Math.max(540, w - sidePad * 2);
      const ph = Math.max(300, h - topSafe - botSafe);
      const vernierW = clamp(pw * 0.50, 420, 580);
      const vernierH = 44;
      const mapH = ph - 54;
      cachedMr.x = sidePad;
      cachedMr.y = topSafe;
      cachedMr.w = pw;
      cachedMr.h = ph;
      cachedMr.cx = sidePad + pw * 0.5;
      cachedMr.cy = topSafe + mapH * 0.5;
      cachedMr.vernierX = sidePad + (pw - vernierW) * 0.5;
      cachedMr.vernierY = topSafe + mapH + 6;
      cachedMr.vernierW = vernierW;
      cachedMr.vernierH = vernierH;
      needsRender = true;
      return cachedMr;
    }

    function addNote(x: number, y: number, text: string, color: string): void {
      notes.push({ x, y, vy: -24, text, color, life: 1.4, maxLife: 1.4 });
    }

    function spawnNextTarget(): void {
      const cfg = getCfg();
      if (cfg.mapStyle === 'mountain') routeMode = 'valley';
      const spec = cfg.missions[missionCursor % cfg.missions.length];
      missionCursor++;
      routeChoiceLocked = false;
      precisionCaptureActive = false;
      precisionCaptureProgress = 0;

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
        routePenaltyPaid: false,
      };
      userClockOffsetNs = 0;
      if (btnRoute) btnRoute.disabled = false;
      updateDeckButtons();
    }

    function getTargetCanvasPosInto(mr: MapRect, out: { x: number; y: number }): { x: number; y: number } {
      if (!activeTarget) {
        out.x = mr.cx;
        out.y = mr.cy;
      } else {
        out.x = mr.x + activeTarget.nx * mr.w;
        out.y = mr.y + activeTarget.ny * (mr.h - 54);
      }
      return out;
    }

    function computeFixAndMetrics(mr: MapRect): void {
      const cfg = getCfg();
      const targetPos = getTargetCanvasPosInto(mr, tmpTargetPos);
      const mapInnerH = mr.h - 54;

      // 1. Evaluate each satellite's signal quality (terrain masking, urban multipath, ionosphere)
      selectedScratch.length = 0;
      for (let i = 0; i < sats.length; i++) {
        const sat = sats[i];
        sat.multipath = false;
        sat.multipathBiasPx = 0;
        sat.ionoAffected = false;
        sat.ionoBiasPx = 0;
        sat.terrainBlocked = false;

        if (!sat.reflectPt) sat.reflectPt = { x: 0, y: 0 };

        if (cfg.hasBuildings && sat.elevationDeg < 54) {
          for (let bIdx = 0; bIdx < CBD_BUILDINGS.length; bIdx++) {
            const b = CBD_BUILDINGS[bIdx];
            const bx = mr.x + b.nx * mr.w;
            const by = mr.y + b.ny * mapInnerH;
            const bw = b.nw * mr.w;
            const bh = b.nh * mapInnerH;
            if (segIntersectsRectInto(sat.x, sat.y, targetPos.x, targetPos.y, bx, by, bw, bh, sat.reflectPt)) {
              sat.multipath = true;
              sat.multipathBiasPx = 30;
              break;
            }
          }
        }

        if (cfg.mapStyle === 'mountain') {
          const elevationMask = routeMode === 'valley' ? 47 : 25;
          sat.terrainBlocked = sat.elevationDeg < elevationMask;
          if (sat.terrainBlocked) {
            sat.reflectPt.x = lerp(sat.x, targetPos.x, 0.56);
            sat.reflectPt.y = lerp(sat.y, targetPos.y, 0.56);
          }
        }

        if (cfg.hasIono) {
          for (let fIdx = 0; fIdx < ionoFronts.length; fIdx++) {
            const fr = ionoFronts[fIdx];
            const fx = mr.x + fr.nx * mr.w;
            const fy = mr.y + fr.ny * mapInnerH;
            const frx = fr.rxNorm * mr.w;
            const fry = fr.ryNorm * mapInnerH;
            if (segIntersectsEllipse(sat.x, sat.y, targetPos.x, targetPos.y, fx, fy, frx, fry)) {
              sat.ionoAffected = true;
              sat.ionoBiasPx = dualFreqEnabled ? 3 : 22;
              break;
            }
          }
        }

        if (
          sat.selected &&
          !sat.terrainBlocked &&
          !(levelIndex === 1 && multipathFilterEnabled && sat.multipath)
        ) {
          selectedScratch.push(sat);
        }
      }

      if (selectedScratch.length < 4 || !activeTarget) {
      computedGeometryScore = 9.9;
        computedErrorMeters = 99;
        canLockNow = false;
        estimatedFix.valid = false;
        return;
      }

      // 2. Compute true geometric DOP (angular spread around target)
      anglesScratch.length = 0;
      for (let i = 0; i < selectedScratch.length; i++) {
        const s = selectedScratch[i];
        anglesScratch.push(Math.atan2(s.y - targetPos.y, s.x - targetPos.x));
      }
      anglesScratch.sort(GNSS_CMP_NUM);
      let maxGap = 0;
      for (let i = 0; i < anglesScratch.length; i++) {
        const next = i + 1 < anglesScratch.length ? anglesScratch[i + 1] : anglesScratch[0] + Math.PI * 2;
        maxGap = Math.max(maxGap, next - anglesScratch[i]);
      }
      const spreadPenalty = clamp((maxGap - 2.09) / 2.2, 0, 1.8);
      computedGeometryScore = Math.round((1.35 + spreadPenalty * 2.6 + (selectedScratch.length === 4 ? -0.15 : 0)) * 100) / 100;

      // 3. Residual clock bias (ns) -> meters
      const residualClockNs = activeTarget.initialClockBiasNs + userClockOffsetNs;
      // Teaching conversion from receiver clock error to one-way pseudorange error.
      const clockErrM = Math.abs(residualClockNs) * 0.299792458;

      let mpErrM = 0;
      let ionoErrM = 0;
      let biasVecX = 0;
      let biasVecY = 0;
      for (let i = 0; i < selectedScratch.length; i++) {
        const s = selectedScratch[i];
        const dx = targetPos.x - s.x;
        const dy = targetPos.y - s.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        if (s.multipath) {
          mpErrM += 11.5;
          biasVecX += (dx / d) * 26;
          biasVecY += (dy / d) * 26;
        }
        if (s.ionoAffected) {
          ionoErrM += dualFreqEnabled ? 0.35 : 8.2;
          const residualBias = dualFreqEnabled ? 5 : 18;
          biasVecX += (dx / d) * residualBias;
          biasVecY += (dy / d) * residualBias;
        }
      }

      const clockShift = clamp(residualClockNs * 0.12, -26, 26);
      const meanAngle = anglesScratch[0] + maxGap * 0.5;
      estimatedFix.x = targetPos.x + biasVecX * 0.45 + Math.cos(meanAngle) * clockShift * 0.45;
      estimatedFix.y = targetPos.y + biasVecY * 0.45 + Math.sin(meanAngle) * clockShift * 0.45;
      estimatedFix.valid = true;

      computedErrorMeters =
        Math.round(Math.max(0.18, (clockErrM + mpErrM + ionoErrM) * (0.72 + computedGeometryScore * 0.16)) * 100) / 100;

      const rapidL3 = levelIndex === 2 && captureMode === 'rapid';
      const acceptableError = rapidL3 ? 18 : cfg.lockToleranceMeters;
      let hasIonoObservation = false;
      for (let i = 0; i < selectedScratch.length; i++) {
        if (selectedScratch[i].ionoAffected) {
          hasIonoObservation = true;
          break;
        }
      }
      canLockNow =
        selectedScratch.length >= 4 &&
        computedGeometryScore <= cfg.geometryScoreLimit &&
        computedErrorMeters <= acceptableError &&
        (rapidL3 || (mpErrM === 0 && (!hasIonoObservation || dualFreqEnabled)));
    }

    function attemptLockFix(): void {
      if (finished || paused || !activeTarget) return;
      const cfg = getCfg();
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);
      const tPos = getTargetCanvasPosInto(mr, tmpTargetPos);
      const selected = sats.filter((s) => s.selected);
      const rapidL3 = levelIndex === 2 && captureMode === 'rapid';

      if (precisionCaptureActive) {
        precisionCaptureActive = false;
        precisionCaptureProgress = 0;
        addNote(tPos.x, tPos.y - 26, '稳定观测已取消；可重新调整后开始精测', '#fbbf24');
        updateDeckButtons();
        return;
      }

      if (selected.length < 4) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, `一般三维定位至少需要 4 颗卫星；当前已选 ${selected.length} 颗`, '#fbbf24');
        return;
      }
      const usable = selected.filter(
        (s) => !s.terrainBlocked && !(levelIndex === 1 && multipathFilterEnabled && s.multipath)
      );
      if (usable.length < 4) {
        host.audio.playWarning();
        const issue = selected.some((s) => s.terrainBlocked) ? '地形遮挡' : '异常观测筛查';
        addNote(tPos.x, tPos.y - 26, `${issue}后只剩 ${usable.length} 颗可用星；补选晴空卫星或换路线`, '#f59e0b');
        return;
      }
      if (!rapidL3 && selected.some((s) => s.multipath && !(levelIndex === 1 && multipathFilterEnabled))) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, '存在高楼多径观测；启用筛查或改选无遮挡卫星', '#f59e0b');
        pushThrottledToast(
          'mp-warn',
          '多径会拉偏测距观测。可以逐颗取消异常星，或启用筛查并确认仍有至少 4 颗可用星。',
          'caution',
          '城市多径原理',
          10
        );
        return;
      }
      if (!rapidL3 && selected.some((s) => s.ionoAffected) && !dualFreqEnabled) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, '观测穿过电离层扰动区；可按 Q 启用双频组合减弱一阶延迟', '#f59e0b');
        return;
      }
      if (computedGeometryScore > cfg.geometryScoreLimit) {
        host.audio.playWarning();
        addNote(tPos.x, tPos.y - 26, `卫星几何分布不佳 (${computedGeometryScore})；更换星组或等待构型变化`, '#fbbf24');
        return;
      }
      const acceptableError = rapidL3 ? 18 : cfg.lockToleranceMeters;
      if (computedErrorMeters > acceptableError) {
        host.audio.playWarning();
        const hint =
          activeTarget.initialClockBiasNs + userClockOffsetNs > 0
            ? '测距圆偏大，按 A 或向左调钟差收拢圆弧！'
            : '测距圆偏小，按 D 或向右调钟差收拢圆弧！';
        addNote(tPos.x, tPos.y - 26, hint, '#fbbf24');
        return;
      }

      if (levelIndex === 2 && captureMode === 'precision') {
        precisionCaptureActive = true;
        precisionCaptureProgress = 0;
        host.audio.playClick();
        addNote(tPos.x, tPos.y - 26, '精测开始：维持观测质量，累积 1.6 秒稳定样本', '#38BDF8');
        updateDeckButtons();
        return;
      }

      commitFix(precisionCaptureActive);
    }

    function commitFix(isPrecision: boolean): void {
      if (!activeTarget) return;
      const cfg = getCfg();
      const { width, height } = hi.getSize();
      const mr = getMapRect(width, height);
      const tPos = getTargetCanvasPosInto(mr, tmpTargetPos);
      fixesDone++;
      combo++;
      bestErrorMeters = Math.min(bestErrorMeters, computedErrorMeters);
      if (levelIndex === 1 && multipathFilterEnabled) {
        for (let i = 0; i < sats.length; i++) {
          if (sats[i].selected && sats[i].multipath) filteredObservationCount++;
        }
      }
      if (levelIndex === 2) {
        if (isPrecision) precisionFixes++;
        else rapidFixes++;
      }
      const precisionBonus = isPrecision ? (computedErrorMeters <= 0.8 ? 140 : 80) : 20;
      const gain = 200 + precisionBonus + Math.round(activeTarget.patience * 3) + (combo - 1) * 35;
      score += gain;
      lockFlashTimer = 0.8;
      precisionCaptureActive = false;
      precisionCaptureProgress = 0;

      host.audio.playLock();
      particles.burst(tPos.x, tPos.y, 20, '#22c55e', 110, 0.55);
      addNote(
        tPos.x,
        tPos.y - 30,
        isPrecision
          ? `稳定精测 ${computedErrorMeters.toFixed(2)}m · +${gain}`
          : levelIndex === 2
          ? `快速交付 ${computedErrorMeters.toFixed(1)}m（低精度）· +${gain}`
          : `定位交付 ${computedErrorMeters.toFixed(2)}m · +${gain}`,
        isPrecision ? '#4ade80' : '#38BDF8'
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
        if (missedFixes === 0 && bestErrorMeters <= 1.2 && (levelIndex !== 2 || precisionFixes === fixesDone)) {
          stars = 3;
        } else if (missedFixes <= 1) {
          stars = 2;
        } else {
          stars = 1;
        }
      }

      const cards = [
        {
          title: '卫星几何与接收机钟差：为什么一般需要至少 4 颗？',
          gameAction:
            '你根据可用卫星和空间分布调整观测组合，并校准教学模型中的接收机钟差，完成搜救区域定位。',
          realStationFact:
            '一般三维伪距定位要同时估计接收机的三维坐标和接收机钟差，因此至少需要 4 颗卫星的观测。实际解算还会受到卫星几何、遮挡、多径和大气延迟等影响。',
          realData: '本关的轨迹、误差和几何评分均为教学模拟，不代表实时北斗星历或服务精度。',
          codexId: 'gnss-trilateration',
        },
        {
          title: '城市峡谷：多径与异常观测筛查',
          gameAction:
            '你在移动目标周围比较观测质量，并通过筛查或重新选星降低反射信号对位置估计的影响。',
          realStationFact:
            '反射路径比直达路径更长，会造成伪距偏差。双频组合针对的是一阶电离层延迟，不能消除建筑物反射；筛除可疑观测也需要确认剩余观测数量和几何仍足以定位。',
          realData: '本关的“异常观测筛查”是简化教学机制，不是完整接收机完整性监测算法。',
          codexId: 'gnss-atomic-clock',
        },
        {
          title: '双频组合与稳定观测：速度和质量的取舍',
          gameAction:
            '你在港区目标间选择快速坐标交付或保持观测质量进行稳定精测，并在电离层扰动时使用双频组合。',
          realStationFact:
            '双频观测可以构造消除一阶电离层项的组合，但不能消除多径、遮挡或所有大气误差。游戏里的稳定观测累计时间是教学抽象，不代表 RTK 或厘米级解算。',
          realData: 'B1C + B2a 在此作为教学型双频组合示例；精度数字和采样窗口均为游戏参数。',
          codexId: 'gnss-multipath',
        },
      ];

      const result: GameResult = {
        levelIndex,
        won,
        stars,
        score,
        summary: won
          ? levelIndex === 2
            ? `完成「${META.levels[levelIndex].name}」定位任务：交付 ${fixesDone}/${cfg.targetFixes} 个目标，其中稳定精测 ${precisionFixes} 次、快速巡测 ${rapidFixes} 次；最低模拟误差 ${bestErrorMeters.toFixed(2)} m。`
            : `完成「${META.levels[levelIndex].name}」定位任务：成功交付 ${fixesDone}/${cfg.targetFixes} 个目标，最低模拟误差 ${bestErrorMeters.toFixed(2)} m。`
          : reason ?? `定位窗口结束：已交付 ${fixesDone}/${cfg.targetFixes} 个目标。检查可用卫星数、几何分布与观测质量后再提交。`,
        metrics: [
          {
            label: '完成坐标交付',
            value: `${fixesDone} / ${cfg.targetFixes} 个`,
            status: won ? 'nominal' : 'caution',
          },
          {
            label: '最低模拟误差',
            value: bestErrorMeters < 50 ? `${bestErrorMeters.toFixed(2)} m` : '—',
            status: bestErrorMeters <= 1.2 ? 'nominal' : 'info',
          },
          {
            label: '卫星几何分布评分',
            value: computedGeometryScore < 9 ? computedGeometryScore.toFixed(2) : '—',
            status: computedGeometryScore <= cfg.geometryScoreLimit ? 'nominal' : 'caution',
          },
          {
            label: '超时失联目标',
            value: `${missedFixes} 次`,
            status: missedFixes === 0 ? 'nominal' : 'caution',
          },
          {
            label: levelIndex === 1 ? '筛除多径观测' : levelIndex === 0 ? '采用开阔山脊路线' : '稳定精测交付',
            value:
              levelIndex === 1
                ? `${filteredObservationCount} 次`
                : levelIndex === 0
                ? `${ridgeRoutesUsed} 次`
                : `${precisionFixes} / ${fixesDone} 次`,
            status:
              levelIndex === 2 && precisionFixes < fixesDone
                ? 'caution'
                : levelIndex === 1 && filteredObservationCount > 0
                ? 'nominal'
                : 'info',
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
      btnClockMinus.textContent = '钟差− A';
      btnClockMinus.title = '减小接收机时钟偏移，收紧测距圆弧 (长按 A 或向上滚轮)';
      btnClockMinus.addEventListener('pointerdown', () => keysHeld.add('a'));
      btnClockMinus.addEventListener('pointerup', () => keysHeld.delete('a'));
      btnClockMinus.addEventListener('pointerleave', () => keysHeld.delete('a'));

      btnClockPlus = document.createElement('button');
      btnClockPlus.type = 'button';
      btnClockPlus.className = 'deck-ctrl-btn';
      btnClockPlus.textContent = '钟差+ D';
      btnClockPlus.title = '增大接收机时钟偏移，外扩测距圆弧 (长按 D 或向下滚轮)';
      btnClockPlus.addEventListener('pointerdown', () => keysHeld.add('d'));
      btnClockPlus.addEventListener('pointerup', () => keysHeld.delete('d'));
      btnClockPlus.addEventListener('pointerleave', () => keysHeld.delete('d'));

      btnDualFreq = document.createElement('button');
      btnDualFreq.type = 'button';
      btnDualFreq.className = 'deck-ctrl-btn';
      btnDualFreq.textContent = '双频 Q';
      btnDualFreq.title = '使用 B1C + B2a 教学型双频组合，减弱一阶电离层延迟；不消除多径 (Q)';
      btnDualFreq.style.display = cfg.hasIono ? '' : 'none';
      btnDualFreq.addEventListener('click', () => {
        dualFreqEnabled = !dualFreqEnabled;
        host.audio.playSwitch();
        updateDeckButtons();
      });

      btnLock = document.createElement('button');
      btnLock.type = 'button';
      btnLock.className = 'deck-ctrl-btn is-gold';
      btnLock.textContent = '提交坐标 Spc';
      btnLock.title = '当可用卫星数、几何与模拟误差满足当前方案时按 Space 提交坐标';
      btnLock.addEventListener('click', () => attemptLockFix());

      btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.className = 'deck-ctrl-btn';
      btnClear.textContent = '清空 E';
      btnClear.title = '取消全部已选卫星重新构建几何构型 (E)';
      btnClear.addEventListener('click', () => {
        for (let i = 0; i < sats.length; i++) sats[i].selected = false;
        host.audio.playSwitch();
      });

      btnRoute = document.createElement('button');
      btnRoute.type = 'button';
      btnRoute.className = 'deck-ctrl-btn';
      btnRoute.style.display = levelIndex === 0 ? '' : 'none';
      btnRoute.title = '选择开阔山脊路线：减少地形遮挡，但消耗 8 秒搜救窗口';
      btnRoute.addEventListener('click', () => {
        if (finished || paused || routeChoiceLocked || !activeTarget) return;
        routeMode = 'ridge';
        routeChoiceLocked = true;
        const { width, height } = hi.getSize();
        const mr = getMapRect(width, height);
        if (!activeTarget.routePenaltyPaid) {
          activeTarget.patience = Math.max(4, activeTarget.patience - 8);
          activeTarget.routePenaltyPaid = true;
        }
        ridgeRoutesUsed++;
        addNote(mr.cx, mr.cy, '已改走山脊绕行：窗口 −8s，地形遮挡门限降低', '#38BDF8');
        host.audio.playSwitch();
        updateDeckButtons();
      });

      btnMultipathFilter = document.createElement('button');
      btnMultipathFilter.type = 'button';
      btnMultipathFilter.className = 'deck-ctrl-btn';
      btnMultipathFilter.style.display = levelIndex === 1 ? '' : 'none';
      btnMultipathFilter.title = '将已识别的楼宇多径观测排除在解算之外；确认剩余可用卫星不少于 4 颗';
      btnMultipathFilter.addEventListener('click', () => {
        multipathFilterEnabled = !multipathFilterEnabled;
        host.audio.playSwitch();
        updateDeckButtons();
      });

      btnCaptureMode = document.createElement('button');
      btnCaptureMode.type = 'button';
      btnCaptureMode.className = 'deck-ctrl-btn';
      btnCaptureMode.style.display = levelIndex === 2 ? '' : 'none';
      btnCaptureMode.title = '快速巡测可较快交付但误差容许更大；稳定精测须持续保持合格观测';
      btnCaptureMode.addEventListener('click', () => {
        if (precisionCaptureActive) {
          precisionCaptureActive = false;
          precisionCaptureProgress = 0;
        }
        captureMode = captureMode === 'rapid' ? 'precision' : 'rapid';
        host.audio.playSwitch();
        updateDeckButtons();
      });

      deck.append(
        btnClockMinus,
        btnClockPlus,
        btnDualFreq,
        btnLock,
        btnClear,
        btnRoute,
        btnMultipathFilter,
        btnCaptureMode
      );
      updateDeckButtons(true);
    }

    function updateDeckButtons(force = false): void {
      if (btnDualFreq && btnDualFreq.style.display !== 'none') {
        const nextCls = dualFreqEnabled ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        const nextTxt = dualFreqEnabled ? '双频已启 Q' : '双频 Q';
        if (force || nextCls !== lastDualCls) { btnDualFreq.className = nextCls; lastDualCls = nextCls; }
        if (force || nextTxt !== lastDualTxt) { btnDualFreq.textContent = nextTxt; lastDualTxt = nextTxt; }
      }
      if (btnLock) {
        const nextCls = canLockNow ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn is-gold';
        const nextTxt = precisionCaptureActive
          ? `精测 ${Math.round(precisionCaptureProgress * 100)}% Spc`
          : levelIndex === 2 && captureMode === 'precision'
          ? '开始精测 Spc'
          : canLockNow
          ? levelIndex === 2
            ? '快速交付 Spc'
            : '可锁定 Spc'
          : '提交坐标 Spc';
        if (force || nextCls !== lastLockCls) { btnLock.className = nextCls; lastLockCls = nextCls; }
        if (force || nextTxt !== lastLockTxt) { btnLock.textContent = nextTxt; lastLockTxt = nextTxt; }
      }
      if (btnRoute && btnRoute.style.display !== 'none') {
        const nextTxt = routeChoiceLocked ? '路线已锁定' : '山脊绕行 −8s';
        const nextCls = routeMode === 'ridge' ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        if (force || routeChoiceLocked !== lastRouteDis) { btnRoute.disabled = routeChoiceLocked; lastRouteDis = routeChoiceLocked; }
        if (force || nextTxt !== lastRouteTxt) { btnRoute.textContent = nextTxt; lastRouteTxt = nextTxt; }
        if (force || nextCls !== lastRouteCls) { btnRoute.className = nextCls; lastRouteCls = nextCls; }
      }
      if (btnMultipathFilter && btnMultipathFilter.style.display !== 'none') {
        const nextCls = multipathFilterEnabled ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        const nextTxt = multipathFilterEnabled ? '多径筛查✓' : '多径筛查';
        if (force || nextCls !== lastMpCls) { btnMultipathFilter.className = nextCls; lastMpCls = nextCls; }
        if (force || nextTxt !== lastMpTxt) { btnMultipathFilter.textContent = nextTxt; lastMpTxt = nextTxt; }
      }
      if (btnCaptureMode && btnCaptureMode.style.display !== 'none') {
        const nextCls = captureMode === 'precision' ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        const nextTxt = captureMode === 'precision' ? '稳定精测' : '快速巡测';
        if (force || nextCls !== lastCapCls) { btnCaptureMode.className = nextCls; lastCapCls = nextCls; }
        if (force || nextTxt !== lastCapTxt) { btnCaptureMode.textContent = nextTxt; lastCapTxt = nextTxt; }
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
      precisionFixes = 0;
      rapidFixes = 0;
      filteredObservationCount = 0;
      routeMode = 'valley';
      ridgeRoutesUsed = 0;
      routeChoiceLocked = false;
      multipathFilterEnabled = false;
      captureMode = 'rapid';
      precisionCaptureActive = false;
      precisionCaptureProgress = 0;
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
          label: `北斗 0${i + 1}`,
          orbitAngle: angle,
          orbitSpeed: (highElev ? 0.095 : -0.072) * cfg.satSpeedScale,
          orbitRxFactor: highElev ? 0.43 : 0.45,
          orbitRyFactor: highElev ? 0.41 : 0.43,
          elevationDeg: highElev ? 66 + (i % 3) * 5 : 26 + (i % 3) * 7,
          selected: false,
          x: 0,
          y: 0,
          multipath: false,
          ionoAffected: false,
          terrainBlocked: false,
          multipathBiasPx: 0,
          ionoBiasPx: 0,
          reflectPt: { x: 0, y: 0 },
        });
      }
      // L1 pre-select three observations; players inspect the skyplot and add at least one more.
      if (levelIndex === 0 && sats.length >= 6) {
        sats[0].selected = true;
        sats[2].selected = true;
        sats[4].selected = true;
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
          value: '需 4 颗可用星',
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm3',
          label: '卫星几何分布评分',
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
      const r = hi.getRect();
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
            if (curSel >= 5) {
              host.audio.playWarning();
                addNote(sat.x, sat.y - 24, '最多同时跟踪 5 颗星，请先取消一颗', '#fbbf24');
            } else {
              sat.selected = true;
              host.audio.playClick();
            }
          }
          return;
        }
      }

      // 3. Clicking the locked target crosshair also triggers lock!
      if (canLockNow && activeTarget) {
        const tp = getTargetCanvasPosInto(mr, tmpTargetPos);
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
      const nextCur = hoveredSatId ? 'pointer' : onVernier ? 'ew-resize' : 'default';
      if (lastCursor !== nextCur) {
        lastCursor = nextCur;
        canvas.style.cursor = nextCur;
      }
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

      // Advance orbiting BeiDou satellites smoothly around map perimeter (aligned with mapH = mr.h - 54)
      const rx = mr.w * 0.43;
      const ry = (mr.h - 54) * 0.41;
      for (let i = 0; i < sats.length; i++) {
        const sat = sats[i];
        sat.orbitAngle += sat.orbitSpeed * dt;
        sat.x = mr.cx + Math.cos(sat.orbitAngle) * rx * (sat.orbitRxFactor / 0.44);
        sat.y = mr.cy + Math.sin(sat.orbitAngle) * ry * (sat.orbitRyFactor / 0.42);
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
          const tp = getTargetCanvasPosInto(mr, tmpTargetPos);
          addNote(tp.x, tp.y - 24, `${activeTarget.title} 信标超时失联`, '#FF3B30');
          host.audio.playCritical();
          spawnNextTarget();
        }
      }

      const prevLock = canLockNow;
      computeFixAndMetrics(mr);
      if (!prevLock && canLockNow) {
        host.audio.playBeep(960, 0.08);
      }
      if (precisionCaptureActive) {
        if (canLockNow) {
          precisionCaptureProgress = Math.min(1, precisionCaptureProgress + dt / 1.6);
          if (precisionCaptureProgress >= 1) commitFix(true);
        } else {
          precisionCaptureProgress = Math.max(0, precisionCaptureProgress - dt * 0.9);
          if (precisionCaptureProgress <= 0) {
            precisionCaptureActive = false;
            addNote(mr.cx, mr.y + 28, '观测质量中断，稳定样本已清零；调整后可重新精测', '#f59e0b');
          }
        }
      }

      particles.update(dt);
      for (let i = notes.length - 1; i >= 0; i--) {
        notes[i].y += notes[i].vy * dt;
        notes[i].life -= dt;
        if (notes[i].life <= 0) notes.splice(i, 1);
      }

      // Throttled Top-Right Telemetry (~10Hz; eliminates 60Hz DOM writes)
      hudSyncAccum += dt;
      if (hudSyncAccum >= 0.09) {
        hudSyncAccum = 0;
        host.hud.updateMetric('m1', {
          value: `${fixesDone} / ${cfg.targetFixes}`,
          ratio: fixesDone / cfg.targetFixes,
          status: fixesDone >= cfg.targetFixes ? 'nominal' : 'info',
        });
        host.hud.updateMetric('m2', {
          value: selectedScratch.length < 4 ? `可用 ${selectedScratch.length}/4星` : `${computedErrorMeters.toFixed(1)}m · ${selectedScratch.length}星`,
          ratio: selectedScratch.length < 4 ? selectedScratch.length / 4 : clamp(1 - computedErrorMeters / 18, 0.05, 1),
          status:
            selectedScratch.length < 4
              ? 'info'
              : canLockNow
              ? 'nominal'
              : computedErrorMeters <= cfg.lockToleranceMeters * 2
              ? 'caution'
              : 'critical',
        });
        host.hud.updateMetric('m3', {
          value: selectedScratch.length < 4 ? '—' : `${computedGeometryScore.toFixed(2)}`,
          ratio: selectedScratch.length < 4 ? 0 : clamp(1 - (computedGeometryScore - 1.2) / 4, 0.08, 1),
          status: selectedScratch.length < 4 ? 'info' : computedGeometryScore <= cfg.geometryScoreLimit ? 'nominal' : 'caution',
        });
        host.hud.updateMetric('m4', {
          value: `${activeTarget ? Math.ceil(activeTarget.patience) : 0}s / ${Math.ceil(timeLeft)}s`,
          ratio: timeLeft / cfg.timeLimit,
          status: timeLeft <= 20 ? 'critical' : timeLeft <= 38 ? 'caution' : 'nominal',
        });
        updateDeckButtons();
      }
    }

    // =========================================================================
    // CANVAS RENDERING — ENDFIELD + SPACEX FUI CARTOGRAPHIC GNSS RADAR COMMAND
    // =========================================================================

    function ensureStaticMapCache(w: number, h: number, mr: MapRect): HTMLCanvasElement {
      const dpr = hi.getDpr();
      const key = `${w}x${h}_${dpr}_${levelIndex}`;
      if (staticMapCache && staticMapKey === key) return staticMapCache;

      const c = staticMapCache ?? document.createElement('canvas');
      c.width = Math.ceil(w * dpr);
      c.height = Math.ceil(h * dpr);
      const g = c.getContext('2d', { alpha: false })!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cfg = getCfg();
      const mapH = mr.h - 54;

      // 1. Matte deep-space charcoal (#090B0E)
      g.fillStyle = '#090B0E';
      g.fillRect(0, 0, w, h);

      // 2. Main Architectural FUI Map Viewport
      g.fillStyle = '#0B0E13';
      g.fillRect(mr.x, mr.y, mr.w, mapH);
      g.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      g.lineWidth = 1;
      g.strokeRect(mr.x, mr.y, mr.w, mapH);

      g.save();
      g.beginPath();
      g.rect(mr.x, mr.y, mr.w, mapH);
      g.clip();

      // Precision 1px Lat/Lon Grid
      g.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      g.lineWidth = 1;
      const gStep = 64;
      g.beginPath();
      for (let gx = mr.x + gStep; gx < mr.x + mr.w; gx += gStep) {
        g.moveTo(gx, mr.y);
        g.lineTo(gx, mr.y + mapH);
      }
      for (let gy = mr.y + gStep; gy < mr.y + mapH; gy += gStep) {
        g.moveTo(mr.x, gy);
        g.lineTo(mr.x + mr.w, gy);
      }
      g.stroke();

      // Crisp Left Latitude Scale (13px, 0.78 alpha, batched ticks)
      g.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      g.beginPath();
      for (let row = 1; row <= 4; row++) {
        const ty = mr.y + (mapH * row) / 5;
        g.moveTo(mr.x + 4, ty);
        g.lineTo(mr.x + 9, ty);
      }
      g.stroke();

      g.font = GNSS_FONT_LAT;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillStyle = 'rgba(255, 255, 255, 0.78)';
      for (let row = 1; row <= 4; row++) {
        const ty = mr.y + (mapH * row) / 5;
        const lat = (40.15 - row * 0.09).toFixed(2);
        g.fillText(`${lat}°N`, mr.x + 13, ty);
      }

      // 3. Static Map Environment Features
      if (cfg.mapStyle === 'mountain') {
        g.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        g.lineWidth = 1;
        for (let pIdx = 0; pIdx < 2; pIdx++) {
          const px = mr.x + mr.w * (pIdx === 0 ? 0.28 : 0.7);
          const py = mr.y + mapH * (pIdx === 0 ? 0.36 : 0.62);
          const pr = pIdx === 0 ? 96 : 108;
          for (let ring = 1; ring <= 4; ring++) {
            g.beginPath();
            g.ellipse(px, py, pr * (ring / 4), pr * 0.68 * (ring / 4), 0.35, 0, Math.PI * 2);
            g.stroke();
          }
        }
        g.strokeStyle = 'rgba(56, 189, 248, 0.30)';
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(mr.x, mr.y + mapH * 0.78);
        g.bezierCurveTo(
          mr.x + mr.w * 0.3,
          mr.y + mapH * 0.66,
          mr.x + mr.w * 0.65,
          mr.y + mapH * 0.86,
          mr.x + mr.w,
          mr.y + mapH * 0.72
        );
        g.stroke();
      } else {
        g.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(mr.x + mr.w * 0.48, mr.y);
        g.lineTo(mr.x + mr.w * 0.48, mr.y + mapH);
        g.moveTo(mr.x, mr.y + mapH * 0.48);
        g.lineTo(mr.x + mr.w, mr.y + mapH * 0.48);
        g.stroke();

        const bldgHatch = getHatchingPattern(g, 'rgba(255, 255, 255, 0.14)', 8, 1, 'rgba(18, 22, 30, 0.92)');
        for (let i = 0; i < CBD_BUILDINGS.length; i++) {
          const b = CBD_BUILDINGS[i];
          const bx = mr.x + b.nx * mr.w;
          const by = mr.y + b.ny * mapH;
          const bw = b.nw * mr.w;
          const bh = b.nh * mapH;

          g.fillStyle = 'rgba(0, 0, 0, 0.45)';
          g.fillRect(bx + 4, by + 4, bw, bh);
          g.fillStyle = bldgHatch ?? '#12161E';
          g.fillRect(bx, by, bw, bh);
          g.strokeStyle = 'rgba(255, 255, 255, 0.30)';
          g.lineWidth = 1;
          g.strokeRect(bx, by, bw, bh);

          drawFuiTag(g, bx + bw * 0.5, by + bh * 0.5, `高楼 ${b.heightFloors}F`, '#f1f5f9', 'center', GNSS_FONT_TAG, 0.88);
        }
      }

      // Sky-View Satellite Orbital Track Ring (1px hairline)
      g.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      g.lineWidth = 1;
      g.setLineDash(FUI_DASH_FINE);
      g.beginPath();
      g.ellipse(mr.cx, mr.cy, mr.w * 0.43, mapH * 0.41, 0, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash(FUI_DASH_NONE);
      g.restore();

      // Centered Top Skyplot Header cleanly above map border (crisp 13.5px)
      g.fillStyle = 'rgba(255, 255, 255, 0.84)';
      g.font = GNSS_FONT_TAG;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.fillText('北斗导航教学星空图 · 卫星轨迹与目标区均为模拟示意', mr.cx, mr.y - 6);

      // Static Vernier bar backdrop, track & ticks
      g.fillStyle = 'rgba(9, 11, 14, 0.88)';
      g.fillRect(mr.vernierX, mr.vernierY, mr.vernierW, mr.vernierH);
      const trackX = mr.vernierX + 18;
      const trackW = mr.vernierW - 36;
      const trackY = mr.vernierY + 31;
      g.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(trackX, trackY);
      g.lineTo(trackX + trackW, trackY);
      g.stroke();

      g.beginPath();
      for (let t = -4; t <= 4; t++) {
        const tx = trackX + ((t + 4) / 8) * trackW;
        g.moveTo(tx, trackY - 4);
        g.lineTo(tx, trackY + 4);
      }
      g.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      g.lineWidth = 1;
      g.stroke();

      g.fillStyle = 'rgba(255, 255, 255, 0.86)';
      g.font = GNSS_FONT_VERNIER;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText('接收机钟差调节（拖动 / 滚轮 / A·D）', mr.vernierX + 12, mr.vernierY + 5);

      staticMapCache = c;
      staticMapKey = key;
      return c;
    }

    function drawCartographicMap(w: number, h: number, mr: MapRect): void {
      const cfg = getCfg();
      const mapH = mr.h - 54;

      // 1. 1-Blit Static Map Base (grid, lat ruler, terrain/buildings, orbital track, vernier chrome)
      const cached = ensureStaticMapCache(w, h, mr);
      ctx.drawImage(cached, 0, 0, w, h);

      if (!isLowPerf()) {
        ctx.globalAlpha = 0.22;
        starfield.draw(ctx, w, h, elapsed, elapsed * 0.25, 0, false);
        ctx.globalAlpha = 1;
      }

      ctx.save();
      ctx.save();
      ctx.beginPath();
      ctx.rect(mr.x, mr.y, mr.w, mapH);
      ctx.clip();

      // Dynamic Mountain Route Lines (L1)
      if (cfg.mapStyle === 'mountain' && activeTarget) {
        const targetX = mr.x + activeTarget.nx * mr.w;
        const targetY = mr.y + activeTarget.ny * mapH;
        for (let routeIndex = 0; routeIndex < 2; routeIndex++) {
          const routeKind = routeIndex === 0 ? 'valley' : 'ridge';
          const routePoints = MOUNTAIN_ROUTES[routeKind];
          const activeRoute = routeMode === routeKind;
          ctx.strokeStyle = activeRoute ? '#38BDF8' : 'rgba(255, 255, 255, 0.32)';
          ctx.lineWidth = activeRoute ? 2.2 : 1.1;
          ctx.setLineDash(activeRoute ? FUI_DASH_FINE : FUI_DASH_ALERT);
          ctx.beginPath();
          ctx.moveTo(mr.x + mr.w * 0.1, mr.y + mapH * 0.78);
          for (let pointIndex = 0; pointIndex < routePoints.length; pointIndex++) {
            ctx.lineTo(
              mr.x + routePoints[pointIndex].nx * mr.w,
              mr.y + routePoints[pointIndex].ny * mapH
            );
          }
          ctx.lineTo(targetX, targetY);
          ctx.stroke();
          ctx.setLineDash(FUI_DASH_NONE);
          const labelPoint = routePoints[0];
          drawFuiTag(
            ctx,
            mr.x + labelPoint.nx * mr.w,
            mr.y + labelPoint.ny * mapH - 12,
            routeKind === 'ridge' ? '山脊 · 少遮挡 / −8s' : '谷地 · 省时 / 遮挡多',
            activeRoute ? '#38BDF8' : 'rgba(255, 255, 255, 0.84)',
            'center',
            GNSS_FONT_LAT,
            0.86,
            activeRoute ? '#38BDF8' : undefined
          );
        }
      }

      // 4. Ionosphere Disturbance Fronts (Level 3 — cached hatching patterns)
      if (ionoFronts.length > 0) {
        for (let i = 0; i < ionoFronts.length; i++) {
          const fr = ionoFronts[i];
          const fx = mr.x + fr.nx * mr.w;
          const fy = mr.y + fr.ny * mapH;
          const frx = fr.rxNorm * mr.w;
          const fry = fr.ryNorm * mapH;
          const pat = dualFreqEnabled ? ionoClearHatch : ionoWarnHatch;
          const contourCol = dualFreqEnabled ? 'rgba(56, 189, 248, 0.52)' : 'rgba(255, 59, 48, 0.68)';
          const labelCol = dualFreqEnabled ? '#38BDF8' : '#FF5B52';

          if (pat) {
            ctx.fillStyle = pat;
            ctx.beginPath();
            ctx.ellipse(fx, fy, frx, fry, 0, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.strokeStyle = contourCol;
          ctx.lineWidth = 1;
          ctx.setLineDash(FUI_DASH_ISO_OUTER);
          ctx.beginPath();
          ctx.ellipse(fx, fy, frx, fry, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.setLineDash(FUI_DASH_ISO_INNER);
          ctx.beginPath();
          ctx.ellipse(fx, fy, frx * 0.62, fry * 0.62, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash(FUI_DASH_NONE);

          const flipL = fx + frx * 0.4 + 210 > mr.x + mr.w;
          const flipD = fy - fry * 0.72 < mr.y + 34;
          drawFuiLeader(
            ctx,
            fx + frx * (flipL ? -0.35 : 0.35),
            fy + fry * (flipD ? 0.55 : -0.72),
            flipL ? -14 : 14,
            flipD ? 14 : -14,
            160,
            labelCol,
            dualFreqEnabled ? '双频已减弱电离层延迟' : '[!] 电离层延迟区 · 按 Q 开双频',
            labelCol,
            GNSS_FONT_LAT
          );
        }
      }

      // 5. Trilateration Ranging Circles & 3-Layer Signal Lines
      const tPos = getTargetCanvasPosInto(mr, tmpTargetPos);
      const residualClockNs = activeTarget ? activeTarget.initialClockBiasNs + userClockOffsetNs : 0;
      const clockPxOffset = residualClockNs * 0.28;

      for (let i = 0; i < sats.length; i++) {
        const sat = sats[i];
        if (!sat.selected) continue;
        const trueDist = dist(sat.x, sat.y, tPos.x, tPos.y);
        const measuredR = Math.max(24, trueDist + clockPxOffset + sat.multipathBiasPx + sat.ionoBiasPx);
        const hasIssue = sat.terrainBlocked || sat.multipath || (sat.ionoAffected && !dualFreqEnabled);

        if ((sat.multipath || sat.terrainBlocked) && sat.reflectPt) {
          ctx.strokeStyle = sat.terrainBlocked ? '#FF9F43' : '#FF3B30';
          ctx.lineWidth = 1.4;
          ctx.setLineDash(FUI_DASH_ALERT);
          ctx.lineDashOffset = -elapsed * 26;
          ctx.beginPath();
          ctx.moveTo(sat.x, sat.y);
          ctx.lineTo(sat.reflectPt.x, sat.reflectPt.y);
          if (sat.multipath) ctx.lineTo(tPos.x, tPos.y);
          ctx.stroke();
          ctx.setLineDash(FUI_DASH_NONE);
          ctx.lineDashOffset = 0;

          ctx.fillStyle = sat.terrainBlocked ? '#FF9F43' : '#FF3B30';
          ctx.fillRect(sat.reflectPt.x - 3, sat.reflectPt.y - 3, 6, 6);
        } else {
          const haloCol = hasIssue
            ? 'rgba(255, 159, 67, 0.16)'
            : canLockNow
            ? 'rgba(255, 230, 0, 0.18)'
            : 'rgba(56, 189, 248, 0.15)';
          const coreCol = hasIssue
            ? 'rgba(255, 159, 67, 0.85)'
            : canLockNow
            ? '#FFFFFF'
            : 'rgba(255, 255, 255, 0.72)';
          const pulseCol = hasIssue ? '#FF9F43' : canLockNow ? '#FFE600' : '#38BDF8';
          drawFuiBeam3Layer(
            ctx,
            sat.x,
            sat.y,
            tPos.x,
            tPos.y,
            haloCol,
            coreCol,
            pulseCol,
            canLockNow ? 120 : 65,
            elapsed,
            4.2,
            1.2,
            2
          );
        }

        if (!sat.terrainBlocked) {
          ctx.strokeStyle = hasIssue
            ? 'rgba(255, 159, 67, 0.82)'
            : canLockNow
            ? 'rgba(255, 230, 0, 0.88)'
            : 'rgba(56, 189, 248, 0.56)';
          ctx.lineWidth = canLockNow ? 1.8 : 1.2;
          ctx.beginPath();
          ctx.arc(sat.x, sat.y, measuredR, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (physicsOverlay) {
          const mx = lerp(sat.x, tPos.x, 0.36);
          const my = lerp(sat.y, tPos.y, 0.36);
          const txt = sat.terrainBlocked
            ? '[!] 地形遮挡'
            : sat.multipath
            ? '[!] 多径反射偏差'
            : sat.ionoAffected && !dualFreqEnabled
            ? '[!] 电离层延迟'
            : '伪距观测';
          const col = hasIssue ? '#FF9F43' : canLockNow ? '#FFE600' : '#38BDF8';
          const flipL = mx + 130 > mr.x + mr.w;
          drawFuiLeader(
            ctx,
            mx,
            my,
            flipL ? -10 : 10,
            -10,
            92,
            col,
            txt,
            col,
            GNSS_FONT_LAT
          );
        }
      }

      // 6. Active Distress / Navigation Target & Estimated GNSS Fix Reticle
      if (activeTarget) {
        const pingR = 14 + ((elapsed * 20) % 24);
        const pingA = clamp(1 - (pingR - 14) / 24, 0, 1);
        ctx.strokeStyle = canLockNow
          ? `rgba(255, 230, 0, ${(pingA * 0.85).toFixed(2)})`
          : `rgba(255, 255, 255, ${(pingA * 0.45).toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tPos.x, tPos.y - pingR);
        ctx.lineTo(tPos.x + pingR, tPos.y);
        ctx.lineTo(tPos.x, tPos.y + pingR);
        ctx.lineTo(tPos.x - pingR, tPos.y);
        ctx.closePath();
        ctx.stroke();

        const targetCol = canLockNow ? '#FFE600' : '#FFFFFF';
        ctx.fillStyle = '#090B0E';
        ctx.strokeStyle = targetCol;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(tPos.x, tPos.y - 8);
        ctx.lineTo(tPos.x + 8, tPos.y);
        ctx.lineTo(tPos.x, tPos.y + 8);
        ctx.lineTo(tPos.x - 8, tPos.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = targetCol;
        ctx.beginPath();
        ctx.arc(tPos.x, tPos.y, 2.4, 0, Math.PI * 2);
        ctx.fill();

        const missionLabel = `${activeTarget.title} · ${Math.ceil(activeTarget.patience)}s`;
        drawFuiTag(
          ctx,
          tPos.x,
          tPos.y + 24,
          missionLabel,
          canLockNow ? '#FFE600' : '#FFFFFF',
          'center',
          GNSS_FONT_TAG,
          0.88,
          canLockNow ? '#FFE600' : 'rgba(255, 255, 255, 0.45)'
        );

        if (estimatedFix.valid) {
          const errR = clamp(computedErrorMeters * 4.5, 8, 56);
          ctx.save();
          ctx.translate(estimatedFix.x, estimatedFix.y);
          const fixCol = canLockNow ? '#FFE600' : '#38BDF8';
          ctx.strokeStyle = fixCol;
          ctx.lineWidth = canLockNow ? 1.8 : 1.2;
          ctx.beginPath();
          ctx.arc(0, 0, errR, 0, Math.PI * 2);
          ctx.stroke();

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
            drawCornerBrackets(ctx, errR + 6, errR + 6, 8, '#FFE600', 1.4);
            const flipLockL = estimatedFix.x + errR + 195 > mr.x + mr.w;
            drawFuiLeader(
              ctx,
              errR * (flipLockL ? -0.72 : 0.72),
              -errR * 0.72,
              flipLockL ? -14 : 14,
              -14,
              156,
              '#FFE600',
              `误差 ${computedErrorMeters.toFixed(2)}m · 按 Space 锁定`,
              '#FFE600',
              GNSS_FONT_TAG
            );
          }
          ctx.restore();
        }
      }

      // 7. Orbiting BeiDou Satellites (Corner Brackets + Radar Ring + 45° FUI Leader)
      for (let i = 0; i < sats.length; i++) {
        const sat = sats[i];
        const isHov = sat.id === hoveredSatId;
        const issue = sat.selected && (sat.terrainBlocked || sat.multipath || (sat.ionoAffected && !dualFreqEnabled));
        const satCol = issue
          ? sat.terrainBlocked ? '#FF9F43' : '#FF5B52'
          : isHov
          ? '#FFE600'
          : sat.selected
          ? '#38BDF8'
          : 'rgba(255, 255, 255, 0.56)';

        ctx.save();
        ctx.translate(sat.x, sat.y);

        drawRadarTickRing(
          ctx,
          23,
          sat.selected ? 'rgba(56, 189, 248, 0.18)' : 'rgba(255, 255, 255, 0.10)',
          sat.selected ? 'rgba(56, 189, 248, 0.38)' : 'rgba(255, 255, 255, 0.18)',
          12
        );
        drawCornerBrackets(ctx, 27, 13, 5, satCol, sat.selected || isHov ? 1.4 : 1);

        for (let wIdx = 0; wIdx < 2; wIdx++) {
          const sx = wIdx === 0 ? -22 : 8;
          ctx.fillStyle = '#12161E';
          ctx.fillRect(sx, -4.5, 14, 9);
          ctx.strokeStyle = issue ? sat.terrainBlocked ? '#FF9F43' : '#FF5B52' : sat.selected ? 'rgba(56, 189, 248, 0.80)' : 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx, -4.5, 14, 9);
        }

        ctx.fillStyle = '#1C212B';
        ctx.strokeStyle = satCol;
        ctx.lineWidth = 1.2;
        ctx.fillRect(-7, -7, 14, 14);
        ctx.strokeRect(-7, -7, 14, 14);

        ctx.fillStyle = issue ? sat.terrainBlocked ? '#FF9F43' : '#FF5B52' : sat.selected ? '#38BDF8' : '#E2E8F0';
        ctx.beginPath();
        ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
        ctx.fill();

        const flipLeft = sat.x + 178 > mr.x + mr.w;
        const flipDown = sat.y - 38 < mr.y + 18;
        drawFuiLeader(
          ctx,
          flipLeft ? -18 : 18,
          flipDown ? 10 : -10,
          flipLeft ? -12 : 12,
          flipDown ? 14 : -14,
          120,
          satCol,
          `${sat.label} · 仰角 ${sat.elevationDeg}°`,
          issue ? (sat.terrainBlocked ? '#FF9F43' : '#FF5B52') : '#FFFFFF',
          GNSS_FONT_TAG,
          sat.selected ? (sat.terrainBlocked ? '地形遮挡' : issue ? '信号待处理' : '测距跟踪中') : undefined,
          issue ? (sat.terrainBlocked ? '#FF9F43' : '#FF5B52') : '#7dd3fc',
          GNSS_FONT_SUB
        );

        ctx.restore();
      }

      ctx.restore(); // end map clip

      // ---- Dynamic Vernier Border, Thumb & Readout ----
      ctx.strokeStyle = canLockNow ? '#FFE600' : 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = canLockNow ? 1.5 : 1;
      ctx.strokeRect(mr.vernierX, mr.vernierY, mr.vernierW, mr.vernierH);

      const trackX = mr.vernierX + 18;
      const trackW = mr.vernierW - 36;
      const trackY = mr.vernierY + 31;
      const norm = clamp((userClockOffsetNs + 220) / 440, 0, 1);
      const thumbX = trackX + norm * trackW;
      ctx.fillStyle = canLockNow ? '#FFE600' : '#38BDF8';
      ctx.fillRect(thumbX - 5, trackY - 7, 10, 14);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1;
      ctx.strokeRect(thumbX - 5, trackY - 7, 10, 14);

      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = canLockNow ? '#FFE600' : '#FFFFFF';
      ctx.font = GNSS_FONT_VERNIER_VAL;
      const signStr = userClockOffsetNs >= 0 ? '+' : '';
      ctx.fillText(`补偿 ${signStr}${Math.round(userClockOffsetNs)} ns`, mr.vernierX + mr.vernierW - 12, mr.vernierY + 4);

      ctx.restore();
    }

    function drawNotes(): void {
      particles.draw(ctx);
      if (notes.length === 0) return;
      const { width } = hi.getSize();
      ctx.save();
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const a = clamp(n.life / (n.maxLife * 0.45), 0, 1);
        ctx.globalAlpha = a;
        const tw = measureCachedText(ctx, GNSS_FONT_TAG, n.text) + 16;
        const nx = clamp(n.x, tw * 0.5 + 16, width - tw * 0.5 - 16);
        drawFuiTag(ctx, nx, n.y - 8, n.text, n.color, 'center', GNSS_FONT_TAG, 0.90, n.color);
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
      rafId = requestAnimationFrame(loop);
      if (document.hidden) {
        lastTs = now;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (!paused && !finished) {
        stepSimulation(dt);
        renderFrame();
        needsRender = false;
      } else if (needsRender) {
        renderFrame();
        needsRender = false;
      }
    }

    initLevel(levelIndex);
    hudSyncAccum = 1;
    needsRender = true;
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
        hudSyncAccum = 1;
        needsRender = true;
        initLevel(nextLevel);
      },
      restart(): void {
        hudSyncAccum = 1;
        needsRender = true;
        initLevel(levelIndex);
      },
      setPaused(p: boolean): void {
        paused = p;
        needsRender = true;
      },
      setPhysicsOverlay(enabled: boolean): void {
        physicsOverlay = enabled;
        needsRender = true;
      },
    };
  },
};
