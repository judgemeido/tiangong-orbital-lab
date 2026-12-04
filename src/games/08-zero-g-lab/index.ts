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
import { getHatchingPattern } from '../../core/materials';
import { drawModelSprite } from '../../core/model-sprites';
import { isLowPerf } from '../../core/perf-profile';

/**
 * 08 — 星地高速激光通信 (ORBITAL LASER RELAY)
 * Endfield Industrial Sci-Fi + SpaceX Mission-Control FUI Edition:
 * - Matte deep-space charcoal (#090B0E), 85% monochrome cool gray/white, #FFE600 / #38BDF8 accents, #FF3B30 alerts
 * - Offscreen-cached 45° hatching attenuation zones & pre-baked Earth limb (zero shadowBlur, zero per-frame GC)
 * - 45° FUI engineering leader callouts, corner brackets, radar tick rings & 3-layer 'lighter' laser beams
 */

type NodeKind = 'tiangong' | 'relay' | 'ground';
type GroundIconKind = 'dish' | 'ship' | 'plane' | 'polar';
type ServiceClass = 'critical' | 'urgent' | 'bulk';

interface Demand {
  title: string;
  totalGb: number;
  doneGb: number;
  /** Remaining game-time to the service target; missing it never deletes cached data. */
  patience: number;
  maxPatience: number;
  currentlyFlowing: boolean;
  serviceClass: ServiceClass;
  priority: number;
  minimumRateGbps: number;
  desiredRateGbps: number;
  allocatedGbps: number;
  deadlineMissed: boolean;
  wasInterrupted: boolean;
}

interface ServiceProfile {
  serviceClass: ServiceClass;
  priority: number;
  minimumRateGbps: number;
  desiredRateGbps: number;
  totalGb: number;
  deadlineFactor: number;
}

interface FlowRoute {
  node: NetNode;
  demand: Demand;
  links: OpticalLink[];
  nodes: string[];
}

interface NetNode {
  id: string;
  label: string;
  subLabel: string;
  kind: NodeKind;
  icon?: GroundIconKind;
  x: number;
  y: number;
  // Orbital parameters for relay satellites
  orbitTier?: number; // 0 = lower LEO, 1 = higher LEO
  orbitAngle?: number; // -0.45..0.45 normalized across arc
  orbitSpeed?: number;
  // Ground arc parameter (-0.42..0.42)
  groundPos?: number;
  groundHomePos?: number;
  groundMoveSpeed?: number; // e.g., airliner / ship patrolling its own sector
  missions?: string[];
  maxPorts: number;
  maxThroughputGbps: number;
  // Active transmission demand on ground terminals
  demand: Demand | null;
  demandCooldown: number;
  completedFlash: number;
  pulsePhase: number;
}

interface OpticalLink {
  id: number;
  a: string;
  b: string;
  mode: 'laser' | 'rf';
  quality: number; // 0..1 (1 = clear laser, 0 = fully blocked)
  blockedByCloud: boolean;
  blockedByRange: boolean;
  activeFlow: boolean; // part of a live path from Tiangong to an active ground demand
  capacityGbps: number;
  throughputGbps: number;
  packetPhase: number;
  createdAt: number;
}

interface StormCloud {
  id: number;
  xNorm: number; // 0.08..0.92 across playfield
  yAlt: number; // 0..1 between horizon and Karman line
  rx: number;
  ry: number;
  vx: number; // normalized units/sec
  density: number; // 0.6..1.0
  seed: number;
}

