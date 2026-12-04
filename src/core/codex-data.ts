import type { GameId } from './game-interface';

export interface CodexEntry {
  id: string;
  gameId: GameId;
  title: string;
  category: string;
  realParam: string;
  summary: string;
  inGameLink: string;
  diagramSvg: string;
}

export const CODEX_ENTRIES: CodexEntry[] = [
  // ---- 01 Docking ----
  {
    id: 'docking-inertia',
    gameId: 'docking',
    title: '微重力惯性与脉冲制动',
    category: '轨道动力学',
    realParam: '终近对接相对速度 ≤ 0.2 m/s | 轴向容差 ±5°',
    summary: '在几乎无空气阻力的低地球轨道，牛顿第一定律主导一切：点喷推进器获得速度后飞船不会自动减速，必须向反方向喷气制动才能停稳。',
    inGameLink: '游戏中松开推进键飞船仍会滑行，提前“反向点喷”正是真实航天员手动对接的核心手感。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="28" y="34" width="44" height="22" rx="4" fill="#1e3a5f" stroke="#38bdf8" stroke-width="1.5"/><path d="M12 45 L26 45" stroke="#f59e0b" stroke-width="3" stroke-dasharray="3 2"/><path d="M78 45 L160 45" stroke="#38bdf8" stroke-width="2" stroke-dasharray="5 3"/><polygon points="164,45 154,40 154,50" fill="#38bdf8"/><path d="M190 45 L170 45" stroke="#22c55e" stroke-width="2.5"/><rect x="206" y="26" width="52" height="38" rx="5" fill="#162b4a" stroke="#94a3b8" stroke-width="1.5"/><text x="86" y="34" fill="#7dd3fc" font-size="10" font-family="monospace">v = const (无阻力)</text><text x="166" y="75" fill="#4ade80" font-size="10" font-family="monospace">反向脉冲制动</text></svg>`,
  },
  {
    id: 'docking-coas',
    gameId: 'docking',
    title: 'COAS 光学对接十字瞄准靶',
    category: '交会测量',
    realParam: '对接口异体同构周边式 | 12组捕获锁钩',
    summary: '交会对接最后 30 米，激光雷达与光学瞄准靶（COAS）协同工作。当靶标十字完全重合时，意味着平动偏差与俯仰/偏航角同时归零。',
    inGameLink: '开启“原理剖视”可见靶心误差向量：横向漂移与姿态角必须同时收敛到绿区才能完成刚性锁紧。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><circle cx="140" cy="45" r="32" fill="none" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="4 3"/><circle cx="140" cy="45" r="14" fill="rgba(34,197,94,0.16)" stroke="#22c55e" stroke-width="1.5"/><line x1="95" y1="45" x2="185" y2="45" stroke="#38bdf8" stroke-width="1"/><line x1="140" y1="8" x2="140" y2="82" stroke="#38bdf8" stroke-width="1"/><circle cx="144" cy="42" r="3.5" fill="#f59e0b"/><text x="184" y="25" fill="#94a3b8" font-size="10" font-family="monospace">安全捕获窗</text></svg>`,
  },
  {
    id: 'docking-rcs',
    gameId: 'docking',
    title: 'RCS 姿态控制冷气/小推力发动机',
    category: '推进系统',
    realParam: '神舟平移/姿控发动集群 | 毫秒级脉宽调制',
    summary: '飞船周身对称布置多组小推力喷口，通过成对点火产生纯力偶来旋转姿态，或同向点火实现精准平移，且燃料极为珍贵。',
    inGameLink: '关卡 2/3 限制推进剂余量，用“小脉冲+耐心滑行”替代长时间猛喷可大幅节省 Δv 燃料。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><polygon points="110,30 168,36 168,54 110,60" fill="#1e3a5f" stroke="#cbd5e1" stroke-width="1.5"/><path d="M120 30 L120 12" stroke="#38bdf8" stroke-width="2.5"/><path d="M158 60 L158 78" stroke="#38bdf8" stroke-width="2.5"/><path d="M180 28 A26 26 0 0 1 180 62" fill="none" stroke="#fbbf24" stroke-width="2"/><polygon points="180,64 175,55 185,56" fill="#fbbf24"/><text x="195" y="48" fill="#fbbf24" font-size="10" font-family="monospace">力偶旋转 τ</text></svg>`,
  },

  // ---- 02 Solar ----
  {
    id: 'solar-eclipse',
    gameId: 'solar',
    title: '90分钟轨道周期与地影期供电',
    category: '空间能源',
    realParam: '绕地周期 ~92 min | 阳照 ~55 min / 地影 ~37 min',
    summary: '空间站每天经历 16 次日出日落。进入地球本影区后太阳翼瞬间零发电，全站依靠锂离子蓄电池组撑过长达 35 分钟的黑夜。',
    inGameLink: '游戏中每次轨道昼夜轮转都会考验你在阳照期蓄满电池、在阴影期合理限流保核心载荷的能力。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><circle cx="34" cy="45" r="16" fill="#f59e0b"/><circle cx="145" cy="45" r="22" fill="#0ea5e9" opacity="0.85"/><path d="M145 23 L265 18 L265 72 L145 67 Z" fill="rgba(2,6,23,0.75)"/><ellipse cx="145" cy="45" rx="68" ry="34" fill="none" stroke="#38bdf8" stroke-dasharray="4 3" stroke-width="1.5"/><circle cx="204" cy="36" r="4" fill="#ef4444"/><text x="198" y="82" fill="#94a3b8" font-size="10" font-family="monospace">地影区 (仅靠电池)</text></svg>`,
  },
  {
    id: 'solar-cosine',
    gameId: 'solar',
    title: '双自由度追日与余弦发电定律',
    category: '光伏机构',
    realParam: '问天/梦天柔性三结砷化镓翼 | 单翼展开 55 m',
    summary: '太阳能电池帆板接收到的太阳辐照强度与法线夹角 θ 的余弦成正比（P = Pmax · cos θ），空间站配备对日定向机构实时追踪太阳。',
    inGameLink: '旋转太阳翼对准入射光线向量时，余弦效率指针飙升至 100%；角度偏差越大发电衰减越剧烈。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><line x1="40" y1="22" x2="115" y2="48" stroke="#fbbf24" stroke-width="2"/><line x1="48" y1="12" x2="123" y2="38" stroke="#fbbf24" stroke-width="2"/><rect x="125" y="18" width="10" height="56" transform="rotate(-18 130 46)" fill="#f59e0b" stroke="#fef3c7"/><line x1="130" y1="46" x2="88" y2="60" stroke="#38bdf8" stroke-dasharray="3 2"/><text x="165" y="42" fill="#fde68a" font-size="11" font-family="monospace">P = Pmax·cos(θ)</text><text x="165" y="60" fill="#94a3b8" font-size="10">对日夹角越小效率越高</text></svg>`,
  },
  {
    id: 'solar-flare',
    gameId: 'solar',
    title: '负载分级配电与太阳耀斑防护',
    category: '供配电母线',
    realParam: '天宫全站峰值发电 > 100 kW | 100V 高压直流母线',
    summary: '空间站配电系统按优先级分为关键生命保障母线、测控通信母线与可中断科学实验母线；遭遇强烈空间天气时需实施负载卸载保护。',
    inGameLink: '地影缺电或耀斑来袭时，优先保障“环控生保”不断电，临时切掉高功耗实验柜即可稳住母线电压。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="20" y="32" width="54" height="26" rx="4" fill="#1e3a5f" stroke="#f59e0b"/><text x="29" y="49" fill="#fde68a" font-size="10" font-family="monospace">100V BUS</text><path d="M74 45 L125 22 M74 45 L125 45 M74 45 L125 68" stroke="#38bdf8" stroke-width="1.8"/><rect x="128" y="12" width="122" height="18" rx="3" fill="rgba(34,197,94,0.2)" stroke="#22c55e"/><text x="136" y="25" fill="#86efac" font-size="10">P1 环控生保 (不可断)</text><rect x="128" y="36" width="122" height="18" rx="3" fill="rgba(56,189,248,0.16)" stroke="#38bdf8"/><text x="136" y="49" fill="#bae6fd" font-size="10">P2 测控通信</text><rect x="128" y="60" width="122" height="18" rx="3" fill="rgba(245,158,11,0.16)" stroke="#f59e0b"/><text x="136" y="73" fill="#fde68a" font-size="10">P3 科学柜 (可卸载)</text></svg>`,
  },

  // ---- 03 EVA ----
  {
    id: 'eva-tether',
    gameId: 'eva',
    title: '出舱安全系绳与三点固定原则',
    category: '舱外活动',
    realParam: '飞天舱外服质量 ~130 kg | 金属伸缩安全绳',
    summary: '太空中一旦脱手漂离空间站将极难返回，航天员严格遵守“双钩交替挂扣”与安全系绳约束，任何时候至少有一个挂钩锁在舱外扶手上。',
    inGameLink: '出舱维修时既可用机械抓手沿扶手移动，也受物理安全系绳最大长度约束，避免漂入深空。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><line x1="20" y1="68" x2="260" y2="68" stroke="#94a3b8" stroke-width="4"/><circle cx="70" cy="68" r="5" fill="#22c55e"/><path d="M70 68 Q115 24 162 44" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4 2"/><circle cx="166" cy="42" r="11" fill="#e2e8f0" stroke="#38bdf8" stroke-width="2"/><text x="188" y="46" fill="#e2e8f0" font-size="10">安全绳约束半径</text></svg>`,
  },
  {
    id: 'eva-thermal',
    gameId: 'eva',
    title: '向阳 +120 °C 与背阴 -100 °C 热控',
    category: '航天服生保',
    realParam: '液冷服毛细水管总长 > 90 m | 多层真空隔热',
    summary: '真空中没有空气传导散热，阳光直射面会飙升至 +120 °C，而进入阴影面会骤降至 -100 °C。舱外服内置水升华器与液冷服循环控温。',
    inGameLink: '跨越空间站明暗交界线时，必须切换液冷散热/加热档位，维持宇航服内核心温度在绿区。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="20" y="18" width="120" height="54" fill="rgba(245,158,11,0.22)"/><rect x="140" y="18" width="120" height="54" fill="rgba(56,189,248,0.18)"/><line x1="140" y1="14" x2="140" y2="76" stroke="#f8fafc" stroke-dasharray="4 3"/><text x="42" y="48" fill="#fbbf24" font-size="13" font-family="monospace">+120 °C 阳照</text><text x="158" y="48" fill="#7dd3fc" font-size="13" font-family="monospace">-100 °C 阴影</text></svg>`,
  },
  {
    id: 'eva-airlock',
    gameId: 'eva',
    title: '气闸舱泄压、吸氧排氮与气密检修',
    category: '气闸舱工程',
    realParam: '问天实验舱主气闸舱 | 舱外服工作气压 ~40 kPa',
    summary: '出舱前航天员需在气闸舱吸纯氧排出体内氮气以防减压病，随后抽空舱内空气至真空再打开舱门开展模块化在轨维修。',
    inGameLink: '在氧气耗尽前抵达受损接口、长按完成模块更换并返回安全节点，体验真实太空高危作业节奏。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="24" y="24" width="84" height="42" rx="6" fill="#1e3a5f" stroke="#22c55e" stroke-width="1.5"/><text x="36" y="49" fill="#86efac" font-size="10">101 kPa 舱内</text><rect x="114" y="24" width="66" height="42" rx="6" fill="#172554" stroke="#f59e0b" stroke-width="1.5"/><text x="125" y="49" fill="#fde68a" font-size="10">气闸泄压</text><text x="194" y="49" fill="#94a3b8" font-size="10">0 kPa 真空</text></svg>`,
  },

  // ---- 04 Robotic Arm ----
  {
    id: 'arm-kinematics',
    gameId: 'robotic-arm',
    title: '七自由度空间机械臂逆运动学',
    category: '空间机器人',
    realParam: '天和核心舱大机械臂长 10.2 m | 最大承载 25 吨',
    summary: '空间机械臂模仿人类手臂拥有肩、肘、腕多组回转关节，能够绕开舱体天线与太阳翼，将末端精准送达三维空间任意位姿。',
    inGameLink: '拖动末端目标点或微调关节时，逆运动学解算器会实时计算各连杆角度并检测舱体防碰撞包络。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><circle cx="48" cy="68" r="7" fill="#f59e0b"/><line x1="48" y1="68" x2="122" y2="26" stroke="#cbd5e1" stroke-width="5"/><circle cx="122" cy="26" r="6" fill="#38bdf8"/><line x1="122" y1="26" x2="210" y2="48" stroke="#cbd5e1" stroke-width="4"/><circle cx="210" cy="48" r="6" fill="#22c55e"/><text x="118" y="76" fill="#7dd3fc" font-size="10" font-family="monospace">肩 θ1 · 肘 θ2 · 腕 θ3</text></svg>`,
  },
  {
    id: 'arm-inchworm',
    gameId: 'robotic-arm',
    title: '“尺蠖式”首尾交替爬行转位',
    category: '在轨运维',
    realParam: '两端对称末端执行器 | 舱壁多点目标适配器',
    summary: '机械臂两端完全对称，都能当作“底座”或“抓取手”。通过交替锁定舱壁适配器，它能像尺蠖一样一步步爬遍整个空间站外表面。',
    inGameLink: '关卡 3 中单个臂展够不到目标舱段，你需要先将前端锚定到中转适配器，再切换基座继续跨舱作业！',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><line x1="20" y1="70" x2="260" y2="70" stroke="#64748b" stroke-width="3"/><circle cx="55" cy="70" r="6" fill="#22c55e"/><circle cx="145" cy="70" r="6" fill="#f59e0b"/><circle cx="230" cy="70" r="6" fill="#38bdf8"/><path d="M55 70 L100 26 L145 70" fill="none" stroke="#e2e8f0" stroke-width="4"/><path d="M145 70 L188 26 L230 70" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="4 3"/></svg>`,
  },
  {
    id: 'arm-flex-inertia',
    gameId: 'robotic-arm',
    title: '微重力大质量载荷柔性振动抑制',
    category: '结构动力学',
    realParam: '低速平移 ≤ 0.15 m/s | 实时力矩与应力限幅',
    summary: '失重不代表无惯性！数十吨级的实验舱或大型载荷若被机械臂猛然急停，巨大的惯性会引发连杆低频柔性晃动甚至损伤关节。',
    inGameLink: '快速甩动机械臂会触发绿色→琥珀→红色应力抖动警告，平滑匀速操纵才能拿满 3 星评价。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><path d="M30 45 Q65 15 100 45 T170 45 T240 45" fill="none" stroke="#ef4444" stroke-width="2" stroke-dasharray="3 2"/><path d="M30 45 Q65 36 100 45 T170 45 T240 45" fill="none" stroke="#22c55e" stroke-width="2.2"/><text x="35" y="78" fill="#86efac" font-size="10">平稳加减速 → 抑制柔性振摆</text></svg>`,
  },

  // ---- 05 BeiDou GNSS ----
  {
    id: 'gnss-trilateration',
    gameId: 'eclss',
    title: '三球交会定位与几何精度因子 (GDOP)',
    category: '卫星导航原理',
    realParam: '北斗三号全球星座 30 颗工作星 | 理想几何构型 GDOP < 2.0',
    summary: '手机和车载导航通过测量电磁波从卫星到达接收机的时间算出“伪距”，每颗星画出一个等距球面，3 颗星交会确定地面位置。卫星在天空分布越开阔，交会角越接近正交，GDOP 越小、定位越准。',
    inGameLink: '在 05 号地图上挑选呈大三角分散的 3 颗北斗卫星，不要把卫星挤在同一侧，即可将 GDOP 压到最低。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><circle cx="72" cy="30" r="36" fill="none" stroke="#22c55e" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.75"/><circle cx="206" cy="30" r="36" fill="none" stroke="#38bdf8" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.75"/><circle cx="139" cy="78" r="34" fill="none" stroke="#14b8a6" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.75"/><circle cx="139" cy="44" r="4.5" fill="#4ade80"/><circle cx="72" cy="18" r="3.5" fill="#cbd5e1"/><circle cx="206" cy="18" r="3.5" fill="#cbd5e1"/><circle cx="139" cy="78" r="3.5" fill="#cbd5e1"/><text x="160" y="76" fill="#86efac" font-size="10" font-family="monospace">三角张开 → 低 GDOP</text></svg>`,
  },
  {
    id: 'gnss-atomic-clock',
    gameId: 'eclss',
    title: '星载氢/铷原子钟与纳秒级钟差同步',
    category: '精密时频技术',
    realParam: '光速 c ≈ 0.3 m/ns | 1 微秒钟差 = 300 米定位误差',
    summary: '导航信号以光速传播，每错 1 纳秒就会产生约 30 厘米的测距误差。北斗卫星搭载百万年误差不到 1 秒的星载原子钟，而地面接收机没有原子钟，必须通过解算第 4 颗卫星或实时微调本地钟偏消除共同误差。',
    inGameLink: '拖动底部纳秒钟差游标或滚动鼠标滚轮，亲眼见证三条发散的测距圆弧收拢成唯一精准绿点。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="24" y="24" width="76" height="40" rx="4" fill="#0f172a" stroke="#22c55e" stroke-width="1.5"/><text x="34" y="42" fill="#86efac" font-size="10" font-family="monospace">原子钟 Δt</text><text x="34" y="56" fill="#94a3b8" font-size="9" font-family="monospace">1 ns = 0.3 m</text><path d="M104 44 L168 44" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="4 3"/><circle cx="212" cy="44" r="22" fill="none" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 3"/><circle cx="212" cy="44" r="6" fill="none" stroke="#4ade80" stroke-width="2"/><circle cx="212" cy="44" r="2.5" fill="#4ade80"/><text x="166" y="80" fill="#cbd5e1" font-size="9.5">钟差归零 → 交会圆收拢</text></svg>`,
  },
  {
    id: 'gnss-multipath',
    gameId: 'eclss',
    title: '城市峡谷多径效应与双频消电离层',
    category: '信号抗干扰与精测',
    realParam: '北斗 B1C (1575.42 MHz) + B2a (1176.45 MHz) 双频校正',
    summary: '在摩天楼林立的 CBD，低仰角卫星信号易经玻璃幕墙反射走弯路（多径效应），导致导航“漂移到隔壁马路”；而高层电离层会拖慢无线电波，利用 B1C+B2a 两个频率延迟比例差异，即可精准扣除电离层误差。',
    inGameLink: '关卡 2 剔除撞上高楼产生琥珀折线的卫星；关卡 3 按 Q 开启双频电离层校正，实现车道级/厘米级精测。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="92" y="26" width="28" height="52" fill="#1e293b" stroke="#64748b" stroke-width="1.4"/><line x1="36" y1="14" x2="92" y2="42" stroke="#f59e0b" stroke-width="1.6" stroke-dasharray="3 2"/><line x1="92" y1="42" x2="156" y2="70" stroke="#f59e0b" stroke-width="1.6" stroke-dasharray="3 2"/><line x1="216" y1="14" x2="156" y2="70" stroke="#22c55e" stroke-width="2"/><circle cx="156" cy="70" r="4" fill="#4ade80"/><text x="18" y="84" fill="#fbbf24" font-size="9.5">高楼多径反射</text><text x="174" y="28" fill="#86efac" font-size="9.5">高仰角直射 + 双频</text></svg>`,
  },

  // ---- 06 Debris ----
  {
    id: 'debris-kinetic',
    gameId: 'debris',
    title: '微流星体与碎片：尺寸决定防护方式',
    category: '被动防护与目标可跟踪性',
    realParam: '低轨常规编目目标通常约为 5–10 cm 及以上；1–10 cm 难以可靠跟踪',
    summary: '近地轨道的人造碎片中，较大的目标通常可被地面监视系统编目并用于碰撞预警；约 1–10 cm 的碎片难以可靠逐个跟踪，却可能造成严重损伤；更小颗粒及天然微流星体通常不能逐个预警，风险主要靠统计评估和结构设计管理。Whipple shield 是被动防护：外侧牺牲层使高速弹丸破碎、扩散，间隔层与后壁降低穿透风险；防护能力取决于材料、结构、速度和撞击角度，并非“绝对挡住”。',
    inGameLink: '教学中按目标类别选择响应：可编目的人造碎片进入预警流程；未能逐个跟踪的微小颗粒由被动屏蔽承担风险控制。撞击后是否检查或隔离舱段仅作简化演练，不代表天宫的具体处置程序。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><line x1="20" y1="45" x2="100" y2="45" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4 2"/><rect x="104" y="15" width="6" height="60" fill="#94a3b8" stroke="#cbd5e1"/><circle cx="107" cy="45" r="5" fill="#ef4444"/><circle cx="145" cy="45" r="16" fill="none" stroke="#f59e0b" stroke-dasharray="2 2" opacity="0.6"/><rect x="180" y="10" width="12" height="70" fill="#1e293b" stroke="#38bdf8" stroke-width="1.8"/><text x="24" y="32" fill="#fde68a" font-size="9" font-family="monospace">超高速微流星 20 km/s</text><text x="100" y="84" fill="#94a3b8" font-size="8.5">Whipple外层盾</text><text x="175" y="84" fill="#38bdf8" font-size="8.5">内层承压壁</text></svg>`,
  },
  {
    id: 'debris-hohmann',
    gameId: 'debris',
    title: '可跟踪碎片的交会预警与避碰机动',
    category: '轨道预警与主动避碰',
    realParam: '避碰决策依据轨道测定、交会风险评估与任务约束',
    summary: '对能够编目并持续测定轨道的人造碎片，运营方会分析它与航天器的近距离交会风险；达到任务规则设定的风险门槛时，可规划轨道机动以改变交会几何关系。约 1–10 cm 的碎片通常难以可靠逐个跟踪，不能假设每个目标都能靠机动躲开；太阳翼转向或“羽化”也不应描述成天宫应对碎片的公认标准操作。',
    inGameLink: '教学关卡将轨道预警、风险判断和避碰机动简化成可操作流程。太阳翼姿态不作为真实任务中的固定避险指令；游戏中的按键和数值仅用于说明交会几何。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><circle cx="55" cy="46" r="22" fill="none" stroke="#64748b" stroke-width="1.4"/><circle cx="55" cy="46" r="3" fill="#38bdf8"/><path d="M77 46H224" stroke="#94a3b8" stroke-dasharray="4 3"/><path d="M80 38Q143 10 220 27" fill="none" stroke="#38bdf8" stroke-width="1.4"/><path d="M80 55Q143 78 220 62" fill="none" stroke="#22c55e" stroke-width="2"/><circle cx="195" cy="45" r="9" fill="none" stroke="#ef4444" stroke-dasharray="3 2"/><text x="18" y="84" fill="#94a3b8" font-size="8.5">已测定交会轨迹</text><text x="166" y="84" fill="#86efac" font-size="8.5">机动后相位偏移</text></svg>`,
  },
  {
    id: 'debris-drag',
    gameId: 'debris',
    title: '撞击风险评估与舱段状态处置',
    category: '损伤评估与任务连续性',
    realParam: '处置取决于告警可信度、受影响部位、舱压与系统状态',
    summary: '较小的碎片或微流星体可能造成表面损伤，也可能影响设备；损伤后果不能只由颗粒直径推定。现实任务需要结合遥测、告警和工程评估判断影响。教学流程可以抽象为确认告警、检查舱段与系统状态、按情景采取隔离或维护决策，但这不是对天宫既定应急程序的复述。',
    inGameLink: '在游戏中查看碰撞告警和舱段状态，再选择继续监测、隔离模拟受影响区域或安排检修；这些选项是教学抽象，实际响应由任务控制团队依据具体情况决定。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="30" y="18" width="58" height="54" fill="#111827" stroke="#64748b"/><rect x="104" y="18" width="58" height="54" fill="#111827" stroke="#64748b"/><rect x="178" y="18" width="58" height="54" fill="#111827" stroke="#64748b"/><path d="M88 45h16m58 0h16" stroke="#94a3b8" stroke-dasharray="3 2"/><path d="M188 26l38 38m0-38l-38 38" stroke="#ef4444" stroke-width="1.5"/><path d="M45 45h28m-14-14v28M119 45h28m-14-14v28" stroke="#22c55e" stroke-width="1.5"/><text x="37" y="84" fill="#86efac" font-size="8.5">正常舱段</text><text x="183" y="84" fill="#fca5a5" font-size="8.5">隔离模拟破损舱</text></svg>`,
  },

  // ---- 07 Earth Observation ----
  {
    id: 'eo-multispectral',
    gameId: 'botany',
    title: '高分光学遥感与敏捷卫星侧摆成像',
    category: '对地光学观测',
    realParam: '亚米级分辨率 0.5 m | 卫星敏捷侧摆 ±30°–45°',
    summary: '卫星沿固定轨道飞越地球，若只垂直向下拍会错过轨道两侧的突发目标。现代敏捷遥感卫星靠控制力矩陀螺快速左右侧摆，在单次过境中灵活抓拍远洋货轮、大桥与海面溢油带。',
    inGameLink: '移动鼠标或按 A/D 侧摆取景框，在晴空区切可见光 RGB (Q) 获取 0.5 米级真彩高清影像。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="124" y="10" width="32" height="12" rx="2" fill="#1e293b" stroke="#38bdf8" stroke-width="1.5"/><polygon points="140,22 172,72 224,72" fill="rgba(56,189,248,0.16)" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="4 3"/><line x1="140" y1="22" x2="140" y2="74" stroke="#64748b" stroke-width="1" stroke-dasharray="3 3"/><line x1="20" y1="74" x2="260" y2="74" stroke="#4ade80" stroke-width="1.8"/><text x="30" y="64" fill="#94a3b8" font-size="9.5">星下点 0°</text><text x="170" y="38" fill="#7dd3fc" font-size="10" font-family="monospace">侧摆 ±32° 抓拍</text></svg>`,
  },
  {
    id: 'eo-thermal-ir',
    gameId: 'botany',
    title: '8–14 μm 热红外窗口：黑夜里的山火侦察',
    category: '红外热辐射遥感',
    realParam: '大气热红外窗 8–14 μm | 温差灵敏度 < 0.2 K',
    summary: '可见光相机在黑夜里寸步难行，但任何发热物体都在持续辐射红外线。利用大气透明的 8–14 μm 热红外波段，遥感卫星能在漆黑午夜第一时间捕捉森林早期火点、地热异常与城市热岛分布。',
    inGameLink: '目标进入晨昏夜暗带时，按 W 切至热红外 IR，隐藏在黑夜中的林火热源会立刻显露高温等温线。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="20" y="14" width="240" height="62" rx="4" fill="#081322" stroke="#334155"/><circle cx="110" cy="45" r="24" fill="rgba(249,115,22,0.28)" stroke="#f59e0b" stroke-width="1.2"/><circle cx="110" cy="45" r="12" fill="rgba(251,191,36,0.58)" stroke="#fde68a" stroke-width="1.2"/><circle cx="110" cy="45" r="4.5" fill="#fefce8"/><text x="148" y="42" fill="#fde68a" font-size="10.5" font-family="monospace">热源 +480°C</text><text x="148" y="58" fill="#94a3b8" font-size="9.5">8–14 μm 夜间无光照成像</text></svg>`,
  },
  {
    id: 'eo-sar-radar',
    gameId: 'botany',
    title: '合成孔径雷达 (SAR)：穿透台风浓云的千里眼',
    category: '主动微波遥感',
    realParam: 'C-Band 5.4 GHz (λ ≈ 5.6 cm) | 全天时全天候穿云透雾',
    summary: '暴雨与台风往往伴随最急迫的洪涝灾情，但光学卫星会被厚云彻底遮挡。SAR 主动向地面发射厘米级微波，波长远大于云滴从而直接穿透云层，并通过卫星飞行轨迹合成超大虚拟天线，绘出米级防灾影像。',
    inGameLink: '遇台风浓云遮挡时按 E 切穿云雷达 SAR，取景框内的云层瞬间透明，直击决口堤坝与遇险油轮。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><ellipse cx="140" cy="36" rx="68" ry="15" fill="rgba(148,163,184,0.25)" stroke="#94a3b8" stroke-dasharray="4 3"/><line x1="140" y1="8" x2="140" y2="74" stroke="#4ade80" stroke-width="2" stroke-dasharray="6 3"/><rect x="122" y="64" width="36" height="10" rx="2" fill="#06281c" stroke="#4ade80" stroke-width="1.6"/><text x="26" y="39" fill="#cbd5e1" font-size="9.5">浓云</text><text x="164" y="68" fill="#86efac" font-size="10" font-family="monospace">SAR 微波穿云</text></svg>`,
  },

  // ---- 08 Orbital Laser Relay ----
  {
    id: 'lasercom-bandwidth',
    gameId: 'zero-g-lab',
    title: '星地激光通信：为什么比无线电快百倍？',
    category: '空间光通信技术',
    realParam: '星地激光速率 10–100 Gbps | 光束发散角微弧度级',
    summary: '传统卫星无线电载波在 GHz 频段，而激光载波频率高达百 THz，单路带宽提升数十至百倍，且极窄的定向光束耗电更低、抗截获更强，支撑空间站高清直播与手机/飞机直连卫星高速上网。',
    inGameLink: '从天宫主站拖拽出指向中继星与地面站的冰青色激光束，即可点亮 10 Gbps 高速数据脉冲流。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><rect x="24" y="34" width="32" height="20" rx="2" fill="#1e293b" stroke="#2dd4bf" stroke-width="1.6"/><circle cx="40" cy="44" r="4" fill="#2dd4bf"/><line x1="58" y1="44" x2="216" y2="44" stroke="#14b8a6" stroke-width="2"/><line x1="92" y1="44" x2="128" y2="44" stroke="#f0fdfa" stroke-width="3.2"/><line x1="158" y1="44" x2="192" y2="44" stroke="#f0fdfa" stroke-width="3.2"/><path d="M222 36 A12 12 0 0 1 222 52 M226 30 A18 18 0 0 1 226 58" fill="none" stroke="#38bdf8" stroke-width="1.6"/><text x="90" y="25" fill="#99f6e4" font-size="10.5" font-family="monospace">10 Gbps 窄束激光脉冲</text><text x="90" y="72" fill="#94a3b8" font-size="9.5">频段百 THz · 极低发散角</text></svg>`,
  },
  {
    id: 'lasercom-cloud-rf',
    gameId: 'zero-g-lab',
    title: '激光怕云、微波穿云：全天候“天地融合网络”',
    category: '大气光学与通信融合',
    realParam: '1550 nm 激光遇厚云衰减 > 30 dB | Ka/Ku 微波全天候穿云',
    summary: '通信激光波长仅微米级，遇浓密雷暴云滴会发生强烈散射而中断；而厘米/毫米波微波波长远大于水滴，能直接穿透雨云。现代航天采用“晴空激光飙高速 + 雷暴微波保不断网”的融合策略。',
    inGameLink: '激光遇雷暴云变黄衰减时，可拖拽经由晴空中继星绕开云层，或按 Space 切至微波穿云通道兜底。',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><ellipse cx="140" cy="48" rx="46" ry="20" fill="rgba(100,116,139,0.45)" stroke="#cbd5e1" stroke-dasharray="4 3" stroke-width="1.4"/><line x1="28" y1="36" x2="106" y2="36" stroke="#2dd4bf" stroke-width="2"/><line x1="106" y1="36" x2="140" y2="36" stroke="#f59e0b" stroke-width="1.8" stroke-dasharray="3 3"/><line x1="28" y1="58" x2="252" y2="58" stroke="#fbbf24" stroke-width="2" stroke-dasharray="7 4"/><text x="32" y="26" fill="#99f6e4" font-size="9.5">激光遇云散射</text><text x="166" y="76" fill="#fde68a" font-size="9.5">微波穿透云层不断网</text></svg>`,
  },
  {
    id: 'lasercom-handover-ao',
    gameId: 'zero-g-lab',
    title: '动态热切换与自适应光学（AO）波前校正',
    category: '低轨组网与精密光学',
    realParam: '低轨速度 ~7.68 km/s | 自适应光学闭环校正 > 1000 Hz',
    summary: '低轨卫星高速飞过头顶仅持续数分钟，需无缝切换到下一颗过境星才能保证民航 Wi-Fi 与视频直播不断线；地面光学站还用每秒上千次微调的“自适应变形镜”实时抹平大气湍流抖动。',
    inGameLink: '云团逼近前改接邻星可触发「无缝热切换」连击；遇太阳耀斑大气湍流按 Q 启动 AO 稳像，瞬间 2× 飙至 20 Gbps！',
    diagramSvg: `<svg viewBox="0 0 280 90" xmlns="http://www.w3.org/2000/svg"><path d="M24 44 Q46 32 68 44 T112 44" fill="none" stroke="#fbbf24" stroke-width="2"/><rect x="128" y="20" width="22" height="48" rx="2" fill="#112a2e" stroke="#2dd4bf" stroke-width="1.8"/><line x1="154" y1="44" x2="256" y2="44" stroke="#5eead4" stroke-width="2.6"/><text x="26" y="72" fill="#fde68a" font-size="9.5">畸变波前</text><text x="118" y="14" fill="#99f6e4" font-size="9.5">AO 变形镜</text><text x="176" y="72" fill="#5eead4" font-size="9.5">20 Gbps 稳像直连</text></svg>`,
  },
];

export function getCodexById(id: string): CodexEntry | undefined {
  return CODEX_ENTRIES.find((c) => c.id === id);
}
