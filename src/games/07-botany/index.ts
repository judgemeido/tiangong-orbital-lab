import {
  clamp,
  computeSafeViewport,
  drawCornerBrackets,
  drawFuiBeam3Layer,
  drawFuiLeader,
  drawFuiTag,
  drawRadarTickRing,
  FONT_MONO_CN,
  FUI_DASH_ALERT,
  FUI_DASH_ISO_INNER,
  FUI_DASH_ISO_OUTER,
  FUI_DASH_NONE,
  FUI_SAFE_MARGIN,
  lerp,
  measureCachedText,
  ParticleSystem,
  setupHiDPICanvas,
  type HiDPICanvasHandle,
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
import { reportFrameDelta } from '../../core/perf-profile';

type SensorBand = 'rgb' | 'ir' | 'sar';
type ScanMode = 'wide' | 'detail';
type EnvZoneKind = 'night' | 'cloud';
type TargetVisualKind =
  | 'cargo-ship'
  | 'sea-bridge'
  | 'oil-slick'
  | 'wind-farm'
  | 'wildfire'
  | 'geothermal'
  | 'night-vessel'
  | 'flood-levee'
  | 'typhoon-eye'
  | 'storm-tanker';

interface EnvZone {
  id: number;
  kind: EnvZoneKind;
  worldY: number; // world Y along ground track (increases upward as ground scrolls down)
  height: number; // thickness in world px
  xNorm: number; // center X 0..1 (for cloud deck; night spans full width)
  widthNorm: number; // width fraction (for cloud deck)
  seed: number;
}

interface GroundTarget {
  id: number;
  code: string;
  label: string;
  requiredBand: SensorBand;
  visual: TargetVisualKind;
  xNorm: number; // 0.14..0.86 inside stage width
  worldY: number;
  captured: boolean;
  missed: boolean;
  priority: boolean;
  evidenceQuality: number;
  captureFlash: number;
  tempC?: number; // thermal signature for IR targets
  heading: number;
  seed: number;
}

interface CaptureStamp {
  x: number;
  y: number;
  label: string;
  band: SensorBand;
  life: number;
  maxLife: number;
}

interface FloatingBanner {
  text: string;
  tone: 'nominal' | 'caution' | 'critical' | 'info';
  life: number;
  maxLife: number;
}

interface LevelConfig {
  index: number;
  quota: number;
  priorityQuota: number;
  maxMissed: number;
  timeLimit: number;
  scrollSpeed: number; // world px / sec
  bands: SensorBand[];
  spawnIntervalPx: number;
  codexId: string;
}

const BAND_META: Record<
  SensorBand,
  {
    name: string;
    short: string;
    key: string;
    wavelength: string;
    resolution: string;
    color: string;
    tintBg: string;
    desc: string;
  }
> = {
  rgb: {
    name: '可见光 RGB',
    short: 'RGB',
    key: 'Q',
    wavelength: '450–700 nm',
    resolution: '教学细节档',
    color: '#FFFFFF',
    tintBg: 'rgba(255, 255, 255, 0.12)',
    desc: '可见纹理细节 · 需合适照明，云会遮挡地表',
  },
  ir: {
    name: '热红外 IR',
    short: 'IR',
    key: 'W',
    wavelength: '8–14 μm',
    resolution: '教学热档',
    color: '#FFE600',
    tintBg: 'rgba(255, 230, 0, 0.14)',
    desc: '昼夜观测热异常 · 厚云会妨碍地表热观测',
  },
  sar: {
    name: '穿云雷达 SAR',
    short: 'SAR',
    key: 'E',
    wavelength: 'C-Band 5.4 GHz',
    resolution: '教学雷达档',
    color: '#38BDF8',
    tintBg: 'rgba(56, 189, 248, 0.14)',
    desc: '主动微波成像 · 多云/夜间可用，但有几何与散射影响',
  },
};

const ROLL_MARKS = [-30, -15, 0, 15, 30];
const TURBINE_COLS = [-22, 0, 22];
const TURBINE_ROWS = [-11, 11];
const RGB_BAY_COLORS = ['#38BDF8', '#FFE600', '#FF3B30', '#E2E8F0'];

const LEVEL_CONFIGS: LevelConfig[] = [
  {
    index: 0,
    quota: 6,
    priorityQuota: 1,
    maxMissed: 3,
    timeLimit: 95,
    scrollSpeed: 72,
    bands: ['rgb', 'ir'],
    spawnIntervalPx: 385,
    codexId: 'eo-thermal-ir',
  },
  {
    index: 1,
    quota: 8,
    priorityQuota: 2,
    maxMissed: 3,
    timeLimit: 105,
    scrollSpeed: 84,
    bands: ['rgb', 'sar'],
    spawnIntervalPx: 370,
    codexId: 'eo-sar-radar',
  },
  {
    index: 2,
    quota: 10,
    priorityQuota: 3,
    maxMissed: 3,
    timeLimit: 118,
    scrollSpeed: 96,
    bands: ['rgb', 'ir', 'sar'],
    spawnIntervalPx: 355,
    codexId: 'eo-multispectral',
  },
];

const RGB_POOL: { label: string; visual: TargetVisualKind }[] = [
  { label: '远洋集装箱货轮', visual: 'cargo-ship' },
  { label: '跨海斜拉大桥', visual: 'sea-bridge' },
  { label: '海面溢油漂移带', visual: 'oil-slick' },
  { label: '近海风电阵列', visual: 'wind-farm' },
];

const IR_POOL: { label: string; visual: TargetVisualKind; tempC: number }[] = [
  { label: '夜间林区山火点', visual: 'wildfire', tempC: 486 },
  { label: '山谷地热异常带', visual: 'geothermal', tempC: 274 },
  { label: '夜航轮机热特征', visual: 'night-vessel', tempC: 192 },
];

const SAR_POOL: { label: string; visual: TargetVisualKind }[] = [
  { label: '洪涝决口堤坝', visual: 'flood-levee' },
  { label: '台风眼壁风场', visual: 'typhoon-eye' },
  { label: '云下遇险油轮', visual: 'storm-tanker' },
];

const META: GameMeta = {
  id: 'botany',
  number: '07',
  shortTitle: '对地遥感',
  title: '星载对地遥感测绘',
  enTitle: 'EARTH OBSERVATION SAR',
  moduleName: '问天对地观测平台',
  genre: '多波段遥感抓拍',
  tagline: '规划宽幅与精细观测，在多波段影像中判读灾情证据并提交调查成果',
  accent: '#38BDF8',
  hubAnchor: { x: 0.27, y: 0.52 },
  briefingSteps: [
    {
      title: '卫星侧摆 · 对准过境目标',
      desc: '移动鼠标或按 A / D 控制卫星左右侧摆（±32°）。C 在宽幅普查与精细成像间切换：宽幅较容易套住目标，精细模式更考验瞄准，但能给重点目标留下更高质量证据。',
    },
    {
      title: '按 Q / W / E 实时切换波段滤镜',
      desc: 'Q 可见光记录晴空地表纹理；W 热红外观测地表热异常，但厚云会遮挡地表信号；E 主动 SAR 在许多云层条件与夜间仍可成像，但雷达散射、侧视阴影与斑点都需要判读。',
    },
    {
      title: '焦点变绿即刻快门抓拍',
      desc: '当目标进入取景框且波段匹配时，准星会锁定为翠绿色，点击画布或按 Space 触发高速快门完成测绘存档。',
    },
  ],
  controlsHint:
    '鼠标 / A·D 侧摆 ｜ Q RGB · W IR · E SAR ｜ C 宽幅/精细 ｜ 左键 / Space 快门',
  levels: [
    {
      index: 0,
      name: '晴空与夜视',
      subtitle: '可见光高分测绘与晨昏夜暗热红外侦察',
      objective: '在有限过境窗口内用 RGB / IR 完成 6 次有效观测；为重点目标选择精细成像并取得高质量证据（可点底部按钮或按 C）',
    },
    {
      index: 1,
      name: '台风穿云 SAR',
      subtitle: '多云/夜间的主动微波观测与灾情判读',
      objective: '结合天气、SAR / RGB 与宽幅覆盖完成 8 次应急观测；至少为 2 个重点目标取得高质量影像（漏拍 ≤ 3）',
    },
    {
      index: 2,
      name: '多源综合普查',
      subtitle: '高速轨下点 · 晴空/夜暗/台风三波段联测',
      objective: '调度 RGB / IR / SAR 与宽幅/精细模式完成 10 次普查；为至少 3 个重点目标提交高质量证据（漏拍 ≤ 3）',
    },
  ],
  codexIds: ['eo-multispectral', 'eo-thermal-ir', 'eo-sar-radar'],
};

interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
  swathW: number;
  swathH: number;
  swathY: number;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function coastlineXNorm(worldY: number): number {
  // Smooth continuous coastline curve separating western mainland (left) and eastern coastal sea (right)
  return (
    0.46 +
    Math.sin(worldY * 0.0022) * 0.13 +
    Math.sin(worldY * 0.0053 + 1.4) * 0.055 +
    Math.cos(worldY * 0.0011 - 0.8) * 0.04
  );
}

function riverXNorm(worldY: number): number {
  return (
    0.22 +
    Math.sin(worldY * 0.0031 + 0.7) * 0.065 +
    Math.cos(worldY * 0.0067) * 0.024
  );
}

class EarthObservationGame implements GameInstance {
  private handle: HiDPICanvasHandle;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private host: GameHostAPI;
  private particles = new ParticleSystem();

  private width = 1280;
  private height = 720;
  private rafId = 0;
  private lastTs = 0;
  private destroyed = false;
  private paused = false;
  private finished = false;
  private elapsed = 0;

  private levelIdx = 0;
  private config: LevelConfig = LEVEL_CONFIGS[0];

  // Orbital & sensor state
  private scrollY = 0; // total scrolled world px
  private activeBand: SensorBand = 'rgb';
  private scanMode: ScanMode = 'wide';
  private swathXNorm = 0.5; // 0.14..0.86
  private targetSwathXNorm = 0.5;
  private rollAngleDeg = 0; // -32..+32
  private shutterCooldown = 0;
  private shutterFlash = 0;
  private sarScanPhase = 0;

  // Mission counters
  private capturedCount = 0;
  private priorityCapturedCount = 0;
  private priorityMissedCount = 0;
  private missedCount = 0;
  private wrongBandShots = 0;
  private combo = 0;
  private bestCombo = 0;
  private score = 0;
  private timeLeft = 95;
  private nextTargetId = 1;
  private nextZoneId = 1;
  private nextSpawnWorldY = 0;
  private spawnSequenceIdx = 0;

  private targets: GroundTarget[] = [];
  private zones: EnvZone[] = [];
  private stamps: CaptureStamp[] = [];
  private banner: FloatingBanner | null = null;
  private lockedTargetId: number | null = null;
  private lockedMismatchBand: SensorBand | null = null;

  // Input state
  private keys = new Set<string>();
  private btnRgb: HTMLButtonElement | null = null;
  private btnIr: HTMLButtonElement | null = null;
  private btnSar: HTMLButtonElement | null = null;
  private btnShutter: HTMLButtonElement | null = null;
  private btnWideMode: HTMLButtonElement | null = null;
  private btnDetailMode: HTMLButtonElement | null = null;
  private scanModeStatus: HTMLSpanElement | null = null;

  // Dirty-check state for tactile deck (eliminates 60Hz DOM writes)
  private deckStateKey = '';
  private needsRender = true;
  private loopBound: (ts: number) => void;
  private lockScratch: { target: GroundTarget | null; bandMatches: boolean } = {
    target: null,
    bandMatches: false,
  };

  // Pre-allocated coastline & river sample buffers (zero per-frame GC / 5x fewer trig calls)
  private sampleCapacity = 64;
  private sampleCoastX = new Float32Array(64);
  private sampleRiverX = new Float32Array(64);
  private sampleScreenY = new Float32Array(64);
  private sampleWorldY = new Float32Array(64);

  // Pre-cached hatching patterns
  private nightHatchRgb: CanvasPattern | null = null;
  private nightHatchAmb: CanvasPattern | null = null;
  private cloudHatchIr: CanvasPattern | null = null;
  private cloudHatchOpt: CanvasPattern | null = null;
  private innerHatchIr: CanvasPattern | null = null;
  private innerHatchOpt: CanvasPattern | null = null;
  private slickHatchSar: CanvasPattern | null = null;
  private slickHatchOpt: CanvasPattern | null = null;
  private irTargetHatch: CanvasPattern | null = null;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;

  constructor(canvasHost: HTMLElement, host: GameHostAPI) {
    this.host = host;
    this.handle = setupHiDPICanvas(canvasHost, (w, h) => {
      this.width = w;
      this.height = h;
      this.needsRender = true;
    });
    this.canvas = this.handle.canvas;
    this.ctx = this.handle.ctx;
    this.canvas.className = 'game-canvas';
    this.canvas.style.cursor = 'crosshair';
    const sz = this.handle.getSize();
    this.width = sz.width;
    this.height = sz.height;

    this.nightHatchRgb = getHatchingPattern(this.ctx, 'rgba(255, 230, 0, 0.08)', 14, 1, 'rgba(9, 11, 14, 0.88)');
    this.nightHatchAmb = getHatchingPattern(this.ctx, 'rgba(255, 230, 0, 0.08)', 14, 1, 'rgba(9, 11, 14, 0.78)');
    this.cloudHatchIr = getHatchingPattern(this.ctx, 'rgba(56, 189, 248, 0.36)', 8, 1.1, 'rgba(11, 18, 28, 0.72)');
    this.cloudHatchOpt = getHatchingPattern(this.ctx, 'rgba(255, 59, 48, 0.32)', 9, 1.1, 'rgba(255, 255, 255, 0.06)');
    this.innerHatchIr = getHatchingPattern(this.ctx, 'rgba(56, 189, 248, 0.56)', 6, 1.2, 'rgba(11, 18, 28, 0.85)');
    this.innerHatchOpt = getHatchingPattern(this.ctx, 'rgba(255, 59, 48, 0.52)', 6, 1.2, 'rgba(255, 59, 48, 0.08)');
    this.slickHatchSar = getHatchingPattern(this.ctx, 'rgba(56, 189, 248, 0.35)', 6, 1, 'rgba(9, 11, 14, 0.92)');
    this.slickHatchOpt = getHatchingPattern(this.ctx, 'rgba(255, 230, 0, 0.35)', 6, 1, 'rgba(9, 11, 14, 0.92)');
    this.irTargetHatch = getHatchingPattern(this.ctx, 'rgba(255, 59, 48, 0.55)', 6, 1.2, 'rgba(255, 230, 0, 0.14)');

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.loopBound = (ts) => this.loop(ts);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.canvas.addEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);

    this.buildTactileDeck();
    this.setLevel(host.getLevel());

    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private cachedStage: StageRect = {
    x: FUI_SAFE_MARGIN,
    y: 166,
    w: 800,
    h: 420,
    swathW: 220,
    swathH: 150,
    swathY: 300,
  };
  private lastStageW = -1;
  private lastStageH = -1;

  private getStageRect(): StageRect {
    if (this.width === this.lastStageW && this.height === this.lastStageH) {
      return this.cachedStage;
    }
    this.lastStageW = this.width;
    this.lastStageH = this.height;
    const sv = computeSafeViewport(this.width, this.height, { deckRows: 2 });
    const topSafe = sv.top + 14; // +14 leaves clean room for roll-angle ruler in top-center gap
    const botSafe = sv.compact ? 182 : 204; // clears 2-tier botany deck + bottom-left/right cards
    const sidePad = Math.max(sv.inset, clamp(Math.round(this.width * 0.022), 16, 40));
    const x = sidePad;
    const y = topSafe;
    const w = Math.max(520, this.width - sidePad * 2);
    const h = Math.max(300, this.height - topSafe - botSafe);
    const scanModeScale = this.scanMode === 'detail' ? 0.72 : 1.28;
    const swathW = clamp(w * 0.215, 206, 300) * scanModeScale;
    const swathH = clamp(h * 0.315, 134, 210);
    const swathY = y + h * 0.56 - swathH * 0.5;
    this.cachedStage.x = x;
    this.cachedStage.y = y;
    this.cachedStage.w = w;
    this.cachedStage.h = h;
    this.cachedStage.swathW = swathW;
    this.cachedStage.swathH = swathH;
    this.cachedStage.swathY = swathY;
    return this.cachedStage;
  }

  private getSpeedScale(st: StageRect): number {
    return clamp(st.h / 468, 0.85, 1.45);
  }

  private worldYToScreenY(worldY: number, st: StageRect): number {
    // Higher worldY is ahead of the satellite (higher up on screen); as scrollY increases, worldY moves downward.
    return st.y + st.h - (worldY - this.scrollY);
  }

  private buildTactileDeck(): void {
    const deck = this.host.hud.getTactileDeck();
    this.host.hud.clearTactileDeck();
    deck.classList.add('hud-tactile-deck--botany');

    const makeBtn = (label: string, keyHint: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'deck-ctrl-btn';
      btn.innerHTML = `<span>${label}</span><span class="k-badge">${keyHint}</span>`;
      btn.addEventListener('click', () => {
        onClick();
        btn.blur();
      });
      deck.appendChild(btn);
      return btn;
    };

    this.btnRgb = makeBtn('可见光 RGB', 'Q', () => this.selectBand('rgb'));
    this.btnIr = makeBtn('热红外 IR', 'W', () => this.selectBand('ir'));
    this.btnSar = makeBtn('穿云雷达 SAR', 'E', () => this.selectBand('sar'));
    this.btnShutter = makeBtn('快门抓拍', 'Space', () => this.triggerShutter());

    const modeControl = document.createElement('div');
    modeControl.className = 'botany-mode-control';
    modeControl.setAttribute('role', 'group');
    modeControl.setAttribute('aria-label', '成像模式');

    const modeHeading = document.createElement('div');
    modeHeading.className = 'botany-mode-heading';
    modeHeading.innerHTML = '<span>成像模式</span><span class="k-badge">C 切换</span>';
    modeControl.appendChild(modeHeading);

    const modeButtons = document.createElement('div');
    modeButtons.className = 'botany-mode-buttons';
    this.btnWideMode = document.createElement('button');
    this.btnWideMode.type = 'button';
    this.btnWideMode.className = 'deck-ctrl-btn botany-mode-option';
    this.btnWideMode.textContent = '宽幅普查';
    this.btnWideMode.setAttribute('aria-pressed', 'true');
    this.btnWideMode.addEventListener('click', () => this.setScanMode('wide'));
    this.btnDetailMode = document.createElement('button');
    this.btnDetailMode.type = 'button';
    this.btnDetailMode.className = 'deck-ctrl-btn botany-mode-option';
    this.btnDetailMode.textContent = '精细成像';
    this.btnDetailMode.setAttribute('aria-pressed', 'false');
    this.btnDetailMode.addEventListener('click', () => this.setScanMode('detail'));
    modeButtons.append(this.btnWideMode, this.btnDetailMode);
    modeControl.appendChild(modeButtons);

    this.scanModeStatus = document.createElement('span');
    this.scanModeStatus.className = 'botany-mode-status';
    modeControl.appendChild(this.scanModeStatus);
    deck.appendChild(modeControl);
    this.syncDeckButtons();
  }

  private syncDeckButtons(force = false): void {
    const readyLock = this.lockedTargetId !== null && this.lockedMismatchBand === null;
    const key = `${this.levelIdx}|${this.activeBand}|${this.scanMode}|${readyLock ? 1 : 0}`;
    if (!force && key === this.deckStateKey) return;
    this.deckStateKey = key;

    const bands = this.config.bands;
    const setBandBtn = (btn: HTMLButtonElement | null, band: SensorBand): void => {
      if (!btn) return;
      const enabled = bands.includes(band);
      btn.disabled = !enabled;
      btn.style.opacity = enabled ? '1' : '0.42';
      btn.classList.toggle('is-active', this.activeBand === band);
    };
    setBandBtn(this.btnRgb, 'rgb');
    setBandBtn(this.btnIr, 'ir');
    setBandBtn(this.btnSar, 'sar');
    if (this.btnShutter) {
      this.btnShutter.classList.toggle('is-gold', readyLock);
    }
    const detail = this.scanMode === 'detail';
    this.btnWideMode?.classList.toggle('is-active', !detail);
    this.btnWideMode?.setAttribute('aria-pressed', String(!detail));
    this.btnDetailMode?.classList.toggle('is-active', detail);
    this.btnDetailMode?.setAttribute('aria-pressed', String(detail));
    if (this.scanModeStatus) {
      this.scanModeStatus.textContent = detail
        ? '视场较窄 · 重点证据质量更高'
        : '覆盖较宽 · 重点证据质量一般';
    }
  }

  private toggleScanMode(): void {
    this.setScanMode(this.scanMode === 'wide' ? 'detail' : 'wide');
  }

  private setScanMode(mode: ScanMode): void {
    if (this.paused || this.finished || mode === this.scanMode) return;
    this.scanMode = mode;
    // The cached geometry includes the active sensor footprint.
    this.lastStageW = -1;
    this.lastStageH = -1;
    this.getStageRect();
    this.host.audio.playSwitch();
    this.showBanner(
      this.scanMode === 'wide'
        ? '宽幅普查 · 覆盖更宽，重点目标证据质量较低'
        : '精细成像 · 成像幅宽变窄，瞄准重点目标可获得高质量证据',
      'info',
      1.8
    );
    this.syncDeckButtons();
    this.syncHud();
  }

  private selectBand(band: SensorBand): void {
    if (this.paused || this.finished) return;
    if (!this.config.bands.includes(band)) {
      this.showBanner(`本关未启用 ${BAND_META[band].name} 通道`, 'info', 1.4);
      return;
    }
    if (this.activeBand === band) return;
    this.activeBand = band;
    this.host.audio.playSwitch();
    this.syncDeckButtons();
    if (band === 'ir') {
      this.host.unlockCodex('eo-thermal-ir');
    } else if (band === 'sar') {
      this.host.unlockCodex('eo-sar-radar');
    } else {
      this.host.unlockCodex('eo-multispectral');
    }
    this.syncHud();
  }

  private showBanner(
    text: string,
    tone: 'nominal' | 'caution' | 'critical' | 'info' = 'info',
    duration = 1.9
  ): void {
    this.banner = { text, tone, life: duration, maxLife: duration };
  }

  public setLevel(levelIndex: number): void {
    this.levelIdx = clamp(levelIndex, 0, LEVEL_CONFIGS.length - 1);
    this.config = LEVEL_CONFIGS[this.levelIdx];
    this.restart();
  }

  public restart(): void {
    this.paused = false;
    this.finished = false;
    this.elapsed = 0;
    this.scrollY = 0;
    this.activeBand = 'rgb';
    this.scanMode = 'wide';
    this.lastStageW = -1;
    this.lastStageH = -1;
    this.swathXNorm = 0.5;
    this.targetSwathXNorm = 0.5;
    this.rollAngleDeg = 0;
    this.shutterCooldown = 0;
    this.shutterFlash = 0;
    this.sarScanPhase = 0;

    this.capturedCount = 0;
    this.priorityCapturedCount = 0;
    this.priorityMissedCount = 0;
    this.missedCount = 0;
    this.wrongBandShots = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.score = 0;
    this.timeLeft = this.config.timeLimit;
    this.targets = [];
    this.zones = [];
    this.stamps = [];
    this.particles.clear();
    this.banner = null;
    this.lockedTargetId = null;
    this.lockedMismatchBand = null;
    this.spawnSequenceIdx = 0;

    const st = this.getStageRect();
    // Place first target already near upper third so gameplay starts immediately without dead wait
    this.nextSpawnWorldY = st.h * 0.92;
    this.ensureUpcomingTargets(st);

    const lvl = META.levels[this.levelIdx];
    this.host.hud.setObjective(lvl.objective);
    this.host.hud.setControlsHint(META.controlsHint);
    this.host.hud.setMetrics([
      { id: 'progress', label: '目标 / 重点证据', value: `0/${this.config.quota} · 重0/${this.config.priorityQuota}`, ratio: 0, status: 'info' },
      { id: 'band', label: '成像波段', value: 'RGB · 宽幅', status: 'nominal' },
      { id: 'roll', label: '卫星侧摆角', value: '0.0°', status: 'info' },
      { id: 'combo', label: '连击 / 漏拍', value: `×0 · 漏0/${this.config.maxMissed}`, status: 'nominal' },
    ]);
    this.syncDeckButtons(true);
    this.syncHud();
    this.needsRender = true;
    this.showBanner(`已进入${lvl.name} · 侧摆瞄准并切换对应波段抓拍`, 'info', 2.4);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.lastTs = performance.now();
    this.needsRender = true;
  }

  public setPhysicsOverlay(_enabled: boolean): void {
    this.needsRender = true;
  }

  public destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.host.hud.getTactileDeck().classList.remove('hud-tactile-deck--botany');
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.handle.destroy();
  }

  private pickNextBandForSpawn(): SensorBand {
    const seqIdx = this.spawnSequenceIdx++;
    if (this.levelIdx === 0) {
      const pattern: SensorBand[] = ['rgb', 'ir', 'rgb', 'ir', 'ir', 'rgb', 'ir', 'rgb'];
      return pattern[seqIdx % pattern.length];
    }
    if (this.levelIdx === 1) {
      const pattern: SensorBand[] = ['sar', 'rgb', 'sar', 'rgb', 'sar', 'sar', 'rgb', 'sar'];
      return pattern[seqIdx % pattern.length];
    }
    const pattern: SensorBand[] = ['rgb', 'ir', 'sar', 'ir', 'sar', 'rgb', 'sar', 'ir', 'rgb', 'sar'];
    return pattern[seqIdx % pattern.length];
  }

  private ensureUpcomingTargets(st: StageRect): void {
    const horizonWorldY = this.scrollY + st.h + 520;
    while (this.nextSpawnWorldY < horizonWorldY) {
      const band = this.pickNextBandForSpawn();
      const worldY = this.nextSpawnWorldY;
      const seed = this.nextTargetId * 19.37 + this.levelIdx * 7.1;
      const coastX = coastlineXNorm(worldY);
      const riverX = riverXNorm(worldY);

      let xNorm = 0.5;
      let label = '';
      let visual: TargetVisualKind = 'cargo-ship';
      let tempC: number | undefined;

      if (band === 'rgb') {
        const pick = RGB_POOL[this.nextTargetId % RGB_POOL.length];
        label = pick.label;
        visual = pick.visual;
        if (visual === 'cargo-ship' || visual === 'oil-slick' || visual === 'wind-farm') {
          // Place offshore on ocean side (right of coastline)
          xNorm = clamp(coastX + 0.14 + hash01(seed) * 0.2, 0.56, 0.84);
        } else {
          // Sea bridge near coastline bay
          xNorm = clamp(coastX + 0.03 + (hash01(seed) - 0.5) * 0.08, 0.36, 0.72);
        }
      } else if (band === 'ir') {
        const pick = IR_POOL[this.nextTargetId % IR_POOL.length];
        label = pick.label;
        visual = pick.visual;
        tempC = pick.tempC + Math.round((hash01(seed + 2) - 0.5) * 48);
        if (visual === 'night-vessel') {
          xNorm = clamp(coastX + 0.15 + hash01(seed) * 0.18, 0.56, 0.84);
        } else {
          // Land wildfire / geothermal on mainland (left of coastline)
          xNorm = clamp(0.16 + hash01(seed) * Math.max(0.14, coastX - 0.24), 0.16, 0.44);
        }
        // Spawn a full-width night terminator band covering this IR target
        this.zones.push({
          id: this.nextZoneId++,
          kind: 'night',
          worldY,
          height: 265,
          xNorm: 0.5,
          widthNorm: 1.0,
          seed,
        });
      } else {
        const pick = SAR_POOL[this.nextTargetId % SAR_POOL.length];
        label = pick.label;
        visual = pick.visual;
        if (visual === 'flood-levee') {
          xNorm = clamp(riverX + (hash01(seed) - 0.5) * 0.05, 0.17, 0.4);
        } else {
          xNorm = clamp(coastX + 0.12 + hash01(seed) * 0.22, 0.52, 0.84);
        }
        // Spawn a dense typhoon cloud deck covering this SAR target
        this.zones.push({
          id: this.nextZoneId++,
          kind: 'cloud',
          worldY,
          height: 255,
          xNorm: clamp(xNorm + (hash01(seed + 5) - 0.5) * 0.06, 0.2, 0.8),
          widthNorm: 0.46,
          seed,
        });
      }

      const codePrefix = band === 'rgb' ? 'OPT' : band === 'ir' ? 'THR' : 'SAR';
      this.targets.push({
        id: this.nextTargetId++,
        code: `${codePrefix}-${String(this.nextTargetId - 1).padStart(2, '0')}`,
        label,
        requiredBand: band,
        visual,
        xNorm,
        worldY,
        captured: false,
        missed: false,
        priority: (this.nextTargetId - 1) % 3 === 0,
        evidenceQuality: 0,
        captureFlash: 0,
        tempC,
        heading: (hash01(seed + 9) - 0.5) * 0.7,
        seed,
      });

      const jitter = (hash01(seed + 13) - 0.5) * 44;
      this.nextSpawnWorldY += (this.config.spawnIntervalPx + jitter) * this.getSpeedScale(st);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.repeat && (e.code === 'Space' || e.code === 'KeyQ' || e.code === 'KeyW' || e.code === 'KeyE' || e.code === 'KeyC')) {
      return;
    }
    this.keys.add(e.code);
    if (this.paused || this.finished) return;

    if (e.code === 'KeyQ') {
      e.preventDefault();
      this.selectBand('rgb');
    } else if (e.code === 'KeyW') {
      e.preventDefault();
      this.selectBand('ir');
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      this.selectBand('sar');
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.triggerShutter();
    } else if (e.code === 'KeyC') {
      e.preventDefault();
      this.toggleScanMode();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.paused || this.finished) return;
    const rect = this.handle.getRect();
    const px = e.clientX - rect.left;
    const st = this.getStageRect();
    if (px >= st.x && px <= st.x + st.w) {
      const halfNorm = (st.swathW * 0.5) / st.w;
      this.targetSwathXNorm = clamp((px - st.x) / st.w, halfNorm + 0.015, 1 - halfNorm - 0.015);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.paused || this.finished || e.button !== 0) return;
    const rect = this.handle.getRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const st = this.getStageRect();
    if (px < st.x || px > st.x + st.w || py < st.y || py > st.y + st.h) return;
    const halfNorm = (st.swathW * 0.5) / st.w;
    this.targetSwathXNorm = clamp((px - st.x) / st.w, halfNorm + 0.015, 1 - halfNorm - 0.015);
    this.triggerShutter();
  }

  private evaluateLock(st: StageRect): { target: GroundTarget | null; bandMatches: boolean } {
    const viewCx = st.x + this.swathXNorm * st.w;
    const viewCy = st.swathY + st.swathH * 0.5;
    let best: GroundTarget | null = null;
    let bestDist = Infinity;

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.captured || t.missed) continue;
      const tx = st.x + t.xNorm * st.w;
      const ty = this.worldYToScreenY(t.worldY, st);
      const insideX = Math.abs(tx - viewCx) <= st.swathW * 0.44;
      const insideY = Math.abs(ty - viewCy) <= st.swathH * 0.44;
      if (insideX && insideY) {
        const d = Math.hypot(tx - viewCx, ty - viewCy);
        if (d < bestDist) {
          bestDist = d;
          best = t;
        }
      }
    }

    if (!best) {
      this.lockedTargetId = null;
      this.lockedMismatchBand = null;
      this.lockScratch.target = null;
      this.lockScratch.bandMatches = false;
      return this.lockScratch;
    }
    this.lockedTargetId = best.id;
    const matches = best.requiredBand === this.activeBand;
    this.lockedMismatchBand = matches ? null : best.requiredBand;
    this.lockScratch.target = best;
    this.lockScratch.bandMatches = matches;
    return this.lockScratch;
  }

  private triggerShutter(): void {
    if (this.paused || this.finished || this.shutterCooldown > 0) return;
    const st = this.getStageRect();
    this.shutterCooldown = 0.28;
    this.shutterFlash = 1.0;

    const { target, bandMatches } = this.evaluateLock(st);
    const viewCx = st.x + this.swathXNorm * st.w;
    const viewCy = st.swathY + st.swathH * 0.5;

    if (!target) {
      this.host.audio.playClick();
      this.showBanner('空拍 · 请先侧摆取景框套住过境目标再触发快门', 'caution', 1.4);
      return;
    }

    const tx = st.x + target.xNorm * st.w;
    const ty = this.worldYToScreenY(target.worldY, st);

    if (!bandMatches) {
      this.wrongBandShots++;
      this.combo = 0;
      this.host.audio.playWarning();
      const need = BAND_META[target.requiredBand];
      if (target.requiredBand === 'sar') {
        this.showBanner(
          `浓云遮挡${BAND_META[this.activeBand].short}波段 · 请按 ${need.key} 切穿云雷达 SAR 透云成像`,
          'caution',
          2.2
        );
      } else if (target.requiredBand === 'ir') {
        this.showBanner(
          `夜暗区目标需热辐射测温 · 请按 ${need.key} 切热红外 IR 锁定高温火源`,
          'caution',
          2.2
        );
      } else {
        this.showBanner(
          `晴空地物纹理判读 · 请按 ${need.key} 切可见光 RGB 获取教学高细节影像`,
          'caution',
          2.2
        );
      }
      this.syncHud();
      return;
    }

    // Valid capture. Wide scan trades evidence quality for a much larger footprint.
    target.captured = true;
    target.captureFlash = 1.0;
    this.capturedCount++;
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);

    const centerAccuracy = clamp(1 - Math.hypot(tx - viewCx, ty - viewCy) / (st.swathW * 0.5), 0.35, 1);
    const offNadirPenalty = Math.abs(this.rollAngleDeg) / 32;
    const modeQuality = this.scanMode === 'detail' ? 1 : 0.76;
    target.evidenceQuality = clamp((0.68 + centerAccuracy * 0.32) * modeQuality * (1 - offNadirPenalty * 0.18), 0.25, 1);
    if (target.priority && target.evidenceQuality >= 0.78) this.priorityCapturedCount++;
    const qualityBonus = Math.round(target.evidenceQuality * (this.scanMode === 'detail' ? 70 : 25));
    const pts = Math.round(100 * centerAccuracy + qualityBonus + Math.min(this.combo, 6) * 18);
    this.score += pts;

    this.host.audio.playLock();
    this.particles.burst(tx, ty, 10, BAND_META[this.activeBand].color, 95, 2.8, 0.5);

    this.stamps.push({
      x: tx,
      y: ty,
      label: `${target.priority ? '重点 ' : ''}${target.label} · Q${Math.round(target.evidenceQuality * 100)} +${pts}`,
      band: this.activeBand,
      life: 1.25,
      maxLife: 1.25,
    });

    if (target.requiredBand === 'ir') this.host.unlockCodex('eo-thermal-ir');
    if (target.requiredBand === 'sar') this.host.unlockCodex('eo-sar-radar');
    if (target.requiredBand === 'rgb') this.host.unlockCodex('eo-multispectral');

    this.showBanner(
      target.priority && target.evidenceQuality < 0.78
        ? `影像已存档，但重点目标证据偏弱（${Math.round(target.evidenceQuality * 100)}%）；下个重点目标可切精细模式`
        : `已抓拍 ${target.code} ${target.label}（${BAND_META[this.activeBand].short} · ${this.scanMode === 'detail' ? '精细' : '宽幅'} · 质量 ${Math.round(target.evidenceQuality * 100)}%）`,
      target.priority && target.evidenceQuality < 0.78 ? 'caution' : 'nominal',
      2.1
    );
    this.syncHud();

    if (this.capturedCount >= this.config.quota) {
      this.finishMission(true);
    }
  }

  private finishMission(won: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.needsRender = true;

    const lvl = META.levels[this.levelIdx];
    let stars: 0 | 1 | 2 | 3 = 0;
    if (won) {
      this.host.audio.playSuccess();
      this.host.unlockCodex(this.config.codexId);
      if (this.levelIdx === 2) {
        this.host.unlockCodex('eo-multispectral');
        this.host.unlockCodex('eo-thermal-ir');
        this.host.unlockCodex('eo-sar-radar');
      }
      stars = 1;
      if (this.missedCount <= 1 && this.wrongBandShots <= 2) stars = 2;
      if (
        this.missedCount === 0 &&
        this.wrongBandShots <= 1 &&
        this.priorityCapturedCount >= this.config.priorityQuota
      ) stars = 3;
      this.score += Math.round(this.timeLeft * 6) + (this.config.maxMissed - this.missedCount) * 80;
    } else {
      this.host.audio.playCritical();
    }

    const scienceByLevel = [
      {
        title: '热红外：昼夜观测地表热异常',
        gameAction: '在夜暗区切换热红外层，比较林火候选点与周边背景温度；云层遮挡时不把缺失信号误判为无火情。',
        realStationFact:
          '地表会发射热红外辐射，因此热红外观测不依赖太阳照明，可在夜间用于识别热异常。但云层和大气会影响地表信号；具体波段、空间分辨率和温度灵敏度取决于传感器与观测条件。',
        realData: '热红外可昼夜观测 ｜ 云、大气、发射率与传感器特性都会影响判读',
        codexId: 'eo-thermal-ir',
      },
      {
        title: '合成孔径雷达 (SAR)：主动微波成像',
        gameAction: '在多云/夜间情境使用 SAR 获取灾区散射影像，再结合灾前影像和地形线索判读疑似淹没区。',
        realStationFact:
          'SAR 主动发射并接收微波回波，通常可在夜间以及多云条件下观测地表。雷达影像记录的是散射特性，不是云下可见光照片；入射角、地形阴影、叠掩和斑点都会影响解译。',
        realData: '主动微波 ｜ 多云/夜间能力不等于无条件观测或零误判',
        codexId: 'eo-sar-radar',
      },
      {
        title: '多源遥感融合：不同证据相互补充',
        gameAction: '调度模拟 RGB、热红外和 SAR 影像，并按任务需要选择宽幅或精细观测，提交带不确定性标记的应急图层。',
        realStationFact:
          '不同遥感平台与载荷可提供互补信息：可见光适合观察照明条件下的地物纹理，热红外反映热辐射，SAR 反映微波散射。它们的空间/时间分辨率和覆盖能力各异；本关三种图层是教学模拟，不代表同一现役空间站载荷组合。',
        realData: '多源互补 ｜ 观测能力取决于具体平台、载荷与过境条件',
        codexId: 'eo-multispectral',
      },
    ];

    const result: GameResult = {
      levelIndex: this.levelIdx,
      won,
      stars,
      score: Math.max(0, Math.round(this.score)),
      summary: won
        ? `成功完成【${lvl.name}】对地遥感测绘任务，获取 ${this.capturedCount} 幅有效多波段遥感影像！`
        : this.missedCount > this.config.maxMissed
          ? `过境漏拍次数超过上限（${this.missedCount}/${this.config.maxMissed}），请提前关注上方目标预告并及时切换波段。`
          : `轨道窗口时间耗尽（已测绘 ${this.capturedCount}/${this.config.quota}）；可用宽幅模式增加覆盖，为重点目标再切精细模式取证。`,
      metrics: [
        {
          label: '测绘目标',
          value: `${this.capturedCount}/${this.config.quota}`,
          status: won ? 'nominal' : 'critical',
        },
        {
          label: '过境漏拍',
          value: `${this.missedCount} 次`,
          status: this.missedCount === 0 ? 'nominal' : this.missedCount <= 1 ? 'info' : 'caution',
        },
        {
          label: '最高连击',
          value: `×${this.bestCombo}`,
          status: this.bestCombo >= 4 ? 'nominal' : 'info',
        },
        {
          label: '误波段快门',
          value: `${this.wrongBandShots} 次`,
          status: this.wrongBandShots === 0 ? 'nominal' : 'caution',
        },
        {
          label: '高质量重点证据',
          value: `${this.priorityCapturedCount}/${this.config.priorityQuota}（漏过 ${this.priorityMissedCount}）`,
          status: this.priorityCapturedCount >= this.config.priorityQuota ? 'nominal' : 'caution',
        },
      ],
      scienceCard: scienceByLevel[this.levelIdx],
    };

    this.host.completeLevel(result);
  }

  private syncHud(): void {
    const bandInfo = BAND_META[this.activeBand];
    const progressRatio = this.capturedCount / this.config.quota;
    const missStatus: MetricStatus =
      this.missedCount === 0 ? 'nominal' : this.missedCount < this.config.maxMissed ? 'caution' : 'critical';

    this.host.hud.updateMetric('progress', {
      value: `${this.capturedCount}/${this.config.quota} · 重${this.priorityCapturedCount}/${this.config.priorityQuota}`,
      ratio: progressRatio,
      status: progressRatio >= 1 ? 'nominal' : 'info',
    });
    this.host.hud.updateMetric('band', {
      value: `${bandInfo.short} · ${this.scanMode === 'detail' ? '精细' : '宽幅'}`,
      status: this.activeBand === 'sar' ? 'nominal' : this.activeBand === 'ir' ? 'caution' : 'info',
    });
    this.host.hud.updateMetric('roll', {
      value: `${this.rollAngleDeg >= 0 ? '+' : ''}${this.rollAngleDeg.toFixed(1)}°`,
      ratio: clamp((this.rollAngleDeg + 32) / 64, 0, 1),
      status: Math.abs(this.rollAngleDeg) > 26 ? 'caution' : 'info',
    });
    this.host.hud.updateMetric('combo', {
      value: `×${this.combo} · 漏${this.missedCount}/${this.config.maxMissed}`,
      status: missStatus,
    });
  }

  private loop(now: number): void {
    if (this.destroyed) return;
    if (document.hidden) {
      this.lastTs = now;
      this.rafId = requestAnimationFrame(this.loopBound);
      return;
    }
    const rawDtMs = now - this.lastTs;
    reportFrameDelta(rawDtMs);
    const dt = clamp(rawDtMs / 1000, 0.001, 0.05);
    this.lastTs = now;

    if (!this.paused && !this.finished) {
      this.update(dt);
      this.needsRender = true;
    }
    if (this.needsRender) {
      this.needsRender = false;
      this.render();
    }
    this.rafId = requestAnimationFrame(this.loopBound);
  }

  private update(dt: number): void {
    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.shutterCooldown = Math.max(0, this.shutterCooldown - dt);
    this.shutterFlash = Math.max(0, this.shutterFlash - dt * 4.5);
    this.sarScanPhase = (this.sarScanPhase + dt * 1.45) % 1;

    const st = this.getStageRect();
    const speedScale = this.getSpeedScale(st);
    const halfNorm = (st.swathW * 0.5) / st.w;
    const minNorm = halfNorm + 0.015;
    const maxNorm = 1 - halfNorm - 0.015;

    // Keyboard off-nadir roll steering overrides pointer cleanly when pressed
    const steerLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const steerRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    if (steerLeft || steerRight) {
      const dir = (steerRight ? 1 : 0) - (steerLeft ? 1 : 0);
      this.targetSwathXNorm = clamp(this.targetSwathXNorm + dir * 0.72 * dt, minNorm, maxNorm);
    }
    this.targetSwathXNorm = clamp(this.targetSwathXNorm, minNorm, maxNorm);
    this.swathXNorm = lerp(this.swathXNorm, this.targetSwathXNorm, clamp(dt * 12, 0, 1));
    this.rollAngleDeg = ((this.swathXNorm - 0.5) / Math.max(0.18, 0.5 - minNorm)) * 32;

    // Scroll ground track smoothly (normalized for 768p and 1080p parity)
    const effectiveScrollSpeed = this.config.scrollSpeed * speedScale;
    this.scrollY += effectiveScrollSpeed * dt;
    this.ensureUpcomingTargets(st);

    // Check missed targets & fade capture rings
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.captureFlash > 0) {
        t.captureFlash = Math.max(0, t.captureFlash - dt * 2.4);
      }
      if (!t.captured && !t.missed) {
        const sy = this.worldYToScreenY(t.worldY, st);
        if (sy > st.y + st.h + 24) {
          t.missed = true;
          this.missedCount++;
          if (t.priority) this.priorityMissedCount++;
          this.combo = 0;
          this.host.audio.playWarning();
          this.showBanner(
            `目标 ${t.code} (${t.priority ? '重点 · ' : ''}${t.label}) 已飞离视场 · 漏拍 ${this.missedCount}/${this.config.maxMissed}`,
            'critical',
            2.0
          );
          if (this.missedCount > this.config.maxMissed) {
            this.finishMission(false);
            return;
          }
        }
      }
    }

    // Prune far-behind targets and zones
    const cullY = this.scrollY - 380;
    if (this.targets.length > 20) {
      this.targets = this.targets.filter((t) => t.worldY > cullY);
    }
    if (this.zones.length > 16) {
      this.zones = this.zones.filter((z) => z.worldY + z.height > cullY);
    }

    for (let i = this.stamps.length - 1; i >= 0; i--) {
      const s = this.stamps[i];
      s.life -= dt;
      s.y += effectiveScrollSpeed * dt * 0.35;
      if (s.life <= 0) this.stamps.splice(i, 1);
    }

    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }

    this.particles.update(dt);
    this.evaluateLock(st);
    this.syncDeckButtons();

    if (this.timeLeft <= 0 && !this.finished) {
      this.finishMission(false);
      return;
    }

    // Throttled smooth HUD refresh (~10 Hz)
    if (Math.floor(this.elapsed * 10) !== Math.floor((this.elapsed - dt) * 10)) {
      this.syncHud();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();

    // 1. Matte deep-space charcoal outer frame (#090B0E)
    ctx.fillStyle = '#090B0E';
    ctx.fillRect(0, 0, this.width, this.height);

    const st = this.getStageRect();

    // 2. Clipped Earth ground-track viewport
    ctx.save();
    ctx.beginPath();
    ctx.rect(st.x, st.y, st.w, st.h);
    ctx.clip();

    this.drawEarthScene(ctx, st, 'ambient');
    this.drawAmbientTargetMarkers(ctx, st);

    // 3. Real-time Clipped Multi-Band Sensor Swath Viewfinder
    const viewX = st.x + this.swathXNorm * st.w - st.swathW * 0.5;
    const viewY = st.swathY;

    ctx.fillStyle = 'rgba(9, 11, 14, 0.34)';
    ctx.fillRect(st.x, viewY, viewX - st.x, st.swathH);
    ctx.fillRect(viewX + st.swathW, viewY, st.x + st.w - (viewX + st.swathW), st.swathH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(viewX, viewY, st.swathW, st.swathH);
    ctx.clip();
    this.drawEarthScene(ctx, st, this.activeBand, viewY - 36, viewY + st.swathH + 36);
    this.drawViewfinderTargets(ctx, st, this.activeBand, viewX);
    this.drawSensorOverlayEffects(ctx, viewX, viewY, st.swathW, st.swathH);
    ctx.restore();

    this.drawViewfinderFrame(ctx, st, viewX, viewY);
    this.drawApproachBeacons(ctx, st);
    this.drawCaptureStamps(ctx);
    this.particles.draw(ctx);

    if (this.host.hud.isPhysicsOverlayEnabled()) {
      this.drawPhysicsOverlay(ctx, st, viewX, viewY);
    }

    ctx.restore(); // end stage clip

    // 4. FUI viewport border, left latitude ticks, top roll-angle ruler, and telemetry strip
    this.drawStageChrome(ctx, st, viewX);

    if (this.banner) {
      this.drawFloatingBanner(ctx, st, this.banner);
    }

    ctx.restore();
  }

  private drawEarthScene(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    mode: 'ambient' | SensorBand,
    clipTopY = st.y,
    clipBotY = st.y + st.h
  ): void {
    const isIR = mode === 'ir';
    const isSAR = mode === 'sar';
    const isRGB = mode === 'rgb';

    const oceanBg = isSAR
      ? '#090D12'
      : isIR
        ? '#0B0E14'
        : isRGB
          ? '#0E141D'
          : '#090B0E';
    const landFill = isSAR
      ? '#111821'
      : isIR
        ? '#141923'
        : isRGB
          ? '#18202A'
          : '#11151B';
    const shelfStroke = isSAR
      ? 'rgba(56, 189, 248, 0.34)'
      : isIR
        ? 'rgba(255, 230, 0, 0.24)'
        : 'rgba(255, 255, 255, 0.16)';
    const coastStroke = isSAR
      ? '#38BDF8'
      : isIR
        ? '#FFE600'
        : isRGB
          ? 'rgba(255, 255, 255, 0.72)'
          : 'rgba(255, 255, 255, 0.32)';

    ctx.fillStyle = oceanBg;
    ctx.fillRect(st.x, clipTopY, st.w, Math.max(0, clipBotY - clipTopY));

    const stepPx = 28;
    // worldY = scrollY + (st.y + st.h - screenY)
    const minWorldY = this.scrollY + (st.y + st.h - clipBotY) - 42;
    const maxWorldY = this.scrollY + (st.y + st.h - clipTopY) + 42;
    const startSample = Math.floor(minWorldY / stepPx) * stepPx;
    const sampleCount = Math.max(2, Math.floor((maxWorldY - startSample) / stepPx) + 1);
    if (sampleCount > this.sampleCapacity) {
      this.sampleCapacity = Math.max(sampleCount + 16, this.sampleCapacity * 2);
      this.sampleCoastX = new Float32Array(this.sampleCapacity);
      this.sampleRiverX = new Float32Array(this.sampleCapacity);
      this.sampleScreenY = new Float32Array(this.sampleCapacity);
      this.sampleWorldY = new Float32Array(this.sampleCapacity);
    }

    for (let i = 0; i < sampleCount; i++) {
      const wy = startSample + i * stepPx;
      this.sampleWorldY[i] = wy;
      this.sampleCoastX[i] = coastlineXNorm(wy);
      this.sampleRiverX[i] = riverXNorm(wy);
      this.sampleScreenY[i] = this.worldYToScreenY(wy, st);
    }

    // Coastal shelf tint
    ctx.beginPath();
    ctx.moveTo(st.x, clipBotY + 10);
    for (let i = 0; i < sampleCount; i++) {
      ctx.lineTo(st.x + (this.sampleCoastX[i] + 0.045) * st.w, this.sampleScreenY[i]);
    }
    ctx.lineTo(st.x, clipTopY - 10);
    ctx.closePath();
    ctx.fillStyle = isSAR
      ? 'rgba(56, 189, 248, 0.05)'
      : isIR
        ? 'rgba(255, 230, 0, 0.035)'
        : 'rgba(255, 255, 255, 0.025)';
    ctx.fill();

    // Mainland landmass polygon
    ctx.beginPath();
    ctx.moveTo(st.x, clipBotY + 10);
    for (let i = 0; i < sampleCount; i++) {
      ctx.lineTo(st.x + this.sampleCoastX[i] * st.w, this.sampleScreenY[i]);
    }
    ctx.lineTo(st.x, clipTopY - 10);
    ctx.closePath();
    ctx.fillStyle = landFill;
    ctx.fill();

    // Mainland elevation contour hairlines (batched into 1 stroke)
    ctx.beginPath();
    for (let ridge = 1; ridge <= 2; ridge++) {
      for (let i = 0; i < sampleCount; i++) {
        const wy = this.sampleWorldY[i];
        const rx = st.x + (this.sampleCoastX[i] - ridge * 0.13 - Math.sin(wy * 0.004 + ridge) * 0.025) * st.w;
        const sy = this.sampleScreenY[i];
        if (i === 0) ctx.moveTo(rx, sy);
        else ctx.lineTo(rx, sy);
      }
    }
    ctx.strokeStyle = isSAR ? 'rgba(56, 189, 248, 0.16)' : 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Winding inland river & levee corridor
    ctx.beginPath();
    for (let i = 0; i < sampleCount; i++) {
      const rx = st.x + this.sampleRiverX[i] * st.w;
      const sy = this.sampleScreenY[i];
      if (i === 0) ctx.moveTo(rx, sy);
      else ctx.lineTo(rx, sy);
    }
    ctx.strokeStyle = '#090B0E';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = shelfStroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Crisp coastline contour
    ctx.beginPath();
    for (let i = 0; i < sampleCount; i++) {
      const cx = st.x + this.sampleCoastX[i] * st.w;
      const sy = this.sampleScreenY[i];
      if (i === 0) ctx.moveTo(cx, sy);
      else ctx.lineTo(cx, sy);
    }
    ctx.strokeStyle = coastStroke;
    ctx.lineWidth = isSAR || isRGB ? 1.4 : 1;
    ctx.stroke();

    // Cartographic 1px lat/lon grid (batched into 1 single stroke!)
    const gridSpacing = 96;
    const firstGridY = Math.floor(minWorldY / gridSpacing) * gridSpacing;
    ctx.strokeStyle = isSAR
      ? 'rgba(56, 189, 248, 0.09)'
      : isIR
        ? 'rgba(255, 230, 0, 0.06)'
        : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let wy = firstGridY; wy <= maxWorldY; wy += gridSpacing) {
      const sy = this.worldYToScreenY(wy, st);
      ctx.moveTo(st.x, sy);
      ctx.lineTo(st.x + st.w, sy);
    }
    const colCount = 6;
    for (let c = 1; c < colCount; c++) {
      const gx = st.x + (st.w * c) / colCount;
      ctx.moveTo(gx, clipTopY);
      ctx.lineTo(gx, clipBotY);
    }
    ctx.stroke();

    // Left latitude scale ticks & clear 13px labels (ambient pass only)
    if (mode === 'ambient') {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
      ctx.beginPath();
      for (let wy = firstGridY; wy <= maxWorldY; wy += gridSpacing) {
        const sy = this.worldYToScreenY(wy, st);
        if (sy > st.y + 38 && sy < st.y + st.h - 38) {
          ctx.moveTo(st.x + 4, sy);
          ctx.lineTo(st.x + 9, sy);
        }
      }
      ctx.stroke();

      const latFont = `600 13px ${FONT_MONO_CN}`;
      ctx.font = latFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let wy = firstGridY; wy <= maxWorldY; wy += gridSpacing) {
        const sy = this.worldYToScreenY(wy, st);
        if (sy > st.y + 38 && sy < st.y + st.h - 38) {
          const latText = `${(36.4 - wy * 0.0018).toFixed(1)}°N`;
          const tw = measureCachedText(ctx, latFont, latText);
          ctx.fillStyle = 'rgba(9, 11, 14, 0.78)';
          ctx.fillRect(st.x + 11, sy - 9, tw + 6, 18);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
          ctx.fillText(latText, st.x + 14, sy);
        }
      }
    }

    // Coastal city grid blocks
    const cityBlockStep = 220;
    const firstCityY = Math.floor(minWorldY / cityBlockStep) * cityBlockStep;
    ctx.fillStyle = isSAR
      ? 'rgba(56, 189, 248, 0.22)'
      : isIR
        ? 'rgba(255, 230, 0, 0.16)'
        : 'rgba(255, 255, 255, 0.14)';
    for (let wy = firstCityY; wy <= maxWorldY; wy += cityBlockStep) {
      const sy = this.worldYToScreenY(wy, st);
      if (sy < clipTopY - 24 || sy > clipBotY + 24) continue;
      const coastX = coastlineXNorm(wy);
      const cx = st.x + (coastX - 0.075) * st.w;
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          if (hash01(wy + gx * 13 + gy * 7) > 0.36) {
            ctx.fillRect(cx + gx * 11, sy + gy * 9, 7, 5);
          }
        }
      }
    }

    if (mode === 'ambient') {
      for (let i = 0; i < this.targets.length; i++) {
        const t = this.targets[i];
        if (t.requiredBand !== 'rgb') continue;
        const tx = st.x + t.xNorm * st.w;
        const ty = this.worldYToScreenY(t.worldY, st);
        if (ty < st.y - 60 || ty > st.y + st.h + 60) continue;
        this.drawTargetDetail(ctx, t, tx, ty, 'ambient', st.x + st.w);
      }
    }

    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i];
      const zy = this.worldYToScreenY(z.worldY, st);
      if (zy + z.height * 0.55 < clipTopY - 40 || zy - z.height * 0.55 > clipBotY + 40) continue;
      if (z.kind === 'night') {
        this.drawNightTerminator(ctx, st, zy, z.height, mode);
      } else {
        this.drawTyphoonCloud(ctx, st, z, zy, mode);
      }
    }
  }

  private drawNightTerminator(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    centerY: number,
    height: number,
    mode: 'ambient' | SensorBand
  ): void {
    const topY = centerY - height * 0.5;
    const botY = centerY + height * 0.5;

    if (mode === 'ir' || mode === 'sar') {
      ctx.strokeStyle = mode === 'ir' ? 'rgba(255, 230, 0, 0.45)' : 'rgba(56, 189, 248, 0.32)';
      ctx.setLineDash(FUI_DASH_ISO_OUTER);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(st.x, topY);
      ctx.lineTo(st.x + st.w, topY);
      ctx.moveTo(st.x, botY);
      ctx.lineTo(st.x + st.w, botY);
      ctx.stroke();
      ctx.setLineDash(FUI_DASH_NONE);
      return;
    }

    // Matte orbital night shadow + cached subtle dark hatching (zero per-frame pattern creation)
    const nightHatch = mode === 'rgb' ? this.nightHatchRgb : this.nightHatchAmb;
    ctx.fillStyle = nightHatch ?? 'rgba(9, 11, 14, 0.84)';
    ctx.fillRect(st.x, topY, st.w, height);

    ctx.strokeStyle = 'rgba(255, 230, 0, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash(FUI_DASH_ISO_OUTER);
    ctx.beginPath();
    ctx.moveTo(st.x, topY);
    ctx.lineTo(st.x + st.w, topY);
    ctx.moveTo(st.x, botY);
    ctx.lineTo(st.x + st.w, botY);
    ctx.stroke();
    ctx.setLineDash(FUI_DASH_NONE);

    if (mode === 'ambient' && topY > st.y + 34 && topY < st.y + st.h - 26) {
      drawFuiTag(
        ctx,
        st.x + st.w - 14,
        topY + 14,
        '晨昏夜暗区 · 需切换热红外 IR (W)',
        '#FFE600',
        'right',
        `700 13px ${FONT_MONO_CN}`,
        0.86,
        'rgba(255, 230, 0, 0.55)'
      );
    }
  }

  private drawTyphoonCloud(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    z: EnvZone,
    centerY: number,
    mode: 'ambient' | SensorBand
  ): void {
    const cx = st.x + z.xNorm * st.w;
    const rx = (z.widthNorm * st.w) * 0.5;
    const ry = z.height * 0.46;

    if (mode === 'sar') {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.setLineDash(FUI_DASH_ALERT);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, centerY, rx * 0.88, ry * 0.86, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash(FUI_DASH_NONE);
      drawFuiTag(
        ctx,
        clamp(cx - rx * 0.72, st.x + 12, st.x + st.w - 140),
        centerY - ry * 0.62,
        'SAR 穿云透视中',
        '#38BDF8',
        'left',
        `700 13px ${FONT_MONO_CN}`,
        0.86,
        'rgba(56, 189, 248, 0.5)'
      );
      return;
    }

    // Cached Hatched Optical Attenuation Typhoon Deck (zero radial gradients / zero per-frame patterns!)
    const cloudHatch = mode === 'ir' ? this.cloudHatchIr : this.cloudHatchOpt;
    const innerHatch = mode === 'ir' ? this.innerHatchIr : this.innerHatchOpt;

    ctx.save();
    ctx.translate(cx, centerY);

    if (cloudHatch) {
      ctx.fillStyle = cloudHatch;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * 0.92, ry * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (innerHatch) {
      ctx.fillStyle = innerHatch;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * 0.52, ry * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Double-layer thin dashed isobar contours
    const isoCol = mode === 'ir' ? 'rgba(56, 189, 248, 0.62)' : 'rgba(255, 59, 48, 0.62)';
    ctx.strokeStyle = isoCol;
    ctx.lineWidth = 1;
    ctx.setLineDash(FUI_DASH_ISO_OUTER);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.92, ry * 0.88, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash(FUI_DASH_ISO_INNER);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.52, ry * 0.48, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash(FUI_DASH_NONE);

    // Spiral typhoon radar filament (batched)
    ctx.strokeStyle = mode === 'ir' ? 'rgba(56, 189, 248, 0.36)' : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let arm = 0; arm < 2; arm++) {
      for (let t = 0; t <= 16; t++) {
        const frac = t / 16;
        const a = arm * Math.PI + frac * 3.4 + this.elapsed * 0.18 + z.seed;
        const px = Math.cos(a) * rx * 0.72 * frac;
        const py = Math.sin(a) * ry * 0.72 * frac;
        if (t === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    if (mode === 'ambient') {
      const flipL = cx + rx * 0.35 + 240 > st.x + st.w;
      drawFuiLeader(
        ctx,
        rx * (flipL ? -0.35 : 0.35),
        -ry * 0.72,
        flipL ? -14 : 14,
        -14,
        196,
        '#FF3B30',
        '[!] 台风浓云覆盖 · 需切 SAR (E)',
        '#FF554A',
        `700 13px ${FONT_MONO_CN}`
      );
    }
    ctx.restore();
  }

  private drawAmbientTargetMarkers(ctx: CanvasRenderingContext2D, st: StageRect): void {
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      const tx = st.x + t.xNorm * st.w;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.y - 40 || ty > st.y + st.h + 40) continue;

      const band = BAND_META[t.requiredBand];
      ctx.save();
      ctx.translate(tx, ty);

      if (t.captured) {
        drawCornerBrackets(ctx, 18, 14, 5, '#38BDF8', 1.2);
        drawFuiTag(ctx, 0, 26, '✓ 已存档', '#38BDF8', 'center', `700 13px ${FONT_MONO_CN}`, 0.86, 'rgba(56, 189, 248, 0.55)');
        ctx.restore();
        continue;
      }

      if (t.missed) {
        ctx.restore();
        continue;
      }

      const pulse = 0.72 + Math.sin(this.elapsed * 5 + t.id) * 0.22;
      ctx.globalAlpha = pulse;
      drawCornerBrackets(ctx, 20, 20, 7, band.color, 1.4);

      // Minimal geometric diamond target cue
      ctx.strokeStyle = band.color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(5, 0);
      ctx.lineTo(0, 5);
      ctx.lineTo(-5, 0);
      ctx.closePath();
      ctx.stroke();

      ctx.globalAlpha = 1;
      const tag =
        t.requiredBand === 'rgb'
          ? `${t.code} · 晴空`
          : t.requiredBand === 'ir'
            ? `${t.code} · 夜暗热源`
            : `${t.code} · 云下目标`;

      drawFuiTag(
        ctx,
        0,
        34,
        `${t.priority ? '★重点 · ' : ''}${tag}`,
        t.priority ? '#FFE600' : '#FFFFFF',
        'center',
        `700 13px ${FONT_MONO_CN}`,
        0.86,
        band.color
      );

      ctx.restore();
    }
  }

  private drawViewfinderTargets(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    band: SensorBand,
    viewX: number
  ): void {
    const viewRightX = viewX + st.swathW;
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      const tx = st.x + t.xNorm * st.w;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.swathY - 60 || ty > st.swathY + st.swathH + 60) continue;

      if (t.requiredBand === 'sar' && band !== 'sar') continue;
      if (t.requiredBand === 'ir' && band === 'rgb') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.beginPath();
        ctx.arc(tx, ty, 10, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      this.drawTargetDetail(ctx, t, tx, ty, band, viewRightX);

      if (t.captureFlash > 0) {
        ctx.save();
        ctx.strokeStyle = BAND_META[band].color;
        ctx.globalAlpha = t.captureFlash;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(tx, ty, 16 + (1 - t.captureFlash) * 34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private drawTargetDetail(
    ctx: CanvasRenderingContext2D,
    t: GroundTarget,
    x: number,
    y: number,
    mode: 'ambient' | SensorBand,
    rightEdgeX: number
  ): void {
    ctx.save();
    ctx.translate(x, y);

    if (t.visual === 'cargo-ship') {
      ctx.rotate(t.heading);
      ctx.strokeStyle = mode === 'sar' ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-26, -3);
      ctx.lineTo(-46, -11);
      ctx.moveTo(-26, 3);
      ctx.lineTo(-46, 11);
      ctx.stroke();

      ctx.fillStyle = mode === 'sar' ? '#38BDF8' : mode === 'ir' ? '#FFE600' : '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(16, -7);
      ctx.lineTo(-24, -7);
      ctx.lineTo(-24, 7);
      ctx.lineTo(16, 7);
      ctx.closePath();
      ctx.fill();
      if (mode === 'rgb' || mode === 'ambient') {
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = RGB_BAY_COLORS[i];
          ctx.fillRect(-18 + i * 8, -4.5, 6.5, 9);
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-23, -5, 4, 10);
      }
    } else if (t.visual === 'sea-bridge') {
      ctx.rotate(-0.22);
      ctx.strokeStyle = mode === 'sar' ? '#38BDF8' : mode === 'ir' ? '#FFE600' : '#FFFFFF';
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(-42, 0);
      ctx.lineTo(42, 0);
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-16, -11, 5, 22);
      ctx.fillRect(11, -11, 5, 22);
      ctx.strokeStyle = mode === 'sar' ? '#38BDF8' : 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-34, 0);
      ctx.lineTo(-14, -10);
      ctx.lineTo(0, 0);
      ctx.lineTo(14, -10);
      ctx.lineTo(34, 0);
      ctx.stroke();
    } else if (t.visual === 'oil-slick') {
      ctx.rotate(t.heading);
      const slickHatch = mode === 'sar' ? this.slickHatchSar : this.slickHatchOpt;
      ctx.fillStyle = slickHatch ?? 'rgba(9, 11, 14, 0.9)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 34, 14, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = mode === 'rgb' ? '#FFE600' : mode === 'sar' ? '#38BDF8' : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash(FUI_DASH_ISO_OUTER);
      ctx.stroke();
      ctx.setLineDash(FUI_DASH_NONE);
    } else if (t.visual === 'wind-farm') {
      // Batched hubs + batched 18 turbine blades (2 draw calls instead of 24!)
      ctx.fillStyle = mode === 'sar' ? '#38BDF8' : '#FFFFFF';
      ctx.beginPath();
      for (let ci = 0; ci < TURBINE_COLS.length; ci++) {
        for (let ri = 0; ri < TURBINE_ROWS.length; ri++) {
          const gx = TURBINE_COLS[ci];
          const gy = TURBINE_ROWS[ri];
          ctx.moveTo(gx + 2.2, gy);
          ctx.arc(gx, gy, 2.2, 0, Math.PI * 2);
        }
      }
      ctx.fill();

      ctx.strokeStyle = mode === 'sar' ? '#38BDF8' : 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let ci = 0; ci < TURBINE_COLS.length; ci++) {
        for (let ri = 0; ri < TURBINE_ROWS.length; ri++) {
          const gx = TURBINE_COLS[ci];
          const gy = TURBINE_ROWS[ri];
          const baseAng = this.elapsed * 2.1 + gx + gy;
          for (let b = 0; b < 3; b++) {
            const a = baseAng + (b * Math.PI * 2) / 3;
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx + Math.cos(a) * 8, gy + Math.sin(a) * 8);
          }
        }
      }
      ctx.stroke();
    } else if (t.visual === 'wildfire' || t.visual === 'geothermal' || t.visual === 'night-vessel') {
      if (mode === 'ir') {
        const pulse = 1 + Math.sin(this.elapsed * 6.5 + t.id) * 0.08;
        ctx.fillStyle = this.irTargetHatch ?? 'rgba(255, 59, 48, 0.25)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 26 * pulse, 18 * pulse, t.heading, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.strokeStyle = '#FFE600';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(0, 0, 14, 9, t.heading, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();

        if (t.tempC) {
          const flipL = x + 92 > rightEdgeX;
          drawFuiLeader(
            ctx,
            flipL ? -12 : 12,
            -10,
            flipL ? -12 : 12,
            -14,
            66,
            '#FFE600',
            `+${t.tempC}°C`,
            '#FFE600',
            `700 13px ${FONT_MONO_CN}`
          );
        }
      } else {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
        ctx.setLineDash(FUI_DASH_ISO_INNER);
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash(FUI_DASH_NONE);
      }
    } else if (t.visual === 'flood-levee') {
      ctx.fillStyle = 'rgba(9, 11, 14, 0.92)';
      ctx.beginPath();
      ctx.ellipse(14, 2, 26, 17, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-10, -24);
      ctx.lineTo(-10, -7);
      ctx.moveTo(-10, 7);
      ctx.lineTo(-10, 24);
      ctx.stroke();
      ctx.strokeStyle = '#FFE600';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(14, 0);
      ctx.lineTo(8, -5);
      ctx.moveTo(14, 0);
      ctx.lineTo(8, 5);
      ctx.stroke();
      drawFuiTag(ctx, 12, -20, '堤坝决口', '#FFFFFF', 'left', `700 13px ${FONT_MONO_CN}`, 0.86, 'rgba(56, 189, 248, 0.6)');
    } else if (t.visual === 'typhoon-eye') {
      for (let r = 10; r <= 30; r += 10) {
        ctx.strokeStyle = r === 10 ? '#FFFFFF' : 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = r === 10 ? 1.8 : 1;
        ctx.setLineDash(r === 10 ? FUI_DASH_NONE : FUI_DASH_ISO_OUTER);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash(FUI_DASH_NONE);
      ctx.fillStyle = '#090B0E';
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      drawFuiTag(ctx, 0, -34, '风眼 48m/s', '#38BDF8', 'center', `700 13px ${FONT_MONO_CN}`, 0.86, 'rgba(56, 189, 248, 0.6)');
    } else if (t.visual === 'storm-tanker') {
      ctx.rotate(t.heading);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-30, 0);
      ctx.lineTo(30, 0);
      ctx.moveTo(0, -18);
      ctx.lineTo(0, 18);
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-16, -5, 32, 10);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-18, -7, 36, 14);
    }

    ctx.restore();
  }

  private drawSensorOverlayEffects(
    ctx: CanvasRenderingContext2D,
    vx: number,
    vy: number,
    vw: number,
    vh: number
  ): void {
    if (this.activeBand === 'sar') {
      // Zero-gradient SAR range-compression scanline
      const scanY = vy + this.sarScanPhase * vh;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.fillRect(vx, scanY - 18, vw, 18);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
      ctx.fillRect(vx, scanY - 5, vw, 5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(vx, scanY, vw, 1.2);

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = vy + 14; y < vy + vh - 10; y += 14) {
        ctx.moveTo(vx + vw - 7, y);
        ctx.lineTo(vx + vw - 2, y);
      }
      ctx.stroke();
    } else if (this.activeBand === 'ir') {
      // Discrete stepped thermal calibration bar (zero gradient)
      const barX = vx + vw - 10;
      const barY = vy + 24;
      const barH = vh - 48;
      const segs = 12;
      const segH = barH / segs;
      for (let i = 0; i < segs; i++) {
        ctx.fillStyle = i < 3 ? '#FFFFFF' : i < 7 ? '#FFE600' : i < 10 ? '#FF3B30' : '#38BDF8';
        ctx.fillRect(barX, barY + i * segH, 4, Math.max(1, segH - 1.5));
      }
    } else {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(vx + vw * 0.5 - 12, vy + vh * 0.5);
      ctx.lineTo(vx + vw * 0.5 + 12, vy + vh * 0.5);
      ctx.moveTo(vx + vw * 0.5, vy + vh * 0.5 - 12);
      ctx.lineTo(vx + vw * 0.5, vy + vh * 0.5 + 12);
      ctx.stroke();
    }

    if (this.shutterFlash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(this.shutterFlash * 0.35).toFixed(2)})`;
      ctx.fillRect(vx, vy, vw, vh);
    }
  }

  private drawViewfinderFrame(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    vx: number,
    vy: number
  ): void {
    const vw = st.swathW;
    const vh = st.swathH;
    const bandInfo = BAND_META[this.activeBand];
    const hasTarget = this.lockedTargetId !== null;
    const validLock = hasTarget && this.lockedMismatchBand === null;
    const wrongLock = hasTarget && this.lockedMismatchBand !== null;

    const frameColor = validLock ? '#FFE600' : wrongLock ? '#FF3B30' : bandInfo.color;

    // 3-layer 'lighter' satellite sightlines from nadir point
    const satX = st.x + st.w * 0.5;
    const satY = st.y + 4;
    drawFuiBeam3Layer(
      ctx,
      satX,
      satY,
      vx,
      vy,
      'rgba(56, 189, 248, 0.08)',
      'rgba(255, 255, 255, 0.22)',
      frameColor,
      45,
      this.elapsed,
      3,
      1,
      1.4
    );
    drawFuiBeam3Layer(
      ctx,
      satX,
      satY,
      vx + vw,
      vy,
      'rgba(56, 189, 248, 0.08)',
      'rgba(255, 255, 255, 0.22)',
      frameColor,
      45,
      this.elapsed,
      3,
      1,
      1.4
    );

    // Subtle radar reticle ring inside viewfinder center
    ctx.save();
    ctx.translate(vx + vw * 0.5, vy + vh * 0.5);
    drawRadarTickRing(
      ctx,
      Math.min(vw, vh) * 0.34,
      'rgba(255, 255, 255, 0.1)',
      validLock ? '#FFE600' : 'rgba(255, 255, 255, 0.24)',
      16
    );
    ctx.restore();

    // Outer 1px border & FUI corner L-brackets
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, vw, vh);

    ctx.save();
    ctx.translate(vx + vw * 0.5, vy + vh * 0.5);
    drawCornerBrackets(ctx, vw * 0.5 + 1, vh * 0.5 + 1, validLock ? 18 : 14, frameColor, 2.2);
    ctx.restore();

    // Top-left sensor band FUI crisp readout (clamped inside stage)
    const badgeText = `${bandInfo.name} · ${bandInfo.wavelength}`;
    const badgeX = clamp(vx, st.x + 8, st.x + st.w - 236);
    drawFuiTag(
      ctx,
      badgeX,
      vy - 16,
      badgeText,
      frameColor,
      'left',
      `700 13.5px ${FONT_MONO_CN}`,
      0.86,
      frameColor
    );

    // Bottom status line below viewfinder (clamped inside stage so roll ±32° never clips text)
    let statusText = `${this.scanMode === 'wide' ? '宽幅覆盖' : '精细成像'} · C 切换 · Q/W/E 选波段`;
    let statusColor = 'rgba(255, 255, 255, 0.90)';
    if (validLock) {
      statusText = '焦点锁定 · 点击或按 Space 抓拍';
      statusColor = '#FFE600';
    } else if (wrongLock && this.lockedMismatchBand) {
      const need = BAND_META[this.lockedMismatchBand];
      statusText = `[!] 波段不匹配 · 请按 ${need.key} 切 ${need.name}`;
      statusColor = '#FF554A';
    }
    const statusFont = `700 13.5px ${FONT_MONO_CN}`;
    const statusHalfW = measureCachedText(ctx, statusFont, statusText) * 0.5 + 14;
    const statusCx = clamp(vx + vw * 0.5, st.x + statusHalfW + 8, st.x + st.w - statusHalfW - 8);
    drawFuiTag(
      ctx,
      statusCx,
      vy + vh + 19,
      statusText,
      statusColor,
      'center',
      statusFont,
      0.88,
      validLock ? '#FFE600' : wrongLock ? '#FF3B30' : 'rgba(255, 255, 255, 0.30)'
    );
  }

  private drawApproachBeacons(ctx: CanvasRenderingContext2D, st: StageRect): void {
    const leftSafeBeacon = this.host.hud.isPhysicsOverlayEnabled() ? 500 : 120;
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.captured || t.missed) continue;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.y - 26 && ty > st.y - 340) {
        const tx = clamp(st.x + t.xNorm * st.w, st.x + leftSafeBeacon, st.x + st.w - 360);
        const band = BAND_META[t.requiredBand];
        const tag =
          t.requiredBand === 'rgb'
            ? '▼ 晴空目标 (Q)'
            : t.requiredBand === 'ir'
              ? '▼ 夜暗热源 (W)'
              : '▼ 浓云目标 (E)';
        drawFuiTag(
          ctx,
          tx,
          st.y + 18,
          tag,
          band.color,
          'center',
          `700 13px ${FONT_MONO_CN}`,
          0.86,
          band.color
        );
      }
    }
  }

  private drawCaptureStamps(ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this.stamps.length; i++) {
      const s = this.stamps[i];
      const alpha = clamp(s.life / (s.maxLife * 0.55), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      drawFuiTag(
        ctx,
        s.x,
        s.y - 22,
        s.label,
        '#FFFFFF',
        'center',
        `700 13.5px ${FONT_MONO_CN}`,
        0.86,
        BAND_META[s.band].color
      );
      ctx.restore();
    }
  }

  private drawStageChrome(ctx: CanvasRenderingContext2D, st: StageRect, viewX: number): void {
    // Clean 1px architectural FUI frame around Earth viewport
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.strokeRect(st.x, st.y, st.w, st.h);

    // Top roll-angle ruler strip (centered in open gap between Top-Left & Top-Right HUD)
    const rulerY = st.y - 12;
    const rulerCx = st.x + st.w * 0.5;
    const rulerHalf = clamp((st.w - 720) * 0.44, 152, st.w * 0.26);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rulerCx - rulerHalf - 10, rulerY);
    ctx.lineTo(rulerCx + rulerHalf + 10, rulerY);
    ctx.stroke();

    ctx.font = `600 13px ${FONT_MONO_CN}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let i = 0; i < ROLL_MARKS.length; i++) {
      const deg = ROLL_MARKS[i];
      const mx = rulerCx + (deg / 30) * rulerHalf;
      ctx.strokeStyle = deg === 0 ? '#38BDF8' : 'rgba(255, 255, 255, 0.48)';
      ctx.beginPath();
      ctx.moveTo(mx, rulerY - 4);
      ctx.lineTo(mx, rulerY + 4);
      ctx.stroke();
      ctx.fillStyle = deg === 0 ? '#38BDF8' : 'rgba(255, 255, 255, 0.82)';
      ctx.fillText(deg === 0 ? '0° 星下点' : `${deg > 0 ? '+' : ''}${deg}°`, mx, rulerY - 6);
    }

    const ptrX = clamp(
      rulerCx + (this.rollAngleDeg / 30) * rulerHalf,
      rulerCx - rulerHalf - 6,
      rulerCx + rulerHalf + 6
    );
    void viewX;
    ctx.fillStyle = BAND_META[this.activeBand].color;
    ctx.beginPath();
    ctx.moveTo(ptrX, rulerY + 6);
    ctx.lineTo(ptrX - 5, rulerY - 2);
    ctx.lineTo(ptrX + 5, rulerY - 2);
    ctx.closePath();
    ctx.fill();

    // Top-right orbital pass readout (crisp FUI tag below Top-Right HUD)
    const latDeg = (36.4 - this.scrollY * 0.0018).toFixed(2);
    const orbitTag = `轨道 400 km · 星下点 ${latDeg}°N · 剩余 ${Math.ceil(this.timeLeft)}s`;
    drawFuiTag(
      ctx,
      st.x + st.w - 12,
      st.y + 18,
      orbitTag,
      this.timeLeft < 18 ? '#FF554A' : '#FFFFFF',
      'right',
      `700 13px ${FONT_MONO_CN}`,
      0.86,
      this.timeLeft < 18 ? '#FF3B30' : 'rgba(255, 255, 255, 0.28)'
    );

    // Bottom-right band capability legend
    const legendText = 'Q 可见光(晴空) · W 热红外(夜视) · E 雷达SAR(穿云)';
    drawFuiTag(
      ctx,
      st.x + st.w - 12,
      st.y + st.h - 17,
      legendText,
      'rgba(255, 255, 255, 0.88)',
      'right',
      `600 13px ${FONT_MONO_CN}`,
      0.86,
      'rgba(255, 255, 255, 0.22)'
    );
  }

  private drawPhysicsOverlay(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    vx: number,
    vy: number
  ): void {
    const info = BAND_META[this.activeBand];
    const px = st.x + 84;
    const py = st.y + 38;
    const pw = 408;
    const ph = 148;

    ctx.save();
    ctx.fillStyle = 'rgba(9, 11, 14, 0.90)';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px, py, pw, ph);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = info.color;
    ctx.font = `700 14px ${FONT_MONO_CN}`;
    ctx.fillText(`遥感物理模式 // ${info.name}`, px + 14, py + 12);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `600 13px ${FONT_MONO_CN}`;
    ctx.fillText(`波段谱窗: ${info.wavelength} ｜ 档位: ${info.resolution}`, px + 14, py + 40);
    ctx.fillText(
      `侧摆角: ${this.rollAngleDeg >= 0 ? '+' : ''}${this.rollAngleDeg.toFixed(1)}° ｜ 星下点速: 7.12 km/s`,
      px + 14,
      py + 66
    );
    ctx.fillStyle = 'rgba(255, 255, 255, 0.84)';
    ctx.fillText(
      this.activeBand === 'sar'
        ? '原理: λ≈5.6cm 远大于云滴，瑞利透射穿云'
        : this.activeBand === 'ir'
          ? '原理: 普朗克热辐射，夜间无光照直测火源'
          : '原理: 太阳反射成像，高清但受云夜阻挡',
      px + 14,
      py + 92
    );
    ctx.fillText(`当前视场宽: ~${Math.round(st.swathW * 0.12)} km 刈幅`, px + 14, py + 118);

    const cx = vx + st.swathW * 0.5;
    const cy = vy + st.swathH * 0.5;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawFloatingBanner(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    banner: FloatingBanner
  ): void {
    const alpha = clamp(banner.life / (banner.maxLife * 0.42), 0, 1);
    const border =
      banner.tone === 'nominal'
        ? '#38BDF8'
        : banner.tone === 'caution'
          ? '#FFE600'
          : banner.tone === 'critical'
            ? '#FF3B30'
            : '#FFFFFF';

    ctx.save();
    ctx.globalAlpha = alpha;
    const bFont = `700 14px ${FONT_MONO_CN}`;
    const w = Math.min(st.w - 40, measureCachedText(ctx, bFont, banner.text) + 34);
    const x = st.x + (st.w - w) * 0.5;
    const y = st.y + 42;

    ctx.fillStyle = 'rgba(9, 11, 14, 0.90)';
    ctx.fillRect(x, y, w, 32);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, 32);

    ctx.font = bFont;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(banner.text, x + w * 0.5, y + 16);
    ctx.restore();
  }
}

export const botanyGame: GameModule = {
  meta: META,
  mount(canvasHost: HTMLElement, host: GameHostAPI): GameInstance {
    return new EarthObservationGame(canvasHost, host);
  },
};
