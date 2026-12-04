import { drawDebrisModel3D } from '../../core/aerospace-models';
import {
  clamp,
  computeSafeViewport,
  drawCornerBrackets,
  drawFuiBeam3Layer,
  drawFuiLeader,
  drawFuiTag,
  drawRadarTickRing,
  drawSolarPanelRect,
  drawVectorArrow,
  FONT_MONO_CN,
  FUI_DASH_ALERT,
  FUI_DASH_FINE,
  FUI_DASH_ISO_OUTER,
  FUI_DASH_NONE,
  lerp,
  measureCachedText,
  ParticleSystem,
  setupHiDPICanvas,
  StarfieldRenderer,
} from '../../core/canvas-utils';
import {
  drawTitaniumModule,
  getHatchingPattern,
} from '../../core/materials';
import { drawModelSprite } from '../../core/model-sprites';
import {
  estimatePhasingSafetyDistanceM,
  getSolarArrayProjectedAreaRatio,
  simulateShieldImpact,
} from './defense-model';
import { isLowPerf, reportFrameDelta } from '../../core/perf-profile';
import type {
  GameHostAPI,
  GameInstance,
  GameMeta,
  GameModule,
  GameResult,
  MetricStatus,
  ScienceComparison,
} from '../../core/game-interface';

interface DebrisTemplate {
  tArrival: number;
  alt: number;
  relSpeed: number; // km/s
  massGrams: number;
  redHalfAlt: number; // km
  yellowHalfAlt: number; // km
  label: string;
}

interface MicrometeoroidWindow {
  start: number;
  end: number;
  intensity: number;
  label: string;
}

interface DebrisEntity extends DebrisTemplate {
  id: number;
  passed: boolean;
  breachedRed: boolean;
  breachedYellow: boolean;
  closestDh: number;
  seed: number;
}

interface StormWindow {
  start: number;
  end: number;
  mult: number;
  label: string;
}

interface DebrisLevelConfig {
  duration: number;
  fuelPerBurn: number;
  deltaVPerBurn: number; // m/s
  baseDragKmPerSec: number;
  storms: StormWindow[];
  debris: DebrisTemplate[];
  micrometeoroids: MicrometeoroidWindow[];
  codexId: string;
}

const ALT_VIEW_MIN = 374;
const ALT_VIEW_MAX = 426;
const ALT_FLOOR = 380.0;
const ALT_CEIL = 425.0;
const RADAR_LEAD_SEC = 10.0;
const RADAR_TRAIL_SEC = 2.6;
const PREDICT_SEC = 8.4;

const LEVEL_CONFIGS: DebrisLevelConfig[] = [
  {
    duration: 42,
    fuelPerBurn: 4.4,
    deltaVPerBurn: 0.55,
    baseDragKmPerSec: 0.025,
    storms: [],
    codexId: 'debris-kinetic',
    micrometeoroids: [
      { start: 8, end: 16, intensity: 0.75, label: '稀疏微流星体流' },
    ],
    debris: [
      { tArrival: 9.2, alt: 400.0, relSpeed: 9.8, massGrams: 42, redHalfAlt: 2.3, yellowHalfAlt: 4.4, label: 'CZ 残骸-01' },
      { tArrival: 16.8, alt: 408.0, relSpeed: 10.6, massGrams: 18, redHalfAlt: 2.2, yellowHalfAlt: 4.3, label: '星载设备残片-02' },
      { tArrival: 24.4, alt: 393.5, relSpeed: 11.4, massGrams: 95, redHalfAlt: 2.4, yellowHalfAlt: 4.5, label: '末级碎片-03' },
      { tArrival: 31.8, alt: 404.5, relSpeed: 10.2, massGrams: 30, redHalfAlt: 2.3, yellowHalfAlt: 4.4, label: '运载器残片-04' },
      { tArrival: 38.6, alt: 398.5, relSpeed: 12.1, massGrams: 65, redHalfAlt: 2.4, yellowHalfAlt: 4.5, label: '整流罩片-05' },
    ],
  },
  {
    duration: 52,
    fuelPerBurn: 3.8,
    deltaVPerBurn: 0.55,
    baseDragKmPerSec: 0.04,
    storms: [],
    codexId: 'debris-hohmann',
    micrometeoroids: [
      { start: 10, end: 17, intensity: 0.8, label: '碎片云伴生微粒' },
      { start: 32, end: 39, intensity: 1.1, label: '高密度微粒区' },
    ],
    debris: [
      { tArrival: 8.2, alt: 400.5, relSpeed: 10.8, massGrams: 35, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '先导碎片' },
      // Cluster A: upper + lower -> thread middle ~401 km
      { tArrival: 14.8, alt: 413.5, relSpeed: 11.5, massGrams: 120, redHalfAlt: 2.4, yellowHalfAlt: 4.4, label: '星体残骸-A1' },
      { tArrival: 15.6, alt: 390.5, relSpeed: 10.4, massGrams: 75, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '星体残骸-A2' },
      // Cluster B: mid + low -> climb to ~413 km
      { tArrival: 22.4, alt: 401.5, relSpeed: 12.6, massGrams: 28, redHalfAlt: 2.3, yellowHalfAlt: 4.4, label: '解体云-B1' },
      { tArrival: 23.4, alt: 389.0, relSpeed: 11.1, massGrams: 82, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '解体云-B2' },
      // Cluster C: high + upper-mid -> dive to ~393 km
      { tArrival: 30.2, alt: 416.0, relSpeed: 13.1, massGrams: 54, redHalfAlt: 2.4, yellowHalfAlt: 4.4, label: '高速弹片-C1' },
      { tArrival: 31.1, alt: 405.5, relSpeed: 12.2, massGrams: 46, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '高速弹片-C2' },
      // Fast single low-mid shard
      { tArrival: 37.8, alt: 393.5, relSpeed: 13.8, massGrams: 16, redHalfAlt: 2.4, yellowHalfAlt: 4.4, label: '末级火箭碎片' },
      // Final Cluster D
      { tArrival: 44.2, alt: 414.5, relSpeed: 11.9, massGrams: 140, redHalfAlt: 2.4, yellowHalfAlt: 4.4, label: '云团末波-D1' },
      { tArrival: 45.2, alt: 390.5, relSpeed: 10.9, massGrams: 60, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '云团末波-D2' },
      { tArrival: 49.4, alt: 403.0, relSpeed: 12.4, massGrams: 40, redHalfAlt: 2.2, yellowHalfAlt: 4.1, label: '尾随残骸' },
    ],
  },
  {
    duration: 60,
    fuelPerBurn: 3.4,
    deltaVPerBurn: 0.6,
    baseDragKmPerSec: 0.04,
    storms: [],
    codexId: 'debris-drag',
    micrometeoroids: [
      { start: 8, end: 16, intensity: 1.0, label: '流星体活动增强区' },
      { start: 27, end: 37, intensity: 1.2, label: '混合碎片密集区' },
      { start: 46, end: 55, intensity: 1.35, label: '任务末段微粒流' },
    ],
    debris: [
      { tArrival: 9.0, alt: 402.0, relSpeed: 10.4, massGrams: 52, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '风暴前锋-01' },
      { tArrival: 16.0, alt: 412.5, relSpeed: 11.6, massGrams: 36, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '残骸-02' },
      { tArrival: 22.0, alt: 395.5, relSpeed: 12.2, massGrams: 85, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '残骸-03' },
      { tArrival: 23.2, alt: 415.5, relSpeed: 11.3, massGrams: 44, redHalfAlt: 2.2, yellowHalfAlt: 4.1, label: '残骸-04' },
      { tArrival: 30.0, alt: 403.5, relSpeed: 12.9, massGrams: 26, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '高速碎片-05' },
      { tArrival: 36.2, alt: 392.0, relSpeed: 10.9, massGrams: 110, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '低轨残骸-06' },
      { tArrival: 42.4, alt: 411.0, relSpeed: 13.4, massGrams: 22, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '卫星解体碎片-07' },
      { tArrival: 43.8, alt: 397.0, relSpeed: 11.8, massGrams: 70, redHalfAlt: 2.2, yellowHalfAlt: 4.1, label: '卫星解体碎片-08' },
      { tArrival: 50.6, alt: 406.5, relSpeed: 12.5, massGrams: 48, redHalfAlt: 2.3, yellowHalfAlt: 4.2, label: '高危碎片-09' },
      { tArrival: 56.4, alt: 395.0, relSpeed: 13.2, massGrams: 92, redHalfAlt: 2.3, yellowHalfAlt: 4.3, label: '末波残骸-10' },
    ],
  },
];

const SCIENCE_CARDS: Record<string, ScienceComparison> = {
  'debris-hohmann': {
    title: '可编目目标的轨道交会避碰',
    gameAction: '你用推进剂实施微小切向机动，改变交会几何关系；游戏中的短时间和位移经过压缩，用于表现“提前规划、改变相位”的原理。',
    realStationFact: '真实避碰决策使用目标轨道测定与协方差评估，还要考虑姿态、载人安全、对接计划和推进剂等约束。是否机动由任务规则与风险评估决定。',
    realData: '游戏模型：Δv 与等待时间估算相位间距；不等同于真实轨道传播或碰撞概率解算。',
    codexId: 'debris-hohmann',
  },
  'debris-kinetic': {
    title: '微小颗粒：统计风险与被动防护',
    gameAction: '你在未编目颗粒风险窗口提前切换教学姿态，降低了暴露面积；分层防护结构承受了部分模拟撞击。',
    realStationFact: 'Whipple 类屏蔽依靠外层使弹丸破碎扩散，并让间隔与后壁共同降低穿透风险。实际防护能力取决于结构、材料、速度和撞击角度。',
    realData: '动能随相对速度平方增长；游戏中的盾体能量阈值是教学参数，不代表真实空间站装甲指标。',
    codexId: 'debris-kinetic',
  },
  'debris-drag': {
    title: '撞击告警后的舱段状态管理',
    gameAction: '你识别了模拟舱段压力异常并执行隔离，避免局部损伤继续影响其他舱段。',
    realStationFact: '真实任务会结合压力遥测、设备告警与工程评估决定检查、隔离和维护步骤。这里的舱段连接及隔离按键属于简化教学情景。',
    realData: '完成条件：保持其他舱段压力，并及时隔离模拟受损舱段。',
    codexId: 'debris-drag',
  },
};

