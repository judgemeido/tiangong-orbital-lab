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
 * 08 — 星地高速激光通信 (ORBITAL LASER RELAY)
 * Everyday-life satellite internet, aviation Wi-Fi & live space broadcast optical network simulation.
 * Visual & craft discipline aligned with taste-skill:
 * - Deep neutral obsidian aerospace backdrop (#070b11 -> #0d131d) with subtle studio pool & + grid marks
 * - Zero violet/lavender anywhere; laser teal (#14b8a6 / #2dd4bf) optical signal + amber (#f59e0b) RF microwave
 * - Diagram-grade comet data packets racing along razor-sharp 1px hairline beams
 * - Crisp live typography (>=13px), equal left/right margins, zero HUD overlap
 */

type NodeKind = 'tiangong' | 'relay' | 'ground';
type GroundIconKind = 'dish' | 'ship' | 'plane' | 'polar';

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
  // Active transmission demand on ground terminals
  demand: {
    title: string;
    totalGb: number;
    doneGb: number;
    patience: number;
    maxPatience: number;
    hadLink: boolean;
    dropGrace: number; // seconds since last good link for seamless handover credit
  } | null;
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
    timeLimit: 110,
    relayCount: 3,
    maxConcurrentDemands: 1,
    demandPatience: 42,
    cloudCount: 2,
    cloudSpeed: 0.022,
    solarTurbulence: false,
    tiangongPorts: 2,
    relayPorts: 3,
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
    timeLimit: 125,
    relayCount: 4,
    maxConcurrentDemands: 2,
    demandPatience: 36,
    cloudCount: 3,
    cloudSpeed: 0.032,
    solarTurbulence: false,
    tiangongPorts: 3,
    relayPorts: 3,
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
    timeLimit: 135,
    relayCount: 5,
    maxConcurrentDemands: 3,
    demandPatience: 33,
    cloudCount: 4,
    cloudSpeed: 0.04,
    solarTurbulence: true,
    tiangongPorts: 3,
    relayPorts: 3,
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

const META: GameMeta = {
  id: 'zero-g-lab',
  number: '08',
  shortTitle: '星地光联',
  title: '星地高速激光通信',
  enTitle: 'ORBITAL LASER RELAY',
  moduleName: '梦天激光通信载荷',
  genre: '星地光路实时调度',
  tagline: '拖拽多跳激光绕云切星，保障 10 Gbps 天地高速不断网',
  accent: '#14b8a6',
  hubAnchor: { x: 0.72, y: 0.52 },
  briefingSteps: [
    {
      title: '拖拽拉出多跳激光链路',
      desc: '鼠标从「天宫主站」拖向轨道「中继卫星」，再连向有传输任务的地面站/航班/测控船（也可依次点击两节点连线），点亮 10 Gbps 高速激光束。',
    },
    {
      title: '绕云跳星 · 无缝热切换',
      desc: '雷暴云会阻断激光！在云团切入光束或卫星飞远前，把光路改接到相邻晴空中继星，不断流触发「热切换连击」加分；点击已有光束中段或右键可秒断腾出端口。',
    },
    {
      title: '微波穿云 & 自适应光学',
      desc: '整片厚云堵死激光时按 Space 启用「微波穿云通道」全天候保底；按 Q 启动「自适应光学稳像」消除大气湍流，瞬间 2× 超频至 20 Gbps！',
    },
  ],
  controlsHint:
    '拖拽或点击节点建立多跳激光链 · 点光束/右键断开 ｜ Space 微波穿云 · Q 自适应光学 2× · A 清理受阻链路 · X 重置全网',
  levels: [
    {
      index: 0,
      name: '首次星地激光直连',
      subtitle: '多跳绕云与高速光路建立',
      objective: '拖拽建立 天宫 → 中继星 → 地面站 激光链路，绕开雷暴云累计传完 14 GB 高清回传数据',
    },
    {
      index: 1,
      name: '越洋多跳与热切换',
      subtitle: '并发双路业务与无缝切星',
      objective: '同时保障民航 Wi-Fi、远望号船与科考站等双路业务，动态绕云切星累计传完 26 GB',
    },
    {
      index: 2,
      name: '全天候天地融合网',
      subtitle: '雷暴带穿云微波与自适应光学稳像',
      objective: '抵御太阳耀斑大气湍流与大范围雷暴带，组合多跳激光、微波穿云与 AO 超频传完 40 GB',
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
    let handovers = 0;
    let combo = 0;
    let bestCombo = 0;
    let peakGbps = 0;
    let currentTotalGbps = 0;
    let score = 0;

    let rfMode = false; // Space: All-weather RF Microwave Backup (pierces clouds at 3.4 Gbps)
    let aoTimer = 0; // Q: Adaptive Optics wavefront lock (2x laser speed + turbulence immune)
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
    let btnAo: HTMLButtonElement | null = null;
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

    function getGeom(w: number, h: number): StageGeom {
      const compact = h <= 760 || w <= 1440;
      const topSafe = compact ? 132 : 162;
      const botSafe = compact ? 86 : 102;
      const sidePad = clamp(w * 0.032, 22, 52);
      const pw = Math.max(580, w - sidePad * 2);
      const ph = Math.max(320, h - topSafe - botSafe);

      // Large graceful Earth curvature centered far below canvas bottom (leaves clean room for ground cards above HUD deck)
      const earthR = Math.max(w * 1.45, ph * 3.1);
      const horizonY = topSafe + ph * 0.72;
      const earthCy = horizonY + earthR;

      const skySpan = horizonY - (topSafe + 28);
      const karmanR = earthR + skySpan * 0.4;
      const leoInnerR = earthR + skySpan * 0.6;
      const leoOuterR = earthR + skySpan * 0.8;
      const tiangongR = earthR + skySpan * 0.94;

      return {
        x: sidePad,
        y: topSafe,
        w: pw,
        h: ph,
        cx: w * 0.5,
        earthCy,
        earthR,
        karmanR,
        leoInnerR,
        leoOuterR,
        tiangongR,
        maxLinkDist: Math.max(pw * 0.56, skySpan * 1.85),
      };
    }

    function arcPoint(g: StageGeom, r: number, normAngle: number): { x: number; y: number } {
      // Keep outer cards cleanly inside equal left/right stage margins
      const safeHalfW = Math.max(180, g.w * 0.5 - 88);
      const halfSpanRad = Math.asin(clamp(safeHalfW / r, 0.08, 0.36));
      const theta = -Math.PI * 0.5 + normAngle * 2 * halfSpanRad;
      return {
        x: g.cx + Math.cos(theta) * r,
        y: g.earthCy + Math.sin(theta) * r,
      };
    }

    function updateNodePositions(g: StageGeom): void {
      for (const n of nodes) {
        if (n.kind === 'tiangong') {
          const p = arcPoint(g, g.tiangongR, 0);
          n.x = p.x;
          n.y = p.y;
        } else if (n.kind === 'relay') {
          const r = n.orbitTier === 0 ? g.leoInnerR : g.leoOuterR;
          const p = arcPoint(g, r, n.orbitAngle ?? 0);
          n.x = p.x;
          n.y = p.y;
        } else {
          // Keep high-altitude airliner cleanly separated above sea/ground level so cards never collide
          const altOffset = n.icon === 'plane' ? (g.karmanR - g.earthR) * 0.36 : -4;
          const p = arcPoint(g, g.earthR + altOffset, n.groundPos ?? 0);
          n.x = p.x;
          n.y = p.y;
        }
      }
    }

    function getCloudCanvasRect(g: StageGeom, c: StormCloud) {
      const x = g.x + c.xNorm * g.w;
      const horizonAtX = g.earthCy - Math.sqrt(Math.max(100, g.earthR * g.earthR - (x - g.cx) ** 2));
      const karmanAtX = g.earthCy - Math.sqrt(Math.max(100, g.karmanR * g.karmanR - (x - g.cx) ** 2));
      const y = lerp(horizonAtX - 14, karmanAtX + 12, c.yAlt);
      return { x, y, rx: c.rx * (g.w / 1100), ry: c.ry * (g.h / 520) };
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
      for (const c of clouds) {
        const cr = getCloudCanvasRect(g, c);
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
          addTag((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, check.reason, '#fbbf24');
        }
        return false;
      }

      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      const cloudBlocked = evaluateSegmentOcclusion(g, a.x, a.y, b.x, b.y);

      // Seamless Handover check: if connecting a clear route to a ground station that already had a degraded/recent link!
      const groundNode = a.kind === 'ground' ? a : b.kind === 'ground' ? b : null;
      const isHandover = Boolean(
        groundNode?.demand &&
          groundNode.demand.hadLink &&
          groundNode.demand.dropGrace < 1.8 &&
          !cloudBlocked
      );

      links.push({
        id: nextLinkId++,
        a: a.id,
        b: b.id,
        mode: rfMode ? 'rf' : 'laser',
        quality: cloudBlocked && !rfMode ? 0.15 : 1,
        blockedByCloud: cloudBlocked,
        blockedByRange: false,
        activeFlow: false,
        throughputGbps: 0,
        packetPhase: Math.random(),
        createdAt: elapsed,
      });

      host.audio.playLock();
      particles.burst(b.x, b.y, 10, rfMode ? '#f59e0b' : '#2dd4bf', 70, 0.35);

      if (isHandover && groundNode) {
        handovers++;
        combo++;
        bestCombo = Math.max(bestCombo, combo);
        score += 120 + combo * 25;
        addTag(groundNode.x, groundNode.y - 34, `无缝热切换 HANDOVER ×${combo}`, '#2dd4bf');
        host.audio.playBeep(920, 0.08);
      } else if (cloudBlocked && !rfMode) {
        addTag((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 12, '光束穿过雷暴云！改绕中继星或按 Space 开微波', '#f59e0b');
        pushThrottledToast(
          'cloud-block',
          '激光波长极短，穿过雷暴云时会强烈散射衰减！请拖拽绕开云团连中继星，或按 Space 切换微波穿云通道。',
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
      host.audio.playSwitch();
      if (a && b) {
        particles.burst((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 6, '#94a3b8', 50, 0.3);
      }
    }

    function pruneBlockedLinks(): void {
      const before = links.length;
      links = links.filter((l) => !l.blockedByRange && !(l.blockedByCloud && l.mode === 'laser'));
      const removed = before - links.length;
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

    function toggleRfMode(): void {
      if (finished || paused) return;
      rfMode = !rfMode;
      // Switch all existing links cleanly to active mode so player sees immediate tactile response!
      for (const l of links) {
        l.mode = rfMode ? 'rf' : 'laser';
      }
      host.audio.playSwitch();
      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      const tg = getNode('tiangong');
      addTag(
        g.cx,
        (tg?.y ?? g.y + 48) + 64,
        rfMode ? '已切至微波穿云通道 · 全天候 3.4 Gbps' : '已切回高速激光通道 · 10 Gbps',
        rfMode ? '#fbbf24' : '#2dd4bf'
      );
      if (rfMode) {
        pushThrottledToast(
          'rf-mode',
          '微波通道已启用！微波波长远大于云滴尺寸，能穿透雷暴云保底不断网，云散后记得切回激光飙 10 Gbps！',
          'info',
          '全天候天地融合',
          14
        );
      }
      updateDeckButtons();
    }

    function triggerAdaptiveOptics(): void {
      if (finished || paused || aoCooldown > 0 || aoTimer > 0) return;
      aoTimer = 4.5;
      aoCooldown = 10.5;
      host.audio.playLock();
      const { width, height } = hi.getSize();
      const g = getGeom(width, height);
      const tg = getNode('tiangong');
      addTag(g.cx, (tg?.y ?? g.y + 52) + 64, '自适应光学 AO 锁定 · 激光 2× 20 Gbps', '#5eead4');
      if (tg) particles.burst(tg.x, tg.y, 18, '#2dd4bf', 110, 0.5);
      pushThrottledToast(
        'ao-boost',
        '自适应光学 (AO) 通过微变形镜每秒千次校正大气湍流波前畸变，将星地激光链路瞬时推至 20 Gbps！',
        'nominal',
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

      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      const remainingToWin = Math.max(3.5, cfg.targetGb - transferredGb);
      const baseSize = levelIndex === 0 ? 4.8 : levelIndex === 1 ? 6.2 : 7.4;
      const totalGb = Math.round(Math.min(remainingToWin + 1.5, baseSize + Math.random() * 2.2) * 10) / 10;
      const pool = picked.missions && picked.missions.length > 0 ? picked.missions : ['星地高速回传'];
      const title = pool[Math.floor(Math.random() * pool.length)];

      picked.demand = {
        title,
        totalGb,
        doneGb: 0,
        patience: cfg.demandPatience,
        maxPatience: cfg.demandPatience,
        hadLink: false,
        dropGrace: 99,
      };
      host.audio.playBeep(620, 0.07);
    }

    function finishLevel(won: boolean, reason?: string): void {
      if (finished) return;
      finished = true;
      const cfg = getCfg();
      let stars: 0 | 1 | 2 | 3 = 0;
      if (won) {
        score += Math.round(timeLeft * 8);
        if (droppedJobs === 0 && (handovers >= 1 || levelIndex === 0)) {
          stars = 3;
        } else if (droppedJobs <= 1) {
          stars = 2;
        } else {
          stars = 1;
        }
      }

      const scienceCards = [
        {
          title: '星地激光通信：为什么比传统无线电快百倍？',
          gameAction:
            '你从天宫主站拖拽出指向中继卫星与地面站的窄束激光链路，实现了 10 Gbps 级高清视频与实验数据实时回传。',
          realStationFact:
            '传统微波载波频率在 GHz 级，而激光频率高达百 THz 级，可携带的数据带宽高出百倍且波束极窄、抗截获能力强；我国实践二十号与星地激光试验已实现 10 Gbps 乃至更高阶的星地高速光联。',
          realData: '星地激光速率 10–100 Gbps ｜ 光束发散角仅微弧度级（百公里外光斑仅数米宽）',
          codexId: 'lasercom-bandwidth',
        },
        {
          title: '激光怕云、微波穿云：全天候“天地融合网络”',
          gameAction:
            '面对飘移的雷暴云团，你一边经由多颗中继星绕云跳转，一边在厚云覆盖时切换微波穿云通道保底不断网。',
          realStationFact:
            '激光波长仅约 1.5 微米，会被云层水滴强烈散射吸收；而厘米/毫米波段微波可轻松穿透雨云。因此真实的低轨卫星互联网（如手机直连卫星与民航机载 Wi-Fi）采用“激光主干高速 + 微波全天候兜底”协同方案！',
          realData: '1550 nm 通信激光遇厚云衰减 > 30 dB ｜ Ka/Ku 微波频段实现全天候穿透接入',
          codexId: 'lasercom-cloud-rf',
        },
        {
          title: '动态过境热切换与自适应光学（AO）波前校正',
          gameAction:
            '在 7.8 km/s 高速过境与大气湍流干扰下，你提前切星完成无缝热切换，并启动自适应光学稳像将链路速率倍增至 20 Gbps。',
          realStationFact:
            '低轨卫星每次过境仅几分钟，必须依靠精密星间/星地热切换（Handover）保持通话与直播不断线；同时地面光学望远镜内置“自适应光学变形镜”，每秒上千次微调镜面以抵消大气抖动，实现万米高空“针尖对麦芒”！',
          realData: '低轨卫星速度 ~7.68 km/s ｜ 自适应光学闭环校正频率 > 1000 Hz',
          codexId: 'lasercom-handover-ao',
        },
      ];

      const result: GameResult = {
        levelIndex,
        won,
        stars,
        score,
        summary: won
          ? `完成「${META.levels[levelIndex].name}」天地高速组网！累计稳定传输 ${transferredGb.toFixed(1)} GB，完成 ${completedJobs} 项通信任务，热切换 ${handovers} 次。`
          : reason ?? `传输窗口结束：累计传输 ${transferredGb.toFixed(1)} / ${cfg.targetGb} GB，尝试多利用中继星绕云与 AO 稳像提速！`,
        metrics: [
          {
            label: '累计有效传输',
            value: `${transferredGb.toFixed(1)} / ${cfg.targetGb} GB`,
            status: won ? 'nominal' : 'caution',
          },
          {
            label: '峰值链速 / 完成任务',
            value: `${peakGbps.toFixed(1)} Gbps · ${completedJobs} 项`,
            status: 'nominal',
          },
          {
            label: '无缝热切换 / 最高连击',
            value: `${handovers} 次 · ×${bestCombo}`,
            status: 'info',
          },
          {
            label: '超时断线任务',
            value: `${droppedJobs} 次`,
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

      btnRf = document.createElement('button');
      btnRf.type = 'button';
      btnRf.className = 'deck-ctrl-btn';
      btnRf.textContent = '微波穿云通道 Space';
      btnRf.title = '切换激光 (10 Gbps 怕云) / 微波穿云 (3.4 Gbps 无视云层) 模式 (Space)';
      btnRf.addEventListener('click', () => toggleRfMode());

      btnAo = document.createElement('button');
      btnAo.type = 'button';
      btnAo.className = 'deck-ctrl-btn is-gold';
      btnAo.textContent = '自适应光学 2× Q';
      btnAo.title = '启动 4.5s 自适应光学波前稳像：激光速率翻倍至 20 Gbps 且免疫大气湍流 (Q)';
      btnAo.addEventListener('click', () => triggerAdaptiveOptics());

      btnPrune = document.createElement('button');
      btnPrune.type = 'button';
      btnPrune.className = 'deck-ctrl-btn';
      btnPrune.textContent = '清理受阻链路 A';
      btnPrune.title = '一键断开所有被云层遮挡或超视距的失效链路，腾出端口 (A)';
      btnPrune.addEventListener('click', () => pruneBlockedLinks());

      btnResetNet = document.createElement('button');
      btnResetNet.type = 'button';
      btnResetNet.className = 'deck-ctrl-btn is-danger';
      btnResetNet.textContent = '重置光路 X';
      btnResetNet.title = '断开所有当前链路重新规划网络拓扑 (X)';
      btnResetNet.addEventListener('click', () => {
        if (links.length > 0) {
          links = [];
          host.audio.playSwitch();
        }
      });

      deck.append(btnRf, btnAo, btnPrune, btnResetNet);
      updateDeckButtons();
    }

    function updateDeckButtons(): void {
      if (btnRf) {
        btnRf.className = rfMode ? 'deck-ctrl-btn is-active' : 'deck-ctrl-btn';
        btnRf.textContent = rfMode ? '微波穿云中 · 切回激光 Space' : '微波穿云通道 Space';
      }
      if (btnAo) {
        if (aoTimer > 0) {
          btnAo.className = 'deck-ctrl-btn is-active';
          btnAo.textContent = `AO 稳像中 ${aoTimer.toFixed(1)}s`;
          btnAo.disabled = true;
        } else if (aoCooldown > 0) {
          btnAo.className = 'deck-ctrl-btn';
          btnAo.textContent = `AO 冷却 ${Math.ceil(aoCooldown)}s`;
          btnAo.disabled = true;
        } else {
          btnAo.className = 'deck-ctrl-btn is-gold';
          btnAo.textContent = '自适应光学 2× Q';
          btnAo.disabled = false;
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
      handovers = 0;
      combo = 0;
      bestCombo = 0;
      peakGbps = 0;
      currentTotalGbps = 0;
      score = 0;

      rfMode = false;
      aoTimer = 0;
      aoCooldown = 0;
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
          label: '实时总带宽',
          value: '0.0 Gbps',
          ratio: 0,
          status: 'info',
        },
        {
          id: 'm3',
          label: '通道模式 / AO',
          value: '激光 10G',
          ratio: 1,
          status: 'nominal',
        },
        {
          id: 'm4',
          label: '热切换 / 剩余时间',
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

      // Clicking a link midpoint removes it!
      const hitLink = findLinkAt(x, y);
      if (hitLink) {
        removeLinkById(hitLink.id);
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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        e.preventDefault();
        toggleRfMode();
      } else if (k === 'q') {
        e.preventDefault();
        triggerAdaptiveOptics();
      } else if (k === 'a') {
        e.preventDefault();
        pruneBlockedLinks();
      } else if (k === 'x') {
        e.preventDefault();
        if (links.length > 0) {
          links = [];
          host.audio.playSwitch();
        }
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

      // Solar Turbulence Event in Level 3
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
              '太阳耀斑引发高层大气湍流！激光链速下降 45%，按 Q 启动「自适应光学 AO」即可完全抵消并倍速传输！',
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

      // 3. Evaluate Physical Link Quality (Range, Clouds, RF vs Laser, AO Boost, Turbulence)
      for (const l of links) {
        const a = getNode(l.a);
        const b = getNode(l.b);
        if (!a || !b) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        l.blockedByRange = d > g.maxLinkDist * 1.06;
        l.blockedByCloud = evaluateSegmentOcclusion(g, a.x, a.y, b.x, b.y);
        l.activeFlow = false;

        if (l.blockedByRange) {
          l.quality = 0;
          l.throughputGbps = 0;
        } else if (l.mode === 'rf') {
          // Microwave pierces clouds at steady 3.4 Gbps
          l.quality = 0.72;
          l.throughputGbps = 3.4;
        } else {
          // High-speed Optical Laser (10 Gbps base, 20 Gbps under AO Boost)
          let q = l.blockedByCloud ? 0.08 : 1.0;
          if (turbulenceActive && aoTimer <= 0) {
            q *= 0.55;
          }
          l.quality = q;
          const baseRate = aoTimer > 0 ? 20.0 : 10.0;
          l.throughputGbps = l.blockedByCloud ? 0.6 : baseRate * q;
        }
      }

      // 4. Route Graph BFS from Tiangong to every Active Ground Demand
      const adj = new Map<string, OpticalLink[]>();
      for (const l of links) {
        if (l.throughputGbps <= 0.1) continue;
        if (!adj.has(l.a)) adj.set(l.a, []);
        if (!adj.has(l.b)) adj.set(l.b, []);
        adj.get(l.a)!.push(l);
        adj.get(l.b)!.push(l);
      }

      // Dijkstra-like widest-path routing from 'tiangong' to all reachable nodes!
      const bestRate = new Map<string, number>();
      const parentLink = new Map<string, OpticalLink>();
      const parentNode = new Map<string, string>();
      bestRate.set('tiangong', 999);
      const unvisited = new Set(nodes.map((n) => n.id));

      while (unvisited.size > 0) {
        let cur: string | null = null;
        let curBest = -1;
        for (const id of unvisited) {
          const r = bestRate.get(id) ?? 0;
          if (r > curBest) {
            curBest = r;
            cur = id;
          }
        }
        if (!cur || curBest <= 0) break;
        unvisited.delete(cur);

        for (const edge of adj.get(cur) ?? []) {
          const next = edge.a === cur ? edge.b : edge.a;
          if (!unvisited.has(next)) continue;
          // Slight multi-hop optical efficiency factor (95% per hop)
          const cand = Math.min(curBest, edge.throughputGbps) * 0.96;
          if (cand > (bestRate.get(next) ?? 0)) {
            bestRate.set(next, cand);
            parentLink.set(next, edge);
            parentNode.set(next, cur);
          }
        }
      }

      // 5. Stream Data to Ground Terminals along Active Paths
      currentTotalGbps = 0;
      for (const n of nodes) {
        if (n.kind !== 'ground') continue;
        if (!n.demand) {
          n.demandCooldown = Math.max(0, n.demandCooldown - dt);
          continue;
        }

        const rateGbps = bestRate.get(n.id) ?? 0;
        // Convert Gbps into fun playable GB/sec (10 Gbps real = 1.25 GB/s; scale 0.95x for crisp pacing)
        const gbPerSec = (rateGbps / 8) * 1.15;

        if (rateGbps >= 1.2) {
          currentTotalGbps += rateGbps;
          n.demand.hadLink = true;
          n.demand.dropGrace = 0;
          const deltaGb = Math.min(n.demand.totalGb - n.demand.doneGb, gbPerSec * dt);
          n.demand.doneGb += deltaGb;
          transferredGb += deltaGb;

          // Mark edges along winning path as actively flowing!
          let trace: string | undefined = n.id;
          let guard = 0;
          while (trace && trace !== 'tiangong' && guard < 10) {
            const pl = parentLink.get(trace);
            if (pl) pl.activeFlow = true;
            trace = parentNode.get(trace);
            guard++;
          }

          if (n.demand.doneGb >= n.demand.totalGb - 0.01) {
            // Mission Complete!
            completedJobs++;
            combo++;
            bestCombo = Math.max(bestCombo, combo);
            const bonus = Math.round(180 + (n.demand.patience / n.demand.maxPatience) * 100 + combo * 25);
            score += bonus;
            n.completedFlash = 1.3;
            addTag(n.x, n.y - 36, `${n.demand.title} 完成 +${bonus}`, '#2dd4bf');
            particles.burst(n.x, n.y, 18, '#2dd4bf', 105, 0.55);
            host.audio.playLock();
            n.demand = null;
            n.demandCooldown = 1.6;

            if (transferredGb >= cfg.targetGb - 0.01) {
              transferredGb = cfg.targetGb;
              finishLevel(true);
              return;
            }
          }
        } else {
          n.demand.dropGrace += dt;
          n.demand.patience -= dt;
          if (n.demand.patience <= 0) {
            droppedJobs++;
            combo = 0;
            addTag(n.x, n.y - 30, `${n.demand.title} 超时中断`, '#f87171');
            host.audio.playCritical();
            n.demand = null;
            n.demandCooldown = 2.0;
          }
        }
      }

      peakGbps = Math.max(peakGbps, currentTotalGbps);

      // Ensure new demands keep spawning smoothly
      spawnGroundDemand();

      // Advance optical comet packet animation on links
      for (const l of links) {
        const speed = l.activeFlow ? (l.mode === 'rf' ? 0.55 : aoTimer > 0 ? 1.85 : 1.15) : 0.25;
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
        value: aoTimer > 0 ? 'AO 20G 超频' : rfMode ? '微波穿云 3.4G' : turbulenceActive ? '湍流衰减' : '激光 10G',
        ratio: aoTimer > 0 ? aoTimer / 4.5 : rfMode ? 0.45 : turbulenceActive ? 0.5 : 1,
        status: aoTimer > 0 ? 'nominal' : turbulenceActive ? 'caution' : rfMode ? 'caution' : 'nominal',
      });
      host.hud.updateMetric('m4', {
        value: `${handovers} 次 · ${Math.ceil(timeLeft)}s`,
        ratio: timeLeft / cfg.timeLimit,
        status: timeLeft <= 18 ? 'critical' : timeLeft <= 35 ? 'caution' : 'nominal',
      });
      updateDeckButtons();
    }

    // =========================================================================
    // CANVAS RENDERING — TASTE-SKILL AEROSPACE MISSION-CONTROL AESTHETIC
    // =========================================================================

    function drawStudioBackdropAndEarth(w: number, h: number, g: StageGeom): void {
      // 1. Deep Obsidian Aerospace Ground + Subtle Studio Pool (taste-skill: 5-stop calm cool pool, zero violet)
      ctx.fillStyle = '#060a10';
      ctx.fillRect(0, 0, w, h);

      const pool = ctx.createRadialGradient(g.cx, g.y + g.h * 0.34, 24, g.cx, g.y + g.h * 0.44, g.w * 0.72);
      pool.addColorStop(0, 'rgba(20, 184, 166, 0.095)');
      pool.addColorStop(0.28, 'rgba(14, 42, 68, 0.24)');
      pool.addColorStop(0.58, 'rgba(10, 18, 30, 0.16)');
      pool.addColorStop(0.84, 'rgba(7, 12, 20, 0.06)');
      pool.addColorStop(1, 'rgba(6, 10, 16, 0)');
      ctx.fillStyle = pool;
      ctx.fillRect(0, 0, w, h);

      if (!isLowPerf()) {
        starfield.draw(ctx, w, h, elapsed, elapsed * 0.65, 0);
      }

      // 2. Subtle Precision Telemetry Crosshair Marks (`+` every 72px, 7.5% ink — taste-skill technical grid)
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.07)';
      ctx.lineWidth = 1;
      const step = 72;
      for (let gx = Math.floor(g.x / step) * step + step; gx < g.x + g.w; gx += step) {
        for (let gy = Math.floor(g.y / step) * step + step; gy < g.y + g.h * 0.74; gy += step) {
          ctx.beginPath();
          ctx.moveTo(gx - 3, gy);
          ctx.lineTo(gx + 3, gy);
          ctx.moveTo(gx, gy - 3);
          ctx.lineTo(gx, gy + 3);
          ctx.stroke();
        }
      }
      ctx.restore();

      // 3. Concentric Precision Orbital Track Hairlines + Left Edge Altitude Ruler (never collides with sats)
      ctx.save();
      const tracks: { r: number; dash: number[]; color: string; alt: string; name: string }[] = [
        { r: g.tiangongR, dash: [4, 6], color: 'rgba(45, 212, 191, 0.22)', alt: '402 KM', name: '天宫轨' },
        { r: g.leoOuterR, dash: [], color: 'rgba(226, 232, 240, 0.12)', alt: '780 KM', name: 'LEO-B' },
        { r: g.leoInnerR, dash: [], color: 'rgba(226, 232, 240, 0.12)', alt: '550 KM', name: 'LEO-A' },
        { r: g.karmanR, dash: [7, 6], color: 'rgba(148, 163, 184, 0.18)', alt: '100 KM', name: '大气顶界' },
      ];
      for (const tr of tracks) {
        ctx.strokeStyle = tr.color;
        ctx.lineWidth = 1;
        ctx.setLineDash(tr.dash);
        ctx.beginPath();
        ctx.arc(g.cx, g.earthCy, tr.r, -Math.PI * 0.68, -Math.PI * 0.32);
        ctx.stroke();
        ctx.setLineDash([]);

        // Crisp left-margin altitude tick & label parked cleanly at edge
        const lp = arcPoint(g, tr.r, -0.52);
        const lx = Math.max(16, g.x - 4);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.beginPath();
        ctx.moveTo(lx, lp.y);
        ctx.lineTo(lx + 10, lp.y);
        ctx.stroke();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.68)';
        ctx.font = '600 14px "Saira", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${tr.alt} ${tr.name}`, lx + 14, lp.y);
      }
      ctx.restore();

      // 4. Solar Turbulence Band (Level 3 Ionosphere Interference Visual)
      if (turbulenceActive) {
        ctx.save();
        const bandY = g.y + g.h * 0.36;
        const grad = ctx.createLinearGradient(0, bandY - 38, 0, bandY + 38);
        grad.addColorStop(0, 'rgba(245, 158, 11, 0)');
        grad.addColorStop(0.5, aoTimer > 0 ? 'rgba(45, 212, 191, 0.11)' : 'rgba(245, 158, 11, 0.19)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(g.x, bandY - 38, g.w, 76);

        ctx.strokeStyle = aoTimer > 0 ? 'rgba(45, 212, 191, 0.34)' : 'rgba(251, 191, 36, 0.45)';
        ctx.lineWidth = 1.1;
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          for (let sx = g.x; sx <= g.x + g.w; sx += 22) {
            const wy = bandY + k * 14 + Math.sin(sx * 0.025 + elapsed * 7 + k) * (aoTimer > 0 ? 1.4 : 5);
            if (sx === g.x) ctx.moveTo(sx, wy);
            else ctx.lineTo(sx, wy);
          }
          ctx.stroke();
        }
        ctx.fillStyle = aoTimer > 0 ? '#5eead4' : '#fde047';
        ctx.font = '700 15.5px "Saira", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(
          aoTimer > 0 ? 'AO 变形镜已实时消除大气湍流' : '太阳耀斑大气湍流 · 按 Q 启动 AO 稳像',
          g.x + g.w - 14,
          bandY - 26
        );
        ctx.restore();
      }

      // 5. Curved Sunlit Earth Limb (Multi-layer Rayleigh Atmosphere + Graticules + Night-Side City Lights)
      ctx.save();
      // Outer Rayleigh Atmospheric Scattering Band (5 eased stops, zero banding)
      const atmGrad = ctx.createRadialGradient(
        g.cx,
        g.earthCy,
        g.earthR - 4,
        g.cx,
        g.earthCy,
        g.earthR + 54
      );
      atmGrad.addColorStop(0, 'rgba(186, 230, 253, 0.42)');
      atmGrad.addColorStop(0.18, 'rgba(56, 189, 248, 0.28)');
      atmGrad.addColorStop(0.45, 'rgba(20, 184, 166, 0.13)');
      atmGrad.addColorStop(0.75, 'rgba(14, 116, 144, 0.04)');
      atmGrad.addColorStop(1, 'rgba(6, 10, 16, 0)');
      ctx.fillStyle = atmGrad;
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.earthR + 54, -Math.PI * 0.72, -Math.PI * 0.28);
      ctx.lineTo(g.cx, g.earthCy);
      ctx.closePath();
      ctx.fill();

      // Earth Oceanic Surface Disc
      const earthGrad = ctx.createRadialGradient(
        g.cx,
        g.earthCy - g.earthR * 0.88,
        g.earthR * 0.04,
        g.cx,
        g.earthCy,
        g.earthR
      );
      earthGrad.addColorStop(0, '#163556');
      earthGrad.addColorStop(0.32, '#0f243d');
      earthGrad.addColorStop(0.68, '#0a182b');
      earthGrad.addColorStop(1, '#060e1a');
      ctx.fillStyle = earthGrad;
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.earthR, 0, Math.PI * 2);
      ctx.fill();

      // Clipped Earth Surface Details: Continental Relief + Graticules + Warm Night-Side City Lights
      ctx.save();
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.earthR, 0, Math.PI * 2);
      ctx.clip();

      // Subtle continental landmass bands along visible arc
      ctx.fillStyle = 'rgba(30, 58, 95, 0.34)';
      const continents = [
        { ang: -0.34, dr: 18, rx: 145, ry: 34 },
        { ang: -0.04, dr: 26, rx: 110, ry: 28 },
        { ang: 0.32, dr: 22, rx: 155, ry: 36 },
      ];
      for (const ct of continents) {
        const p = arcPoint(g, g.earthR - ct.dr, ct.ang);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, ct.rx, ct.ry, ct.ang * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }

      // Precision Lat/Long Graticule Hairlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.arc(g.cx, g.earthCy, g.earthR - i * 42, -Math.PI * 0.72, -Math.PI * 0.28);
        ctx.stroke();
      }
      for (let m = -6; m <= 6; m++) {
        const ang = -Math.PI * 0.5 + m * 0.055;
        ctx.beginPath();
        ctx.moveTo(g.cx + Math.cos(ang) * (g.earthR - 165), g.earthCy + Math.sin(ang) * (g.earthR - 165));
        ctx.lineTo(g.cx + Math.cos(ang) * g.earthR, g.earthCy + Math.sin(ang) * g.earthR);
        ctx.stroke();
      }

      // Warm Golden City-Light Clusters along the Curved Night-Side Horizon (ties space to human life below!)
      for (let i = 0; i < 34; i++) {
        const norm = -0.44 + ((i * 37.3) % 88) / 100;
        const depth = 6 + ((i * 19.7) % 34);
        const p = arcPoint(g, g.earthR - depth, norm);
        const twinkle = 0.45 + 0.35 * Math.sin(elapsed * 1.8 + i * 2.3);
        ctx.fillStyle = `rgba(253, 224, 71, ${(twinkle * 0.55).toFixed(2)})`;
        ctx.fillRect(p.x, p.y, i % 3 === 0 ? 2.2 : 1.5, i % 3 === 0 ? 2.2 : 1.5);
      }

      // Subtle Longitude Degree Markings along the Horizon Curve
      const degs = [
        { pos: -0.38, txt: '85°E' },
        { pos: -0.19, txt: '100°E' },
        { pos: 0, txt: '116°E' },
        { pos: 0.19, txt: '132°E' },
        { pos: 0.38, txt: '148°E' },
      ];
      ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.font = '600 13.5px "Saira", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const dg of degs) {
        const p = arcPoint(g, g.earthR - 6, dg.pos);
        ctx.fillText(dg.txt, p.x, p.y);
      }
      ctx.restore();

      // Crisp Sunlit Specular Rim Hairline
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(g.cx, g.earthCy, g.earthR, -Math.PI * 0.72, -Math.PI * 0.28);
      ctx.stroke();
      ctx.restore();
    }

    function drawStormClouds(g: StageGeom): void {
      for (const c of clouds) {
        const cr = getCloudCanvasRect(g, c);
        ctx.save();
        ctx.translate(cr.x, cr.y);

        // Multi-Lobe Organic Mesoscale Convective Weather Front (sleek Doppler radar craft)
        const lobes = [
          { ox: -cr.rx * 0.32, oy: cr.ry * 0.12, rx: cr.rx * 0.58, ry: cr.ry * 0.76 },
          { ox: cr.rx * 0.34, oy: cr.ry * 0.14, rx: cr.rx * 0.54, ry: cr.ry * 0.72 },
          { ox: 0, oy: -cr.ry * 0.14, rx: cr.rx * 0.68, ry: cr.ry * 0.82 },
        ];
        for (const lb of lobes) {
          const rad = ctx.createRadialGradient(lb.ox, lb.oy, lb.ry * 0.1, lb.ox, lb.oy, lb.rx);
          rad.addColorStop(0, 'rgba(148, 163, 184, 0.32)');
          rad.addColorStop(0.6, 'rgba(71, 85, 105, 0.22)');
          rad.addColorStop(1, 'rgba(15, 23, 42, 0)');
          ctx.fillStyle = rad;
          ctx.beginPath();
          ctx.ellipse(lb.ox, lb.oy, lb.rx, lb.ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Precision Weather-Radar Boundary Contour & Inner High-Reflectivity Core
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.ellipse(0, 0, cr.rx * 0.92, cr.ry * 0.88, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // High-attenuation convective core
        const coreGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, cr.rx * 0.48);
        coreGrad.addColorStop(0, 'rgba(245, 158, 11, 0.26)');
        coreGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, cr.rx * 0.48, cr.ry * 0.44, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, cr.rx * 0.46, cr.ry * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Weather Front Tag docked cleanly at UPPER rim (never overlaps airliners or ground cards below!)
        const tagTxt = physicsOverlay ? '雷暴带 · 光学衰减' : '雷暴云';
        ctx.font = '700 14px "Saira", "Noto Sans SC", sans-serif';
        const tw = ctx.measureText(tagTxt).width + 16;
        const ty = -cr.ry * 0.92 - 14;
        roundedRect(ctx, -tw * 0.5, ty - 11.5, tw, 23, 2);
        ctx.fillStyle = 'rgba(13, 19, 29, 0.84)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagTxt, 0, ty);

        ctx.restore();
      }
    }

    function drawOpticalLinks(g: StageGeom): void {
      // 1. Existing Links
      for (const l of links) {
        const a = getNode(l.a);
        const b = getNode(l.b);
        if (!a || !b) continue;
        const isHovered = l.id === hoveredLinkId;
        const isLaser = l.mode === 'laser';
        const blocked = l.blockedByRange || (l.blockedByCloud && isLaser);

        ctx.save();
        if (isLaser) {
          // Razor-sharp optical conduit hairline + subtle outer energy sheath
          const beamColor = blocked
            ? '#f59e0b'
            : aoTimer > 0
            ? '#5eead4'
            : l.activeFlow
            ? '#2dd4bf'
            : 'rgba(45, 212, 191, 0.52)';

          if (l.activeFlow && !blocked) {
            ctx.strokeStyle = aoTimer > 0 ? 'rgba(94, 234, 212, 0.28)' : 'rgba(20, 184, 166, 0.22)';
            ctx.lineWidth = aoTimer > 0 ? 7 : 5;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }

          ctx.strokeStyle = isHovered ? '#f87171' : beamColor;
          ctx.lineWidth = isHovered ? 2.4 : l.activeFlow ? 1.8 : 1.3;
          ctx.setLineDash(blocked ? [5, 5] : []);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.setLineDash([]);

          // Diagram-grade Gradient Comet Packets racing along live optical links!
          if (!blocked && l.throughputGbps > 0.5) {
            const count = l.activeFlow ? (aoTimer > 0 ? 4 : 3) : 1;
            for (let k = 0; k < count; k++) {
              const t = (l.packetPhase + k / count) % 1;
              const tTail = Math.max(0, t - 0.14);
              const px = lerp(a.x, b.x, t);
              const py = lerp(a.y, b.y, t);
              const tx = lerp(a.x, b.x, tTail);
              const ty = lerp(a.y, b.y, tTail);

              const comet = ctx.createLinearGradient(tx, ty, px, py);
              comet.addColorStop(0, 'rgba(45, 212, 191, 0)');
              comet.addColorStop(0.7, aoTimer > 0 ? '#5eead4' : '#14b8a6');
              comet.addColorStop(1, '#f0fdfa');
              ctx.strokeStyle = comet;
              ctx.lineWidth = aoTimer > 0 ? 3.2 : 2.6;
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(px, py);
              ctx.stroke();

              // Crisp bright comet head
              ctx.fillStyle = '#ffffff';
              ctx.beginPath();
              ctx.arc(px, py, aoTimer > 0 ? 2.8 : 2.2, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else {
          // All-Weather Microwave RF Beam (Warm Amber dashed conduit + wide pulsing RF arcs)
          ctx.strokeStyle = isHovered ? '#f87171' : 'rgba(245, 158, 11, 0.72)';
          ctx.lineWidth = isHovered ? 2.4 : 1.7;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.setLineDash([]);

          if (!l.blockedByRange) {
            const ang = Math.atan2(b.y - a.y, b.x - a.x);
            for (let k = 0; k < 2; k++) {
              const t = (l.packetPhase + k * 0.5) % 1;
              const px = lerp(a.x, b.x, t);
              const py = lerp(a.y, b.y, t);
              ctx.strokeStyle = '#fbbf24';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.arc(px, py, 9, ang - 0.65, ang + 0.65);
              ctx.stroke();
            }
          }
        }

        // Midpoint Telemetry Pill (when physicsOverlay ON, or hovered, or blocked!)
        if (physicsOverlay || isHovered || blocked) {
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const txt = isHovered
            ? '点击断开'
            : blocked
            ? '云层阻断'
            : `${l.throughputGbps.toFixed(1)}G`;
          ctx.font = '700 14.5px "Saira", "Noto Sans SC", sans-serif';
          const tw = ctx.measureText(txt).width + 16;
          roundedRect(ctx, mx - tw * 0.5, my - 12.5, tw, 25, 2);
          ctx.fillStyle = isHovered ? '#7f1d1d' : blocked ? '#451a03' : '#0f1622';
          ctx.fill();
          ctx.strokeStyle = isHovered ? '#ef4444' : blocked ? '#f59e0b' : 'rgba(45, 212, 191, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = isHovered ? '#fecaca' : blocked ? '#fde68a' : '#ccfbf1';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, mx, my);
        }

        ctx.restore();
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
          const occluded = evaluateSegmentOcclusion(g, origin.x, origin.y, tx, ty);
          const tooFar = dist(origin.x, origin.y, tx, ty) > g.maxLinkDist;
          const invalid = tooFar || (snapTarget ? !canConnect(origin, snapTarget).ok : false);

          ctx.save();
          ctx.strokeStyle = invalid
            ? '#ef4444'
            : occluded && !rfMode
            ? '#f59e0b'
            : rfMode
            ? '#fbbf24'
            : '#2dd4bf';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 5]);
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);

          if (snapTarget) {
            ctx.strokeStyle = invalid ? '#ef4444' : '#f0fdfa';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(snapTarget.x, snapTarget.y, 26, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Live preview status hint near midpoint
          if (dragMoved || snapTarget) {
            const mx = (origin.x + tx) * 0.5;
            const my = (origin.y + ty) * 0.5 - 14;
            const hint = invalid
              ? '无法连接'
              : occluded && !rfMode
              ? '穿过雷暴云 (建议绕星或开微波)'
              : rfMode
              ? '微波穿云 3.4 Gbps'
              : aoTimer > 0
              ? '晴空 AO 激光 20 Gbps'
              : '晴空激光 10 Gbps';
            ctx.font = '700 15px "Saira", "Noto Sans SC", sans-serif';
            const tw = ctx.measureText(hint).width + 18;
            roundedRect(ctx, mx - tw * 0.5, my - 13.5, tw, 27, 2);
            ctx.fillStyle = '#0d131d';
            ctx.fill();
            ctx.strokeStyle = invalid ? '#ef4444' : occluded && !rfMode ? '#f59e0b' : '#2dd4bf';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = invalid ? '#fca5a5' : occluded && !rfMode ? '#fde68a' : '#ccfbf1';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(hint, mx, my);
          }
          ctx.restore();
        }
      }
    }

    function drawNodes(g: StageGeom): void {
      for (const n of nodes) {
        const isSelected = n.id === selectedNodeId || n.id === draggingFromId;
        const isHovered = n.id === hoveredNodeId;
        const usedPorts = countNodePorts(n.id);

        ctx.save();
        ctx.translate(n.x, n.y);

        if (n.kind === 'tiangong') {
          // ---- Sculpted Tiangong T-Configuration Primary Optical Hub ----
          if (physicsOverlay) {
            ctx.strokeStyle = 'rgba(45, 212, 191, 0.14)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 6]);
            ctx.beginPath();
            ctx.arc(0, 0, g.maxLinkDist, 0.15 * Math.PI, 0.85 * Math.PI);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Hexagonal AO Wavefront Phase-Lock Ring when Q boost is active
          if (aoTimer > 0) {
            ctx.save();
            ctx.rotate(elapsed * 0.7);
            ctx.strokeStyle = '#5eead4';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            for (let s = 0; s < 6; s++) {
              const a = (s * Math.PI) / 3;
              const rx = Math.cos(a) * 38;
              const ry = Math.sin(a) * 38;
              if (s === 0) ctx.moveTo(rx, ry);
              else ctx.lineTo(rx, ry);
            }
            ctx.closePath();
            ctx.stroke();
            ctx.restore();
          } else if (isSelected || isHovered) {
            ctx.strokeStyle = '#fffa00';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(0, 0, 34, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Gridded Dark-Sapphire Twin Solar Arrays
          const drawSolarWing = (wx: number, wy: number, ww: number, wh: number) => {
            ctx.fillStyle = '#0f294a';
            ctx.fillRect(wx, wy, ww, wh);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1;
            ctx.strokeRect(wx, wy, ww, wh);
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.25)';
            ctx.beginPath();
            ctx.moveTo(wx + ww * 0.5, wy);
            ctx.lineTo(wx + ww * 0.5, wy + wh);
            for (let row = 1; row <= 3; row++) {
              ctx.moveTo(wx, wy + (wh * row) / 4);
              ctx.lineTo(wx + ww, wy + (wh * row) / 4);
            }
            ctx.stroke();
          };
          drawSolarWing(-42, -16, 15, 32);
          drawSolarWing(27, -16, 15, 32);

          // Truss Connectors
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(-27, 0);
          ctx.lineTo(-22, 0);
          ctx.moveTo(22, 0);
          ctx.lineTo(27, 0);
          ctx.stroke();

          // Anodized White-Silver Tianhe Core + Wentian/Mengtian Modules
          ctx.fillStyle = '#e2e8f0';
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 1;
          ctx.fillRect(-23, -4.5, 46, 9);
          ctx.strokeRect(-23, -4.5, 46, 9);
          ctx.fillRect(-5.5, -14, 11, 28);
          ctx.strokeRect(-5.5, -14, 11, 28);

          // Gold MLI Thermal Foil Bands & Optical Laser Gimbal Dome
          ctx.fillStyle = '#d97706';
          ctx.fillRect(-15, -4.5, 4, 9);
          ctx.fillRect(11, -4.5, 4, 9);
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#2dd4bf';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = aoTimer > 0 ? '#ffffff' : '#2dd4bf';
          ctx.beginPath();
          ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
          ctx.fill();

          // Clean high-contrast nameplate pill above station
          const titleTxt = `天宫主站 · 端口 ${usedPorts}/${n.maxPorts}`;
          ctx.font = '800 16px "Saira", "Noto Sans SC", sans-serif';
          const tw = ctx.measureText(titleTxt).width + 22;
          roundedRect(ctx, -tw * 0.5, -50, tw, 28, 2);
          ctx.fillStyle = 'rgba(10, 16, 26, 0.94)';
          ctx.fill();
          ctx.strokeStyle = aoTimer > 0 ? '#5eead4' : 'rgba(45, 212, 191, 0.48)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(titleTxt, 0, -36);
        } else if (n.kind === 'relay') {
          // ---- Detailed LEO Optical Relay Satellite + Subtle Orbital Motion Trail ----
          const dir = (n.orbitSpeed ?? 0) >= 0 ? -1 : 1;
          const trailGrad = ctx.createLinearGradient(0, 0, dir * 34, 0);
          trailGrad.addColorStop(0, 'rgba(45, 212, 191, 0.42)');
          trailGrad.addColorStop(1, 'rgba(45, 212, 191, 0)');
          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(dir * 34, 0);
          ctx.stroke();

          if (isSelected || isHovered) {
            ctx.strokeStyle = '#fffa00';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(0, 0, 25, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Gridded Photovoltaic Wings
          for (const sx of [-26, 10]) {
            ctx.fillStyle = '#0f294a';
            ctx.fillRect(sx, -5.5, 16, 11);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1;
            ctx.strokeRect(sx, -5.5, 16, 11);
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.25)';
            ctx.beginPath();
            ctx.moveTo(sx + 5.3, -5.5);
            ctx.lineTo(sx + 5.3, 5.5);
            ctx.moveTo(sx + 10.6, -5.5);
            ctx.lineTo(sx + 10.6, 5.5);
            ctx.stroke();
          }

          // Chamfered Gold/Titanium Micro-Sat Bus
          ctx.fillStyle = '#1e293b';
          ctx.strokeStyle = usedPorts > 0 ? '#2dd4bf' : '#94a3b8';
          ctx.lineWidth = 1.5;
          roundedRect(ctx, -8.5, -8.5, 17, 17, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.fillRect(-6, -6, 12, 3);

          // Active Optical Laser Aperture
          ctx.fillStyle = usedPorts > 0 ? '#2dd4bf' : '#cbd5e1';
          ctx.beginPath();
          ctx.arc(0, 1.5, 3.6, 0, Math.PI * 2);
          ctx.fill();

          // Crisp Diamond Port Indicator Pips underneath
          for (let p = 0; p < n.maxPorts; p++) {
            const px = -9 + p * 9;
            ctx.fillStyle = p < usedPorts ? '#2dd4bf' : '#334155';
            ctx.fillRect(px - 2.5, 12, 5, 5);
          }

          // Clean Label above satellite
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '700 15px "Saira", "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(n.label, 0, -14);
        } else {
          // ---- Ground / Aviation / Maritime User Terminal ----
          const d = n.demand;
          const urgent = Boolean(d && d.patience < 9);

          // Active demand beacon pulse ring
          if (d) {
            const ringR = 16 + ((elapsed * 22 + n.pulsePhase * 4) % 18);
            const alpha = clamp(1 - (ringR - 16) / 18, 0, 1);
            ctx.strokeStyle = urgent
              ? `rgba(239, 68, 68, ${(alpha * 0.8).toFixed(2)})`
              : `rgba(45, 212, 191, ${(alpha * 0.7).toFixed(2)})`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(0, 0, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Node Anchor Tile
          ctx.fillStyle =
            n.completedFlash > 0
              ? '#14532d'
              : urgent
              ? '#7f1d1d'
              : d
              ? '#112a2e'
              : '#141b26';
          ctx.strokeStyle =
            isSelected || isHovered
              ? '#fffa00'
              : n.completedFlash > 0
              ? '#4ade80'
              : urgent
              ? '#ef4444'
              : d
              ? '#2dd4bf'
              : '#64748b';
          ctx.lineWidth = isSelected || isHovered || d ? 1.8 : 1.2;
          roundedRect(ctx, -14, -14, 28, 28, 3);
          ctx.fill();
          ctx.stroke();

          // Clean geometric terminal icon inside tile
          ctx.strokeStyle = '#f8fafc';
          ctx.fillStyle = '#f8fafc';
          ctx.lineWidth = 1.5;
          if (n.icon === 'plane') {
            ctx.beginPath();
            ctx.moveTo(-7, 0);
            ctx.lineTo(7, 0);
            ctx.moveTo(0, -6);
            ctx.lineTo(3, 0);
            ctx.lineTo(0, 6);
            ctx.stroke();
          } else if (n.icon === 'ship') {
            ctx.beginPath();
            ctx.moveTo(-7, 2);
            ctx.lineTo(7, 2);
            ctx.lineTo(4, 6);
            ctx.lineTo(-4, 6);
            ctx.closePath();
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, 2);
            ctx.lineTo(0, -5);
            ctx.stroke();
          } else if (n.icon === 'polar') {
            ctx.beginPath();
            ctx.arc(0, 3, 6, Math.PI, 0);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(-7, 3);
            ctx.lineTo(7, 3);
            ctx.moveTo(0, -3);
            ctx.lineTo(0, -7);
            ctx.stroke();
          } else {
            // Ground parabolic optical telescope / dish
            ctx.beginPath();
            ctx.arc(0, -2, 6, 0.15 * Math.PI, 0.85 * Math.PI);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, 4);
            ctx.lineTo(0, 8);
            ctx.moveTo(-4, 8);
            ctx.lineTo(4, 8);
            ctx.stroke();
          }

          // Terminal Nameplate & Active Demand Card directly below Earth rim
          const cardW = d ? 178 : 126;
          const cardH = d ? 70 : 32;
          const cardY = 19;

          roundedRect(ctx, -cardW * 0.5, cardY, cardW, cardH, 3);
          ctx.fillStyle = 'rgba(13, 19, 29, 0.94)';
          ctx.fill();
          ctx.strokeStyle = urgent
            ? '#ef4444'
            : d
            ? 'rgba(45, 212, 191, 0.6)'
            : 'rgba(148, 163, 184, 0.25)';
          ctx.lineWidth = d ? 1.4 : 1;
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.font = '700 15px "Saira", "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(n.label, 0, cardY + 6);

          if (d) {
            ctx.fillStyle = '#99f6e4';
            ctx.font = '600 13.5px "Noto Sans SC", sans-serif';
            ctx.fillText(`${d.title} · ${d.doneGb.toFixed(1)}/${d.totalGb}G`, 0, cardY + 27);

            // Data transfer progress bar
            const bx = -cardW * 0.5 + 10;
            const bw = cardW - 20;
            const by = cardY + 50;
            ctx.fillStyle = '#070b11';
            ctx.fillRect(bx, by, bw, 6);
            ctx.fillStyle = '#2dd4bf';
            ctx.fillRect(bx, by, bw * clamp(d.doneGb / d.totalGb, 0, 1), 6);

            // Patience slim hairline underneath
            const pratio = clamp(d.patience / d.maxPatience, 0, 1);
            ctx.fillStyle = pratio > 0.4 ? '#4ade80' : pratio > 0.22 ? '#f59e0b' : '#ef4444';
            ctx.fillRect(bx, by + 8, bw * pratio, 3);
          }
        }

        ctx.restore();
      }
    }

    function drawFloatingTags(): void {
      particles.draw(ctx);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 16px "Saira", "Noto Sans SC", sans-serif';
      for (const tg of tags) {
        const a = clamp(tg.life / (tg.maxLife * 0.45), 0, 1);
        ctx.globalAlpha = a;
        const tw = ctx.measureText(tg.text).width + 24;
        roundedRect(ctx, tg.x - tw * 0.5, tg.y - 16, tw, 32, 2);
        ctx.fillStyle = 'rgba(9, 14, 23, 0.92)';
        ctx.fill();
        ctx.strokeStyle = tg.color;
        ctx.lineWidth = 1.2;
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