interface FloatingTag {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface LevelConfig {
  targetGb: number;
  timeLimit: number;
  relayCount: number;
  maxConcurrentDemands: number;
  demandPatience: number;
  cloudCount: number;
  cloudSpeed: number;
  solarTurbulence: boolean;
  tiangongPorts: number;
  relayPorts: number;
  tiangongCapacityGbps: number;
  relayCapacityGbps: number;
  groundCapacityGbps: number;
  cacheCapacityGb: number;
  groundPool: {
    id: string;
    label: string;
    subLabel: string;
    icon: GroundIconKind;
    pos: number;
    moveSpeed?: number;
    missions: string[];
  }[];
}

const LEVEL_CONFIGS: LevelConfig[] = [
  {
    targetGb: 14,
    timeLimit: 150,
    relayCount: 3,
    maxConcurrentDemands: 1,
    demandPatience: 42,
    cloudCount: 2,
    cloudSpeed: 0.022,
    solarTurbulence: false,
    tiangongPorts: 2,
    relayPorts: 3,
    tiangongCapacityGbps: 10,
    relayCapacityGbps: 8,
    groundCapacityGbps: 8,
    cacheCapacityGb: 10,
    groundPool: [
      {
        id: 'g-bj',
        label: '北京测控站',
        subLabel: 'BEIJING GS',
        icon: 'dish',
        pos: -0.34,
        missions: ['天宫授课 4K 直播', '实验舱高清回传', '空间站遥测归档'],
      },
      {
        id: 'g-sy',
        label: '三亚接收站',
        subLabel: 'SANYA GS',
        icon: 'dish',
        pos: 0.0,
        missions: ['南海气象遥感图', '太空实验实况流', '轨道观测数据'],
      },
      {
        id: 'g-ks',
        label: '喀什测控站',
        subLabel: 'KASHGAR GS',
        icon: 'dish',
        pos: 0.34,
        missions: ['高分对地成像', '西部星地光联', '空间站全天遥测'],
      },
    ],
  },
  {
    targetGb: 26,
    timeLimit: 190,
    relayCount: 4,
    maxConcurrentDemands: 2,
    demandPatience: 36,
    cloudCount: 3,
    cloudSpeed: 0.032,
    solarTurbulence: false,
    tiangongPorts: 3,
    relayPorts: 3,
    tiangongCapacityGbps: 10,
    relayCapacityGbps: 8,
    groundCapacityGbps: 8,
    cacheCapacityGb: 18,
    groundPool: [
      {
        id: 'g-bj',
        label: '北京测控站',
        subLabel: 'BEIJING GS',
        icon: 'dish',
        pos: -0.37,
        missions: ['天宫 4K 实况直播', '梦天实验数据包', '全站遥测归档'],
      },
      {
        id: 'g-air',
        label: '民航 CA981',
        subLabel: 'IN-FLIGHT WI-FI',
        icon: 'plane',
        pos: -0.13,
        moveSpeed: 0.011,
        missions: ['机载高速 Wi-Fi', '客舱实时视频通话', '航线高清气象'],
      },
      {
        id: 'g-ship',
        label: '远望号测控船',
        subLabel: 'OCEAN RELAY',
        icon: 'ship',
        pos: 0.14,
        moveSpeed: -0.008,
        missions: ['远洋测控回传', '深海潜器实况流', '海面追踪数据'],
      },
      {
        id: 'g-polar',
        label: '中山科考站',
        subLabel: 'ANTARCTICA',
        icon: 'polar',
        pos: 0.37,
        missions: ['极地科考视频连线', '南极冰盖遥感流', '极光实时观测'],
      },
    ],
  },
  {
    targetGb: 40,
    timeLimit: 230,
    relayCount: 5,
    maxConcurrentDemands: 3,
    demandPatience: 33,
    cloudCount: 4,
    cloudSpeed: 0.04,
    solarTurbulence: true,
    tiangongPorts: 3,
    relayPorts: 3,
    tiangongCapacityGbps: 12,
    relayCapacityGbps: 9,
    groundCapacityGbps: 8,
    cacheCapacityGb: 22,
    groundPool: [
      {
        id: 'g-bj',
        label: '北京主站',
        subLabel: 'BEIJING GS',
        icon: 'dish',
        pos: -0.39,
        missions: ['天宫 4K 实况直播', '空间站主干回传', '载荷高清成像'],
      },
      {
        id: 'g-air',
        label: '跨洋航班',
        subLabel: 'AIRLINER LINK',
        icon: 'plane',
        pos: -0.19,
        moveSpeed: 0.012,
        missions: ['跨洋航班 Wi-Fi', '客舱高清会议流', '机载实时导航'],
      },
      {
        id: 'g-sy',
        label: '三亚海洋站',
        subLabel: 'SANYA GS',
        icon: 'dish',
        pos: 0.0,
        missions: ['南海台风遥感流', '海洋光谱实测', '热带云图回传'],
      },
      {
        id: 'g-ship',
        label: '远望号船队',
        subLabel: 'PACIFIC SHIP',
        icon: 'ship',
        pos: 0.2,
        moveSpeed: -0.008,
        missions: ['深海潜器实况流', '太平洋测控中继', '海上实时回传'],
      },
      {
        id: 'g-polar',
        label: '应急救灾车',
        subLabel: 'RESCUE MOBILE',
        icon: 'polar',
        pos: 0.39,
        missions: ['灾区手机直连卫星', '救援无人机实况', '应急指挥专网'],
      },
    ],
  },
];

const SERVICE_PROFILES: ServiceProfile[] = [
  {
    serviceClass: 'critical',
    priority: 3,
    minimumRateGbps: 2.2,
    desiredRateGbps: 4.5,
    totalGb: 3.2,
    deadlineFactor: 0.36,
  },
  {
    serviceClass: 'urgent',
    priority: 2,
    minimumRateGbps: 1.4,
    desiredRateGbps: 3.5,
    totalGb: 4.8,
    deadlineFactor: 0.52,
  },
  {
    serviceClass: 'bulk',
    priority: 1,
    minimumRateGbps: 0,
    desiredRateGbps: 6,
    totalGb: 7,
    deadlineFactor: 0.8,
  },
];

const META: GameMeta = {
  id: 'zero-g-lab',
  number: '08',
  shortTitle: '星地光联',
  title: '星地高速激光通信',
  enTitle: 'ORBITAL LASER RELAY',
  moduleName: '梦天激光通信载荷',
  genre: '星地光路实时调度',
  tagline: '规划共享容量与业务优先级，局部切换光/RF，并用缓存跨越链路窗口',
  accent: '#38BDF8',
  hubAnchor: { x: 0.72, y: 0.52 },
  briefingSteps: [
    {
      title: '搭建可用的多跳路由',
      desc: '拖拽或依次点击节点建立链路。每条边和中继节点都有共享容量；多条业务经过同一瓶颈时会争用它，不会复制带宽。',
    },
    {
      title: '按优先级与截止时间调度',
      desc: '关键遥测、应急视频和批量文件共享链路。选中地面光链路后可局部改用 RF；光链路被云遮时，数据保留在源端缓存，恢复路由后自动续传。',
    },
    {
      title: '窗口切换与局部恢复',
      desc: '卫星出视距或大气湍流会改变链路容量。提前补建替代路由；RF 可作为较低速备援但也会受天气影响。AO 只稳定选中的地面光学终端，不穿透云层。',
    },
  ],
  controlsHint:
    '拖拽/点击节点建链 · 点击链路选中 ｜ P 轮换选中业务优先级 · Space 切换选中地面链路光/RF · Delete 断开链路 · Q 湍流时稳定选中地面光链路 · A 清理失效链路 · X 重建网络',
  levels: [
    {
      index: 0,
      name: '首次星地激光直连',
      subtitle: '建路、窗口与缓存续传',
      objective: '搭建 天宫 → 中继星 → 地面站 路由；在云遮/窗口变化时保留并恢复缓存，按时完成 14 GB 数据交付',
    },
    {
      index: 1,
      name: '越洋多跳与热切换',
      subtitle: '并发优先级与共享瓶颈',
      objective: '并发调度关键遥测、应急视频与批量文件；在共享容量上权衡优先级、截止时间和局部 RF 备援，交付 26 GB',
    },
    {
      index: 2,
      name: '全天候天地融合网',
      subtitle: '三路竞争、天气取舍与恢复',
      objective: '在多跳路由、地面站窗口、云遮与湍流变化下调度三类业务；恢复缓存续传并交付 40 GB',
    },
  ],
  codexIds: ['lasercom-bandwidth', 'lasercom-cloud-rf', 'lasercom-handover-ao'],
};

interface StageGeom {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  earthCy: number;
  earthR: number;
  karmanR: number;
  leoInnerR: number;
  leoOuterR: number;
  tiangongR: number;
  maxLinkDist: number;
}

function segmentToEllipseIntersects(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): boolean {
  // Transform segment into unit circle space of the ellipse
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

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Pre-allocated static dash patterns & FUI constants (zero per-frame GC allocations)
const DASH_NONE: number[] = [];
const DASH_TG: number[] = [4, 6];
const DASH_KARMAN: number[] = [6, 6];
const DASH_STORM_OUTER: number[] = [6, 4];
const DASH_STORM_INNER: number[] = [3, 3];
const DASH_LASER_PULSE: number[] = [8, 16];
const DASH_BLOCKED: number[] = [5, 5];
const DASH_RF: number[] = [8, 6];
const DASH_RF_PULSE: number[] = [4, 18];
const DASH_PREVIEW: number[] = [6, 5];
const DASH_RANGE: number[] = [4, 6];

const LONGITUDE_TICKS = [
  { pos: -0.38, txt: '85°E' },
  { pos: -0.19, txt: '100°E' },
  { pos: 0, txt: '116°E' },
  { pos: 0.19, txt: '132°E' },
  { pos: 0.38, txt: '148°E' },
] as const;

const FUI_SAFE_MARGIN = 24;

function drawCornerBrackets(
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
  // Top-left
  ctx.moveTo(-hw, -hh + len);
  ctx.lineTo(-hw, -hh);
  ctx.lineTo(-hw + len, -hh);
  // Top-right
  ctx.moveTo(hw - len, -hh);
  ctx.lineTo(hw, -hh);
  ctx.lineTo(hw, -hh + len);
  // Bottom-right
  ctx.moveTo(hw, hh - len);
  ctx.lineTo(hw, hh);
  ctx.lineTo(hw - len, hh);
  // Bottom-left
  ctx.moveTo(-hw + len, hh);
  ctx.lineTo(-hw, hh);
  ctx.lineTo(-hw, hh - len);
  ctx.stroke();
}

function drawRadarTickRing(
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

export const zeroGLabGame: GameModule = {
  meta: META,

  mount(canvasHost: HTMLElement, host: GameHostAPI): GameInstance {
    const hi = setupHiDPICanvas(canvasHost);
    const { canvas, ctx } = hi;
    const starfield = new StarfieldRenderer(110, 808);
    const particles = new ParticleSystem();

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    let levelIndex = host.getLevel();
    let paused = host.isPaused();
    let physicsOverlay = host.hud.isPhysicsOverlayEnabled();
    let finished = false;
    let destroyed = false;

    // Simulation State
    let nextLinkId = 1;
    let timeLeft = 110;
    let transferredGb = 0;
    let completedJobs = 0;
    let droppedJobs = 0;
    let serviceResumptions = 0;
    let rfSwitches = 0;
    let nextMissionSequence = 0;
    let cachePeakGb = 0;
    let cachedGb = 0;
    let peakGbps = 0;
    let currentTotalGbps = 0;
    let score = 0;

    let selectedLinkId: number | null = null;
    let selectedDemandNodeId: string | null = null;
    let aoLinkId: number | null = null;
    let aoTimer = 0; // AO is scoped to the selected ground optical terminal link.
    let aoCooldown = 0;
    let turbulenceActive = false;
    let turbulenceTimer = 0;
    let nextTurbulenceIn = 18;

    let nodes: NetNode[] = [];
    let links: OpticalLink[] = [];
    let clouds: StormCloud[] = [];
    let tags: FloatingTag[] = [];

    // Interaction State
    let pointerX = 0;
    let pointerY = 0;
    let draggingFromId: string | null = null;
    let selectedNodeId: string | null = null;
    let hoveredNodeId: string | null = null;
    let hoveredLinkId: number | null = null;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;

    // Deck Controls
    let btnRf: HTMLButtonElement | null = null;
    let btnPriority: HTMLButtonElement | null = null;
    let btnAo: HTMLButtonElement | null = null;
    let btnRemoveSelected: HTMLButtonElement | null = null;
    let btnPrune: HTMLButtonElement | null = null;
    let btnResetNet: HTMLButtonElement | null = null;

    const toastCooldowns = new Map<string, number>();

    function pushThrottledToast(
      key: string,
      text: string,
      tone: MetricStatus = 'info',
      tag = '星地光联遥测',
      cooldown = 8
    ): void {
      const last = toastCooldowns.get(key) ?? -999;
      if (elapsed - last < cooldown) return;
      toastCooldowns.set(key, elapsed);
      host.hud.pushToast(text, tone, tag);
    }

    function getCfg(): LevelConfig {
      return LEVEL_CONFIGS[clamp(levelIndex, 0, LEVEL_CONFIGS.length - 1)];
    }

    // Pre-allocated geometry, scratch points & routing containers (zero per-frame GC)
    const cachedGeom: StageGeom = {
      x: FUI_SAFE_MARGIN,
      y: 162,
      w: 800,
      h: 400,
      cx: 400,
      earthCy: 2000,
      earthR: 1500,
      karmanR: 1600,
      leoInnerR: 1680,
      leoOuterR: 1760,
      tiangongR: 1840,
      maxLinkDist: 600,
    };
    let lastGeomW = -1;
    let lastGeomH = -1;
    const tmpPt = { x: 0, y: 0 };
    const tmpPt2 = { x: 0, y: 0 };
    const tmpCloudRect = { x: 0, y: 0, rx: 0, ry: 0 };

    // Pre-allocated routing scratch buffers
    const adjScratch = new Map<string, OpticalLink[]>();
    const bestRateScratch = new Map<string, number>();
    const parentLinkScratch = new Map<string, OpticalLink>();
    const parentNodeScratch = new Map<string, string>();
    const unvisitedScratch = new Set<string>();
    const residualLinkScratch = new Map<number, number>();
    const residualNodeScratch = new Map<string, number>();
    const demandNodesScratch: NetNode[] = [];

    // Offscreen pre-baked Earth limb & tight atmosphere cache (regenerated only on resize)
    let earthCacheCanvas: HTMLCanvasElement | null = null;
    let earthCacheW = -1;
    let earthCacheH = -1;

    function getGeom(w: number, h: number): StageGeom {
      if (w === lastGeomW && h === lastGeomH) return cachedGeom;
      lastGeomW = w;
      lastGeomH = h;

      const compact = h <= 760 || w <= 1440;
      const topSafe = compact ? 142 : 170;
      const botSafe = compact ? 92 : 112;
      const sidePad = Math.max(FUI_SAFE_MARGIN, clamp(w * 0.032, FUI_SAFE_MARGIN, 52));
      const pw = Math.max(540, w - sidePad * 2);
      const ph = Math.max(300, h - topSafe - botSafe);

      const earthR = Math.max(w * 1.45, ph * 3.1);
      const horizonY = topSafe + ph * 0.72;
      const earthCy = horizonY + earthR;

      const skySpan = horizonY - (topSafe + 28);
      cachedGeom.x = sidePad;
      cachedGeom.y = topSafe;
      cachedGeom.w = pw;
      cachedGeom.h = ph;
      cachedGeom.cx = w * 0.5;
      cachedGeom.earthCy = earthCy;
      cachedGeom.earthR = earthR;
      cachedGeom.karmanR = earthR + skySpan * 0.4;
      cachedGeom.leoInnerR = earthR + skySpan * 0.6;
      cachedGeom.leoOuterR = earthR + skySpan * 0.8;
      cachedGeom.tiangongR = earthR + skySpan * 0.94;
      cachedGeom.maxLinkDist = Math.max(pw * 0.56, skySpan * 1.85);
      return cachedGeom;
    }

    function arcPointInto(
      g: StageGeom,
      r: number,
      normAngle: number,
      out: { x: number; y: number }
    ): { x: number; y: number } {
      // Reserve ample horizontal inset inside 24px margin for left altitude ruler & FUI leader callouts
      const safeHalfW = Math.max(170, g.w * 0.5 - 118);
      const halfSpanRad = Math.asin(clamp(safeHalfW / r, 0.08, 0.34));
      const theta = -Math.PI * 0.5 + normAngle * 2 * halfSpanRad;
      out.x = g.cx + Math.cos(theta) * r;
      out.y = g.earthCy + Math.sin(theta) * r;
      return out;
    }

    function updateNodePositions(g: StageGeom): void {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.kind === 'tiangong') {
          arcPointInto(g, g.tiangongR, 0, tmpPt);
          n.x = tmpPt.x;
          n.y = tmpPt.y;
        } else if (n.kind === 'relay') {
          const r = n.orbitTier === 0 ? g.leoInnerR : g.leoOuterR;
          arcPointInto(g, r, n.orbitAngle ?? 0, tmpPt);
          n.x = tmpPt.x;
          n.y = tmpPt.y;
        } else {
          const altOffset = n.icon === 'plane' ? (g.karmanR - g.earthR) * 0.36 : -4;
          arcPointInto(g, g.earthR + altOffset, n.groundPos ?? 0, tmpPt);
          n.x = tmpPt.x;
          n.y = tmpPt.y;
        }
      }
    }

    function computeCloudCanvasRect(g: StageGeom, c: StormCloud) {
      const x = clamp(g.x + c.xNorm * g.w, g.x + 86, g.x + g.w - 110);
      const horizonAtX = g.earthCy - Math.sqrt(Math.max(100, g.earthR * g.earthR - (x - g.cx) ** 2));
      const karmanAtX = g.earthCy - Math.sqrt(Math.max(100, g.karmanR * g.karmanR - (x - g.cx) ** 2));
      const y = lerp(horizonAtX - 14, karmanAtX + 12, c.yAlt);
      tmpCloudRect.x = x;
      tmpCloudRect.y = y;
      tmpCloudRect.rx = c.rx * (g.w / 1100);
      tmpCloudRect.ry = c.ry * (g.h / 520);
      return tmpCloudRect;
    }

    function getNode(id: string): NetNode | undefined {
      return nodes.find((n) => n.id === id);
    }

    function countNodePorts(id: string): number {
      let c = 0;
      for (const l of links) {
        if (l.a === id || l.b === id) c++;
      }
      return c;
    }

    function isGroundLink(a: NetNode | undefined, b: NetNode | undefined): boolean {
      return Boolean(a && b && (a.kind === 'ground' || b.kind === 'ground'));
    }

    function canUseRf(link: OpticalLink): boolean {
      return isGroundLink(getNode(link.a), getNode(link.b));
    }

    function remainingRouteCapacity(route: FlowRoute): number {
      let remaining = Infinity;
      for (let i = 0; i < route.links.length; i++) {
        remaining = Math.min(remaining, residualLinkScratch.get(route.links[i].id) ?? 0);
      }
      for (let i = 0; i < route.nodes.length; i++) {
        remaining = Math.min(remaining, residualNodeScratch.get(route.nodes[i]) ?? 0);
      }
      return Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
    }

    function findWidestRoute(destination: NetNode): FlowRoute | null {
      bestRateScratch.clear();
      parentLinkScratch.clear();
      parentNodeScratch.clear();
      unvisitedScratch.clear();
      bestRateScratch.set('tiangong', residualNodeScratch.get('tiangong') ?? 0);
      for (let i = 0; i < nodes.length; i++) unvisitedScratch.add(nodes[i].id);

      while (unvisitedScratch.size > 0) {
        let current: string | null = null;
        let currentBest = 0;
        for (const id of unvisitedScratch) {
          const rate = bestRateScratch.get(id) ?? 0;
          if (rate > currentBest) {
            currentBest = rate;
            current = id;
          }
        }
        if (!current || currentBest <= 0) break;
        if (current === destination.id) break;
        unvisitedScratch.delete(current);

        const edges = adjScratch.get(current);
        if (!edges) continue;
        for (let i = 0; i < edges.length; i++) {
          const edge = edges[i];
          const next = edge.a === current ? edge.b : edge.a;
          if (!unvisitedScratch.has(next)) continue;
          const edgeRemaining = residualLinkScratch.get(edge.id) ?? 0;
          const nodeRemaining = residualNodeScratch.get(next) ?? 0;
          const candidate = Math.min(currentBest, edgeRemaining, nodeRemaining);
          if (candidate > (bestRateScratch.get(next) ?? 0)) {
            bestRateScratch.set(next, candidate);
            parentLinkScratch.set(next, edge);
            parentNodeScratch.set(next, current);
          }
        }
      }

      if ((bestRateScratch.get(destination.id) ?? 0) <= 0) return null;
      const route: FlowRoute = { node: destination, demand: destination.demand!, links: [], nodes: [] };
      let trace: string | undefined = destination.id;
      let guard = 0;
      while (trace && guard++ <= nodes.length) {
        route.nodes.push(trace);
        if (trace === 'tiangong') break;
        const parentLink = parentLinkScratch.get(trace);
        const parentNode = parentNodeScratch.get(trace);
        if (!parentLink || !parentNode) return null;
        route.links.push(parentLink);
        trace = parentNode;
      }
      if (route.nodes[route.nodes.length - 1] !== 'tiangong') return null;
      route.nodes.reverse();
      route.links.reverse();
      return route;
    }

    function reserveFlow(route: FlowRoute, rateGbps: number): void {
      if (rateGbps <= 0) return;
      for (let i = 0; i < route.links.length; i++) {
        const link = route.links[i];
        residualLinkScratch.set(link.id, Math.max(0, (residualLinkScratch.get(link.id) ?? 0) - rateGbps));
        link.throughputGbps += rateGbps;
        link.activeFlow = true;
      }
      for (let i = 0; i < route.nodes.length; i++) {
        const id = route.nodes[i];
        residualNodeScratch.set(id, Math.max(0, (residualNodeScratch.get(id) ?? 0) - rateGbps));
      }
      route.demand.allocatedGbps += rateGbps;
    }

    function routeRank(demand: Demand): number {
      return demand.deadlineMissed ? Math.max(1, demand.priority - 1) : demand.priority;
    }

    function cycleSelectedDemandPriority(): void {
      if (finished || paused) return;
      const node = selectedDemandNodeId ? getNode(selectedDemandNodeId) : undefined;
      if (!node?.demand) {
        addTag(pointerX, pointerY, '先点选一个地面业务，再调整优先级', '#FFE600');
        host.audio.playWarning();
        return;
      }
      node.demand.priority = node.demand.priority >= 3 ? 1 : node.demand.priority + 1;
      const priority = node.demand.priority;
      addTag(node.x, node.y - 34, `${node.demand.title} 调度优先级 → P${priority}`, '#FFE600');
      pushThrottledToast(
        'priority-change',
        `已将「${node.demand.title}」调度优先级设为 P${priority}。下一仿真步先保障更高优先级的最低速率，再分配剩余共享容量。`,
        'info',
        '业务优先级调度',
        0.4
      );
      host.audio.playSwitch();
      updateDeckButtons();
    }

    function addTag(x: number, y: number, text: string, color: string): void {
      tags.push({ x, y, vy: -30, text, color, life: 1.25, maxLife: 1.25 });
    }

    function canConnect(a: NetNode, b: NetNode): { ok: boolean; reason?: string } {
      if (a.id === b.id) return { ok: false };
      if (a.kind === 'ground' && b.kind === 'ground') {
        return { ok: false, reason: '地面站之间需经天宫或中继星转发' };
      }
      const exists = links.some(
        (l) => (l.a === a.id && l.b === b.id) || (l.a === b.id && l.b === a.id)
      );
      if (exists) return { ok: false, reason: '该链路已连接' };
      if (countNodePorts(a.id) >= a.maxPorts) {
        return { ok: false, reason: `${a.label} 激光端口已满 (${a.maxPorts}/${a.maxPorts})` };
      }
      if (countNodePorts(b.id) >= b.maxPorts) {
        return { ok: false, reason: `${b.label} 激光端口已满 (${b.maxPorts}/${b.maxPorts})` };
      }
      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      if (dist(a.x, a.y, b.x, b.y) > g.maxLinkDist) {
        return { ok: false, reason: '超出单跳通信视距，请经中继星跳转' };
      }
      return { ok: true };
    }

    function evaluateSegmentOcclusion(
      g: StageGeom,
      ax: number,
      ay: number,
      bx: number,
      by: number
    ): boolean {
      for (let i = 0; i < clouds.length; i++) {
        const cr = computeCloudCanvasRect(g, clouds[i]);
        if (segmentToEllipseIntersects(ax, ay, bx, by, cr.x, cr.y, cr.rx * 0.92, cr.ry * 0.88)) {
          return true;
        }
      }
      return false;
    }

    function addLink(aId: string, bId: string): boolean {
      const a = getNode(aId);
      const b = getNode(bId);
      if (!a || !b) return false;
      const check = canConnect(a, b);
      if (!check.ok) {
        if (check.reason) {
          host.audio.playWarning();
          addTag((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, check.reason, '#FFE600');
        }
        return false;
      }

      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      const cloudBlocked =
        isGroundLink(a, b) && evaluateSegmentOcclusion(g, a.x, a.y, b.x, b.y);

      links.push({
        id: nextLinkId++,
        a: a.id,
        b: b.id,
        mode: 'laser',
        quality: cloudBlocked ? 0 : 1,
        blockedByCloud: cloudBlocked,
        blockedByRange: false,
        activeFlow: false,
        capacityGbps: 0,
        throughputGbps: 0,
        packetPhase: Math.random(),
        createdAt: elapsed,
      });

      host.audio.playLock();
      particles.burst(b.x, b.y, 10, '#38BDF8', 70, 0.35);

      if (cloudBlocked) {
        addTag((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 12, '地面光段云遮衰减 · 选中该段可切 RF 或改接晴空站', '#FF3B30');
        pushThrottledToast(
          'cloud-block',
          '地面光链路受云层遮挡。可只将受影响的地面段切至 RF，也可改接另一地面站；空间中继链路不会穿过这片云层。',
          'caution',
          '星地激光原理',
          12
        );
      }
      return true;
    }

    function removeLinkById(id: number): void {
      const idx = links.findIndex((l) => l.id === id);
      if (idx === -1) return;
      const l = links[idx];
      const a = getNode(l.a);
      const b = getNode(l.b);
      links.splice(idx, 1);
      if (selectedLinkId === id) selectedLinkId = null;
      if (aoLinkId === id) {
        aoLinkId = null;
        aoTimer = 0;
      }
      host.audio.playSwitch();
      if (a && b) {
        particles.burst((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 6, '#94a3b8', 50, 0.3);
      }
    }

    function pruneBlockedLinks(): void {
      const before = links.length;
      links = links.filter((l) => !l.blockedByRange && !(l.blockedByCloud && l.mode === 'laser'));
      const removed = before - links.length;
      if (selectedLinkId !== null && !links.some((l) => l.id === selectedLinkId)) {
        selectedLinkId = null;
      }
      if (aoLinkId !== null && !links.some((l) => l.id === aoLinkId)) {
        aoLinkId = null;
        aoTimer = 0;
      }
      if (removed > 0) {
        host.audio.playSwitch();
        const { width, height } = hi.getSize();
        const g = getGeom(width, height);
        const tg = getNode('tiangong');
        addTag(g.cx, (tg?.y ?? g.y + 44) + 46, `已断开 ${removed} 条受阻链路`, '#38bdf8');
      } else {
        host.audio.playClick();
      }
    }

    function toggleSelectedLinkMode(): void {
      if (finished || paused) return;
      const link = links.find((candidate) => candidate.id === selectedLinkId);
      if (!link) {
        addTag(pointerX, pointerY, '先点选一条地面链路，再切换光/RF', '#FFE600');
        host.audio.playWarning();
        return;
      }
      if (!canUseRf(link)) {
        addTag(pointerX, pointerY, '星间链路保持光通信；仅地面段可切换 RF', '#FFE600');
        host.audio.playWarning();
        return;
      }
      link.mode = link.mode === 'laser' ? 'rf' : 'laser';
      if (aoLinkId === link.id && link.mode === 'rf') {
        aoLinkId = null;
        aoTimer = 0;
      }
      rfSwitches++;
      host.audio.playSwitch();
      addTag(
        pointerX,
        pointerY,
        link.mode === 'rf' ? '该地面段切至 RF · 低速备援' : '该地面段切回光链路 · 高速但怕云',
        link.mode === 'rf' ? '#FFE600' : '#38BDF8'
      );
      if (link.mode === 'rf') {
        pushThrottledToast(
          'rf-mode',
          '仅选中的地面段切换为 RF。它在本教学模型中受云衰减较小、容量较低；查看链路占用后再决定是否切回光链路。',
          'info',
          '局部链路备援',
          14
        );
      }
      updateDeckButtons();
    }

    function triggerAdaptiveOptics(): void {
      if (finished || paused || aoCooldown > 0 || aoTimer > 0) return;
      const link = links.find((candidate) => candidate.id === selectedLinkId);
      if (!turbulenceActive) {
        addTag(pointerX, pointerY, '等待地面湍流事件，再启用 AO 改善选中链路', '#FFE600');
        host.audio.playWarning();
        return;
      }
      if (!link || !isGroundLink(getNode(link.a), getNode(link.b)) || link.mode !== 'laser') {
        addTag(pointerX, pointerY, 'AO 仅作用于选中的地面光链路', '#FFE600');
        host.audio.playWarning();
        return;
      }
      aoLinkId = link.id;
      aoTimer = 6;
      aoCooldown = 12;
      host.audio.playLock();
      const a = getNode(link.a);
      const b = getNode(link.b);
        addTag(((a?.x ?? pointerX) + (b?.x ?? 0)) / 2, ((a?.y ?? pointerY) + (b?.y ?? 0)) / 2, 'AO 稳定该地面光链路 · 湍流衰减减轻', '#FFE600');
      if (a && b) particles.burst((a.x + b.x) / 2, (a.y + b.y) / 2, 12, '#FFE600', 80, 0.4);
      pushThrottledToast(
        'ao-boost',
        'AO 只改善选中地面光学终端的大气湍流影响，不提升星间链路容量，也不能穿透云层。',
        turbulenceActive ? 'nominal' : 'info',
        '自适应光学科普',
        16
      );
      updateDeckButtons();
    }

    function spawnGroundDemand(): void {
      const cfg = getCfg();
      const activeCount = nodes.filter((n) => n.kind === 'ground' && n.demand !== null).length;
      if (activeCount >= cfg.maxConcurrentDemands) return;
      const candidates = nodes.filter(
        (n) => n.kind === 'ground' && n.demand === null && n.demandCooldown <= 0
      );
      if (candidates.length === 0) return;

      const profile = SERVICE_PROFILES[nextMissionSequence % SERVICE_PROFILES.length];
      const remainingToWin = Math.max(0, cfg.targetGb - transferredGb);
      const availableCache = Math.max(0, cfg.cacheCapacityGb - cachedGb);
      const totalGb = Math.min(profile.totalGb, remainingToWin, availableCache);
      if (totalGb < 0.25) return;

      const picked = candidates[nextMissionSequence % candidates.length];
      const pool = picked.missions && picked.missions.length > 0 ? picked.missions : ['星地高速回传'];
      const title = pool[nextMissionSequence % pool.length];
      const deadline = Math.min(
        timeLeft,
        Math.max(cfg.demandPatience, cfg.timeLimit * profile.deadlineFactor)
      );

      picked.demand = {
        title,
        totalGb,
        doneGb: 0,
        patience: deadline,
        maxPatience: deadline,
        currentlyFlowing: false,
        serviceClass: profile.serviceClass,
        priority: profile.priority,
        minimumRateGbps: profile.minimumRateGbps,
        desiredRateGbps: profile.desiredRateGbps,
        allocatedGbps: 0,
        deadlineMissed: false,
        wasInterrupted: false,
      };
      cachedGb += totalGb;
      cachePeakGb = Math.max(cachePeakGb, cachedGb);
      nextMissionSequence++;
      host.audio.playBeep(620, 0.07);
    }

    function finishLevel(won: boolean, reason?: string): void {
      if (finished) return;
      finished = true;
      const cfg = getCfg();
      let stars: 0 | 1 | 2 | 3 = 0;
      if (won) {
        score += Math.round(timeLeft * 8);
        if (droppedJobs === 0 && (serviceResumptions >= 1 || levelIndex === 0)) {
          stars = 3;
        } else if (droppedJobs <= 1) {
          stars = 2;
        } else {
          stars = 1;
        }
      }

      const scienceCards = [
        {
          title: '星地激光通信：窄波束高速传输',
          gameAction:
            '你搭建了多跳光链路，并将多个业务放入同一容量预算；共享瓶颈会限制总有效吞吐。',
          realStationFact:
            '光通信使用窄光束，可提供高数据率，但需要精确捕获、跟踪和指向；实际速率由终端、链路距离和系统设计共同决定。',
          realData: '本关 10 Gbps 为教学模型容量，不对应特定在役终端指标。',
          codexId: 'lasercom-bandwidth',
        },
        {
          title: '云层与局部射频备援',
          gameAction:
            '你只切换了受影响的地面段：光链路可提供更高模型容量，RF 备援降低云层造成的中断，但有效速率仍受天气与链路条件影响。',
          realStationFact:
            '云层会显著衰减地面光通信；无线电链路的天气损耗与频段、降雨和具体链路条件有关，不能概括为任何天气下都不受影响。',
          realData: '本关 RF 云衰减系数与速率是简化玩法参数。',
          codexId: 'lasercom-cloud-rf',
        },
        {
          title: '可见窗口与自适应光学',
          gameAction:
            '你为将要出视距的中继补建替代路由；AO 只改善选中的地面光学链路受湍流影响的状态，不提高星间容量也不穿云。',
          realStationFact:
            '地面光通信需应对大气湍流引起的波前扰动；自适应光学通过测量并补偿波前改善光束质量。空间链路则不穿越对流层。',
          realData: '本关窗口长度、容量和 AO 时长均为教学简化。',
          codexId: 'lasercom-handover-ao',
        },
      ];

      const result: GameResult = {
        levelIndex,
        won,
        stars,
        score,
        summary: won
          ? `完成「${META.levels[levelIndex].name}」数据交付：已交付 ${transferredGb.toFixed(1)} GB，完成 ${completedJobs} 项业务；截止时间错过 ${droppedJobs} 项，剩余缓存 ${cachedGb.toFixed(1)} GB。`
          : reason ?? `通信窗口结束：已交付 ${transferredGb.toFixed(1)} / ${cfg.targetGb} GB，${cachedGb.toFixed(1)} GB 仍保留在缓存中。`,
        metrics: [
          {
            label: '累计有效传输',
            value: `${transferredGb.toFixed(1)} / ${cfg.targetGb} GB`,
            status: won ? 'nominal' : 'caution',
          },
          {
            label: '峰值有效吞吐 / 完成业务',
            value: `${peakGbps.toFixed(1)} Gbps · ${completedJobs} 项`,
            status: 'nominal',
          },
          {
            label: '本地 RF 备援切换 / 路由恢复',
            value: `${rfSwitches} 次 / ${serviceResumptions} 次`,
            status: 'info',
          },
          {
            label: '错过截止 / 缓存峰值',
            value: `${droppedJobs} 项 · ${cachePeakGb.toFixed(1)} GB`,
            status: droppedJobs === 0 ? 'nominal' : droppedJobs === 1 ? 'caution' : 'critical',
          },
        ],
        scienceCard: scienceCards[levelIndex] ?? scienceCards[0],
      };
      host.completeLevel(result);
    }

    function buildTactileDeck(): void {
      host.hud.clearTactileDeck();
      const deck = host.hud.getTactileDeck();
      // The link-management surface has several touch actions; keep it compact so it
      // does not cover the lower orbital scene or collide with the bottom-left hint.
      deck.classList.add('hud-tactile-deck--relay08');
      deck.closest('.hud-layer')?.classList.add('hud-layer--relay08');
      deck.style.width = '100%';
      deck.style.maxWidth = '540px';
      deck.style.minWidth = '0';
      deck.style.boxSizing = 'border-box';
      deck.style.display = 'grid';
      deck.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
      deck.style.gap = '6px';

      btnRf = document.createElement('button');
      btnRf.type = 'button';
      btnRf.className = 'deck-ctrl-btn';
      btnRf.textContent = '切换光/RF Space';
      btnRf.title = '先点击一条地面链路选中，再切换该段的光/RF模式；模式和容量只影响这一段 (Space)';
      btnRf.addEventListener('click', () => toggleSelectedLinkMode());

      btnPriority = document.createElement('button');
      btnPriority.type = 'button';
      btnPriority.className = 'deck-ctrl-btn';
      btnPriority.textContent = '业务优先级 P';
      btnPriority.title = '选中地面业务后轮换调度优先级 P1 → P2 → P3；较高优先级先获得保底速率和剩余共享容量 (P)';
      btnPriority.addEventListener('click', () => cycleSelectedDemandPriority());

      btnRemoveSelected = document.createElement('button');
      btnRemoveSelected.type = 'button';
      btnRemoveSelected.className = 'deck-ctrl-btn is-danger';
      btnRemoveSelected.textContent = '断开链路 Del';
      btnRemoveSelected.title = '断开选中的一条链路；触屏也可使用此按钮';
      btnRemoveSelected.addEventListener('click', () => {
        if (selectedLinkId !== null) removeLinkById(selectedLinkId);
        updateDeckButtons();
      });

      btnAo = document.createElement('button');
      btnAo.type = 'button';
      btnAo.className = 'deck-ctrl-btn is-gold';
      btnAo.textContent = 'AO 稳定 Q';
      btnAo.title = '稳定选中的地面光链路 6 秒，减轻湍流衰减；不能穿透云层或提升星间链路容量 (Q)';
      btnAo.addEventListener('click', () => triggerAdaptiveOptics());

      btnPrune = document.createElement('button');
      btnPrune.type = 'button';
      btnPrune.className = 'deck-ctrl-btn';
      btnPrune.textContent = '清理失效 A';
      btnPrune.title = '一键断开所有被云层遮挡或超视距的失效链路，腾出端口 (A)';
      btnPrune.addEventListener('click', () => pruneBlockedLinks());

      btnResetNet = document.createElement('button');
      btnResetNet.type = 'button';
      btnResetNet.className = 'deck-ctrl-btn is-danger';
      btnResetNet.textContent = '重置光路 X';

      for (const button of [btnPriority, btnRf, btnRemoveSelected, btnAo, btnPrune, btnResetNet]) {
        button.style.minWidth = '0';
        button.style.paddingInline = '6px';
        button.style.fontSize = '10px';
        button.style.whiteSpace = 'normal';
        button.style.lineHeight = '1.1';
        button.style.minHeight = '34px';
      }
      btnResetNet.title = '断开所有当前链路重新规划网络拓扑 (X)';
      btnResetNet.addEventListener('click', () => {
        if (links.length > 0) {
          links = [];
          selectedLinkId = null;
          aoLinkId = null;
          aoTimer = 0;
          host.audio.playSwitch();
          updateDeckButtons();
        }
      });

      deck.append(btnPriority, btnRf, btnRemoveSelected, btnAo, btnPrune, btnResetNet);
      updateDeckButtons();
    }

    function updateDeckButtons(): void {
      if (btnRf) {
        const selected = links.find((link) => link.id === selectedLinkId);
        const groundSelected = Boolean(selected && canUseRf(selected));
        btnRf.disabled = !groundSelected;
        btnRf.className = selected?.mode === 'rf' ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        btnRf.textContent = selected
          ? `${selected.mode === 'rf' ? '选中段 RF' : '选中段 光'} · 切换 Space`
          : '点选地面链路 · 切换光/RF';
      }
      if (btnRemoveSelected) {
        btnRemoveSelected.disabled = selectedLinkId === null;
      }
      if (btnPriority) {
        const demand = selectedDemandNodeId ? getNode(selectedDemandNodeId)?.demand : null;
        btnPriority.disabled = !demand;
        btnPriority.textContent = demand
          ? `${demand.title} · P${demand.priority} → 调整优先级`
          : '点选地面业务 · 调整优先级 P';
      }
      if (btnAo) {
        const selected = links.find((link) => link.id === selectedLinkId);
        const validSelection = Boolean(
          turbulenceActive && selected && selected.mode === 'laser' && isGroundLink(getNode(selected.a), getNode(selected.b))
        );
        if (aoTimer > 0 && aoLinkId === selectedLinkId) {
          btnAo.className = 'deck-ctrl-btn is-active';
          btnAo.textContent = `AO 稳定中 ${aoTimer.toFixed(1)}s`;
          btnAo.disabled = true;
        } else if (aoCooldown > 0) {
          btnAo.className = 'deck-ctrl-btn';
          btnAo.textContent = `AO 冷却 ${Math.ceil(aoCooldown)}s`;
          btnAo.disabled = true;
        } else {
          btnAo.className = 'deck-ctrl-btn is-gold';
          btnAo.textContent = validSelection ? 'AO 稳定选中地面光链路 Q' : '先点选地面光链路 · AO Q';
          btnAo.disabled = !validSelection;
        }
      }
      if (btnPrune) {
        const blockedCnt = links.filter(
          (l) => l.blockedByRange || (l.blockedByCloud && l.mode === 'laser')
        ).length;
        btnPrune.textContent = blockedCnt > 0 ? `清理受阻链路 A (${blockedCnt})` : '清理受阻链路 A';
      }
    }

    function initLevel(idx: number): void {
      levelIndex = clamp(idx, 0, LEVEL_CONFIGS.length - 1);
      const cfg = getCfg();

      finished = false;
      timeLeft = cfg.timeLimit;
      transferredGb = 0;
      completedJobs = 0;
      droppedJobs = 0;
      serviceResumptions = 0;
      rfSwitches = 0;
      nextMissionSequence = 0;
      cachePeakGb = 0;
      cachedGb = 0;
      peakGbps = 0;
      currentTotalGbps = 0;
      score = 0;

      aoTimer = 0;
      aoCooldown = 0;
      selectedLinkId = null;
      selectedDemandNodeId = null;
      aoLinkId = null;
      turbulenceActive = false;
      turbulenceTimer = 0;
      nextTurbulenceIn = 15;

      draggingFromId = null;
      selectedNodeId = null;
      hoveredNodeId = null;
      hoveredLinkId = null;
      links = [];
      tags = [];
      toastCooldowns.clear();

      // Build Network Nodes
      nodes = [
        {
          id: 'tiangong',
          label: '天宫主站',
          subLabel: 'TIANGONG · 402 KM',
          kind: 'tiangong',
          x: 0,
          y: 0,
          maxPorts: cfg.tiangongPorts,
          maxThroughputGbps: cfg.tiangongCapacityGbps,
          demand: null,
          demandCooldown: 0,
          completedFlash: 0,
          pulsePhase: 0,
        },
      ];

      for (let i = 0; i < cfg.relayCount; i++) {
        const tier = i % 2;
        const spread = cfg.relayCount === 1 ? 0 : -0.36 + (i / (cfg.relayCount - 1)) * 0.72;
        const speed = (tier === 0 ? 0.048 : -0.036) * (1 + levelIndex * 0.14);
        nodes.push({
          id: `sat-${i + 1}`,
          label: `中继星 0${i + 1}`,
          subLabel: tier === 0 ? 'LEO-A · 550 KM' : 'LEO-B · 780 KM',
          kind: 'relay',
          x: 0,
          y: 0,
          orbitTier: tier,
          orbitAngle: spread,
          orbitSpeed: speed,
          maxPorts: cfg.relayPorts,
          maxThroughputGbps: cfg.relayCapacityGbps,
          demand: null,
          demandCooldown: 0,
          completedFlash: 0,
          pulsePhase: i * 1.4,
        });
      }

      for (const gs of cfg.groundPool) {
        nodes.push({
          id: gs.id,
          label: gs.label,
          subLabel: gs.subLabel,
          kind: 'ground',
          icon: gs.icon,
          x: 0,
          y: 0,
          groundPos: gs.pos,
          groundHomePos: gs.pos,
          groundMoveSpeed: gs.moveSpeed ?? 0,
          missions: gs.missions,
          maxPorts: 2,
          maxThroughputGbps: cfg.groundCapacityGbps,
          demand: null,
          demandCooldown: 0,
          completedFlash: 0,
          pulsePhase: Math.random() * Math.PI * 2,
        });
      }

      // Build Storm Clouds in Troposphere
      clouds = [];
      for (let i = 0; i < cfg.cloudCount; i++) {
        clouds.push({
          id: i + 1,
          xNorm: 0.18 + (i / Math.max(1, cfg.cloudCount)) * 0.68,
          yAlt: 0.25 + (i % 2) * 0.36,
          rx: 78 + (i % 2) * 26,
          ry: 32 + (i % 2) * 8,
          vx: cfg.cloudSpeed * (i % 2 === 0 ? 1 : -0.82),
          density: 0.8 + (i % 2) * 0.15,
          seed: i * 19.3 + 4.1,
        });
      }

      const { width, height } = hi.getSize();
      updateNodePositions(getGeom(width, height));

      // Spawn initial ground demand(s) immediately
      spawnGroundDemand();
      if (cfg.maxConcurrentDemands >= 2) {
        spawnGroundDemand();
      }

      // In L1, pre-connect Tiangong to the central relay satellite so the player sees live laser physics on frame 1!
      if (levelIndex === 0) {
        const sat2 = getNode('sat-2');
        if (sat2) {
          addLink('tiangong', sat2.id);
        }
      }

      host.hud.setMetrics([
        {
          id: 'm1',
          label: '累计传输数据',
          value: `0.0 / ${cfg.targetGb} GB`,
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm2',
          label: '共享链路有效吞吐',
          value: '0.0 Gbps',
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm3',
          label: '缓存 / 截止状态',
          value: `0.0 / ${cfg.cacheCapacityGb} GB · 待命`,
          ratio: 1,
          status: 'nominal',
        },
        {
          id: 'm4',
          label: '路由恢复 / 剩余时间',
          value: `0 次 · ${Math.ceil(timeLeft)}s`,
          ratio: 1,
          status: 'nominal',
        },
      ]);

      buildTactileDeck();
    }

    // =========================================================================
    // POINTER & KEYBOARD INTERACTION
    // =========================================================================

    function getCanvasCoords(e: PointerEvent | MouseEvent): { x: number; y: number } {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    function findNodeAt(x: number, y: number, radius = 34): NetNode | null {
      let best: NetNode | null = null;
      let bestD = radius;
      for (const n of nodes) {
        const r = n.kind === 'tiangong' ? radius + 10 : n.kind === 'ground' ? radius + 6 : radius;
        const d = dist(x, y, n.x, n.y);
        if (d < Math.min(bestD, r)) {
          bestD = d;
          best = n;
        }
      }
      return best;
    }

    function findLinkAt(x: number, y: number): OpticalLink | null {
      let best: OpticalLink | null = null;
      let bestD = 14;
      for (const l of links) {
        const a = getNode(l.a);
        const b = getNode(l.b);
        if (!a || !b) continue;
        // Avoid snagging clicks right on endpoints
        if (dist(x, y, a.x, a.y) < 26 || dist(x, y, b.x, b.y) < 26) continue;
        const d = pointToSegmentDist(x, y, a.x, a.y, b.x, b.y);
        if (d < bestD) {
          bestD = d;
          best = l;
        }
      }
      return best;
    }

    const onPointerDown = (e: PointerEvent) => {
      if (finished || paused) return;
      const { x, y } = getCanvasCoords(e);
      pointerX = x;
      pointerY = y;
      dragStartX = x;
      dragStartY = y;
      dragMoved = false;

      // Right-click disconnects hovered link or all links on hovered node
      if (e.button === 2) {
        const hitLink = findLinkAt(x, y);
        if (hitLink) {
          removeLinkById(hitLink.id);
          return;
        }
        const hitNode = findNodeAt(x, y, 36);
        if (hitNode) {
          const connected = links.filter((l) => l.a === hitNode.id || l.b === hitNode.id);
          if (connected.length > 0) {
            links = links.filter((l) => l.a !== hitNode.id && l.b !== hitNode.id);
            host.audio.playSwitch();
            addTag(hitNode.x, hitNode.y - 26, `已断开 ${hitNode.label} 全部链路`, '#94a3b8');
          }
        }
        return;
      }

      const hitNode = findNodeAt(x, y, 38);
      if (hitNode) {
        draggingFromId = hitNode.id;
        host.audio.playClick();
        return;
      }

      // Select link for a local RF/AO action; touch users can use the deck buttons.
      const hitLink = findLinkAt(x, y);
      if (hitLink) {
        selectedLinkId = hitLink.id;
        addTag(x, y - 10, `${hitLink.mode === 'rf' ? 'RF' : '光'}链路已选中 · ${hitLink.throughputGbps.toFixed(1)}/${hitLink.capacityGbps.toFixed(1)} Gbps`, '#FFE600');
        updateDeckButtons();
        selectedNodeId = null;
        return;
      }

      selectedNodeId = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const { x, y } = getCanvasCoords(e);
      pointerX = x;
      pointerY = y;
      if (draggingFromId && dist(x, y, dragStartX, dragStartY) > 10) {
        dragMoved = true;
      }
      const n = findNodeAt(x, y, 40);
      hoveredNodeId = n ? n.id : null;
      hoveredLinkId = !draggingFromId && !n ? (findLinkAt(x, y)?.id ?? null) : null;
      canvas.style.cursor = draggingFromId
        ? 'crosshair'
        : hoveredNodeId || hoveredLinkId
        ? 'pointer'
        : 'default';
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!draggingFromId) return;
      const fromId = draggingFromId;
      draggingFromId = null;
      const { x, y } = getCanvasCoords(e);
      const targetNode = findNodeAt(x, y, 44);
      const sourceNode = getNode(fromId);
      if (sourceNode?.kind === 'ground' && sourceNode.demand) selectedDemandNodeId = sourceNode.id;
      if (targetNode?.kind === 'ground') {
        selectedDemandNodeId = targetNode.demand ? targetNode.id : null;
      }

      if (dragMoved && targetNode && targetNode.id !== fromId) {
        addLink(fromId, targetNode.id);
        selectedNodeId = null;
        return;
      }

      // Click-to-connect fallback: click node A, then click node B!
      if (!dragMoved) {
        if (selectedNodeId && selectedNodeId !== fromId) {
          const connected = addLink(selectedNodeId, fromId);
          selectedNodeId = connected ? null : fromId;
        } else if (selectedNodeId === fromId) {
          selectedNodeId = null;
        } else {
          selectedNodeId = fromId;
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (finished || paused) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (target?.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        e.preventDefault();
        toggleSelectedLinkMode();
      } else if (k === 'q') {
        e.preventDefault();
        triggerAdaptiveOptics();
      } else if (k === 'p') {
        e.preventDefault();
        cycleSelectedDemandPriority();
      } else if (k === 'a') {
        e.preventDefault();
        pruneBlockedLinks();
      } else if (k === 'x') {
        e.preventDefault();
        if (links.length > 0) {
          links = [];
          selectedLinkId = null;
          aoLinkId = null;
          aoTimer = 0;
          host.audio.playSwitch();
          updateDeckButtons();
        }
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        if (selectedLinkId !== null) removeLinkById(selectedLinkId);
        updateDeckButtons();
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    // =========================================================================
    // SIMULATION STEP (Orbital Motion, Graph Routing & Bandwidth Physics)
    // =========================================================================

    function stepSimulation(dt: number): void {
      if (finished || paused) return;
      const cfg = getCfg();
      const { width, height } = hi.getSize();
      const g = getGeom(width, height);

      elapsed += dt;
      timeLeft = Math.max(0, timeLeft - dt);
      if (aoTimer > 0) aoTimer = Math.max(0, aoTimer - dt);
      if (aoCooldown > 0) aoCooldown = Math.max(0, aoCooldown - dt);

      if (timeLeft <= 0) {
        finishLevel(
          false,
          `通信窗口结束，共传输 ${transferredGb.toFixed(1)} / ${cfg.targetGb} GB。多用中继星绕云和 Q 自适应光学加速可大幅提效！`
        );
        return;
      }

      // A scripted atmospheric-turbulence episode affects only ground optical links.
      if (cfg.solarTurbulence) {
        if (turbulenceActive) {
          turbulenceTimer -= dt;
          if (turbulenceTimer <= 0) {
            turbulenceActive = false;
            nextTurbulenceIn = 14 + Math.random() * 6;
          }
        } else {
          nextTurbulenceIn -= dt;
          if (nextTurbulenceIn <= 0) {
            turbulenceActive = true;
            turbulenceTimer = 7.5;
            host.audio.playWarning();
            pushThrottledToast(
              'solar-turb',
              '地面光学链路出现大气湍流扰动。AO 可改善选中的地面光链路；也可切站、改路或等待条件恢复。',
              'caution',
              '空间天气预警',
              10
            );
          }
        }
      }

      // 1. Advance Relay Satellites & Moving Ground Terminals (Airliner / Ship)
      for (const n of nodes) {
        n.pulsePhase += dt * 2.4;
        if (n.completedFlash > 0) n.completedFlash = Math.max(0, n.completedFlash - dt);

        if (n.kind === 'relay' && n.orbitAngle !== undefined && n.orbitSpeed !== undefined) {
          n.orbitAngle += n.orbitSpeed * dt;
          if (n.orbitAngle > 0.48) {
            n.orbitAngle = -0.48;
            // Passing beyond horizon drops links connected to this satellite
            links = links.filter((l) => l.a !== n.id && l.b !== n.id);
          } else if (n.orbitAngle < -0.48) {
            n.orbitAngle = 0.48;
            links = links.filter((l) => l.a !== n.id && l.b !== n.id);
          }
        } else if (n.kind === 'ground' && n.groundMoveSpeed) {
          // Keep moving aircraft / ocean ship cleanly patrolling inside its own sector so cards never collide
          const home = n.groundHomePos ?? 0;
          const span = n.icon === 'plane' ? 0.055 : 0.04;
          n.groundPos = (n.groundPos ?? home) + n.groundMoveSpeed * dt;
          if (n.groundPos > home + span) {
            n.groundPos = home + span;
            n.groundMoveSpeed = -Math.abs(n.groundMoveSpeed);
          } else if (n.groundPos < home - span) {
            n.groundPos = home - span;
            n.groundMoveSpeed = Math.abs(n.groundMoveSpeed);
          }
        }
      }
      updateNodePositions(g);

      // 2. Drift Storm Clouds across Troposphere
      for (const c of clouds) {
        c.xNorm += c.vx * dt;
        if (c.xNorm > 0.9) {
          c.xNorm = 0.9;
          c.vx = -Math.abs(c.vx);
        } else if (c.xNorm < 0.1) {
          c.xNorm = 0.1;
          c.vx = Math.abs(c.vx);
        }
      }

      // 3. Evaluate local link capacity. AO affects only its selected ground optical segment.
      for (const l of links) {
        const a = getNode(l.a);
        const b = getNode(l.b);
        if (!a || !b) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        l.blockedByRange = d > g.maxLinkDist * 1.06;
        l.blockedByCloud = isGroundLink(a, b) && evaluateSegmentOcclusion(g, a.x, a.y, b.x, b.y);
        l.activeFlow = false;
        l.throughputGbps = 0;

        if (l.blockedByRange) {
          l.quality = 0;
          l.capacityGbps = 0;
        } else if (l.mode === 'rf') {
          // RF is a lower-capacity alternative, with a residual weather penalty.
          l.quality = l.blockedByCloud ? 0.68 : 0.88;
          l.capacityGbps = l.blockedByCloud ? 2.7 : 3.4;
        } else {
          const isGroundOptical = isGroundLink(a, b);
          let q = l.blockedByCloud ? 0 : 1.0;
          if (isGroundOptical && turbulenceActive && (aoTimer <= 0 || aoLinkId !== l.id)) q *= 0.55;
          if (isGroundOptical && aoTimer > 0 && aoLinkId === l.id && !l.blockedByCloud) q = 1;
          l.quality = q;
          l.capacityGbps = (isGroundOptical ? 8 : 10) * q;
        }
      }

      // 4. Build the live graph and initialize shared edge/node residual capacity.
      adjScratch.forEach((arr) => {
        arr.length = 0;
      });
      residualLinkScratch.clear();
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        if (l.capacityGbps <= 0.1 || l.blockedByRange) continue;
        residualLinkScratch.set(l.id, l.capacityGbps);
        let listA = adjScratch.get(l.a);
        if (!listA) {
          listA = [];
          adjScratch.set(l.a, listA);
        }
        listA.push(l);
        let listB = adjScratch.get(l.b);
        if (!listB) {
          listB = [];
          adjScratch.set(l.b, listB);
        }
        listB.push(l);
      }

      residualNodeScratch.clear();
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        let used = 0;
        for (let j = 0; j < links.length; j++) {
          const link = links[j];
          if (link.activeFlow && (link.a === node.id || link.b === node.id)) used += link.throughputGbps;
        }
        residualNodeScratch.set(node.id, Math.max(0, node.maxThroughputGbps - used));
      }

      // 5. Allocate demand in stable priority/deadline order: minimum service first, then best effort.
      demandNodesScratch.length = 0;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.kind !== 'ground') continue;
        node.demandCooldown = node.demand
          ? node.demandCooldown
          : Math.max(0, node.demandCooldown - dt);
        if (node.demand) {
          node.demand.allocatedGbps = 0;
          demandNodesScratch.push(node);
        }
      }
      demandNodesScratch.sort((a, b) => {
        const da = a.demand!;
        const db = b.demand!;
        return routeRank(db) - routeRank(da) || da.patience - db.patience || a.id.localeCompare(b.id);
      });
      for (let i = 0; i < demandNodesScratch.length; i++) {
        const node = demandNodesScratch[i];
        const demand = node.demand!;
        if (demand.minimumRateGbps <= 0) continue;
        const route = findWidestRoute(node);
        if (!route) continue;
        const allocation = Math.min(demand.minimumRateGbps, remainingRouteCapacity(route));
        reserveFlow(route, allocation);
      }
      for (let i = 0; i < demandNodesScratch.length; i++) {
        const node = demandNodesScratch[i];
        const demand = node.demand!;
        const route = findWidestRoute(node);
        if (!route) continue;
        const allocation = Math.min(
          Math.max(0, demand.desiredRateGbps - demand.allocatedGbps),
          remainingRouteCapacity(route)
        );
        reserveFlow(route, allocation);
      }

      // 6. Transfer only allocated payload. 8 Gbit = 1 decimal GB; no hidden multiplier.
      currentTotalGbps = 0;
      for (let i = 0; i < demandNodesScratch.length; i++) {
        const n = demandNodesScratch[i];
        const demand = n.demand;
        if (!demand) continue;
        if (!demand.deadlineMissed) {
          demand.patience = Math.max(0, demand.patience - dt);
          if (demand.patience <= 0) {
            demand.deadlineMissed = true;
            droppedJobs++;
            addTag(n.x, n.y - 30, `${demand.title} 错过时限 · 缓存保留，可继续恢复`, '#FF3B30');
            host.audio.playCritical();
          }
        }
        const wasFlowing = demand.currentlyFlowing;
        const rateGbps = demand.allocatedGbps;
        if (rateGbps > 0.05) {
          demand.currentlyFlowing = true;
          if (!wasFlowing && demand.wasInterrupted) {
            serviceResumptions++;
            demand.wasInterrupted = false;
            addTag(n.x, n.y - 25, '业务恢复 · 缓存续传', '#38BDF8');
          }
          currentTotalGbps += rateGbps;
          const deltaGb = Math.min(demand.totalGb - demand.doneGb, (rateGbps / 8) * dt);
          demand.doneGb += deltaGb;
          transferredGb += deltaGb;
          cachedGb = Math.max(0, cachedGb - deltaGb);

          if (demand.doneGb >= demand.totalGb - 0.001) {
            completedJobs++;
            const bonus = Math.round(120 + (demand.deadlineMissed ? 0 : (demand.patience / demand.maxPatience) * 80));
            score += bonus;
            n.completedFlash = 1.3;
            addTag(n.x, n.y - 36, `${demand.title} 交付完成 +${bonus}`, '#38BDF8');
            particles.burst(n.x, n.y, 18, '#38BDF8', 105, 0.55);
            host.audio.playLock();
            n.demand = null;
            if (selectedDemandNodeId === n.id) selectedDemandNodeId = null;
            n.demandCooldown = 0.8;

            if (transferredGb >= cfg.targetGb - 0.01) {
              transferredGb = cfg.targetGb;
              finishLevel(true);
              return;
            }
          }
        } else {
          demand.currentlyFlowing = false;
          if (wasFlowing) demand.wasInterrupted = true;
        }
      }

      peakGbps = Math.max(peakGbps, currentTotalGbps);

      // Ensure new demands keep spawning smoothly
      spawnGroundDemand();

      // Advance optical comet packet animation on links
      for (const l of links) {
        const speed = l.activeFlow ? (l.mode === 'rf' ? 0.55 : 1.15) : 0.25;
        l.packetPhase = (l.packetPhase + dt * speed) % 1;
      }

      // Update Particles & Floating Tags
      particles.update(dt);
      for (let i = tags.length - 1; i >= 0; i--) {
        tags[i].y += tags[i].vy * dt;
        tags[i].life -= dt;
        if (tags[i].life <= 0) tags.splice(i, 1);
      }

      // Sync HUD Telemetry
      host.hud.updateMetric('m1', {
        value: `${transferredGb.toFixed(1)} / ${cfg.targetGb} GB`,
        ratio: clamp(transferredGb / cfg.targetGb, 0, 1),
        status: transferredGb >= cfg.targetGb ? 'nominal' : 'info',
      });
      host.hud.updateMetric('m2', {
        value: `${currentTotalGbps.toFixed(1)} Gbps`,
        ratio: clamp(currentTotalGbps / 25, 0, 1),
        status: currentTotalGbps >= 8 ? 'nominal' : currentTotalGbps > 0 ? 'caution' : 'info',
      });
      host.hud.updateMetric('m3', {
        value: `${cachedGb.toFixed(1)} / ${cfg.cacheCapacityGb} GB · ${droppedJobs ? `${droppedJobs} 项逾期` : '截止正常'}`,
        ratio: clamp(cachedGb / cfg.cacheCapacityGb, 0, 1),
        status: droppedJobs ? 'caution' : cachedGb > cfg.cacheCapacityGb * 0.8 ? 'caution' : 'nominal',
      });
      host.hud.updateMetric('m4', {
        value: `业务恢复 ${serviceResumptions} 次 · ${Math.ceil(timeLeft)}s`,
        ratio: timeLeft / cfg.timeLimit,
        status: timeLeft <= 18 ? 'critical' : timeLeft <= 35 ? 'caution' : 'nominal',
      });
      updateDeckButtons();
    }

    // =========================================================================
    // CANVAS RENDERING — ENDFIELD + SPACEX FUI MISSION-CONTROL ARCHITECTURE
    // =========================================================================

    function ensureEarthCache(w: number, h: number, g: StageGeom): HTMLCanvasElement {
      if (earthCacheCanvas && earthCacheW === w && earthCacheH === h) {
        return earthCacheCanvas;
      }
      earthCacheW = w;
      earthCacheH = h;
      if (!earthCacheCanvas) {
        earthCacheCanvas = document.createElement('canvas');
      }
      earthCacheCanvas.width = Math.max(1, Math.floor(w));
      earthCacheCanvas.height = Math.max(1, Math.floor(h));
      const ectx = earthCacheCanvas.getContext('2d')!;
      ectx.clearRect(0, 0, earthCacheCanvas.width, earthCacheCanvas.height);

      // 1. Tight, sharp atmospheric scattering rim (14px crisp band, zero muddy wide blue glow)
      const atm = ectx.createRadialGradient(
        g.cx,
        g.earthCy,
        g.earthR - 1,
        g.cx,
        g.earthCy,
        g.earthR + 15
      );
      atm.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
      atm.addColorStop(0.38, 'rgba(56, 189, 248, 0.09)');
      atm.addColorStop(1, 'rgba(9, 11, 14, 0)');
      ectx.fillStyle = atm;
      ectx.beginPath();
      ectx.arc(g.cx, g.earthCy, g.earthR + 15, -Math.PI * 0.72, -Math.PI * 0.28);
      ectx.lineTo(g.cx, g.earthCy);
      ectx.closePath();
      ectx.fill();

      // 2. Matte charcoal-obsidian Earth disc
      ectx.fillStyle = '#0C0F14';
      ectx.beginPath();
      ectx.arc(g.cx, g.earthCy, g.earthR, 0, Math.PI * 2);
      ectx.fill();

      // 3. Clipped surface lat/long 1px graticules + fine horizon longitude scale ticks
      ectx.save();
      ectx.beginPath();
      ectx.arc(g.cx, g.earthCy, g.earthR, 0, Math.PI * 2);
      ectx.clip();

      ectx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ectx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        ectx.beginPath();
        ectx.arc(g.cx, g.earthCy, g.earthR - i * 44, -Math.PI * 0.72, -Math.PI * 0.28);
        ectx.stroke();
      }
      for (let m = -6; m <= 6; m++) {
        const ang = -Math.PI * 0.5 + m * 0.055;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        ectx.beginPath();
        ectx.moveTo(g.cx + cos * (g.earthR - 170), g.earthCy + sin * (g.earthR - 170));
        ectx.lineTo(g.cx + cos * g.earthR, g.earthCy + sin * g.earthR);
        ectx.stroke();
      }

      // Fine horizon longitude ruler ticks along the Earth limb
      const safeHalfW = Math.max(170, g.w * 0.5 - 118);
      const halfSpanRad = Math.asin(clamp(safeHalfW / g.earthR, 0.08, 0.34));
      ectx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ectx.beginPath();
      for (let step = -24; step <= 24; step++) {
        const norm = step / 48; // -0.5 .. 0.5
        const theta = -Math.PI * 0.5 + norm * 2 * halfSpanRad;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        const tickLen = step % 4 === 0 ? 7 : 3.5;
        ectx.moveTo(g.cx + cos * g.earthR, g.earthCy + sin * g.earthR);
        ectx.lineTo(g.cx + cos * (g.earthR - tickLen), g.earthCy + sin * (g.earthR - tickLen));
      }
      ectx.stroke();
      ectx.restore();

      // 4. Razor-sharp sunlit horizon rim hairline
      ectx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ectx.lineWidth = 1.4;
      ectx.beginPath();
      ectx.arc(g.cx, g.earthCy, g.earthR, -Math.PI * 0.72, -Math.PI * 0.28);
      ectx.stroke();

      return earthCacheCanvas;
    }

    function drawStudioBackdropAndEarth(w: number, h: number, g: StageGeom): void {
      // 1. Matte Deep-Space Charcoal (#090B0E), zero cheap blue gradient
      ctx.fillStyle = '#090B0E';
      ctx.fillRect(0, 0, w, h);

      if (!isLowPerf()) {
        ctx.globalAlpha = 0.28;
        starfield.draw(ctx, w, h, elapsed, elapsed * 0.4, 0, false);
        ctx.globalAlpha = 1;
      }

      // 2. 1px Precision Telemetry Grid & Crosshair Marks (rgba(255,255,255,0.08))
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      const step = 80;
      const maxGy = g.y + g.h * 0.74;
      ctx.beginPath();
      for (let gx = Math.floor(g.x / step) * step + step; gx < g.x + g.w; gx += step) {
        ctx.moveTo(gx, g.y);
        ctx.lineTo(gx, maxGy);
      }
      for (let gy = Math.floor(g.y / step) * step + step; gy < maxGy; gy += step) {
        ctx.moveTo(g.x, gy);
        ctx.lineTo(g.x + g.w, gy);
      }
      ctx.stroke();

      // 3. Concentric 1px Orbital Arcs + Indented Left Altitude Ruler with 4px Ticks
      const rulerX = Math.max(FUI_SAFE_MARGIN, g.x + 2);
      const rulerStartY = arcPointInto(g, g.tiangongR, -0.49, tmpPt).y;
      const rulerEndY = arcPointInto(g, g.karmanR, -0.49, tmpPt2).y;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rulerX, rulerStartY);
      ctx.lineTo(rulerX, rulerEndY);
      ctx.stroke();

      ctx.font = '600 11.5px "JetBrains Mono", "Noto Sans SC", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      // Track 1: Tiangong Orbit (402 KM)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.setLineDash(DASH_TG);
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.tiangongR, -Math.PI * 0.68, -Math.PI * 0.32);
      ctx.stroke();
      ctx.setLineDash(DASH_NONE);
      arcPointInto(g, g.tiangongR, -0.49, tmpPt);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.moveTo(rulerX, tmpPt.y);
      ctx.lineTo(rulerX + 4, tmpPt.y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
      ctx.fillText('402 KM · 天宫轨', rulerX + 8, tmpPt.y);

      // Track 2: LEO-B (780 KM)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.leoOuterR, -Math.PI * 0.68, -Math.PI * 0.32);
      ctx.stroke();
      arcPointInto(g, g.leoOuterR, -0.49, tmpPt);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.beginPath();
      ctx.moveTo(rulerX, tmpPt.y);
      ctx.lineTo(rulerX + 4, tmpPt.y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText('780 KM · LEO-B', rulerX + 8, tmpPt.y);

      // Track 3: LEO-A (550 KM)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.leoInnerR, -Math.PI * 0.68, -Math.PI * 0.32);
      ctx.stroke();
      arcPointInto(g, g.leoInnerR, -0.49, tmpPt);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.beginPath();
      ctx.moveTo(rulerX, tmpPt.y);
      ctx.lineTo(rulerX + 4, tmpPt.y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText('550 KM · LEO-A', rulerX + 8, tmpPt.y);

      // Track 4: Karman Line (100 KM)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.setLineDash(DASH_KARMAN);
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.karmanR, -Math.PI * 0.68, -Math.PI * 0.32);
      ctx.stroke();
      ctx.setLineDash(DASH_NONE);
      arcPointInto(g, g.karmanR, -0.49, tmpPt);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.moveTo(rulerX, tmpPt.y);
      ctx.lineTo(rulerX + 4, tmpPt.y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillText('100 KM · 大气顶界', rulerX + 8, tmpPt.y);

      // 4. Schematic atmospheric-turbulence band for the ground optical downlink.
      if (turbulenceActive) {
        const bandY = g.y + g.h * 0.36;
        ctx.fillStyle = aoTimer > 0 ? 'rgba(56, 189, 248, 0.05)' : 'rgba(255, 59, 48, 0.05)';
        ctx.fillRect(g.x, bandY - 26, g.w, 52);

        ctx.strokeStyle = aoTimer > 0 ? 'rgba(56, 189, 248, 0.4)' : 'rgba(255, 230, 0, 0.55)';
        ctx.lineWidth = 1;
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          for (let sx = g.x; sx <= g.x + g.w; sx += 24) {
            const wy = bandY + k * 12 + Math.sin(sx * 0.025 + elapsed * 7 + k) * (aoTimer > 0 ? 1.2 : 4.5);
            if (sx === g.x) ctx.moveTo(sx, wy);
            else ctx.lineTo(sx, wy);
          }
          ctx.stroke();
        }
        ctx.fillStyle = aoTimer > 0 ? '#38BDF8' : '#FFE600';
        ctx.font = '700 12px "JetBrains Mono", "Noto Sans SC", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          aoTimer > 0
            ? `AO 已稳定选中地面段 // ${aoTimer.toFixed(1)}s`
            : `[!] 地面光学湍流 // 选中地面光链路后按 Q 启用 AO`,
          w - FUI_SAFE_MARGIN,
          bandY - 29
        );
      }

      // 5. Pre-baked Earth Limb + Live Longitude Degree Labels
      const earthImg = ensureEarthCache(w, h, g);
      ctx.drawImage(earthImg, 0, 0, w, h);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.font = '500 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let i = 0; i < LONGITUDE_TICKS.length; i++) {
        const dg = LONGITUDE_TICKS[i];
        arcPointInto(g, g.earthR - 10, dg.pos, tmpPt);
        let overlapsNode = false;
        for (let j = 0; j < nodes.length; j++) {
          const n = nodes[j];
          if (n.kind === 'ground' && Math.abs(n.x - tmpPt.x) < 42 && Math.abs(n.y - tmpPt.y) < 36) {
            overlapsNode = true;
            break;
          }
        }
        if (!overlapsNode) {
          ctx.fillText(dg.txt, tmpPt.x, tmpPt.y);
        }
      }
    }

    function drawStormClouds(g: StageGeom): void {
      const outerHatch = getHatchingPattern(
        ctx,
        'rgba(255, 59, 48, 0.34)',
        10,
        1.1,
        'rgba(255, 59, 48, 0.04)'
      );
      const innerHatch = getHatchingPattern(
        ctx,
        'rgba(255, 59, 48, 0.56)',
        6,
        1.2,
        'rgba(255, 59, 48, 0.08)'
      );

      for (let i = 0; i < clouds.length; i++) {
        const cr = computeCloudCanvasRect(g, clouds[i]);
        const outerRx = cr.rx * 0.92;
        const outerRy = cr.ry * 0.88;
        const innerRx = cr.rx * 0.52;
        const innerRy = cr.ry * 0.48;

        ctx.save();
        ctx.translate(cr.x, cr.y);

        // 1. 45-degree Hatched Optical Attenuation Zone (zero radial gradients)
        if (outerHatch) {
          ctx.fillStyle = outerHatch;
          ctx.beginPath();
          ctx.ellipse(0, 0, outerRx, outerRy, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (innerHatch) {
          ctx.fillStyle = innerHatch;
          ctx.beginPath();
          ctx.ellipse(0, 0, innerRx, innerRy, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // 2. Double-layer thin dashed isobar contours
        ctx.strokeStyle = 'rgba(255, 59, 48, 0.58)';
        ctx.lineWidth = 1;
        ctx.setLineDash(DASH_STORM_OUTER);
        ctx.beginPath();
        ctx.ellipse(0, 0, outerRx, outerRy, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 59, 48, 0.88)';
        ctx.setLineDash(DASH_STORM_INNER);
        ctx.beginPath();
        ctx.ellipse(0, 0, innerRx, innerRy, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash(DASH_NONE);

        // 3. CAD-style 45-degree leader warning callout (no rounded box!)
        const anchorX = outerRx * 0.42;
        const anchorY = -outerRy * 0.78;
        const flipLeft = cr.x + anchorX + 145 > g.x + g.w;
        const elbowX = anchorX + (flipLeft ? -14 : 14);
        const elbowY = anchorY - 14;
        const lineEndX = elbowX + (flipLeft ? -120 : 120);

        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(elbowX, elbowY);
        ctx.lineTo(lineEndX, elbowY);
        ctx.stroke();

        ctx.fillStyle = '#FF3B30';
        ctx.fillRect(anchorX - 1.5, anchorY - 1.5, 3, 3);
        ctx.font = '700 12px "JetBrains Mono", "Noto Sans SC", monospace';
        ctx.textAlign = flipLeft ? 'right' : 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          physicsOverlay ? '[!] 雷暴带 · 光学衰减区' : '[!] 雷暴衰减',
          elbowX + (flipLeft ? -4 : 4),
          elbowY - 3
        );

        ctx.restore();
      }
    }

    function drawOpticalLinks(g: StageGeom): void {
      // 1. Existing Links
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        const a = getNode(l.a);
        const b = getNode(l.b);
        if (!a || !b) continue;
        const isHovered = l.id === hoveredLinkId;
        const isSelected = l.id === selectedLinkId;
        const aoActive = l.id === aoLinkId && aoTimer > 0;
        const isLaser = l.mode === 'laser';
        const blocked = l.blockedByRange || (l.blockedByCloud && isLaser);

        if (isLaser) {
          if (blocked) {
            ctx.strokeStyle = '#FF3B30';
            ctx.lineWidth = isHovered ? 2 : 1.2;
            ctx.setLineDash(DASH_BLOCKED);
            ctx.lineDashOffset = -elapsed * 24;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
            ctx.setLineDash(DASH_NONE);
            ctx.lineDashOffset = 0;
          } else {
            // 3-layer additive 'lighter' optical beam (zero shadowBlur, zero per-frame gradients)
            ctx.globalCompositeOperation = 'lighter';

            // Layer 1: Low-opacity wide beam halo
            ctx.strokeStyle = isHovered
              ? 'rgba(255, 59, 48, 0.25)'
              : aoActive || isSelected
              ? 'rgba(255, 230, 0, 0.16)'
              : l.activeFlow
              ? 'rgba(56, 189, 248, 0.18)'
              : 'rgba(56, 189, 248, 0.09)';
            ctx.lineWidth = l.activeFlow ? (aoActive ? 7 : 5.5) : isSelected ? 4.2 : 3.2;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();

            // Layer 2: 1.2px pure white core line
            ctx.strokeStyle = isHovered
              ? '#FF3B30'
              : l.activeFlow
              ? 'rgba(255, 255, 255, 0.94)'
              : 'rgba(255, 255, 255, 0.46)';
            ctx.lineWidth = isHovered ? 2 : 1.2;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();

            // Layer 3: Dynamic lineDashOffset data pulse stream
            if (l.throughputGbps > 0.5) {
              const pulseSpeed = l.activeFlow ? 115 : 34;
              ctx.strokeStyle = aoActive ? '#FFE600' : '#38BDF8';
              ctx.lineWidth = l.activeFlow ? 2.4 : 1.6;
              ctx.lineCap = 'round';
              ctx.setLineDash(DASH_LASER_PULSE);
              ctx.lineDashOffset = -elapsed * pulseSpeed;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
              ctx.setLineDash(DASH_NONE);
              ctx.lineDashOffset = 0;
              ctx.lineCap = 'butt';
            }

            ctx.globalCompositeOperation = 'source-over';
          }
        } else {
          // All-Weather Microwave RF Backup (#FFE600 industrial yellow)
          ctx.strokeStyle = isHovered ? '#FF3B30' : 'rgba(255, 230, 0, 0.78)';
          ctx.lineWidth = isHovered ? 2 : 1.3;
          ctx.setLineDash(DASH_RF);
          ctx.lineDashOffset = -elapsed * 40;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();

          if (!l.blockedByRange) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = 'rgba(255, 230, 0, 0.32)';
            ctx.lineWidth = 3.5;
            ctx.setLineDash(DASH_RF_PULSE);
            ctx.lineDashOffset = -elapsed * 72;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
          ctx.setLineDash(DASH_NONE);
          ctx.lineDashOffset = 0;
        }

        // FUI Midpoint Engineering Leader (zero rounded box!)
        if (physicsOverlay || isHovered || isSelected || blocked) {
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const txt = isHovered || isSelected
            ? `[${l.mode === 'rf' ? 'RF' : '光'}] ${l.throughputGbps.toFixed(1)} / ${l.capacityGbps.toFixed(1)} Gbps · 点击选中`
            : blocked
            ? '[!] 无可用窗口/云遮'
            : `${l.throughputGbps.toFixed(1)} / ${l.capacityGbps.toFixed(1)} Gbps`;
          const col = blocked ? '#FF3B30' : aoActive || isSelected ? '#FFE600' : '#FFFFFF';
          const ex = mx + 11;
          const ey = my - 11;

          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(ex, ey);
          ctx.lineTo(ex + 82, ey);
          ctx.stroke();

          ctx.fillStyle = col;
          ctx.font = '700 11.5px "JetBrains Mono", "Noto Sans SC", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(txt, ex + 3, ey - 2);
        }
      }

      // 2. Live Interactive Drag / Selected Node Preview Beam
      const originId = draggingFromId ?? selectedNodeId;
      if (originId) {
        const origin = getNode(originId);
        if (origin) {
          const snapTarget =
            hoveredNodeId && hoveredNodeId !== originId ? getNode(hoveredNodeId) : null;
          const tx = snapTarget ? snapTarget.x : pointerX;
          const ty = snapTarget ? snapTarget.y : pointerY;
          const occluded = isGroundLink(origin, snapTarget ?? undefined) && evaluateSegmentOcclusion(g, origin.x, origin.y, tx, ty);
          const tooFar = dist(origin.x, origin.y, tx, ty) > g.maxLinkDist;
          const invalid = tooFar || (snapTarget ? !canConnect(origin, snapTarget).ok : false);
          const previewCol = invalid ? '#FF3B30' : occluded ? '#FF3B30' : '#38BDF8';

          ctx.strokeStyle = previewCol;
          ctx.lineWidth = 1.5;
          ctx.setLineDash(DASH_PREVIEW);
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash(DASH_NONE);

          if (snapTarget) {
            ctx.save();
            ctx.translate(snapTarget.x, snapTarget.y);
            drawCornerBrackets(ctx, 24, 24, 7, invalid ? '#FF3B30' : '#FFE600', 1.4);
            ctx.restore();
          }

          if (dragMoved || snapTarget) {
            const mx = (origin.x + tx) * 0.5;
            const my = (origin.y + ty) * 0.5;
            const hint = invalid
              ? '[×] 无法连接'
              : occluded
              ? '[!] 地面光链路云衰减 · 可建链后选中切 RF'
              : '建立光学链路 · 容量受共享瓶颈限制';

            ctx.strokeStyle = previewCol;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(mx, my);
            ctx.lineTo(mx + 12, my - 14);
            ctx.lineTo(mx + 170, my - 14);
            ctx.stroke();

            ctx.fillStyle = previewCol;
            ctx.font = '700 11.5px "JetBrains Mono", "Noto Sans SC", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(hint, mx + 15, my - 17);
          }
        }
      }
    }

    function drawNodes(g: StageGeom): void {
      const { width } = hi.getSize();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const isSelected = n.id === selectedNodeId || n.id === draggingFromId;
        const isHovered = n.id === hoveredNodeId;
        const usedPorts = countNodePorts(n.id);

        ctx.save();
        ctx.translate(n.x, n.y);

        if (n.kind === 'tiangong') {
          if (physicsOverlay) {
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
            ctx.lineWidth = 1;
            ctx.setLineDash(DASH_RANGE);
            ctx.beginPath();
            ctx.arc(0, 0, g.maxLinkDist, 0.15 * Math.PI, 0.85 * Math.PI);
            ctx.stroke();
            ctx.setLineDash(DASH_NONE);
          }

          // Radar tick ring & Corner Brackets around Tiangong sprite
          const bracketCol = isSelected || isHovered ? '#FFE600' : aoTimer > 0 ? '#38BDF8' : 'rgba(255, 255, 255, 0.42)';
          drawRadarTickRing(
            ctx,
            45,
            aoTimer > 0 ? 'rgba(255, 230, 0, 0.28)' : 'rgba(255, 255, 255, 0.12)',
            aoTimer > 0 ? 'rgba(255, 230, 0, 0.55)' : 'rgba(255, 255, 255, 0.25)',
            24
          );
          drawCornerBrackets(ctx, 50, 36, 9, bracketCol, isSelected || isHovered ? 1.5 : 1);

          if (aoTimer > 0) {
            ctx.save();
            ctx.rotate(elapsed * 0.7);
            ctx.strokeStyle = '#FFE600';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            for (let s = 0; s < 6; s++) {
              const a = (s * Math.PI) / 3;
              const rx = Math.cos(a) * 40;
              const ry = Math.sin(a) * 40;
              if (s === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }
            ctx.closePath();
            ctx.stroke();
            ctx.restore();
          }

          // High-res Tiangong sprite with crisp vector fallback
          const drewSprite = drawModelSprite(ctx, 'tiangong-hub', -44, -33, 88, 66);
          if (!drewSprite) {
            ctx.fillStyle = '#181C24';
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
            ctx.lineWidth = 1;
            ctx.fillRect(-40, -14, 14, 28);
            ctx.strokeRect(-40, -14, 14, 28);
            ctx.fillRect(26, -14, 14, 28);
            ctx.strokeRect(26, -14, 14, 28);
            ctx.fillStyle = '#E2E8F0';
            ctx.fillRect(-22, -4, 44, 8);
            ctx.fillRect(-5, -13, 10, 26);
          }

          // Center optical gimbal crosshair
          ctx.strokeStyle = aoTimer > 0 ? '#FFE600' : '#38BDF8';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(0, 0, 2, 0, Math.PI * 2);
          ctx.fill();

          // FUI 45-degree engineering leader callout (no dark rounded box!)
          const lx1 = 44;
          const ly1 = -24;
          const lx2 = 64;
          const ly2 = -44;
          ctx.strokeStyle = bracketCol;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(lx1, ly1);
          ctx.lineTo(lx2, ly2);
          ctx.lineTo(lx2 + 166, ly2);
          ctx.stroke();
          ctx.fillStyle = bracketCol;
          ctx.fillRect(lx1 - 1.5, ly1 - 1.5, 3, 3);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 13px "JetBrains Mono", "Noto Sans SC", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`天宫主站 // 端口 ${usedPorts}/${n.maxPorts} · 汇聚 ${n.maxThroughputGbps}G`, lx2 + 4, ly2 - 3);

          ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
          ctx.font = '600 11px "JetBrains Mono", "Noto Sans SC", monospace';
          ctx.textBaseline = 'top';
          ctx.fillText('402 KM · 轨道光联枢纽', lx2 + 4, ly2 + 3);
        } else if (n.kind === 'relay') {
          // Orbital motion vector tick (1px hairline, zero gradient allocation)
          const dir = (n.orbitSpeed ?? 0) >= 0 ? -1 : 1;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(dir * 18, 0);
          ctx.lineTo(dir * 38, 0);
          ctx.stroke();

          // Faint radar tick ring & Corner Brackets around relay satellite
          const active = usedPorts > 0;
          const satBracketCol =
            isSelected || isHovered
              ? '#FFE600'
              : active
              ? '#38BDF8'
              : 'rgba(255, 255, 255, 0.34)';
          drawRadarTickRing(
            ctx,
            24,
            active ? 'rgba(56, 189, 248, 0.16)' : 'rgba(255, 255, 255, 0.08)',
            active ? 'rgba(56, 189, 248, 0.34)' : 'rgba(255, 255, 255, 0.16)',
            12
          );
          drawCornerBrackets(ctx, 29, 14, 5, satBracketCol, isSelected || isHovered ? 1.4 : 1);

          // Monochrome Industrial Solar Wings
          for (let wIdx = 0; wIdx < 2; wIdx++) {
            const sx = wIdx === 0 ? -25 : 9;
            ctx.fillStyle = '#12161E';
            ctx.fillRect(sx, -5, 16, 10);
            ctx.strokeStyle = active ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255, 255, 255, 0.38)';
            ctx.lineWidth = 1;
            ctx.strokeRect(sx, -5, 16, 10);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.beginPath();
            ctx.moveTo(sx + 5.3, -5);
            ctx.lineTo(sx + 5.3, 5);
            ctx.moveTo(sx + 10.6, -5);
            ctx.lineTo(sx + 10.6, 5);
            ctx.stroke();
          }

          // Chamfered Titanium Micro-Sat Bus
          ctx.fillStyle = '#1C212B';
          ctx.strokeStyle = active ? '#38BDF8' : 'rgba(255, 255, 255, 0.68)';
          ctx.lineWidth = 1.2;
          ctx.fillRect(-7.5, -7.5, 15, 15);
          ctx.strokeRect(-7.5, -7.5, 15, 15);

          // Optical Aperture Node
          ctx.fillStyle = active ? '#38BDF8' : '#E2E8F0';
          ctx.beginPath();
          ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
          ctx.fill();

          // Port Pips underneath
          for (let p = 0; p < n.maxPorts; p++) {
            const px = -8 + p * 8;
            ctx.fillStyle = p < usedPorts ? '#38BDF8' : 'rgba(255, 255, 255, 0.18)';
            ctx.fillRect(px - 2, 10, 4, 4);
          }

          // FUI 45-degree engineering leader callout (auto-flips near right viewport edge)
          const flipLeft = n.x + 150 > width - FUI_SAFE_MARGIN;
          const ax = flipLeft ? -20 : 20;
          const ay = -11;
          const ex = flipLeft ? -34 : 34;
          const ey = -25;
          const endX = flipLeft ? ex - 108 : ex + 108;

          ctx.strokeStyle = satBracketCol;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ex, ey);
          ctx.lineTo(endX, ey);
          ctx.stroke();
          ctx.fillStyle = satBracketCol;
          ctx.fillRect(ax - 1.5, ay - 1.5, 3, 3);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 12px "JetBrains Mono", "Noto Sans SC", monospace';
          ctx.textAlign = flipLeft ? 'right' : 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`${n.label} [${usedPorts}/${n.maxPorts}] · ${n.maxThroughputGbps}G`, ex + (flipLeft ? -3 : 3), ey - 2);

          ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
          ctx.font = '500 10.5px "JetBrains Mono", "Noto Sans SC", monospace';
          ctx.textBaseline = 'top';
          ctx.fillText(n.orbitTier === 0 ? '550 KM · 近地轨道 A' : '780 KM · 近地轨道 B', ex + (flipLeft ? -3 : 3), ey + 2);
        } else {
          // ---- Ground / Aviation / Maritime Minimal Geometric Beacon ----
          const d = n.demand;
          const urgent = Boolean(d && d.patience < 9);
          const beaconCol =
            isSelected || isHovered
              ? '#FFE600'
              : n.completedFlash > 0
              ? '#22C55E'
              : urgent
              ? '#FF3B30'
              : d
              ? '#38BDF8'
              : 'rgba(255, 255, 255, 0.65)';

          // Active demand expanding diamond/circle ping
          if (d) {
            const ringR = 14 + ((elapsed * 20 + n.pulsePhase * 4) % 16);
            const alpha = clamp(1 - (ringR - 14) / 16, 0, 1);
            ctx.strokeStyle = urgent
              ? `rgba(255, 59, 48, ${(alpha * 0.85).toFixed(2)})`
              : `rgba(56, 189, 248, ${(alpha * 0.68).toFixed(2)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, -ringR);
            ctx.lineTo(ringR, 0);
            ctx.lineTo(0, ringR);
            ctx.lineTo(-ringR, 0);
            ctx.closePath();
            ctx.stroke();
          }

          if (isSelected || isHovered) {
            drawCornerBrackets(ctx, 17, 17, 5, '#FFE600', 1.3);
          }

          // Minimal Geometric Triangle (fixed ground) or Diamond (airliner / ship)
          ctx.fillStyle = 'rgba(9, 11, 14, 0.88)';
          ctx.strokeStyle = beaconCol;
          ctx.lineWidth = d || isSelected || isHovered ? 1.5 : 1.1;
          ctx.beginPath();
          if (n.icon === 'plane' || n.icon === 'ship') {
            ctx.moveTo(0, -11);
            ctx.lineTo(11, 0);
            ctx.lineTo(0, 11);
            ctx.lineTo(-11, 0);
          } else {
            ctx.moveTo(0, -11);
            ctx.lineTo(10.5, 8.5);
            ctx.lineTo(-10.5, 8.5);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Center beacon pin
          ctx.fillStyle = beaconCol;
          ctx.beginPath();
          ctx.arc(0, n.icon === 'plane' || n.icon === 'ship' ? 0 : 1.5, 2.3, 0, Math.PI * 2);
          ctx.fill();

          // FUI Engineering Readout below beacon (no rounded box! clamped inside 24px margin)
          const stemX = 0;
          const labelW = 148;
          const minOff = FUI_SAFE_MARGIN + labelW * 0.5 - n.x;
          const maxOff = width - FUI_SAFE_MARGIN - labelW * 0.5 - n.x;
          const offsetX = clamp(0, minOff, maxOff);
          const ruleY = 21;

          ctx.strokeStyle = d ? beaconCol : 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(stemX, 11);
          ctx.lineTo(offsetX, ruleY);
          ctx.moveTo(offsetX - labelW * 0.5, ruleY);
          ctx.lineTo(offsetX + labelW * 0.5, ruleY);
          ctx.stroke();

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 12.5px "Chakra Petch", "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(n.label, offsetX, ruleY + 5);

          if (d) {
            ctx.fillStyle = d.deadlineMissed ? '#FF3B30' : d.serviceClass === 'critical' ? '#FFE600' : d.serviceClass === 'urgent' ? '#FF9F43' : '#38BDF8';
            ctx.font = '600 11px "JetBrains Mono", "Noto Sans SC", monospace';
            ctx.fillText(`${d.title} ${d.doneGb.toFixed(1)}/${d.totalGb}G`, offsetX, ruleY + 23);

            const serviceLabel = d.serviceClass === 'critical' ? '关键' : d.serviceClass === 'urgent' ? '应急' : '批量';
            ctx.fillStyle = d.deadlineMissed ? '#FF3B30' : 'rgba(255,255,255,0.72)';
            ctx.font = '600 9px "JetBrains Mono", "Noto Sans SC", monospace';
            ctx.fillText(
              `${serviceLabel} P${d.priority} · ${d.allocatedGbps.toFixed(1)}/${d.desiredRateGbps}G · ${d.deadlineMissed ? '逾期·缓存保留' : `${Math.ceil(d.patience)}s 截止`}`,
              offsetX,
              ruleY + 36
            );

            const bx = offsetX - labelW * 0.5 + 8;
            const bw = labelW - 16;
            const by = ruleY + 47;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.fillRect(bx, by, bw, 2.5);
            ctx.fillStyle = '#38BDF8';
            ctx.fillRect(bx, by, bw * clamp(d.doneGb / d.totalGb, 0, 1), 2.5);

            const pratio = clamp(d.patience / d.maxPatience, 0, 1);
            ctx.fillStyle = pratio > 0.4 ? 'rgba(255,255,255,0.65)' : pratio > 0.22 ? '#FFE600' : '#FF3B30';
            ctx.fillRect(bx, by + 4.5, bw * pratio, 1.5);
          }
        }

        ctx.restore();
      }
    }

    function drawFloatingTags(): void {
      particles.draw(ctx);
      if (tags.length === 0) return;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.font = '700 12.5px "JetBrains Mono", "Noto Sans SC", monospace';
      for (let i = 0; i < tags.length; i++) {
        const tg = tags[i];
        const a = clamp(tg.life / (tg.maxLife * 0.45), 0, 1);
        ctx.globalAlpha = a;
        const tw = ctx.measureText(tg.text).width + 14;
        ctx.strokeStyle = tg.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tg.x - tw * 0.5, tg.y + 4);
        ctx.lineTo(tg.x + tw * 0.5, tg.y + 4);
        ctx.stroke();
        ctx.fillStyle = tg.color;
        ctx.fillText(tg.text, tg.x, tg.y);
      }
      ctx.restore();
    }

    function renderFrame(): void {
      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      drawStudioBackdropAndEarth(width, height, g);
      drawStormClouds(g);
      drawOpticalLinks(g);
      drawNodes(g);
      drawFloatingTags();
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
        canvas.removeEventListener('contextmenu', onContextMenu);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('keydown', onKeyDown);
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