const META: GameMeta = {
  id: 'debris',
  number: '06',
  shortTitle: '轨道防护',
  title: '空间碎片与微流星体防护',
  enTitle: 'MMOD DEFENSE',
  moduleName: '测控与推进舱',
  genre: '在轨综合防护',
  tagline: '识别可跟踪残骸，防护未编目微粒，维持舱段完整与压力',
  accent: '#FFE600',
  hubAnchor: { x: 0.83, y: 0.78 },
  briefingSteps: [
    {
      title: '区分编目残骸与未编目微粒',
      desc: '雷达交会图只显示可跟踪的大型目标。微流星体和小碎片通常无法逐颗预警，黄色流量警报表示风险窗口即将到来。',
    },
    {
      title: '大型目标机动，小颗粒收拢太阳翼',
      desc: '对有预警时间的编目残骸，使用顺行/逆行 Δv 改变交会相位；微粒来袭窗口内启用“羽化”姿态，降低太阳翼的迎流投影面积。',
    },
    {
      title: '撞击后隔离泄漏舱段',
      desc: '防护盾不能保证挡住所有撞击。若舱压下降，选择告警舱段并隔离舱门，争取保住其他加压舱段；本关模型用于教学，不代表真实飞控规程。',
    },
  ],
  controlsHint: 'W/↑ 升轨 · S/↓ 降轨 · Space 圆化 · G 羽化 · I 隔离舱段',
  levels: [
    {
      index: 0,
      name: '微流星体防护演练',
      subtitle: '羽化姿态与被动防护',
      objective: '在微粒流窗口收拢太阳翼姿态，保护外部系统；同步处理一批可跟踪残骸交会',
    },
    {
      index: 1,
      name: '碎片云与多目标交会',
      subtitle: '机动规避与羽化协同',
      objective: '对编目目标提前实施轨道机动，在未编目微粒流中启用羽化并保留推进剂余量',
    },
    {
      index: 2,
      name: '混合威胁与舱压处置',
      subtitle: '多轮微粒流与撞击后隔离',
      objective: '应对编目残骸、微粒流和防护盾受损；发生舱压告警后及时隔离受损舱段',
    },
  ],
  codexIds: ['debris-kinetic', 'debris-hohmann', 'debris-drag'],
};

const GRID_ALTS = [380, 390, 400, 410, 420, 425];

