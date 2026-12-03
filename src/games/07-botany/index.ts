import {
  clamp,
  lerp,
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

type SensorBand = 'rgb' | 'ir' | 'sar';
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
    resolution: '0.5 m',
    color: '#38bdf8',
    tintBg: 'rgba(14, 165, 233, 0.14)',
    desc: '晴空高精度光学成像 · 遇夜暗/浓云失效',
  },
  ir: {
    name: '热红外 IR',
    short: 'IR',
    key: 'W',
    wavelength: '8–14 μm',
    resolution: '2.0 m',
    color: '#f59e0b',
    tintBg: 'rgba(245, 158, 11, 0.14)',
    desc: '夜视热辐射测温 · 锁定山火与地热异常',
  },
  sar: {
    name: '穿云雷达 SAR',
    short: 'SAR',
    key: 'E',
    wavelength: 'C-Band 5.4 GHz',
    resolution: '1.0 m',
    color: '#4ade80',
    tintBg: 'rgba(74, 222, 128, 0.14)',
    desc: '主动微波穿云透雾 · 全天候洪涝与台风测绘',
  },
};

const LEVEL_CONFIGS: LevelConfig[] = [
  {
    index: 0,
    quota: 6,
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
  tagline: '操控卫星侧摆取景框，在可见光、热红外与穿云 SAR 雷达间实时切换，完成全天候对地普查',
  accent: '#4ade80',
  hubAnchor: { x: 0.27, y: 0.52 },
  briefingSteps: [
    {
      title: '卫星侧摆 · 对准过境目标',
      desc: '移动鼠标或按 A / D 控制卫星左右侧摆（±32°），将中央多波段取景框平稳套住自上而下过境的地面目标。',
    },
    {
      title: '按 Q / W / E 实时切换波段滤镜',
      desc: '取景框内会实时呈现真实遥感物理成像：Q 可见光拍晴空地物；W 热红外穿透黑夜点亮山火热源；E 合成孔径雷达 (SAR) 直接穿透厚重台风云层暴露决口堤坝！',
    },
    {
      title: '焦点变绿即刻快门抓拍',
      desc: '当目标进入取景框且波段匹配时，准星会锁定为翠绿色，点击画布或按 Space 触发高速快门完成测绘存档。',
    },
  ],
  controlsHint:
    '移动鼠标 / A·D 控制卫星侧摆 ｜ Q 可见光 RGB · W 热红外 IR · E 穿云雷达 SAR ｜ 左键点击 / Space 快门抓拍',
  levels: [
    {
      index: 0,
      name: '晴空与夜视',
      subtitle: '可见光高分测绘与晨昏夜暗热红外侦察',
      objective: '晴空用可见光 (Q)、夜暗区切热红外 (W) 探测隐蔽火点，完成 6 次精准遥感抓拍（漏拍 ≤ 3）',
    },
    {
      index: 1,
      name: '台风穿云 SAR',
      subtitle: '主动微波雷达穿透浓云探测灾情',
      objective: '晴空用可见光 (Q)、台风浓云区切穿云雷达 SAR (E) 穿透云层，完成 8 次应急抓拍（漏拍 ≤ 3）',
    },
    {
      index: 2,
      name: '全天候普查',
      subtitle: '高速轨下点 · 晴空/夜暗/台风三波段联测',
      objective: '在高速过境轨道上灵活切换 RGB (Q) / IR (W) / SAR (E)，全天候完成 10 次紧急普查（漏拍 ≤ 3）',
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
  private swathXNorm = 0.5; // 0.14..0.86
  private targetSwathXNorm = 0.5;
  private rollAngleDeg = 0; // -32..+32
  private shutterCooldown = 0;
  private shutterFlash = 0;
  private sarScanPhase = 0;

  // Mission counters
  private capturedCount = 0;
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

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerDownBound: (e: PointerEvent) => void;

  constructor(canvasHost: HTMLElement, host: GameHostAPI) {
    this.host = host;
    this.handle = setupHiDPICanvas(canvasHost, (w, h) => {
      this.width = w;
      this.height = h;
    });
    this.canvas = this.handle.canvas;
    this.ctx = this.handle.ctx;
    this.canvas.className = 'game-canvas';
    this.canvas.style.cursor = 'crosshair';
    const sz = this.handle.getSize();
    this.width = sz.width;
    this.height = sz.height;

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.canvas.addEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);

    this.buildTactileDeck();
    this.setLevel(host.getLevel());

    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private getStageRect(): StageRect {
    const compact = this.width <= 1380 || this.height <= 790;
    const topSafe = compact ? 154 : 178;
    const botSafe = compact ? 92 : 106;
    const sidePad = clamp(this.width * 0.032, 22, 48);
    const x = sidePad;
    const y = topSafe;
    const w = Math.max(520, this.width - sidePad * 2);
    const h = Math.max(320, this.height - topSafe - botSafe);
    const swathW = clamp(w * 0.21, 206, 258);
    const swathH = clamp(h * 0.31, 134, 174);
    const swathY = y + h * 0.56 - swathH * 0.5;
    return { x, y, w, h, swathW, swathH, swathY };
  }

  private worldYToScreenY(worldY: number, st: StageRect): number {
    // Higher worldY is ahead of the satellite (higher up on screen); as scrollY increases, worldY moves downward.
    return st.y + st.h - (worldY - this.scrollY);
  }

  private buildTactileDeck(): void {
    const deck = this.host.hud.getTactileDeck();
    this.host.hud.clearTactileDeck();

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
  }

  private syncDeckButtons(): void {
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
      const readyLock = this.lockedTargetId !== null && this.lockedMismatchBand === null;
      this.btnShutter.classList.toggle('is-gold', readyLock);
    }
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
    this.swathXNorm = 0.5;
    this.targetSwathXNorm = 0.5;
    this.rollAngleDeg = 0;
    this.shutterCooldown = 0;
    this.shutterFlash = 0;
    this.sarScanPhase = 0;

    this.capturedCount = 0;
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
      { id: 'progress', label: '已测绘目标', value: `0/${this.config.quota}`, ratio: 0, status: 'info' },
      { id: 'band', label: '成像波段', value: '可见光 RGB', status: 'nominal' },
      { id: 'roll', label: '卫星侧摆角', value: '0.0°', status: 'info' },
      { id: 'combo', label: '连击 / 漏拍', value: `×0 · 漏0/${this.config.maxMissed}`, status: 'nominal' },
    ]);
    this.syncDeckButtons();
    this.syncHud();
    this.showBanner(`已进入${lvl.name} · 侧摆瞄准并切换对应波段抓拍`, 'info', 2.4);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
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
        captureFlash: 0,
        tempC,
        heading: (hash01(seed + 9) - 0.5) * 0.7,
        seed,
      });

      const jitter = (hash01(seed + 13) - 0.5) * 44;
      this.nextSpawnWorldY += this.config.spawnIntervalPx + jitter;
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.repeat && (e.code === 'Space' || e.code === 'KeyQ' || e.code === 'KeyW' || e.code === 'KeyE')) {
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
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.paused || this.finished) return;
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const st = this.getStageRect();
    if (px >= st.x && px <= st.x + st.w) {
      const halfNorm = (st.swathW * 0.5) / st.w;
      this.targetSwathXNorm = clamp((px - st.x) / st.w, halfNorm + 0.015, 1 - halfNorm - 0.015);
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.paused || this.finished || e.button !== 0) return;
    const rect = this.canvas.getBoundingClientRect();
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

    for (const t of this.targets) {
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
      return { target: null, bandMatches: false };
    }
    this.lockedTargetId = best.id;
    const matches = best.requiredBand === this.activeBand;
    this.lockedMismatchBand = matches ? null : best.requiredBand;
    return { target: best, bandMatches: matches };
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
          `晴空地物精细判读 · 请按 ${need.key} 切可见光 RGB 获得 0.5m 真彩影像`,
          'caution',
          2.2
        );
      }
      this.syncHud();
      return;
    }

    // Valid capture!
    target.captured = true;
    target.captureFlash = 1.0;
    this.capturedCount++;
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);

    const centerAccuracy = clamp(1 - Math.hypot(tx - viewCx, ty - viewCy) / (st.swathW * 0.5), 0.35, 1);
    const pts = Math.round(120 * centerAccuracy + Math.min(this.combo, 6) * 20);
    this.score += pts;

    this.host.audio.playLock();
    this.particles.burst(tx, ty, 10, BAND_META[this.activeBand].color, 95, 2.8, 0.5);

    this.stamps.push({
      x: tx,
      y: ty,
      label: `${target.label} +${pts}`,
      band: this.activeBand,
      life: 1.25,
      maxLife: 1.25,
    });

    if (target.requiredBand === 'ir') this.host.unlockCodex('eo-thermal-ir');
    if (target.requiredBand === 'sar') this.host.unlockCodex('eo-sar-radar');
    if (target.requiredBand === 'rgb') this.host.unlockCodex('eo-multispectral');

    this.showBanner(
      `已抓拍 ${target.code} ${target.label}（${BAND_META[this.activeBand].short} · 连击 ×${this.combo}）`,
      'nominal',
      1.6
    );
    this.syncHud();

    if (this.capturedCount >= this.config.quota) {
      this.finishMission(true);
    }
  }

  private finishMission(won: boolean): void {
    if (this.finished) return;
    this.finished = true;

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
      if (this.missedCount === 0 && this.wrongBandShots <= 1) stars = 3;
      this.score += Math.round(this.timeLeft * 6) + (this.config.maxMissed - this.missedCount) * 80;
    } else {
      this.host.audio.playCritical();
    }

    const scienceByLevel = [
      {
        title: '热红外 8–14 μm 窗口：黑夜里的隐形火眼',
        gameAction: '在晨昏线夜暗带切至热红外 IR，使肉眼不可见的夜间林火瞬间亮起高温等温线。',
        realStationFact:
          '任何高于绝对零度的物体都在向外发射热辐射。气象与资源卫星利用大气热红外窗口（8–14 μm），无需太阳光照即可全天候监测森林山火、火山喷发与城市热岛。',
        realData: '大气红外窗 8–14 μm ｜ 火点识别温度灵敏度 < 0.2 K',
        codexId: 'eo-thermal-ir',
      },
      {
        title: '合成孔径雷达 (SAR)：穿透台风浓云的“千里眼”',
        gameAction: '面对台风浓云遮挡，切换 C-Band SAR 主动微波穿云锁定洪涝决口与遇险油轮。',
        realStationFact:
          '可见光波长仅微米级，遇水滴即被散射遮挡；而 SAR 发射厘米级主动微波脉冲，能直接穿透暴雨云层与黑夜，并借助卫星高速运动合成超大虚拟孔径实现米级防灾成像。',
        realData: 'C-Band 5.4 GHz (λ ≈ 5.6 cm) ｜ 全天时全天候穿云测绘',
        codexId: 'eo-sar-radar',
      },
      {
        title: '多源遥感融合：可见光、热红外与 SAR 协同普查',
        gameAction: '在高速轨下点走廊中综合调度 RGB、IR、SAR 三波段与 ±32° 卫星敏捷侧摆完成应急普查。',
        realStationFact:
          '中国“高分”系列与空间站光学/微波对地观测载荷协同组网：晴空靠高分光学辨细节、夜间靠红外抓火情、台风暴雨靠 SAR 查洪涝，共同守护防灾减灾与海洋监测。',
        realData: '敏捷卫星侧摆能力 ±30°–45° ｜ 重访应急响应小时级',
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
          : `轨道窗口时间耗尽（已测绘 ${this.capturedCount}/${this.config.quota}），尝试加快侧摆对准与波段切换节奏。`,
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
      value: `${this.capturedCount}/${this.config.quota}`,
      ratio: progressRatio,
      status: progressRatio >= 1 ? 'nominal' : 'info',
    });
    this.host.hud.updateMetric('band', {
      value: `${bandInfo.short} · ${bandInfo.resolution}`,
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
    const dt = clamp((now - this.lastTs) / 1000, 0.001, 0.05);
    this.lastTs = now;

    if (!this.paused && !this.finished) {
      this.update(dt);
    }
    this.render();
    this.rafId = requestAnimationFrame((ts) => this.loop(ts));
  }

  private update(dt: number): void {
    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.shutterCooldown = Math.max(0, this.shutterCooldown - dt);
    this.shutterFlash = Math.max(0, this.shutterFlash - dt * 4.5);
    this.sarScanPhase = (this.sarScanPhase + dt * 1.45) % 1;

    const st = this.getStageRect();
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

    // Scroll ground track smoothly
    this.scrollY += this.config.scrollSpeed * dt;
    this.ensureUpcomingTargets(st);

    // Check missed targets & fade capture rings
    for (const t of this.targets) {
      if (t.captureFlash > 0) {
        t.captureFlash = Math.max(0, t.captureFlash - dt * 2.4);
      }
      if (!t.captured && !t.missed) {
        const sy = this.worldYToScreenY(t.worldY, st);
        if (sy > st.y + st.h + 24) {
          t.missed = true;
          this.missedCount++;
          this.combo = 0;
          this.host.audio.playWarning();
          this.showBanner(`目标 ${t.code} (${t.label}) 已飞离视场 · 漏拍 ${this.missedCount}/${this.config.maxMissed}`, 'critical', 2.0);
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
      s.y += this.config.scrollSpeed * dt * 0.35;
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

    // Throttled smooth HUD refresh (~12 Hz)
    if (Math.floor(this.elapsed * 12) !== Math.floor((this.elapsed - dt) * 12)) {
      this.syncHud();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();

    // 1. Calm obsidian-titanium outer frame (taste-skill 90%+ neutral ground)
    ctx.fillStyle = '#050910';
    ctx.fillRect(0, 0, this.width, this.height);

    const st = this.getStageRect();

    // 2. Clipped Earth ground-track viewport
    ctx.save();
    ctx.beginPath();
    ctx.rect(st.x, st.y, st.w, st.h);
    ctx.clip();

    // Base ambient Earth pass (natural daylight/ambient overview outside the active sensor frame)
    this.drawEarthScene(ctx, st, 'ambient');

    // Draw approach target markers outside viewfinder (tactical survey brackets so player sees where to steer)
    this.drawAmbientTargetMarkers(ctx, st);

    // 3. HERO MECHANIC: Real-time Clipped Multi-Band Sensor Swath Viewfinder!
    const viewX = st.x + this.swathXNorm * st.w - st.swathW * 0.5;
    const viewY = st.swathY;

    // Slight dark exterior focus dim band along swath corridor for instant depth
    ctx.fillStyle = 'rgba(3, 7, 13, 0.24)';
    ctx.fillRect(st.x, viewY, viewX - st.x, st.swathH);
    ctx.fillRect(viewX + st.swathW, viewY, st.x + st.w - (viewX + st.swathW), st.swathH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(viewX, viewY, st.swathW, st.swathH);
    ctx.clip();
    this.drawEarthScene(ctx, st, this.activeBand);
    this.drawViewfinderTargets(ctx, st, this.activeBand);
    this.drawSensorOverlayEffects(ctx, viewX, viewY, st.swathW, st.swathH);
    ctx.restore();

    // Draw crisp viewfinder bezel, corner brackets, lock reticle, and band tag
    this.drawViewfinderFrame(ctx, st, viewX, viewY);

    // Draw upcoming off-screen approach beacons on the top inner edge
    this.drawApproachBeacons(ctx, st);

    // Draw capture stamps & particles
    this.drawCaptureStamps(ctx);
    this.particles.draw(ctx);

    // Physics overlay (V key)
    if (this.host.hud.isPhysicsOverlayEnabled()) {
      this.drawPhysicsOverlay(ctx, st, viewX, viewY);
    }

    ctx.restore(); // end stage clip

    // 4. Architectural viewport border, left latitude ruler, top roll-angle ruler, and top-right orbital timer
    this.drawStageChrome(ctx, st, viewX);

    // 5. Floating framed status banner (strictly below top roll bar, never colliding with HUD)
    if (this.banner) {
      this.drawFloatingBanner(ctx, st, this.banner);
    }

    ctx.restore();
  }

  private drawEarthScene(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    mode: 'ambient' | SensorBand
  ): void {
    // Palette strictly differentiated by physical sensor band (zero violet anywhere!)
    const isIR = mode === 'ir';
    const isSAR = mode === 'sar';
    const isRGB = mode === 'rgb';

    const oceanBg = isSAR
      ? '#040d0a'
      : isIR
        ? '#081322'
        : isRGB
          ? '#0c2740'
          : '#091b2d';
    const landFill = isSAR
      ? '#0d221b'
      : isIR
        ? '#112236'
        : isRGB
          ? '#1e352a'
          : '#14231e';
    const shelfStroke = isSAR
      ? 'rgba(74, 222, 128, 0.34)'
      : isIR
        ? 'rgba(56, 189, 248, 0.25)'
        : 'rgba(56, 189, 248, 0.22)';
    const coastStroke = isSAR
      ? '#4ade80'
      : isIR
        ? '#60a5fa'
        : isRGB
          ? '#6ee7b7'
          : '#3b6d62';

    // Fill ocean base
    ctx.fillStyle = oceanBg;
    ctx.fillRect(st.x, st.y, st.w, st.h);

    // Subtle ocean bathymetry / radar range lines
    const stepPx = 28;
    const minWorldY = this.scrollY - 60;
    const maxWorldY = this.scrollY + st.h + 60;
    const startSample = Math.floor(minWorldY / stepPx) * stepPx;

    // Coastal shelf halo
    ctx.beginPath();
    ctx.moveTo(st.x, st.y + st.h + 10);
    for (let wy = startSample; wy <= maxWorldY; wy += stepPx) {
      const cx = st.x + (coastlineXNorm(wy) + 0.045) * st.w;
      const sy = this.worldYToScreenY(wy, st);
      ctx.lineTo(cx, sy);
    }
    ctx.lineTo(st.x, st.y - 10);
    ctx.closePath();
    ctx.fillStyle = isSAR
      ? 'rgba(34, 197, 94, 0.06)'
      : isIR
        ? 'rgba(14, 165, 233, 0.08)'
        : 'rgba(20, 184, 166, 0.09)';
    ctx.fill();

    // Mainland landmass polygon
    ctx.beginPath();
    ctx.moveTo(st.x, st.y + st.h + 10);
    for (let wy = startSample; wy <= maxWorldY; wy += stepPx) {
      const cx = st.x + coastlineXNorm(wy) * st.w;
      const sy = this.worldYToScreenY(wy, st);
      ctx.lineTo(cx, sy);
    }
    ctx.lineTo(st.x, st.y - 10);
    ctx.closePath();
    ctx.fillStyle = landFill;
    ctx.fill();

    // Mainland elevation contour bands (2 nested inland ridges)
    for (let ridge = 1; ridge <= 2; ridge++) {
      ctx.beginPath();
      let started = false;
      for (let wy = startSample; wy <= maxWorldY; wy += stepPx) {
        const rx = st.x + (coastlineXNorm(wy) - ridge * 0.13 - Math.sin(wy * 0.004 + ridge) * 0.025) * st.w;
        const sy = this.worldYToScreenY(wy, st);
        if (!started) {
          ctx.moveTo(rx, sy);
          started = true;
        } else {
          ctx.lineTo(rx, sy);
        }
      }
      ctx.strokeStyle = isSAR
        ? 'rgba(74, 222, 128, 0.16)'
        : isIR
          ? 'rgba(96, 165, 250, 0.14)'
          : 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Winding inland river & levee corridor
    ctx.beginPath();
    let rStarted = false;
    for (let wy = startSample; wy <= maxWorldY; wy += stepPx) {
      const rx = st.x + riverXNorm(wy) * st.w;
      const sy = this.worldYToScreenY(wy, st);
      if (!rStarted) {
        ctx.moveTo(rx, sy);
        rStarted = true;
      } else {
        ctx.lineTo(rx, sy);
      }
    }
    ctx.strokeStyle = isSAR ? '#051510' : isIR ? '#0a1c30' : '#0f3652';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = isSAR ? 'rgba(74, 222, 128, 0.45)' : shelfStroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Crisp coastline edge
    ctx.beginPath();
    let cStarted = false;
    for (let wy = startSample; wy <= maxWorldY; wy += stepPx) {
      const cx = st.x + coastlineXNorm(wy) * st.w;
      const sy = this.worldYToScreenY(wy, st);
      if (!cStarted) {
        ctx.moveTo(cx, sy);
        cStarted = true;
      } else {
        ctx.lineTo(cx, sy);
      }
    }
    ctx.strokeStyle = coastStroke;
    ctx.lineWidth = isSAR || isRGB ? 1.8 : 1.3;
    ctx.stroke();

    // Subtle cartographic lat/lon grid + registration '+' marks scrolling with terrain
    const gridSpacing = 96;
    const firstGridY = Math.floor(minWorldY / gridSpacing) * gridSpacing;
    ctx.strokeStyle = isSAR
      ? 'rgba(74, 222, 128, 0.08)'
      : isIR
        ? 'rgba(56, 189, 248, 0.07)'
        : 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    for (let wy = firstGridY; wy <= maxWorldY; wy += gridSpacing) {
      const sy = this.worldYToScreenY(wy, st);
      ctx.beginPath();
      ctx.moveTo(st.x, sy);
      ctx.lineTo(st.x + st.w, sy);
      ctx.stroke();
      if (mode === 'ambient' && sy > st.y + 44 && sy < st.y + st.h - 44) {
        const lat = (36.4 - wy * 0.0018).toFixed(1);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.48)';
        ctx.font = '600 12.5px "Saira", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${lat}°N`, st.x + st.w - 10, sy - 5);
      }
    }
    const colCount = 6;
    for (let c = 1; c < colCount; c++) {
      const gx = st.x + (st.w * c) / colCount;
      ctx.beginPath();
      ctx.moveTo(gx, st.y);
      ctx.lineTo(gx, st.y + st.h);
      ctx.stroke();
    }

    // Coastal city grid blocks (subtle micro-scale land detail)
    const cityBlockStep = 220;
    const firstCityY = Math.floor(minWorldY / cityBlockStep) * cityBlockStep;
    for (let wy = firstCityY; wy <= maxWorldY; wy += cityBlockStep) {
      const sy = this.worldYToScreenY(wy, st);
      const coastX = coastlineXNorm(wy);
      const cx = st.x + (coastX - 0.075) * st.w;
      ctx.fillStyle = isSAR
        ? 'rgba(134, 239, 172, 0.24)'
        : isIR
          ? 'rgba(251, 191, 36, 0.16)'
          : isRGB
            ? 'rgba(203, 213, 225, 0.22)'
            : 'rgba(148, 163, 184, 0.12)';
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          if (hash01(wy + gx * 13 + gy * 7) > 0.36) {
            ctx.fillRect(cx + gx * 11, sy + gy * 9, 7, 5);
          }
        }
      }
    }

    // Draw daylight targets in ambient mode so daytime targets feel alive on the map
    if (mode === 'ambient') {
      for (const t of this.targets) {
        if (t.requiredBand !== 'rgb') continue;
        const tx = st.x + t.xNorm * st.w;
        const ty = this.worldYToScreenY(t.worldY, st);
        if (ty < st.y - 60 || ty > st.y + st.h + 60) continue;
        this.drawTargetDetail(ctx, t, tx, ty, 'ambient');
      }
    }

    // Environmental Zones (Night Terminator + Typhoon Cloud Decks)
    for (const z of this.zones) {
      const zy = this.worldYToScreenY(z.worldY, st);
      if (zy + z.height < st.y - 80 || zy - z.height > st.y + st.h + 80) continue;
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
      // IR and SAR are immune to night darkness — draw only subtle terminator boundary hairlines
      ctx.save();
      ctx.strokeStyle =
        mode === 'ir' ? 'rgba(245, 158, 11, 0.35)' : 'rgba(74, 222, 128, 0.25)';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(st.x, topY);
      ctx.lineTo(st.x + st.w, topY);
      ctx.moveTo(st.x, botY);
      ctx.lineTo(st.x + st.w, botY);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Ambient and RGB are plunged into true orbital night shadow!
    const grad = ctx.createLinearGradient(0, topY - 38, 0, botY + 38);
    const maxAlpha = mode === 'rgb' ? 0.9 : 0.82;
    grad.addColorStop(0, 'rgba(2, 5, 11, 0)');
    grad.addColorStop(0.16, `rgba(2, 5, 11, ${maxAlpha})`);
    grad.addColorStop(0.84, `rgba(2, 5, 11, ${maxAlpha})`);
    grad.addColorStop(1, 'rgba(2, 5, 11, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(st.x, topY - 38, st.w, height + 76);

    // Subtle twilight amber rim line along terminator boundary
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(st.x, topY);
    ctx.lineTo(st.x + st.w, topY);
    ctx.moveTo(st.x, botY);
    ctx.lineTo(st.x + st.w, botY);
    ctx.stroke();

    if (mode === 'ambient') {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.font = '600 13.5px "Saira", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('NIGHT TERMINATOR · 晨昏夜暗区（需热红外 IR）', st.x + st.w - 18, topY + 21);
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
      // SAR microwaves pierce right through thick rain clouds! Render only a ghostly dotted radar outline
      ctx.save();
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.34)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(cx, centerY, rx * 0.88, ry * 0.86, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(74, 222, 128, 0.75)';
      ctx.font = '600 13px "Saira", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('SAR 穿云透视中', cx - rx * 0.72, centerY - ry * 0.62);
      ctx.restore();
      return;
    }

    // Dense multi-lobe typhoon cloud cover for ambient, RGB, and IR (cold cloud top in IR!)
    const lobes = 11;
    ctx.save();
    for (let i = 0; i < lobes; i++) {
      const ang = (i / lobes) * Math.PI * 2 + z.seed;
      const distFrac = i === 0 ? 0 : 0.32 + hash01(z.seed + i * 3.1) * 0.44;
      const lx = cx + Math.cos(ang) * rx * distFrac;
      const ly = centerY + Math.sin(ang) * ry * distFrac;
      const lr = (i === 0 ? 0.58 : 0.34 + hash01(z.seed + i * 5.7) * 0.24) * Math.min(rx, ry * 1.15);

      const cg = ctx.createRadialGradient(lx, ly, lr * 0.1, lx, ly, lr);
      if (mode === 'ir') {
        // Cold high-altitude cloud tops (-62 °C) appear icy slate-blue in thermal IR, still blocking the ground!
        cg.addColorStop(0, 'rgba(56, 189, 248, 0.92)');
        cg.addColorStop(0.55, 'rgba(30, 64, 108, 0.88)');
        cg.addColorStop(1, 'rgba(15, 23, 42, 0)');
      } else {
        // Sunlit white-slate dense cumulonimbus cloud deck in RGB / ambient
        cg.addColorStop(0, 'rgba(226, 232, 240, 0.94)');
        cg.addColorStop(0.58, 'rgba(148, 163, 184, 0.84)');
        cg.addColorStop(1, 'rgba(71, 85, 105, 0)');
      }
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spiral typhoon wind-band filaments
    ctx.strokeStyle =
      mode === 'ir' ? 'rgba(186, 230, 253, 0.36)' : 'rgba(248, 250, 252, 0.42)';
    ctx.lineWidth = 1.4;
    for (let arm = 0; arm < 2; arm++) {
      ctx.beginPath();
      for (let t = 0; t <= 22; t++) {
        const frac = t / 22;
        const a = arm * Math.PI + frac * 3.4 + this.elapsed * 0.18 + z.seed;
        const px = cx + Math.cos(a) * rx * 0.72 * frac;
        const py = centerY + Math.sin(a) * ry * 0.72 * frac;
        if (t === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    if (mode === 'ambient') {
      const cloudTxt = '台风浓云覆盖（需 SAR 穿云）';
      ctx.font = '600 13.5px "Saira", "Noto Sans SC", sans-serif';
      const cw = ctx.measureText(cloudTxt).width + 20;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
      roundedRect(ctx, cx - cw * 0.5, centerY - ry * 0.82 - 2, cw, 25, 3);
      ctx.fill();
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.48)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.fillText(cloudTxt, cx, centerY - ry * 0.82 + 15);
    }
    ctx.restore();
  }

  private drawAmbientTargetMarkers(ctx: CanvasRenderingContext2D, st: StageRect): void {
    for (const t of this.targets) {
      const tx = st.x + t.xNorm * st.w;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.y - 40 || ty > st.y + st.h + 40) continue;

      const band = BAND_META[t.requiredBand];
      ctx.save();

      if (t.captured) {
        // Clean archived badge on passed target
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.75)';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(tx - 18, ty - 14, 36, 28);
        ctx.font = '600 13.5px "Saira", "Noto Sans SC", sans-serif';
        const aw = ctx.measureText('✓ 已存档').width + 18;
        ctx.fillStyle = 'rgba(6, 24, 16, 0.88)';
        roundedRect(ctx, tx - aw * 0.5, ty + 18, aw, 24, 3);
        ctx.fill();
        ctx.fillStyle = '#4ade80';
        ctx.textAlign = 'center';
        ctx.fillText('✓ 已存档', tx, ty + 35);
        ctx.restore();
        continue;
      }

      if (t.missed) {
        ctx.restore();
        continue;
      }

      // Tactical dashed survey waypoint cue so player knows which corridor to roll towards
      const pulse = 0.55 + Math.sin(this.elapsed * 5 + t.id) * 0.25;
      ctx.strokeStyle = band.color;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 1.4;
      const r = 20;
      const cLen = 7;
      // 4 crisp corner ticks
      ctx.beginPath();
      ctx.moveTo(tx - r, ty - r + cLen);
      ctx.lineTo(tx - r, ty - r);
      ctx.lineTo(tx - r + cLen, ty - r);
      ctx.moveTo(tx + r - cLen, ty - r);
      ctx.lineTo(tx + r, ty - r);
      ctx.lineTo(tx + r, ty - r + cLen);
      ctx.moveTo(tx - r, ty + r - cLen);
      ctx.lineTo(tx - r, ty + r);
      ctx.lineTo(tx - r + cLen, ty + r);
      ctx.moveTo(tx + r - cLen, ty + r);
      ctx.lineTo(tx + r, ty + r);
      ctx.lineTo(tx + r, ty + r - cLen);
      ctx.stroke();

      // Compact pill tag underneath marker
      ctx.globalAlpha = 0.92;
      const tag =
        t.requiredBand === 'rgb'
          ? `${t.code} · 晴空`
          : t.requiredBand === 'ir'
            ? `${t.code} · 夜暗热源`
            : `${t.code} · 云下目标`;
      ctx.font = '600 13.5px "Saira", "Noto Sans SC", sans-serif';
      const tw = ctx.measureText(tag).width + 18;
      ctx.fillStyle = 'rgba(7, 12, 20, 0.9)';
      roundedRect(ctx, tx - tw * 0.5, ty + 24, tw, 25, 3);
      ctx.fill();
      ctx.strokeStyle = band.color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.fillText(tag, tx, ty + 41);

      ctx.restore();
    }
  }

  private drawViewfinderTargets(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    band: SensorBand
  ): void {
    for (const t of this.targets) {
      const tx = st.x + t.xNorm * st.w;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.swathY - 60 || ty > st.swathY + st.swathH + 60) continue;

      // Enforce true remote sensing physics inside the lens!
      // - SAR targets are hidden under typhoon clouds unless band === 'sar'
      if (t.requiredBand === 'sar' && band !== 'sar') continue;
      // - IR targets sit in pitch night: barely dim smudge in RGB, blazing thermal signature in IR, weak faint outline in SAR
      if (t.requiredBand === 'ir' && band === 'rgb') {
        // Subtle faint smoke hint only
        ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.beginPath();
        ctx.arc(tx, ty, 12, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      this.drawTargetDetail(ctx, t, tx, ty, band);

      // Capture shock ring
      if (t.captureFlash > 0) {
        ctx.save();
        ctx.strokeStyle = BAND_META[band].color;
        ctx.globalAlpha = t.captureFlash;
        ctx.lineWidth = 2.4;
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
    mode: 'ambient' | SensorBand
  ): void {
    ctx.save();
    ctx.translate(x, y);

    if (t.visual === 'cargo-ship') {
      ctx.rotate(t.heading);
      // White Kelvin wake
      ctx.strokeStyle = mode === 'sar' ? 'rgba(74, 222, 128, 0.45)' : 'rgba(224, 242, 254, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-26, -3);
      ctx.lineTo(-46, -11);
      ctx.moveTo(-26, 3);
      ctx.lineTo(-46, 11);
      ctx.stroke();
      // Hull
      ctx.fillStyle = mode === 'sar' ? '#86efac' : mode === 'ir' ? '#38bdf8' : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(16, -7);
      ctx.lineTo(-24, -7);
      ctx.lineTo(-24, 7);
      ctx.lineTo(16, 7);
      ctx.closePath();
      ctx.fill();
      // Container bays (crisp RGB color stacks)
      if (mode === 'rgb' || mode === 'ambient') {
        const colors = ['#0ea5e9', '#f59e0b', '#ef4444', '#14b8a6'];
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = colors[i];
          ctx.fillRect(-18 + i * 8, -4.5, 6.5, 9);
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-23, -5, 4, 10);
      }
    } else if (t.visual === 'sea-bridge') {
      ctx.rotate(-0.22);
      ctx.strokeStyle = mode === 'sar' ? '#4ade80' : mode === 'ir' ? '#60a5fa' : '#e2e8f0';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(-42, 0);
      ctx.lineTo(42, 0);
      ctx.stroke();
      // Cable-stayed pylons
      ctx.fillStyle = mode === 'sar' ? '#bbf7d0' : '#f8fafc';
      ctx.fillRect(-16, -11, 5, 22);
      ctx.fillRect(11, -11, 5, 22);
      ctx.strokeStyle = mode === 'sar' ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-34, 0);
      ctx.lineTo(-14, -10);
      ctx.lineTo(0, 0);
      ctx.lineTo(14, -10);
      ctx.lineTo(34, 0);
      ctx.stroke();
    } else if (t.visual === 'oil-slick') {
      ctx.rotate(t.heading);
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 34);
      if (mode === 'sar') {
        // Oil dampens capillary waves -> dark slick in SAR
        grad.addColorStop(0, 'rgba(2, 6, 4, 0.95)');
        grad.addColorStop(1, 'rgba(74, 222, 128, 0)');
      } else {
        grad.addColorStop(0, 'rgba(15, 23, 42, 0.92)');
        grad.addColorStop(0.55, 'rgba(20, 184, 166, 0.55)');
        grad.addColorStop(0.82, 'rgba(245, 158, 11, 0.35)');
        grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, 34, 14, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = mode === 'rgb' ? '#2dd4bf' : 'rgba(148,163,184,0.4)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (t.visual === 'wind-farm') {
      // 2x3 offshore wind turbine matrix
      const cols = [-22, 0, 22];
      const rows = [-11, 11];
      for (const gx of cols) {
        for (const gy of rows) {
          ctx.fillStyle = mode === 'sar' ? '#86efac' : '#f8fafc';
          ctx.beginPath();
          ctx.arc(gx, gy, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = mode === 'sar' ? '#4ade80' : '#bae6fd';
          ctx.lineWidth = 1.4;
          const baseAng = this.elapsed * 2.1 + gx + gy;
          for (let b = 0; b < 3; b++) {
            const a = baseAng + (b * Math.PI * 2) / 3;
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx + Math.cos(a) * 8, gy + Math.sin(a) * 8);
            ctx.stroke();
          }
        }
      }
    } else if (t.visual === 'wildfire' || t.visual === 'geothermal' || t.visual === 'night-vessel') {
      // Thermal IR hero visual: blazing isotherm heat map!
      if (mode === 'ir') {
        const pulse = 1 + Math.sin(this.elapsed * 6.5 + t.id) * 0.08;
        const outer = ctx.createRadialGradient(0, 0, 2, 0, 0, 36 * pulse);
        outer.addColorStop(0, '#fefce8');
        outer.addColorStop(0.28, '#fbbf24');
        outer.addColorStop(0.62, 'rgba(249, 115, 22, 0.72)');
        outer.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = outer;
        ctx.beginPath();
        ctx.arc(0, 0, 36 * pulse, 0, Math.PI * 2);
        ctx.fill();

        // Crisp isotherm contour rings
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.78)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(0, 0, 14, 10, t.heading, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
        ctx.beginPath();
        ctx.ellipse(2, -1, 24, 18, t.heading, 0, Math.PI * 2);
        ctx.stroke();

        // Temperature readout badge
        if (t.tempC) {
          ctx.font = '700 13px "Saira", monospace';
          const tempStr = `+${t.tempC}°C`;
          const twTemp = ctx.measureText(tempStr).width + 14;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          roundedRect(ctx, 16, -28, twTemp, 22, 3);
          ctx.fill();
          ctx.fillStyle = '#fde68a';
          ctx.textAlign = 'center';
          ctx.fillText(tempStr, 16 + twTemp * 0.5, -12.5);
        }
      } else {
        // Weak radar return in SAR for wildfire
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.32)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (t.visual === 'flood-levee') {
      // SAR bright levee banks + dark inundated flood plume spilling through breach
      ctx.fillStyle = 'rgba(2, 10, 8, 0.92)';
      ctx.beginPath();
      ctx.ellipse(14, 2, 26, 17, 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-10, -24);
      ctx.lineTo(-10, -7);
      ctx.moveTo(-10, 7);
      ctx.lineTo(-10, 24);
      ctx.stroke();
      // Breach flow arrows
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(14, 0);
      ctx.lineTo(8, -5);
      ctx.moveTo(14, 0);
      ctx.lineTo(8, 5);
      ctx.stroke();
      ctx.fillStyle = '#bbf7d0';
      ctx.font = '700 13px "Saira", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('堤坝决口', 12, -16);
    } else if (t.visual === 'typhoon-eye') {
      // SAR ocean surface wind-speed vortex rings
      for (let r = 10; r <= 30; r += 10) {
        ctx.strokeStyle = r === 10 ? '#bbf7d0' : 'rgba(74, 222, 128, 0.65)';
        ctx.lineWidth = r === 10 ? 2 : 1.3;
        ctx.setLineDash(r === 10 ? [] : [8, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#04120d';
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#86efac';
      ctx.font = '700 13px "Saira", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('EYE 48m/s', 0, -26);
    } else if (t.visual === 'storm-tanker') {
      // SAR bright metallic double-bounce corner reflector + cross flare!
      ctx.rotate(t.heading);
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-30, 0);
      ctx.lineTo(30, 0);
      ctx.moveTo(0, -18);
      ctx.lineTo(0, 18);
      ctx.stroke();
      ctx.fillStyle = '#dcfce7';
      ctx.fillRect(-16, -5, 32, 10);
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 1.8;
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
      // Sweeping SAR range-compression scanline + subtle radar grain hairlines
      const scanY = vy + this.sarScanPhase * vh;
      const sg = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 6);
      sg.addColorStop(0, 'rgba(74, 222, 128, 0)');
      sg.addColorStop(0.85, 'rgba(74, 222, 128, 0.16)');
      sg.addColorStop(1, 'rgba(134, 239, 172, 0.55)');
      ctx.fillStyle = sg;
      ctx.fillRect(vx, scanY - 26, vw, 32);

      // Horizontal range ticks along right edge
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.32)';
      ctx.lineWidth = 1;
      for (let y = vy + 14; y < vy + vh - 10; y += 14) {
        ctx.beginPath();
        ctx.moveTo(vx + vw - 7, y);
        ctx.lineTo(vx + vw - 2, y);
        ctx.stroke();
      }
    } else if (this.activeBand === 'ir') {
      // Thermal IR calibration bar on inner right edge (cold blue -> hot amber-white)
      const barX = vx + vw - 10;
      const barY = vy + 24;
      const barH = vh - 48;
      const tg = ctx.createLinearGradient(0, barY + barH, 0, barY);
      tg.addColorStop(0, '#0f294a');
      tg.addColorStop(0.4, '#0ea5e9');
      tg.addColorStop(0.75, '#f59e0b');
      tg.addColorStop(1, '#fef9c3');
      ctx.fillStyle = tg;
      ctx.fillRect(barX, barY, 4, barH);
    } else {
      // RGB crisp optical registration ticks
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(vx + vw * 0.5 - 12, vy + vh * 0.5);
      ctx.lineTo(vx + vw * 0.5 + 12, vy + vh * 0.5);
      ctx.moveTo(vx + vw * 0.5, vy + vh * 0.5 - 12);
      ctx.lineTo(vx + vw * 0.5, vy + vh * 0.5 + 12);
      ctx.stroke();
    }

    // Crisp camera shutter curtain flash
    if (this.shutterFlash > 0) {
      ctx.fillStyle = `rgba(240, 253, 250, ${this.shutterFlash * 0.38})`;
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

    const frameColor = validLock ? '#4ade80' : wrongLock ? '#f59e0b' : bandInfo.color;

    // Subtle off-nadir satellite sightlines connecting top nadir point to viewfinder corners
    const satX = st.x + st.w * 0.5;
    const satY = st.y + 4;
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(satX, satY);
    ctx.lineTo(vx, vy);
    ctx.moveTo(satX, satY);
    ctx.lineTo(vx + vw, vy);
    ctx.stroke();
    ctx.restore();

    // Outer 1px perimeter border
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = validLock ? 2.2 : 1.5;
    ctx.strokeRect(vx, vy, vw, vh);

    // Bold Endfield-style corner L-brackets
    const bLen = validLock ? 18 : 14;
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    // TL
    ctx.moveTo(vx - 1, vy + bLen);
    ctx.lineTo(vx - 1, vy - 1);
    ctx.lineTo(vx + bLen, vy - 1);
    // TR
    ctx.moveTo(vx + vw - bLen, vy - 1);
    ctx.lineTo(vx + vw + 1, vy - 1);
    ctx.lineTo(vx + vw + 1, vy + bLen);
    // BL
    ctx.moveTo(vx - 1, vy + vh - bLen);
    ctx.lineTo(vx - 1, vy + vh + 1);
    ctx.lineTo(vx + bLen, vy + vh + 1);
    // BR
    ctx.moveTo(vx + vw - bLen, vy + vh + 1);
    ctx.lineTo(vx + vw + 1, vy + vh + 1);
    ctx.lineTo(vx + vw + 1, vy + vh - bLen);
    ctx.stroke();

    // Top-left sensor band badge attached directly above frame
    const badgeText = `${bandInfo.name} · ${bandInfo.wavelength}`;
    ctx.font = '700 14px "Saira", "Noto Sans SC", sans-serif';
    const bw = ctx.measureText(badgeText).width + 20;
    ctx.fillStyle = 'rgba(6, 11, 18, 0.94)';
    roundedRect(ctx, vx, vy - 30, bw, 26, 3);
    ctx.fill();
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = frameColor;
    ctx.textAlign = 'left';
    ctx.fillText(badgeText, vx + 10, vy - 12);

    // Bottom status bar directly below viewfinder (Lock status / Band mismatch guidance)
    let statusText = '侧摆对准过境目标 · Q/W/E 切波段';
    let statusColor = '#cbd5e1';
    if (validLock) {
      statusText = '焦点锁定 · 点击或按 Space 抓拍';
      statusColor = '#4ade80';
    } else if (wrongLock && this.lockedMismatchBand) {
      const need = BAND_META[this.lockedMismatchBand];
      statusText = `波段不匹配 · 请按 ${need.key} 切 ${need.name}`;
      statusColor = '#fbbf24';
    }
    ctx.font = '700 14.5px "Saira", "Noto Sans SC", sans-serif';
    const sw = Math.max(vw, ctx.measureText(statusText).width + 26);
    const sx = vx + (vw - sw) * 0.5;
    ctx.fillStyle = 'rgba(6, 11, 18, 0.94)';
    roundedRect(ctx, sx, vy + vh + 6, sw, 28, 3);
    ctx.fill();
    ctx.strokeStyle = validLock
      ? 'rgba(74, 222, 128, 0.75)'
      : wrongLock
        ? 'rgba(245, 158, 11, 0.78)'
        : 'rgba(148, 163, 184, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = statusColor;
    ctx.textAlign = 'center';
    ctx.fillText(statusText, vx + vw * 0.5, vy + vh + 25);
  }

  private drawApproachBeacons(ctx: CanvasRenderingContext2D, st: StageRect): void {
    // Preview targets about to enter from the top within the next ~340px
    const leftSafeBeacon = this.host.hud.isPhysicsOverlayEnabled() ? 404 : 112;
    for (const t of this.targets) {
      if (t.captured || t.missed) continue;
      const ty = this.worldYToScreenY(t.worldY, st);
      if (ty < st.y - 26 && ty > st.y - 340) {
        const tx = clamp(st.x + t.xNorm * st.w, st.x + leftSafeBeacon, st.x + st.w - 350);
        const band = BAND_META[t.requiredBand];
        const tag =
          t.requiredBand === 'rgb'
            ? '▼ 晴空目标'
            : t.requiredBand === 'ir'
              ? '▼ 夜暗热源 (IR)'
              : '▼ 浓云目标 (SAR)';
        ctx.save();
        ctx.font = '700 13.5px "Saira", "Noto Sans SC", sans-serif';
        const w = ctx.measureText(tag).width + 18;
        ctx.fillStyle = 'rgba(7, 12, 20, 0.92)';
        roundedRect(ctx, tx - w * 0.5, st.y + 8, w, 26, 3);
        ctx.fill();
        ctx.strokeStyle = band.color;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = band.color;
        ctx.textAlign = 'center';
        ctx.fillText(tag, tx, st.y + 26);
        ctx.restore();
      }
    }
  }

  private drawCaptureStamps(ctx: CanvasRenderingContext2D): void {
    for (const s of this.stamps) {
      const alpha = clamp(s.life / (s.maxLife * 0.55), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '700 14.5px "Saira", "Noto Sans SC", sans-serif';
      const w = ctx.measureText(s.label).width + 22;
      ctx.fillStyle = 'rgba(6, 18, 14, 0.94)';
      roundedRect(ctx, s.x - w * 0.5, s.y - 38, w, 28, 3);
      ctx.fill();
      ctx.strokeStyle = BAND_META[s.band].color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#dcfce7';
      ctx.textAlign = 'center';
      ctx.fillText(s.label, s.x, s.y - 19);
      ctx.restore();
    }
  }

  private drawStageChrome(ctx: CanvasRenderingContext2D, st: StageRect, viewX: number): void {
    // Clean 1px architectural frame around Earth viewport
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(st.x, st.y, st.w, st.h);

    // Top roll-angle ruler strip (centered cleanly in the open channel between left & right HUD panels)
    const rulerY = st.y - 12;
    const rulerCx = st.x + st.w * 0.5;
    const rulerHalf = clamp((st.w - 740) * 0.44, 148, st.w * 0.27);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rulerCx - rulerHalf - 10, rulerY);
    ctx.lineTo(rulerCx + rulerHalf + 10, rulerY);
    ctx.stroke();

    const rollMarks = [-30, -15, 0, 15, 30];
    ctx.font = '700 12.5px "Saira", monospace';
    ctx.textAlign = 'center';
    for (const deg of rollMarks) {
      const mx = rulerCx + (deg / 30) * rulerHalf;
      ctx.strokeStyle = deg === 0 ? '#4ade80' : 'rgba(148, 163, 184, 0.45)';
      ctx.beginPath();
      ctx.moveTo(mx, rulerY - 4);
      ctx.lineTo(mx, rulerY + 4);
      ctx.stroke();
      ctx.fillStyle = deg === 0 ? '#86efac' : '#cbd5e1';
      ctx.fillText(deg === 0 ? '0° NADIR' : `${deg > 0 ? '+' : ''}${deg}°`, mx, rulerY - 8);
    }

    // Live roll-angle pointer triangle tracking satellite roll angle along ruler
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

    // Top-right orbital pass readout pill (clear of top-right HUD cards & bottom-left controls)
    const latDeg = (36.4 - this.scrollY * 0.0018).toFixed(2);
    const orbitTag = `轨道 400 km · 星下点 ${latDeg}°N · 剩余 ${Math.ceil(this.timeLeft)}s`;
    ctx.font = '700 13.5px "Saira", "Noto Sans SC", monospace';
    const ow = ctx.measureText(orbitTag).width + 24;
    ctx.fillStyle = 'rgba(6, 11, 18, 0.92)';
    roundedRect(ctx, st.x + st.w - ow - 12, st.y + 8, ow, 26, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = this.timeLeft < 18 ? '#fbbf24' : '#e2e8f0';
    ctx.textAlign = 'right';
    ctx.fillText(orbitTag, st.x + st.w - 24, st.y + 26);

    // Bottom-right band capability micro-legend (keeps physical rules visible at a glance)
    const legendText = 'Q 可见光(晴空)  ·  W 热红外(夜视)  ·  E 雷达SAR(穿云)';
    const lw = ctx.measureText(legendText).width + 24;
    ctx.fillStyle = 'rgba(6, 11, 18, 0.9)';
    roundedRect(ctx, st.x + st.w - lw - 12, st.y + st.h - 34, lw, 26, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'right';
    ctx.fillText(legendText, st.x + st.w - 24, st.y + st.h - 16);
  }

  private drawPhysicsOverlay(
    ctx: CanvasRenderingContext2D,
    st: StageRect,
    vx: number,
    vy: number
  ): void {
    const info = BAND_META[this.activeBand];
    const px = st.x + 14;
    const py = st.y + 44;
    const pw = 376;
    const ph = 136;

    ctx.save();
    ctx.fillStyle = 'rgba(5, 11, 20, 0.94)';
    roundedRect(ctx, px, py, pw, ph, 4);
    ctx.fill();
    ctx.strokeStyle = info.color;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = info.color;
    ctx.font = '700 15px "Saira", "Noto Sans SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`遥感物理模式 · ${info.name}`, px + 14, py + 26);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13.5px "Saira", "Noto Sans SC", monospace';
    ctx.fillText(`波段谱窗: ${info.wavelength} ｜ 分辨率: ${info.resolution}`, px + 14, py + 52);
    ctx.fillText(
      `侧摆角: ${this.rollAngleDeg >= 0 ? '+' : ''}${this.rollAngleDeg.toFixed(1)}° ｜ 星下点速: 7.12 km/s`,
      px + 14,
      py + 76
    );
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      this.activeBand === 'sar'
        ? '原理: λ≈5.6cm 远大于云滴，瑞利透射穿云'
        : this.activeBand === 'ir'
          ? '原理: 普朗克热辐射，夜间无光照直测火源'
          : '原理: 太阳反射成像，高清但受云夜阻挡',
      px + 14,
      py + 100
    );
    ctx.fillText(`当前视场宽: ~${Math.round(st.swathW * 0.12)} km 刈幅`, px + 14, py + 123);

    // Draw swath center roll angle arc inside viewfinder
    const cx = vx + st.swathW * 0.5;
    const cy = vy + st.swathH * 0.5;
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.55)';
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
        ? '#4ade80'
        : banner.tone === 'caution'
          ? '#f59e0b'
          : banner.tone === 'critical'
            ? '#ef4444'
            : '#38bdf8';

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 15px "Saira", "Noto Sans SC", sans-serif';
    const w = Math.min(st.w - 40, ctx.measureText(banner.text).width + 36);
    const x = st.x + (st.w - w) * 0.5;
    const y = st.y + 42;

    ctx.fillStyle = 'rgba(6, 11, 18, 0.95)';
    roundedRect(ctx, x, y, w, 34, 4);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.textAlign = 'center';
    ctx.fillText(banner.text, x + w * 0.5, y + 23);
    ctx.restore();
  }
}

export const botanyGame: GameModule = {
  meta: META,
  mount(canvasHost: HTMLElement, host: GameHostAPI): GameInstance {
    return new EarthObservationGame(canvasHost, host);
  },
};