export const debrisGame: GameModule = {
  meta: META,
  mount(canvasHost: HTMLElement, host: GameHostAPI): GameInstance {
    const canvasHandle = setupHiDPICanvas(canvasHost);
    const { canvas, ctx } = canvasHandle;
    const starfield = new StarfieldRenderer(160, 606);
    const particles = new ParticleSystem();

    let levelIndex = host.getLevel();
    let cfg = LEVEL_CONFIGS[levelIndex] ?? LEVEL_CONFIGS[0];
    let paused = host.isPaused();
    let physicsOverlay = host.hud.isPhysicsOverlayEnabled();
    let destroyed = false;
    let completed = false;
    let rafId = 0;
    let lastTs = performance.now();
    let animTime = 0;

    // Orbital state
    let elapsed = 0;
    let alt = 400.0; // km
    let vz = 0.0; // km/s (in sim time)
    let fuel = 100.0; // %
    let deltaVUsed = 0.0; // m/s
    let burnMode: 'none' | 'up' | 'down' | 'circ' = 'none';
    let burnTimer = 0;
    let burnCooldown = 0;
    let minAltSeen = 400.0;
    let maxAltSeen = 400.0;
    let redBreaches = 0;
    let yellowBreaches = 0;
    let cleanDodges = 0;
    let feathered = false;
    let shieldIntegrity = 100;
    let powerReserve = 100;
    const compartmentNames = ['天和核心舱', '问天实验舱', '梦天实验舱'];
    const compartmentPressure = [100, 100, 100];
    let selectedCompartment = 0;
    let leakCompartment = -1;
    let pressureLeakRate = 0;
    let pressureLossesContained = 0;
    let activeMicroWindow = -1;
    let impactAccumulator = 0;
    let currentMicroIntensity = 0;
    let currentMicroLabel = '';
    let currentStormLabel = '';
    let currentDragRate = 0;
    let screenShake = 0;
    let statusBanner: { text: string; color: string; timer: number } | null = null;
    let historyTrail: { t: number; alt: number }[] = [];
    let debrisList: DebrisEntity[] = [];

    // Radar layout & static offscreen scope cache (cropped to rW x rH to halve blit bandwidth)
    const radarRect = { left: 40, right: 800, top: 152, bottom: 600, stationX: 200 };
    let radarCacheCanvas: HTMLCanvasElement | null = null;
    let radarCacheRW = 0;
    let radarCacheRH = 0;
    let radarCacheStX = 0;
    let radarCacheDpr = 0;
    let radarCacheStorm = false;
    let radarCacheLow = false;
    let lastRenderedW = -1;
    let lastRenderedH = -1;
    let lastRenderedDpr = -1;
    let needsRender = true;
    let hudSyncTimer = 0;

    // Pre-cached hatching pattern for dynamic debris envelopes
    const debrisHatchPattern = getHatchingPattern(
      ctx,
      'rgba(255, 59, 48, 0.44)',
      7,
      1.1,
      'rgba(255, 59, 48, 0.07)'
    );

    // Pre-allocated predictive trajectory & step scratch buffers (zero per-frame GC)
    const predCount = Math.round(PREDICT_SEC / 0.12) + 1;
    const predPointsPool = Array.from({ length: predCount }, () => ({
      tau: 0,
      x: 0,
      y: 0,
      alt: 0,
      danger: false,
    }));
    const simStepScratch: {
      alt: number;
      vz: number;
      burnMode: 'none' | 'up' | 'down' | 'circ';
      burnTimer: number;
    } = { alt: 400, vz: 0, burnMode: 'none', burnTimer: 0 };
    const simPredScratch: {
      alt: number;
      vz: number;
      burnMode: 'none' | 'up' | 'down' | 'circ';
      burnTimer: number;
    } = { alt: 400, vz: 0, burnMode: 'none', burnTimer: 0 };
    const impactScratch = { valid: false, x: 0, y: 0, label: '' };
    const staticNoStorm = { mult: 1.0, label: '' };
    const stormScratch = { mult: 1.0, label: '' };

    // Tactile deck DOM refs & dirty-check cache
    let upBtnEl: HTMLButtonElement | null = null;
    let circBtnEl: HTMLButtonElement | null = null;
    let downBtnEl: HTMLButtonElement | null = null;
    let featherBtnEl: HTMLButtonElement | null = null;
    let isolateBtnEl: HTMLButtonElement | null = null;
    let compartmentSelectEl: HTMLSelectElement | null = null;
    let fuelChipEl: HTMLElement | null = null;
    let prevUpActive = false;
    let prevDownActive = false;
    let prevCircActive = false;
    let prevFeathered = false;
    let prevIsolateDisabled = true;
    let prevIsolateActive = false;
    let prevFuelChipText = '';
    let prevFuelChipColor = '';

    // Debounced toasts
    const toastTimestamps = new Map<string, number>();
    const pushDebouncedToast = (
      key: string,
      text: string,
      tone: MetricStatus = 'info',
      tag = '轨道测控科普',
      cooldownSec = 9
    ) => {
      const last = toastTimestamps.get(key) ?? -999;
      if (elapsed - last >= cooldownSec) {
        toastTimestamps.set(key, elapsed);
        host.hud.pushToast(text, tone, tag);
      }
    };

    const getStormInfo = (simTime: number): { mult: number; label: string } => {
      if (cfg.storms.length === 0) return staticNoStorm;
      let mult = 1.0;
      let label = '';
      for (let i = 0; i < cfg.storms.length; i++) {
        const s = cfg.storms[i];
        if (simTime >= s.start && simTime <= s.end) {
          const edgeIn = clamp((simTime - s.start) / 1.5, 0, 1);
          const edgeOut = clamp((s.end - simTime) / 1.5, 0, 1);
          const blend = Math.min(edgeIn, edgeOut);
          const m = lerp(1.0, s.mult, blend);
          if (m > mult) {
            mult = m;
            label = s.label;
          }
        }
      }
      stormScratch.mult = mult;
      stormScratch.label = label;
      return stormScratch;
    };

    const computeDragKmPerSec = (altKm: number, simTime: number): number => {
      const altScale = Math.exp(-clamp(altKm - ALT_FLOOR, 0, 48) / 18);
      const { mult } = getStormInfo(simTime);
      return cfg.baseDragKmPerSec * (0.68 + 0.85 * altScale) * mult;
    };

    // Exact forward kinematics step shared by live sim and 8.4s predictor
    const integrateOrbitalStep = (
      state: { alt: number; vz: number; burnMode: 'none' | 'up' | 'down' | 'circ'; burnTimer: number },
      simTime: number,
      dt: number
    ) => {
      if (state.burnTimer > 0) {
        const activeDt = Math.min(dt, state.burnTimer);
        if (state.burnMode === 'up') {
          state.vz = clamp(state.vz + 6.9 * activeDt, -5.8, 5.8);
        } else if (state.burnMode === 'down') {
          state.vz = clamp(state.vz - 6.9 * activeDt, -5.8, 5.8);
        } else if (state.burnMode === 'circ') {
          state.vz *= Math.exp(-9.5 * activeDt);
        }
        state.burnTimer = Math.max(0, state.burnTimer - dt);
        if (state.burnTimer === 0) state.burnMode = 'none';
      }

      // Natural orbital Hohmann transfer curve damping
      state.vz *= Math.exp(-0.22 * dt);
      if (Math.abs(state.vz) < 0.015) state.vz = 0;

      const drag = computeDragKmPerSec(state.alt, simTime);
      state.alt += (state.vz - drag) * dt;
      return drag;
    };

    const refreshDeckUI = (force = false) => {
      const upActive = burnMode === 'up' && burnTimer > 0;
      const downActive = burnMode === 'down' && burnTimer > 0;
      const circActive = burnMode === 'circ' && burnTimer > 0;
      const isolateDisabled = leakCompartment < 0;
      const isolateActive = leakCompartment < 0 && pressureLossesContained > 0;

      if (upBtnEl && (force || upActive !== prevUpActive)) {
        upBtnEl.classList.toggle('is-active', upActive);
        prevUpActive = upActive;
      }
      if (downBtnEl && (force || downActive !== prevDownActive)) {
        downBtnEl.classList.toggle('is-active', downActive);
        prevDownActive = downActive;
      }
      if (circBtnEl && (force || circActive !== prevCircActive)) {
        circBtnEl.classList.toggle('is-active', circActive);
        prevCircActive = circActive;
      }
      if (featherBtnEl && (force || feathered !== prevFeathered)) {
        featherBtnEl.classList.toggle('is-active', feathered);
        featherBtnEl.setAttribute('aria-pressed', String(feathered));
        prevFeathered = feathered;
      }
      if (isolateBtnEl && (force || isolateDisabled !== prevIsolateDisabled || isolateActive !== prevIsolateActive)) {
        isolateBtnEl.disabled = isolateDisabled;
        isolateBtnEl.classList.toggle('is-active', isolateActive);
        prevIsolateDisabled = isolateDisabled;
        prevIsolateActive = isolateActive;
      }
      if (fuelChipEl) {
        const nextText = `盾${Math.round(shieldIntegrity)}% · 电${Math.round(powerReserve)}% · Δv${deltaVUsed.toFixed(1)}`;
        const nextColor =
          powerReserve < 25 || shieldIntegrity < 25
            ? '#fca5a5'
            : powerReserve < 45 || shieldIntegrity < 45
              ? '#fde68a'
              : '#7dd3fc';
        if (force || nextText !== prevFuelChipText) {
          fuelChipEl.textContent = nextText;
          prevFuelChipText = nextText;
        }
        if (force || nextColor !== prevFuelChipColor) {
          fuelChipEl.style.color = nextColor;
          prevFuelChipColor = nextColor;
        }
      }
    };

    const toggleFeathering = () => {
      if (paused || completed) return;
      feathered = !feathered;
      host.audio.playSwitch();
      const ratio = getSolarArrayProjectedAreaRatio(feathered ? 82 : 0);
      statusBanner = {
        text: feathered ? `姿态调整：太阳翼边缘朝向来流 · 投影面积 ${Math.round(ratio * 100)}%` : '太阳翼恢复常规跟踪姿态',
        color: feathered ? '#FFE600' : '#38BDF8',
        timer: 2.8,
      };
      refreshDeckUI();
    };

    const isolateSelectedCompartment = () => {
      if (paused || completed) return;
      if (leakCompartment < 0) {
        host.audio.playBeep(460, 0.05);
        pushDebouncedToast('no-leak', '当前没有舱压泄漏告警；保持舱门配置并继续监测。', 'info', '舱段状态', 5);
        return;
      }
      if (selectedCompartment !== leakCompartment) {
        host.audio.playWarning();
        pushDebouncedToast('wrong-hatch', `告警来自${compartmentNames[leakCompartment]}，请核对舱段后再隔离。`, 'critical', '舱段隔离指令未匹配', 3);
        return;
      }
      leakCompartment = -1;
      pressureLeakRate = 0;
      pressureLossesContained += 1;
      host.audio.playLock();
      statusBanner = { text: `${compartmentNames[selectedCompartment]}隔离完成 · 其余舱段维持加压`, color: '#38BDF8', timer: 3.2 };
      pushDebouncedToast('isolated', `教学处置完成：${compartmentNames[selectedCompartment]}已隔离，继续监测其余舱段。`, 'nominal', '舱压处置', 8);
      refreshDeckUI();
    };

    const fireBurn = (kind: 'up' | 'down' | 'circ') => {
      if (paused || completed) return;
      if (burnCooldown > 0 && kind !== 'circ') return;

      if (kind === 'circ') {
        if (Math.abs(vz) < 0.14 && burnMode === 'none') {
          host.audio.playBeep(520, 0.05);
          return;
        }
        const circCost = clamp(Math.abs(vz) * 0.9, 0.8, 2.8);
        if (fuel < circCost) {
          host.audio.playWarning();
          pushDebouncedToast('no-fuel', '推进剂已耗尽！无法继续执行轨道圆化或变轨机动。', 'critical', '推进剂告急', 5);
          return;
        }
        fuel = Math.max(0, fuel - circCost);
        deltaVUsed += circCost * 0.11;
        burnMode = 'circ';
        burnTimer = 0.36;
        burnCooldown = 0.14;
        host.audio.playLock();
        pushDebouncedToast(
          'circ-tip',
          '执行轨道圆化脉冲：抵消径向变轨速率，让空间站平稳停靠在目标安全轨高。',
          'nominal',
          '霍曼圆化稳态',
          16
        );
      } else {
        if (fuel < cfg.fuelPerBurn) {
          host.audio.playWarning();
          pushDebouncedToast('no-fuel', '推进剂不足，无法点火！提前规划变轨可大幅节省 Δv。', 'critical', '推进剂告急', 5);
          return;
        }
        fuel = Math.max(0, fuel - cfg.fuelPerBurn);
        deltaVUsed += cfg.deltaVPerBurn;
        burnMode = kind;
        burnTimer = 0.35;
        burnCooldown = 0.22;
        host.audio.playThruster(0.75);

        if (kind === 'up') {
          pushDebouncedToast(
            'prograde-tip',
            '顺行点火 (+Δv)：加速抬高轨道远地点，注意绿色预测曲线的平滑延迟特性！',
            'info',
            '霍曼升轨机动',
            18
          );
        } else {
          pushDebouncedToast(
            'retrograde-tip',
            '逆行点火 (-Δv)：减速降低轨道近地点，从高危碎片下方安全掠过！',
            'info',
            '霍曼降轨机动',
            18
          );
        }
      }
      refreshDeckUI();
    };

    const buildTactileDeck = () => {
      const deck = host.hud.getTactileDeck();
      host.hud.clearTactileDeck();

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'deck-ctrl-btn';
      upBtn.innerHTML = `<span>▲ 升轨</span><span class="mono-num" style="opacity:.78">W</span>`;
      upBtn.addEventListener('click', () => {
        fireBurn('up');
        upBtn.blur();
      });

      const circBtn = document.createElement('button');
      circBtn.type = 'button';
      circBtn.className = 'deck-ctrl-btn is-gold';
      circBtn.innerHTML = `<span>▬ 圆化</span><span class="mono-num" style="opacity:.82">Spc</span>`;
      circBtn.addEventListener('click', () => {
        fireBurn('circ');
        circBtn.blur();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'deck-ctrl-btn is-danger';
      downBtn.innerHTML = `<span>▼ 降轨</span><span class="mono-num" style="opacity:.82">S</span>`;
      downBtn.addEventListener('click', () => {
        fireBurn('down');
        downBtn.blur();
      });

      const featherBtn = document.createElement('button');
      featherBtn.type = 'button';
      featherBtn.className = 'deck-ctrl-btn';
      featherBtn.innerHTML = `<span>◫ 羽化</span><span class="mono-num" style="opacity:.78">G</span>`;
      featherBtn.setAttribute('aria-pressed', 'false');
      featherBtn.addEventListener('click', () => {
        toggleFeathering();
        featherBtn.blur();
      });

      compartmentSelectEl = document.createElement('select');
      compartmentSelectEl.className = 'deck-ctrl-btn';
      compartmentSelectEl.setAttribute('aria-label', '选择模拟隔离舱段');
      const shortNames = ['天和', '问天', '梦天'];
      shortNames.forEach((name, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = `${index + 1}·${name}`;
        compartmentSelectEl?.append(option);
      });
      compartmentSelectEl.addEventListener('change', () => {
        selectedCompartment = Number(compartmentSelectEl?.value ?? 0);
      });

      const isolateBtn = document.createElement('button');
      isolateBtn.type = 'button';
      isolateBtn.className = 'deck-ctrl-btn is-danger';
      isolateBtn.innerHTML = `<span>▣ 隔离</span><span class="mono-num" style="opacity:.82">I</span>`;
      isolateBtn.addEventListener('click', () => {
        isolateSelectedCompartment();
        isolateBtn.blur();
      });

      const chip = document.createElement('div');
      chip.className = 'deck-slider-group mono-num';
      chip.style.fontWeight = '700';

      deck.append(upBtn, circBtn, downBtn, featherBtn, compartmentSelectEl, isolateBtn, chip);
      upBtnEl = upBtn;
      circBtnEl = circBtn;
      downBtnEl = downBtn;
      featherBtnEl = featherBtn;
      isolateBtnEl = isolateBtn;
      fuelChipEl = chip;
      refreshDeckUI(true);
    };

    const getAltStatus = (): MetricStatus => {
      if (alt <= ALT_FLOOR + 3.2 || alt >= ALT_CEIL - 2.2) return 'critical';
      if (alt <= ALT_FLOOR + 7.5 || alt >= ALT_CEIL - 5.0) return 'caution';
      return 'nominal';
    };

    const getFuelStatus = (): MetricStatus => {
      if (fuel < 18) return 'critical';
      if (fuel < 38) return 'caution';
      return 'nominal';
    };

    const findNearestUpcomingDebris = (): DebrisEntity | null => {
      let best: DebrisEntity | null = null;
      let bestT = Infinity;
      for (const d of debrisList) {
        const dt = d.tArrival - elapsed;
        if (dt > -0.25 && dt < bestT) {
          bestT = dt;
          best = d;
        }
      }
      return best;
    };

    const initMetrics = () => {
      host.hud.setMetrics([
        {
          id: 'alt',
          label: '轨道高度 ALT',
          value: `${alt.toFixed(1)} km`,
          ratio: clamp((alt - ALT_FLOOR) / (ALT_CEIL - ALT_FLOOR), 0, 1),
          status: getAltStatus(),
        },
        {
          id: 'fuel',
          label: '推进剂余量',
          value: `${Math.round(fuel)}%`,
          ratio: clamp(fuel / 100, 0, 1),
          status: getFuelStatus(),
        },
        {
          id: 'threat',
          label: '微粒流 / 交会风险',
          value: '雷达扫描中',
          status: 'nominal',
        },
        {
          id: 'time',
          label: '过境倒计时',
          value: `${cfg.duration.toFixed(1)} s`,
          ratio: 0,
          status: 'info',
        },
      ]);
    };

    const updateHudMetrics = () => {
      host.hud.updateMetric('alt', {
        value: `${alt.toFixed(1)} km`,
        ratio: clamp((alt - ALT_FLOOR) / (ALT_CEIL - ALT_FLOOR), 0, 1),
        status: getAltStatus(),
      });
      host.hud.updateMetric('fuel', {
        value: `${Math.round(fuel)}%`,
        ratio: clamp(fuel / 100, 0, 1),
        status: getFuelStatus(),
      });

      const nearest = findNearestUpcomingDebris();
      if (leakCompartment >= 0) {
        host.hud.updateMetric('threat', {
          value: `${compartmentPressure[leakCompartment].toFixed(0)} kPa`,
          status: 'critical',
        });
      } else if (currentMicroIntensity > 0) {
        host.hud.updateMetric('threat', {
          value: feathered ? '羽化中' : '未羽化',
          status: feathered ? 'caution' : 'critical',
        });
      } else if (nearest && nearest.tArrival - elapsed <= RADAR_LEAD_SEC) {
        const dtRem = Math.max(0, nearest.tArrival - elapsed);
        const dh = Math.abs(alt - nearest.alt);
        const st: MetricStatus =
          dh < nearest.redHalfAlt
            ? 'critical'
            : dh < nearest.yellowHalfAlt
              ? 'caution'
              : 'nominal';
        host.hud.updateMetric('threat', {
          value: `T-${dtRem.toFixed(1)}s · Δ${dh.toFixed(1)}k`,
          status: st,
        });
      } else {
        host.hud.updateMetric('threat', {
          value: '空域净空',
          status: 'nominal',
        });
      }

      const rem = Math.max(0, cfg.duration - elapsed);
      host.hud.updateMetric('time', {
        value: `${rem.toFixed(1)} s`,
        ratio: clamp(elapsed / cfg.duration, 0, 1),
        status: rem <= 7 ? 'nominal' : 'info',
      });
    };

    const resetLevel = (idx: number) => {
      levelIndex = clamp(idx, 0, LEVEL_CONFIGS.length - 1);
      cfg = LEVEL_CONFIGS[levelIndex];
      completed = false;
      elapsed = 0;
      alt = 400.0;
      vz = 0;
      fuel = 100.0;
      deltaVUsed = 0;
      burnMode = 'none';
      burnTimer = 0;
      burnCooldown = 0;
      minAltSeen = 400.0;
      maxAltSeen = 400.0;
      redBreaches = 0;
      yellowBreaches = 0;
      cleanDodges = 0;
      feathered = false;
      shieldIntegrity = 100;
      powerReserve = 100;
      compartmentPressure.fill(100);
      selectedCompartment = 0;
      leakCompartment = -1;
      pressureLeakRate = 0;
      pressureLossesContained = 0;
      activeMicroWindow = -1;
      impactAccumulator = 0;
      currentMicroIntensity = 0;
      currentMicroLabel = '';
      currentStormLabel = '';
      currentDragRate = computeDragKmPerSec(alt, 0);
      screenShake = 0;
      statusBanner = null;
      historyTrail = [{ t: 0, alt: 400.0 }];
      particles.clear();
      toastTimestamps.clear();

      debrisList = cfg.debris.map((d, i) => ({
        ...d,
        id: i + 1,
        passed: false,
        breachedRed: false,
        breachedYellow: false,
        closestDh: 99,
        seed: (i + 1) * 37.3,
      }));

      host.hud.setObjective(META.levels[levelIndex].objective);
      initMetrics();
      buildTactileDeck();
      hudSyncTimer = 0;
      needsRender = true;

      if (levelIndex === 0) {
        host.hud.pushToast(
          '微粒无法逐颗雷达锁定。黄色流量警报出现时按 G 羽化姿态；对右侧可编目交会目标仍用 ±Δv 提前规避。',
          'info',
          '综合防护系统就绪'
        );
      } else if (levelIndex === 1) {
        host.hud.pushToast(
          '密集区包含可编目目标与未编目微粒：前者变轨，后者降低太阳翼暴露面积。羽化会限制太阳翼发电能力。',
          'caution',
          '混合目标预警'
        );
      } else {
        host.hud.pushToast(
          '混合威胁演练开始。若出现舱压告警，核对受损舱段，在下拉框选择对应舱段并按 I 隔离。',
          'critical',
          'MMOD 混合威胁'
        );
      }
    };

    const finishMission = (won: boolean, failReason?: 'impact' | 'floor' | 'ceil' | 'pressure', hitDebris?: DebrisEntity) => {
      if (completed) return;
      completed = true;
      needsRender = true;
      updateHudMetrics();
      refreshDeckUI(true);

      let stars: 0 | 1 | 2 | 3 = 0;
      if (won) {
        const star3Fuel = levelIndex === 2 ? 30 : 42;
        const pressureHealthy = compartmentPressure.every((value) => value >= 60);
        if (redBreaches === 0 && fuel >= star3Fuel && minAltSeen >= ALT_FLOOR + 3.5 && shieldIntegrity >= 60 && pressureHealthy) {
          stars = 3;
        } else if (redBreaches <= 1 && fuel >= 18) {
          stars = 2;
        } else {
          stars = 1;
        }
      }

      const score = won
        ? Math.round(
            480 +
              fuel * 3.8 +
              cleanDodges * 26 -
              redBreaches * 120 -
              yellowBreaches * 25 +
              shieldIntegrity * 1.2 +
              pressureLossesContained * 80 +
              (levelIndex + 1) * 100
          )
        : Math.round((elapsed / cfg.duration) * 340);

      const cardKey = !won
        ? failReason === 'impact'
          ? hitDebris ? 'debris-hohmann' : 'debris-kinetic'
          : failReason === 'pressure'
            ? 'debris-drag'
            : failReason === 'floor'
            ? 'debris-drag'
            : 'debris-hohmann'
        : cfg.codexId;

      const hitEkMj = hitDebris
        ? (0.5 * (hitDebris.massGrams / 1000) * Math.pow(hitDebris.relSpeed * 1000, 2)) / 1e6
        : 0;

      const summary = won
        ? stars === 3
          ? `防护演练完成：零高危交会侵入，结构余量 ${Math.round(shieldIntegrity)}%，舱段压力保持正常。`
          : `防护演练完成：处理 ${debrisList.length} 个编目目标，结构余量 ${Math.round(shieldIntegrity)}%，已隔离舱段 ${pressureLossesContained} 个。`
        : failReason === 'impact' && hitDebris
          ? `遭「${hitDebris.label}」以 ${hitDebris.relSpeed.toFixed(1)} km/s 撞击（动能 ${hitEkMj.toFixed(2)} MJ）！请提前 4–6 秒施加 ±Δv 规避。`
          : failReason === 'pressure'
            ? `舱段未及时隔离，${compartmentNames[leakCompartment]}舱压降至任务下限。其他舱段仍可保持独立加压；本演练采用简化模型。`
            : failReason === 'floor'
            ? '轨道高度跌破 380 km 稠密大气临界下限！需及时施加 +Δv 再抬升脉冲抵消大气衰减。'
            : '轨道高度突破 425 km 任务上限！进入安全走廊后请按 Space 圆化稳态。';

      const baseScienceCard = SCIENCE_CARDS[cardKey] ?? SCIENCE_CARDS['debris-hohmann'];
      const scienceCard = won
        ? baseScienceCard
        : {
            ...baseScienceCard,
            gameAction:
              failReason === 'impact' && hitDebris
                ? `本次任务中空间站未能及时错开「${hitDebris.label}」的交会高度，在 ${hitDebris.relSpeed.toFixed(1)} km/s 超高速下发生撞击。下次可在 T-5s 前施加 ±Δv 脉冲并观察绿色预测线提前规避。`
                : failReason === 'pressure'
                  ? '模拟舱压告警未能及时处置。先核对告警舱段并隔离，避免把局部损伤扩展为全站压力损失。'
                  : failReason === 'floor'
                  ? '本次任务中受高层大气阻力持续影响，轨道高度跌破了 380 km 安全底线。下次请及时施加 +Δv 升轨脉冲实施再抬升。'
                  : '本次任务中连续升轨导致轨道突破了 425 km 任务走廊上限。进入目标高度后按 Space 即可圆化平飞稳住轨高。',
          };

      const result: GameResult = {
        levelIndex,
        won,
        stars,
        score: Math.max(0, score),
        summary,
        metrics: [
          {
            label: '推进剂余量',
            value: `${Math.round(fuel)}% (Δv ${deltaVUsed.toFixed(1)} m/s)`,
            status: getFuelStatus(),
          },
          {
            label: '高危交会预警侵入',
            value: `${redBreaches} 次`,
            status: redBreaches === 0 ? 'nominal' : redBreaches === 1 ? 'caution' : 'critical',
          },
          {
            label: '被动防护结构余量',
            value: `${Math.round(shieldIntegrity)}%`,
            status: shieldIntegrity >= 65 ? 'nominal' : shieldIntegrity >= 35 ? 'caution' : 'critical',
          },
          {
            label: '舱段隔离 / 平均舱压',
            value: `${pressureLossesContained} 个 / ${Math.round((compartmentPressure[0] + compartmentPressure[1] + compartmentPressure[2]) / 3)} kPa`,
            status: compartmentPressure.every((value) => value >= 60) ? 'nominal' : 'caution',
          },
        ],
        scienceCard,
      };

      host.completeLevel(result);
    };

    const altToY = (a: number): number => {
      const ratio = (a - ALT_VIEW_MIN) / (ALT_VIEW_MAX - ALT_VIEW_MIN);
      return radarRect.bottom - ratio * (radarRect.bottom - radarRect.top);
    };

    const timeToX = (tRemaining: number): number => {
      const spanRight = radarRect.right - radarRect.stationX;
      return radarRect.stationX + (tRemaining / RADAR_LEAD_SEC) * spanRight;
    };

    const stepSimulation = (dt: number) => {
      elapsed += dt;
      powerReserve = clamp(powerReserve + (feathered ? -0.48 : 0.14) * dt, 0, 100);
      burnCooldown = Math.max(0, burnCooldown - dt);
      screenShake = Math.max(0, screenShake - dt * 2.5);
      if (statusBanner) {
        statusBanner.timer -= dt;
        if (statusBanner.timer <= 0) statusBanner = null;
      }

      // Storm notification
      const stormInfo = getStormInfo(elapsed);
      if (stormInfo.label && stormInfo.label !== currentStormLabel) {
        pushDebouncedToast(
          `storm-${stormInfo.label}`,
          `${stormInfo.label}！高层大气受热膨胀，请留意绿色预测线向下弯曲趋势并及时 +Δv 再抬升！`,
          'critical',
          '空间天气告警',
          8
        );
      }
      currentStormLabel = stormInfo.label;

      // Small particles are modelled as an untracked flux, never as individual radar targets.
      let microIndex = -1;
      currentMicroIntensity = 0;
      currentMicroLabel = '';
      for (let i = 0; i < cfg.micrometeoroids.length; i += 1) {
        const window = cfg.micrometeoroids[i];
        if (elapsed >= window.start && elapsed <= window.end) {
          microIndex = i;
          currentMicroIntensity = window.intensity;
          currentMicroLabel = window.label;
          break;
        }
      }
      if (microIndex !== activeMicroWindow && microIndex >= 0) {
        host.audio.playWarning();
        statusBanner = { text: `未编目微粒流：${currentMicroLabel} · 无法逐颗预警`, color: '#FFE600', timer: 3.8 };
        pushDebouncedToast(`micro-${microIndex}`, `${currentMicroLabel}进入风险窗口。微粒不能逐颗跟踪；可通过姿态降低太阳翼迎流投影面积。`, 'caution', 'MMOD 风险窗口', 5);
      }
      activeMicroWindow = microIndex;

      if (currentMicroIntensity > 0) {
        const exposedArea = getSolarArrayProjectedAreaRatio(feathered ? 82 : 0);
        impactAccumulator += dt * currentMicroIntensity * exposedArea * 1.55;
        while (impactAccumulator >= 1) {
          impactAccumulator -= 1;
          const impact = simulateShieldImpact({
            massKg: 0.0009 * currentMicroIntensity,
            relativeSpeedKmPerSec: 18,
            shieldCapacityJ: 145000,
          });
          shieldIntegrity = Math.max(0, shieldIntegrity - (impact.penetrates ? 7.5 : 2.8));
          if (impact.penetrates) {
            statusBanner = { text: `被动防护层受击 · 结构余量 ${Math.round(shieldIntegrity)}%`, color: '#FF3B30', timer: 2.2 };
            if (shieldIntegrity <= 25 && levelIndex === 2 && leakCompartment < 0) {
              leakCompartment = Math.min(2, Math.floor(elapsed / 18));
              pressureLeakRate = 6.2;
              host.audio.playCritical();
              pushDebouncedToast('pressure-leak', `${compartmentNames[leakCompartment]}出现模拟舱压下降！选择对应舱段并按 I 隔离指令。`, 'critical', '舱压告警', 20);
            }
          }
        }
      }

      if (leakCompartment >= 0) {
        compartmentPressure[leakCompartment] = Math.max(0, compartmentPressure[leakCompartment] - pressureLeakRate * dt);
        if (compartmentPressure[leakCompartment] <= 15) {
          finishMission(false, 'pressure');
          return;
        }
      }

      // Integrate station orbital state (zero-alloc scratch)
      simStepScratch.alt = alt;
      simStepScratch.vz = vz;
      simStepScratch.burnMode = burnMode;
      simStepScratch.burnTimer = burnTimer;
      currentDragRate = integrateOrbitalStep(simStepScratch, elapsed, dt);
      alt = simStepScratch.alt;
      vz = simStepScratch.vz;
      burnMode = simStepScratch.burnMode;
      burnTimer = simStepScratch.burnTimer;

      minAltSeen = Math.min(minAltSeen, alt);
      maxAltSeen = Math.max(maxAltSeen, alt);

      // Record orbital wake trail
      if (historyTrail.length === 0 || elapsed - historyTrail[historyTrail.length - 1].t >= 0.08) {
        historyTrail.push({ t: elapsed, alt });
        while (historyTrail.length > 0 && elapsed - historyTrail[0].t > RADAR_TRAIL_SEC + 0.5) {
          historyTrail.shift();
        }
      }

      // Engine plume particles
      const stY = altToY(alt);
      if (burnTimer > 0) {
        if (burnMode === 'up') {
          particles.spawn({
            x: radarRect.stationX - 24,
            y: stY + (Math.random() - 0.5) * 4,
            vx: -140 - Math.random() * 80,
            vy: 25 + (Math.random() - 0.5) * 24,
            life: 0.34,
            size: 3.4,
            color: '#7dd3fc',
          });
        } else if (burnMode === 'down') {
          particles.spawn({
            x: radarRect.stationX + 24,
            y: stY + (Math.random() - 0.5) * 4,
            vx: 110 + Math.random() * 65,
            vy: -22 + (Math.random() - 0.5) * 22,
            life: 0.32,
            size: 3.1,
            color: '#fbbf24',
          });
        } else if (burnMode === 'circ') {
          particles.spawn({
            x: radarRect.stationX + (Math.random() - 0.5) * 16,
            y: stY + (vz > 0 ? -12 : 12),
            vx: -30 + (Math.random() - 0.5) * 20,
            vy: vz > 0 ? -70 : 70,
            life: 0.25,
            size: 2.5,
            color: '#e0f2fe',
          });
        }
      }

      // Solar storm plasma wind streaks along atmospheric floor
      if (cfg.baseDragKmPerSec >= 0.15 && Math.random() < (stormInfo.mult > 1.3 ? 0.55 : 0.22)) {
        const floorY = altToY(ALT_FLOOR);
        particles.spawn({
          x: radarRect.right,
          y: floorY + Math.random() * (radarRect.bottom - floorY),
          vx: -260 - Math.random() * 140,
          vy: (Math.random() - 0.5) * 12,
          life: 1.4,
          size: 2.2,
          color: stormInfo.mult > 1.3 ? '#f97316' : '#fbbf24',
        });
      }

      // Check floor/ceiling bounds
      if (alt <= ALT_FLOOR + 4.5 && alt > ALT_FLOOR) {
        pushDebouncedToast(
          'low-alt',
          '轨道高度逼近 380 km 稠密大气下限！立即按 W/↑ 施加 +Δv 再抬升脉冲！',
          'critical',
          '轨高衰减告警',
          6
        );
      }

      if (alt <= ALT_FLOOR) {
        screenShake = 1.0;
        particles.burst(radarRect.stationX, altToY(ALT_FLOOR), 28, '#f97316', 110, 4, 0.8);
        finishMission(false, 'floor');
        return;
      }
      if (alt >= ALT_CEIL) {
        finishMission(false, 'ceil');
        return;
      }

      // Check conjunctions & collisions with debris
      for (const d of debrisList) {
        const tRem = d.tArrival - elapsed;
        if (Math.abs(tRem) <= 0.45) {
          const dh = Math.abs(alt - d.alt);
          d.closestDh = Math.min(d.closestDh, dh);

          // Direct catastrophic collision inside inner lethal core
          if (Math.abs(tRem) <= 0.24 && dh < d.redHalfAlt * 0.68) {
            screenShake = 1.2;
            particles.burst(radarRect.stationX, stY, 45, '#ef4444', 180, 4.5, 0.9);
            particles.burst(radarRect.stationX, stY, 22, '#fbbf24', 120, 3.2, 0.7);
            finishMission(false, 'impact', d);
            return;
          }

          if (dh < d.redHalfAlt && !d.breachedRed) {
            d.breachedRed = true;
            redBreaches++;
            screenShake = 0.55;
            host.audio.playWarning();
            statusBanner = {
              text: `[!] 红盒贴近擦过！最小错开 Δh = ${dh.toFixed(1)} km`,
              color: '#FF3B30',
              timer: 2.3,
            };
            pushDebouncedToast(
              `red-${d.id}`,
              `极险！侵入「${d.label}」红色预警盒（Δh=${dh.toFixed(1)} km），在轨真实任务中此距离已触发紧急撤离红线！`,
              'critical',
              '高危贴近告警',
              4
            );
          } else if (dh < d.yellowHalfAlt && !d.breachedYellow) {
            d.breachedYellow = true;
            yellowBreaches++;
          }
        }

        if (!d.passed && tRem < -0.45) {
          d.passed = true;
          if (!d.breachedRed) {
            cleanDodges++;
            host.audio.playBeep(d.breachedYellow ? 560 : 760, 0.08);
            statusBanner = {
              text: d.breachedYellow
                ? `▲ 警戒区通过 ${d.label} · Δh ${d.closestDh.toFixed(1)} km`
                : `✓ 安全规避 ${d.label} · 错开 Δh ${d.closestDh.toFixed(1)} km`,
              color: d.breachedYellow ? '#FFE600' : '#38BDF8',
              timer: 2.0,
            };
          }
        }
      }

      particles.update(dt);
      hudSyncTimer += dt;
      if (hudSyncTimer >= 0.1) {
        hudSyncTimer = 0;
        updateHudMetrics();
        refreshDeckUI();
      }

      if (elapsed >= cfg.duration) {
        updateHudMetrics();
        refreshDeckUI();
        finishMission(true);
      }
    };

    const drawStation = (x: number, y: number, pitchRad: number) => {
      ctx.save();
      ctx.translate(x, y);

      // FUI Radar Tick Ring & Corner Locking Brackets (unrotated around station)
      const stCol = burnTimer > 0 ? '#FFE600' : '#38BDF8';
      drawRadarTickRing(ctx, 32, 'rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0.24)', 16);
      drawCornerBrackets(ctx, 32, 24, 6, stCol, burnTimer > 0 ? 1.4 : 1);

      ctx.rotate(pitchRad);

      // Flat crisp thruster plumes (zero gradients)
      if (burnTimer > 0) {
        if (burnMode === 'up') {
          const fl = 26 + Math.sin(animTime * 45) * 6;
          ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
          ctx.beginPath();
          ctx.moveTo(-19, -5.5);
          ctx.lineTo(-19 - fl, 0);
          ctx.lineTo(-19, 5.5);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.moveTo(-19, -2.5);
          ctx.lineTo(-19 - fl * 0.52, 0);
          ctx.lineTo(-19, 2.5);
          ctx.closePath();
          ctx.fill();
        } else if (burnMode === 'down') {
          const fl = 20 + Math.sin(animTime * 45) * 5;
          ctx.fillStyle = '#FFE600';
          ctx.beginPath();
          ctx.moveTo(18, -6);
          ctx.lineTo(18 + fl, -3);
          ctx.lineTo(18, -1);
          ctx.moveTo(18, 1);
          ctx.lineTo(18 + fl, 3);
          ctx.lineTo(18, 6);
          ctx.fill();
        } else if (burnMode === 'circ') {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -10);
          ctx.lineTo(0, -23);
          ctx.moveTo(0, 10);
          ctx.lineTo(0, 23);
          ctx.stroke();
        }
      }

      // Studio-rendered 3D Tiangong T-Configuration Space Station rotated to face +X orbital flight vector
      const usedStation3D = drawModelSprite(ctx, 'tiangong-hub', -29, -22, 58, 44, {
        rotation: Math.PI * 0.5,
      });
      if (!usedStation3D) {
        drawSolarPanelRect(ctx, -10, -29, 17, 17, 0.92);
        drawSolarPanelRect(ctx, -10, 12, 17, 17, 0.92);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(-3, -12, 4, 24);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(-18, -4.5);
        ctx.lineTo(-23, -6);
        ctx.lineTo(-23, 6);
        ctx.lineTo(-18, 4.5);
        ctx.closePath();
        ctx.fill();
        drawTitaniumModule(ctx, -18, -7, 34, 14, {
          radius: 4,
          mliBands: [0.18, 0.72],
          rivets: true,
          rimGlow: 'rgba(255, 255, 255, 0.65)',
        });
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(16.5, 0, 5.4, 0, Math.PI * 2);
        ctx.fill();
      }

      const strobeOn = Math.sin(animTime * 5.2) > 0.25;
      ctx.fillStyle = strobeOn ? '#FFFFFF' : '#38BDF8';
      ctx.beginPath();
      ctx.arc(16.5, -5.5, 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const ensureRadarStaticCache = (
      dpr: number,
      rW: number,
      rH: number,
      localStX: number,
      stormActive: boolean,
      lowPerf: boolean
    ): HTMLCanvasElement => {
      const rwInt = Math.max(1, Math.round(rW));
      const rhInt = Math.max(1, Math.round(rH));
      const stXInt = Math.round(localStX);
      if (
        radarCacheCanvas &&
        radarCacheRW === rwInt &&
        radarCacheRH === rhInt &&
        radarCacheStX === stXInt &&
        radarCacheDpr === dpr &&
        radarCacheStorm === stormActive &&
        radarCacheLow === lowPerf
      ) {
        return radarCacheCanvas;
      }

      if (!radarCacheCanvas) radarCacheCanvas = document.createElement('canvas');
      radarCacheCanvas.width = Math.max(1, Math.floor(rwInt * dpr));
      radarCacheCanvas.height = Math.max(1, Math.floor(rhInt * dpr));
      radarCacheRW = rwInt;
      radarCacheRH = rhInt;
      radarCacheStX = stXInt;
      radarCacheDpr = dpr;
      radarCacheStorm = stormActive;
      radarCacheLow = lowPerf;

      const sctx = radarCacheCanvas.getContext('2d')!;
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.clearRect(0, 0, rwInt, rhInt);

      const altToYStatic = (aKm: number) => {
        const norm = (aKm - ALT_VIEW_MIN) / (ALT_VIEW_MAX - ALT_VIEW_MIN);
        return rhInt - norm * rhInt;
      };
      const timeToXStatic = (tSec: number) => {
        if (tSec >= 0) {
          return stXInt + (tSec / RADAR_LEAD_SEC) * (rwInt - stXInt);
        }
        return stXInt + (tSec / RADAR_TRAIL_SEC) * stXInt;
      };

      // Sharp Matte FUI Radar Scope Frame (1px border rgba(255,255,255,0.22))
      sctx.save();
      sctx.fillStyle = lowPerf ? 'rgba(9, 11, 14, 0.90)' : 'rgba(9, 11, 14, 0.76)';
      sctx.fillRect(0, 0, rwInt, rhInt);
      sctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      sctx.lineWidth = 1;
      sctx.strokeRect(0.5, 0.5, rwInt - 1, rhInt - 1);

      sctx.beginPath();
      sctx.rect(1, 1, rwInt - 2, rhInt - 2);
      sctx.clip();

      // Upper 425 km Ceiling Zone & Lower 380 km Atmospheric Decay Hazard Floor (45° Hatched!)
      const ceilY = altToYStatic(ALT_CEIL);
      const ceilHatch = getHatchingPattern(
        sctx,
        'rgba(255, 230, 0, 0.24)',
        10,
        1,
        'rgba(255, 230, 0, 0.03)'
      );
      sctx.fillStyle = ceilHatch ?? 'rgba(255, 230, 0, 0.08)';
      sctx.fillRect(0, 0, rwInt, Math.max(0, ceilY));

      const floorY = altToYStatic(ALT_FLOOR);
      const floorHatch = getHatchingPattern(
        sctx,
        stormActive ? 'rgba(255, 59, 48, 0.42)' : 'rgba(255, 59, 48, 0.28)',
        8,
        1.1,
        stormActive ? 'rgba(255, 59, 48, 0.08)' : 'rgba(255, 59, 48, 0.04)'
      );
      sctx.fillStyle = floorHatch ?? 'rgba(255, 59, 48, 0.14)';
      sctx.fillRect(0, floorY, rwInt, rhInt - floorY);

      // Horizontal Altitude Grid Lines & Indented Left Altitude Ruler (4px ticks)
      const altFont = `600 13px ${FONT_MONO_CN}`;
      sctx.font = altFont;
      sctx.textAlign = 'left';
      sctx.textBaseline = 'alphabetic';
      for (let i = 0; i < GRID_ALTS.length; i++) {
        const ga = GRID_ALTS[i];
        const gy = altToYStatic(ga);
        const isFloor = ga === 380;
        const isCeil = ga === 425;
        const isNom = ga === 400;
        sctx.strokeStyle = isFloor
          ? 'rgba(255, 59, 48, 0.88)'
          : isCeil
            ? 'rgba(255, 230, 0, 0.70)'
            : isNom
              ? 'rgba(56, 189, 248, 0.36)'
              : 'rgba(255, 255, 255, 0.09)';
        sctx.lineWidth = 1;
        if (isFloor || isCeil) sctx.setLineDash(FUI_DASH_ISO_OUTER);
        else sctx.setLineDash(FUI_DASH_NONE);
        sctx.beginPath();
        sctx.moveTo(0, gy);
        sctx.lineTo(rwInt, gy);
        sctx.stroke();

        // 4px left ruler tick
        sctx.setLineDash(FUI_DASH_NONE);
        sctx.strokeStyle = isFloor ? '#FF3B30' : isCeil ? '#FFE600' : 'rgba(255, 255, 255, 0.52)';
        sctx.beginPath();
        sctx.moveTo(4, gy);
        sctx.lineTo(8, gy);
        sctx.stroke();

        const tag = isFloor ? '380 km 大气坠毁红线' : isNom ? '400 km 标准轨高' : `${ga} km`;
        const tagY = isCeil ? gy + 16 : gy - 6;
        if (isFloor || isNom || isCeil) {
          const tw = measureCachedText(sctx, altFont, tag);
          sctx.fillStyle = 'rgba(9, 11, 14, 0.82)';
          sctx.fillRect(10, tagY - 13, tw + 8, 17);
        }
        sctx.fillStyle = isFloor ? '#FF554A' : isCeil ? '#FFE600' : isNom ? '#38BDF8' : 'rgba(255, 255, 255, 0.78)';
        sctx.fillText(tag, 13, tagY);
      }

      // Vertical Time-to-Conjunction Grid Lines & Labels (T-0 .. T-10s)
      const timeFont = `600 13px ${FONT_MONO_CN}`;
      sctx.font = timeFont;
      for (let ts = 0; ts <= 10; ts += 2) {
        const tx = timeToXStatic(ts);
        sctx.strokeStyle = ts === 0 ? 'rgba(56, 189, 248, 0.38)' : 'rgba(255, 255, 255, 0.08)';
        sctx.lineWidth = 1;
        sctx.beginPath();
        sctx.moveTo(tx, 0);
        sctx.lineTo(tx, rhInt);
        sctx.stroke();

        const tLabel = ts === 0 ? '空间站位置 (T-0)' : `T-${ts}s`;
        const tw = measureCachedText(sctx, timeFont, tLabel);
        const lx = ts === 10 ? tx - 8 : tx;
        const bx = ts === 10 ? lx - tw - 4 : lx - tw * 0.5 - 4;
        sctx.fillStyle = 'rgba(9, 11, 14, 0.82)';
        sctx.fillRect(bx, 5, tw + 8, 18);
        sctx.fillStyle = ts === 0 ? '#38BDF8' : 'rgba(255, 255, 255, 0.78)';
        sctx.textAlign = ts === 10 ? 'right' : 'center';
        sctx.fillText(tLabel, lx, 18);
      }
      sctx.restore();
      return radarCacheCanvas;
    };

    const render = () => {
      const { width: w, height: h } = canvasHandle.getSize();
      const lowPerf = isLowPerf();
      const dpr = canvasHandle.getDpr();
      lastRenderedW = w;
      lastRenderedH = h;
      lastRenderedDpr = dpr;

      ctx.save();
      if (screenShake > 0.01) {
        const mag = screenShake * 6;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      // 1. Matte Deep-Space Charcoal Ground (#090B0E, zero muddy blue gradient)
      ctx.fillStyle = '#090B0E';
      ctx.fillRect(0, 0, w, h);
      if (!lowPerf) {
        ctx.globalAlpha = 0.28;
        starfield.draw(ctx, w, h, animTime, -animTime * 24, 0, false);
        ctx.globalAlpha = 1;
      }

      // 2. Safe Play Area radar viewport (clears Top-Left/Right HUD & bottom deck/cards on 768p and 1080p)
      const deckRows = w < 1560 ? 2 : 1;
      const sv = computeSafeViewport(w, h, { deckRows });
      const rTop = sv.top;
      const rBot = Math.min(sv.bottom, h - (sv.compact ? 164 : 186));
      const rLeft = Math.max(sv.inset, Math.round(w * 0.022));
      const rRight = w - Math.max(sv.inset, Math.round(w * 0.022));
      const rW = Math.max(320, rRight - rLeft);
      const rH = Math.max(240, rBot - rTop);
      const stX = rLeft + rW * 0.21;
      radarRect.left = rLeft;
      radarRect.right = rRight;
      radarRect.top = rTop;
      radarRect.bottom = rBot;
      radarRect.stationX = stX;

      const stormInfo = getStormInfo(elapsed);
      const cachedScope = ensureRadarStaticCache(
        dpr,
        rW,
        rH,
        stX - rLeft,
        stormInfo.mult > 1.2,
        lowPerf
      );
      ctx.drawImage(cachedScope, rLeft, rTop, rW, rH);

      // Storm border pulse alert overlay
      if (currentStormLabel) {
        ctx.strokeStyle = `rgba(255, 59, 48, ${(0.52 + 0.35 * Math.sin(animTime * 7)).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(rLeft, rTop, rW, rH);
      }

      // Clip interior of live dynamic radar overlays
      ctx.save();
      ctx.beginPath();
      ctx.rect(rLeft + 1, rTop + 1, rW - 2, rH - 2);
      ctx.clip();

      // Sweeping Conic Radar Wedge & Leading Scan Line
      const stY = altToY(alt);
      const maxBeamR = rW * 0.96;
      const sweepLead = Math.sin(animTime * 1.15) * 0.46;
      const sweepDir = Math.cos(animTime * 1.15) >= 0 ? 1 : -1;
      const aTail = sweepLead - sweepDir * 0.32;

      ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
      ctx.beginPath();
      ctx.moveTo(stX, stY);
      ctx.arc(stX, stY, maxBeamR, Math.min(aTail, sweepLead), Math.max(aTail, sweepLead));
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.48)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(stX, stY);
      ctx.lineTo(stX + Math.cos(sweepLead) * maxBeamR, stY + Math.sin(sweepLead) * maxBeamR);
      ctx.stroke();

      const sweepR = ((animTime * 190) % (rW * 0.95));
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(stX, stY, sweepR, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.stroke();

      // Sparse directional streaks communicate an untracked particle flux (single batched path)
      if (currentMicroIntensity > 0) {
        ctx.strokeStyle = feathered ? 'rgba(255, 230, 0, 0.30)' : 'rgba(255, 230, 0, 0.60)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const spanH = Math.max(1, rH - 44);
        for (let i = 0; i < 18; i += 1) {
          const phase = (animTime * 255 + i * 83) % (rW + 44);
          const sx = rRight - phase;
          const sy = rTop + 28 + ((i * 67 + animTime * 19) % spanH);
          const len = 8 + (i % 4) * 4;
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + len, sy - len * 0.16);
        }
        ctx.stroke();
      }

      // Batched concentric range rings around station (1px hairline)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let rr = 140; rr < rW; rr += 140) {
        ctx.moveTo(stX + Math.cos(-Math.PI * 0.46) * rr, stY + Math.sin(-Math.PI * 0.46) * rr);
        ctx.arc(stX, stY, rr, -Math.PI * 0.46, Math.PI * 0.46);
      }
      ctx.stroke();

      // Historical wake trail behind station
      if (historyTrail.length > 1) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < historyTrail.length; i++) {
          const pt = historyTrail[i];
          const px = timeToX(pt.t - elapsed);
          const py = altToY(pt.alt);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // --- Live Predictive Trajectory Curve (zero per-frame GC allocations) ---
      simPredScratch.alt = alt;
      simPredScratch.vz = vz;
      simPredScratch.burnMode = burnMode;
      simPredScratch.burnTimer = burnTimer;
      impactScratch.valid = false;
      const stepDt = 0.12;
      for (let i = 0; i < predCount; i++) {
        const tau = i * stepDt;
        const px = timeToX(tau);
        const py = altToY(simPredScratch.alt);

        let danger = simPredScratch.alt <= ALT_FLOOR + 0.5 || simPredScratch.alt >= ALT_CEIL - 0.5;
        for (let dIdx = 0; dIdx < debrisList.length; dIdx++) {
          const d = debrisList[dIdx];
          const dRem = d.tArrival - elapsed;
          if (Math.abs(dRem - tau) <= 0.45 && Math.abs(simPredScratch.alt - d.alt) < d.redHalfAlt) {
            danger = true;
            if (!impactScratch.valid) {
              impactScratch.valid = true;
              impactScratch.x = px;
              impactScratch.y = py;
              impactScratch.label = `[!] 预计与 ${d.label} 交会`;
            }
          }
        }
        const slot = predPointsPool[i];
        slot.tau = tau;
        slot.x = px;
        slot.y = py;
        slot.alt = simPredScratch.alt;
        slot.danger = danger;
        integrateOrbitalStep(simPredScratch, elapsed + tau, stepDt);
      }

      // Draw batched dashed prediction polylines
      ctx.lineWidth = 2;
      ctx.setLineDash(FUI_DASH_ISO_OUTER);
      ctx.lineDashOffset = -animTime * 28;
      let segStart = 0;
      while (segStart < predCount - 1) {
        const isDanger = predPointsPool[segStart + 1].danger;
        ctx.strokeStyle = isDanger ? '#FF3B30' : '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(predPointsPool[segStart].x, predPointsPool[segStart].y);
        let j = segStart + 1;
        while (j < predCount && predPointsPool[j].danger === isDanger) {
          ctx.lineTo(predPointsPool[j].x, predPointsPool[j].y);
          j++;
        }
        ctx.stroke();
        segStart = j - 1;
      }
      ctx.setLineDash(FUI_DASH_NONE);
      ctx.lineDashOffset = 0;

      // 2s interval ticks along prediction curve
      for (let i = 0; i < predCount; i++) {
        const pt = predPointsPool[i];
        if (Math.abs(pt.tau % 2) < 0.05 && pt.tau > 0.5) {
          ctx.fillStyle = pt.danger ? '#FF3B30' : '#FFFFFF';
          ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
        }
      }

      // Conjunction alert diamond marker + CAD leader (smart vertical & horizontal flip)
      if (impactScratch.valid) {
        const pulse = 9 + Math.sin(animTime * 12) * 2.5;
        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(impactScratch.x, impactScratch.y - pulse);
        ctx.lineTo(impactScratch.x + pulse, impactScratch.y);
        ctx.lineTo(impactScratch.x, impactScratch.y + pulse);
        ctx.lineTo(impactScratch.x - pulse, impactScratch.y);
        ctx.closePath();
        ctx.stroke();

        const innerP = pulse * 0.48;
        ctx.fillStyle = '#FF3B30';
        ctx.beginPath();
        ctx.moveTo(impactScratch.x, impactScratch.y - innerP);
        ctx.lineTo(impactScratch.x + innerP, impactScratch.y);
        ctx.lineTo(impactScratch.x, impactScratch.y + innerP);
        ctx.lineTo(impactScratch.x - innerP, impactScratch.y);
        ctx.closePath();
        ctx.fill();

        const flipL = impactScratch.x + 240 > rRight;
        const flipUp = impactScratch.y + 62 > rBot;
        drawFuiLeader(
          ctx,
          impactScratch.x,
          impactScratch.y + (flipUp ? -pulse : pulse),
          flipL ? -18 : 18,
          flipUp ? -28 : 30,
          176,
          '#FF3B30',
          impactScratch.label,
          '#FF554A',
          `700 13px ${FONT_MONO_CN}`
        );
      }

      // --- Incoming Orbital Debris & Hatched Conjunction Envelopes ---
      const pxPerSec = (rRight - stX) / RADAR_LEAD_SEC;
      const pxPerKm = rH / (ALT_VIEW_MAX - ALT_VIEW_MIN);
      for (let i = 0; i < debrisList.length; i++) {
        const d = debrisList[i];
        const tRem = d.tArrival - elapsed;
        if (tRem > RADAR_LEAD_SEC + 0.6 || tRem < -RADAR_TRAIL_SEC) continue;

        const dx = timeToX(tRem);
        const dy = altToY(d.alt);

        const yw = 0.78 * 2 * pxPerSec;
        const yh = d.yellowHalfAlt * 2 * pxPerKm;
        const rw = 0.42 * 2 * pxPerSec;
        const rh = d.redHalfAlt * 2 * pxPerKm;

        const fadeAlpha = tRem < 0 ? clamp(1 + tRem / RADAR_TRAIL_SEC, 0.15, 1) : 1;

        ctx.save();
        ctx.globalAlpha = fadeAlpha;

        // Yellow Caution Envelope (#FFE600 dashed contour)
        ctx.fillStyle = 'rgba(255, 230, 0, 0.04)';
        ctx.strokeStyle = 'rgba(255, 230, 0, 0.5)';
        ctx.lineWidth = 1;
        ctx.setLineDash(FUI_DASH_FINE);
        ctx.fillRect(dx - yw * 0.5, dy - yh * 0.5, yw, yh);
        ctx.strokeRect(dx - yw * 0.5, dy - yh * 0.5, yw, yh);
        ctx.setLineDash(FUI_DASH_NONE);

        // Red High-Probability Conjunction Warning Zone (45° Hatched!)
        ctx.fillStyle = debrisHatchPattern ?? 'rgba(255, 59, 48, 0.18)';
        ctx.fillRect(dx - rw * 0.5, dy - rh * 0.5, rw, rh);
        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(dx - rw * 0.5, dy - rh * 0.5, rw, rh);

        ctx.save();
        ctx.translate(dx, dy);
        drawCornerBrackets(ctx, rw * 0.5 + 3, rh * 0.5 + 3, 6, '#FF3B30', 1.4);
        ctx.restore();

        // 3-layer additive wake streak (zero shadowBlur/gradients)
        const tailLen = 36 + (d.relSpeed - 8) * 8;
        drawFuiBeam3Layer(
          ctx,
          dx,
          dy,
          dx + tailLen,
          dy,
          'rgba(255, 59, 48, 0.22)',
          'rgba(255, 255, 255, 0.85)',
          '#FF3B30',
          95,
          animTime,
          4.5,
          1.2,
          2
        );

        drawDebrisModel3D(ctx, {
          x: dx,
          y: dy,
          radius: 10 + clamp(d.relSpeed - 7.5, 0, 4) * 1.4,
          angle: animTime * 3.8 + d.seed,
          seed: d.seed,
          danger: true,
        });

        if (tRem > -0.2) {
          const topLabelY = clamp(dy - rh * 0.5 - 15, rTop + 34, rBot - 44);
          const botLabelY = clamp(dy + rh * 0.5 + 15, rTop + 56, rBot - 16);
          const clampedX = clamp(dx, rLeft + 86, rRight - 86);
          drawFuiTag(
            ctx,
            clampedX,
            topLabelY,
            `T-${Math.max(0, tRem).toFixed(1)}s · ${d.relSpeed.toFixed(1)} km/s`,
            '#FFFFFF',
            'center',
            `700 13px ${FONT_MONO_CN}`,
            0.86,
            'rgba(255, 59, 48, 0.55)'
          );
          drawFuiTag(
            ctx,
            clamp(dx, rLeft + 46, rRight - 46),
            botLabelY,
            `${d.alt.toFixed(0)} km`,
            '#FFE600',
            'center',
            `600 13px ${FONT_MONO_CN}`,
            0.86,
            'rgba(255, 230, 0, 0.45)'
          );
        }

        ctx.restore();
      }

      // --- Space Station ---
      const pitch = clamp(-vz * 0.055, -0.22, 0.22);
      drawStation(stX, stY, pitch);

      // FUI 45° leader tag for station altitude (flips downward when near top ceiling)
      const stNearTop = stY < rTop + 58;
      drawFuiLeader(
        ctx,
        stX + 26,
        stY + (stNearTop ? 20 : -20),
        14,
        stNearTop ? 18 : -16,
        156,
        '#38BDF8',
        `天宫 ${alt.toFixed(1)} km`,
        '#FFFFFF',
        `700 13.5px ${FONT_MONO_CN}`,
        `${feathered ? '羽化姿态' : '常规姿态'} · 投影 ${Math.round(getSolarArrayProjectedAreaRatio(feathered ? 82 : 0) * 100)}%`,
        'rgba(255, 255, 255, 0.82)',
        `600 12.5px ${FONT_MONO_CN}`
      );

      if (currentMicroIntensity > 0 || leakCompartment >= 0) {
        const readout = leakCompartment >= 0
          ? `${compartmentNames[leakCompartment]}舱压 ${compartmentPressure[leakCompartment].toFixed(0)} kPa · 立即隔离`
          : `${currentMicroLabel} · 盾余量 ${Math.round(shieldIntegrity)}%`;
        const microFlipUp = stY + 66 > rBot;
        const microAnchorY = microFlipUp ? stY - 30 : stY + 34;
        const microDy = microFlipUp ? -22 : 22;
        drawFuiLeader(
          ctx,
          stX + (stNearTop && !microFlipUp ? -22 : 12),
          microAnchorY,
          stNearTop && !microFlipUp ? -14 : 14,
          microDy,
          230,
          leakCompartment >= 0 ? '#FF3B30' : '#FFE600',
          readout,
          '#FFFFFF',
          `700 13px ${FONT_MONO_CN}`
        );
      }

      // --- Physics Overlay (`V`) ---
      if (physicsOverlay) {
        if (Math.abs(vz) > 0.12) {
          drawVectorArrow(
            ctx,
            stX,
            stY,
            stX,
            stY - clamp(vz * 16, -64, 64),
            '#38BDF8',
            `v_z ${vz >= 0 ? '+' : ''}${vz.toFixed(1)}`
          );
        }

        const dragLen = clamp(currentDragRate * 68, 12, 68);
        drawVectorArrow(
          ctx,
          stX + 26,
          stY,
          stX + 26,
          stY + dragLen,
          stormInfo.mult > 1.2 ? '#FF3B30' : '#FFE600',
          `大气阻力 -${currentDragRate.toFixed(2)} km/s`
        );

        const midPt = predPointsPool[Math.min(predCount - 1, 36)];
        if (midPt) {
          const midFlipDown = midPt.y < rTop + 56;
          drawFuiLeader(
            ctx,
            midPt.x,
            midPt.y,
            14,
            midFlipDown ? 20 : -18,
            188,
            '#38BDF8',
            '霍曼变轨 Δv ≈ (v/4)·(Δr/r)',
            '#38BDF8',
            `700 13px ${FONT_MONO_CN}`
          );
        }

        const nearest = findNearestUpcomingDebris();
        if (nearest && nearest.tArrival - elapsed <= RADAR_LEAD_SEC) {
          const ekMj =
            (0.5 * (nearest.massGrams / 1000) * Math.pow(nearest.relSpeed * 1000, 2)) / 1e6;
          const dh = Math.abs(alt - nearest.alt);
          const line1 = `已编目目标 ${nearest.label} (${nearest.massGrams}g @ ${nearest.relSpeed.toFixed(1)} km/s)`;
          const line2 = `动能 Ek = ½mv² = ${ekMj >= 1 ? `${ekMj.toFixed(2)} MJ` : `${(ekMj * 1000).toFixed(0)} kJ`}`;
          const line3 = `当前交会高度差 Δh = ${dh.toFixed(1)} km`;
          const phaseDistance = estimatePhasingSafetyDistanceM(cfg.deltaVPerBurn, Math.max(0, nearest.tArrival - elapsed));
          const line4 = `教学估算：${phaseDistance.toFixed(0)} m 沿轨相位间距 / 单次点火`;
          const cardFont = `600 13px ${FONT_MONO_CN}`;
          const subFont = `600 12.5px ${FONT_MONO_CN}`;
          const cardW = Math.max(
            330,
            measureCachedText(ctx, cardFont, line1) + 26,
            measureCachedText(ctx, subFont, line4) + 26
          );
          const cardH = 104;
          const cxCard = rRight - cardW - 14;
          const cyCard = rTop + 28;

          ctx.fillStyle = 'rgba(9, 11, 14, 0.88)';
          ctx.fillRect(cxCard, cyCard, cardW, cardH);
          ctx.strokeStyle = dh < nearest.redHalfAlt ? '#FF3B30' : 'rgba(255, 255, 255, 0.26)';
          ctx.lineWidth = 1;
          ctx.strokeRect(cxCard, cyCard, cardW, cardH);

          ctx.font = cardFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(line1, cxCard + 12, cyCard + 22);
          ctx.fillStyle = '#FFE600';
          ctx.fillText(line2, cxCard + 12, cyCard + 46);
          ctx.fillStyle = dh >= nearest.yellowHalfAlt ? '#38BDF8' : dh >= nearest.redHalfAlt ? '#FFE600' : '#FF554A';
          ctx.fillText(line3, cxCard + 12, cyCard + 70);
          ctx.fillStyle = '#cbd5e1';
          ctx.font = subFont;
          ctx.fillText(line4, cxCard + 12, cyCard + 93);

          const nx = timeToX(Math.max(0, nearest.tArrival - elapsed));
          const ny = altToY(nearest.alt);
          ctx.strokeStyle = 'rgba(255, 230, 0, 0.45)';
          ctx.setLineDash(FUI_DASH_ALERT);
          ctx.beginPath();
          ctx.moveTo(nx, ny);
          ctx.lineTo(nx, stY);
          ctx.stroke();
          ctx.setLineDash(FUI_DASH_NONE);
        }
      }

      // Solar Storm Active CAD Alert Banner
      if (currentStormLabel) {
        const stormTxt = `[!] 太阳风暴 · ${currentStormLabel}`;
        const stormFont = `700 14px ${FONT_MONO_CN}`;
        const bw = Math.max(320, measureCachedText(ctx, stormFont, stormTxt) + 32);
        const bx = (rLeft + rRight) * 0.5 - bw * 0.5;
        const by = rTop + 28;
        ctx.fillStyle = 'rgba(9, 11, 14, 0.90)';
        ctx.fillRect(bx, by, bw, 30);
        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, 30);
        ctx.font = stormFont;
        ctx.fillStyle = '#FF554A';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(stormTxt, (rLeft + rRight) * 0.5, by + 20);
      }

      // Clean-pass / Close-call crisp FUI tag banner (readable over 380 km hatched floor)
      if (statusBanner) {
        drawFuiTag(
          ctx,
          (rLeft + rRight) * 0.5,
          rBot - 22,
          statusBanner.text,
          statusBanner.color,
          'center',
          `700 14px ${FONT_MONO_CN}`,
          0.92,
          statusBanner.color
        );
      }

      particles.draw(ctx);
      ctx.restore(); // end radar clip
      ctx.restore(); // end screenShake
    };

    // --- Direct Canvas Pointer Controls ---
    const handlePointerDown = (e: PointerEvent) => {
      if (paused || completed) return;
      const rect = canvasHandle.getRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (
        x < radarRect.left ||
        x > radarRect.right ||
        y < radarRect.top ||
        y > radarRect.bottom
      ) {
        return;
      }
      const stY = altToY(alt);
      if (Math.abs(y - stY) <= 28) {
        fireBurn('circ');
      } else if (y < stY) {
        fireBurn('up');
      } else {
        fireBurn('down');
      }
    };

    // Keyboard controls preserve the shell shortcuts and leave native controls editable.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (paused || completed) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const k = e.key.toLowerCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (tag === 'SELECT' && k !== 'i')) return;
      if (k === 'w' || e.key === 'ArrowUp') {
        e.preventDefault();
        fireBurn('up');
      } else if (k === 's' || e.key === 'ArrowDown') {
        e.preventDefault();
        fireBurn('down');
      } else if (k === 'g') {
        e.preventDefault();
        toggleFeathering();
      } else if (k === 'i') {
        e.preventDefault();
        isolateSelectedCompartment();
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        fireBurn('circ');
      }
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);

    resetLevel(levelIndex);

    const loop = (ts: number) => {
      if (destroyed) return;
      if (document.hidden) {
        lastTs = ts;
        rafId = requestAnimationFrame(loop);
        return;
      }
      const rawDtMs = ts - lastTs;
      reportFrameDelta(rawDtMs);
      const dt = clamp(rawDtMs / 1000, 0, 0.05);
      lastTs = ts;

      const curSize = canvasHandle.getSize();
      const curDpr = canvasHandle.getDpr();
      if (curSize.width !== lastRenderedW || curSize.height !== lastRenderedH || curDpr !== lastRenderedDpr) {
        needsRender = true;
      }

      if (!paused && !completed) {
        animTime += dt;
        stepSimulation(dt);
        needsRender = true;
      }
      if (needsRender) {
        needsRender = false;
        render();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return {
      destroy() {
        destroyed = true;
        cancelAnimationFrame(rafId);
        canvas.removeEventListener('pointerdown', handlePointerDown);
        window.removeEventListener('keydown', handleKeyDown);
        host.hud.clearTactileDeck();
        canvasHandle.destroy();
      },
      setLevel(idx: number) {
        resetLevel(idx);
      },
      restart() {
        resetLevel(levelIndex);
      },
      setPaused(p: boolean) {
        paused = p;
        lastTs = performance.now();
        needsRender = true;
      },
      setPhysicsOverlay(enabled: boolean) {
        physicsOverlay = enabled;
        needsRender = true;
      },
    };
  },
};
