import type { GameId, GameMeta } from './game-interface';

/**
 * Lightweight eager metadata registry for all 8 space station modules.
 * Allows the Hub, QuickDock, and Codex to render immediately while the heavy
 * simulation/canvas code of each game is code-split and lazy-loaded on demand.
 */
export const GAME_METAS: GameMeta[] = [
  {
    id: 'docking',
    number: '01',
    shortTitle: '交会对接',
    title: '轨道交会对接',
    enTitle: 'ORBITAL DOCKING',
    moduleName: '前向对接口',
    genre: '惯性物理微操',
    tagline: '微重力无阻力下用RCS冷气推进完成毫米级对准',
    accent: '#38bdf8',
    hubAnchor: { x: 0.5, y: 0.22 },
    briefingSteps: [
      {
        title: '掌握微重力惯性滑行',
        desc: '低地球轨道几乎没有空气阻力，点喷加速后飞船会保持匀速漂移，接近目标前务必按 S 提前反向制动。',
      },
      {
        title: '校准 COAS 光学靶心',
        desc: '观察顶部 COAS 十字瞄准靶与绿色走廊，用 A/D 修正上下偏移、Q/E 调平姿态，将误差收拢到绿区。',
      },
      {
        title: '毫米级低速软捕获',
        desc: '以 ≤ 0.25 m/s、偏移 ≤ 14px、偏角 ≤ 7° 轻触对接环触发 12 组锁钩锁紧；超速猛撞会损坏对接口。',
      },
    ],
    controlsHint: 'W/S 前进反推 · A/D 上下平移 · Q/E 旋转 · Space 阻尼(SAS) · 方向键/底部按钮均可操作',
    levels: [
      {
        index: 0,
        name: '标准终近对接',
        subtitle: '静止目标 · 充足燃料 · 惯性制动教学',
        objective: '沿绿色安全走廊缓慢逼近前向对接口，相对速度 ≤ 0.25 m/s、偏角 ≤ 7° 完成软捕获',
      },
      {
        index: 1,
        name: '燃料受限漂移',
        subtitle: '65% 推进剂 · 初始横向漂移与偏航角',
        objective: '在 65% 燃料上限内消除初始偏航与横向漂移，采用“小脉冲+滑行”完成节能对接',
      },
      {
        index: 2,
        name: '地影区应急对接',
        subtitle: '地影暗光 · 探照灯照明 · 微幅滚摆与推力微扰',
        objective: '借助探照灯光锥在地影黑夜中锁定微幅摆动的对接口，克服喷口耦合微扰完成应急对接',
      },
    ],
    codexIds: ['docking-inertia', 'docking-coas', 'docking-rcs'],
  },
  {
    id: 'solar',
    number: '02',
    shortTitle: '太阳翼能源',
    title: '太阳翼追日调度',
    enTitle: 'SOLAR WING & ECLIPSE',
    moduleName: '双太阳翼/能源总线',
    genre: '实时能源策略',
    tagline: '驾驭90分钟昼夜地影期与余弦追日定律保障全站供电',
    accent: '#f59e0b',
    hubAnchor: { x: 0.17, y: 0.22 },
    briefingSteps: [
      {
        title: '余弦追日最大化发电',
        desc: '拖拽画面、拖动滑块或按 A/D 旋转双太阳翼，使帆板法线正对入射阳光（P = Pmax·cos θ），阳照期尽快蓄满电池。',
      },
      {
        title: '地影期分级卸载配电',
        desc: '观察左侧轨道图进入地球本影的倒计时。地影期光伏发电归零，及时关闭 P3 科研/P2 测控，誓保 P1 环控生保不断电！',
      },
      {
        title: '耀斑预警一键顺桨',
        desc: '遭遇 CME 太阳耀斑预警时，4 秒内将太阳翼侧对阳光（|cos θ| < 0.22）或按 Space 一键顺桨，风暴过后立即恢复追日。',
      },
    ],
    controlsHint: '画面拖拽 或 A/D / ←→ 旋翼 · Q/E 切换 P2/P3 负载 · Space 一键顺桨 · C 自动微调',
    levels: [
      {
        index: 0,
        name: '常规昼夜循环',
        subtitle: '2个轨道周期 · 阳照余弦蓄能与地影保电',
        objective: '完成 2 圈轨道昼夜轮转，旋转双翼追踪太阳为锂电池蓄能，地影期合理卸载保 P1 生保',
      },
      {
        index: 1,
        name: '重载科研窗口',
        subtitle: '高功耗科研柜 · 舱体阴影遮挡优化',
        objective: '避开舱体动态阴影遮挡，阳照期全力运行 P3 科学实验柜冲击 ≥ 220 科研分，地影期护航生保',
      },
      {
        index: 2,
        name: '太阳耀斑防护',
        subtitle: '剧烈昼夜交替 · 2波 CME 耀斑顺桨避险',
        objective: '在 2 波太阳耀斑抵达前将双翼顺桨（|cos θ| < 0.22）规避过载损毁，随后迅速恢复追日供电',
      },
    ],
    codexIds: ['solar-eclipse', 'solar-cosine', 'solar-flare'],
  },
  {
    id: 'eva',
    number: '03',
    shortTitle: '舱外漫步',
    title: '舱外 EVA 太空漫步',
    enTitle: 'EVA TETHER WALK',
    moduleName: '气闸舱外表面',
    genre: '物理系绳攀爬',
    tagline: '在+120°C/-100°C极端温差与安全绳约束下完成舱外抢修',
    accent: '#22d3ee',
    hubAnchor: { x: 0.08, y: 0.44 },
    briefingSteps: [
      {
        title: '无重力扶手攀爬与安全绳',
        desc: '用 WASD/方向键（或按住画面拖动方向）点喷微推滑行；靠近黄色扶手按 Space 抓稳制动。安全绳拉满时会自动拉回，靠近新锚环按 C（或点击锚环）可转挂延长作业半径。',
      },
      {
        title: '跨越明暗交界线控温',
        desc: '阳光直射面达 +120°C、背阴阴影区低至 -100°C。按 Q 制冷、X 平衡、E 加热（或点击底部控制台），维持宇航服核心温度在绿色安全区间。',
      },
      {
        title: '故障抢修与返航气闸',
        desc: '靠近电弧闪烁的故障节点，长按 Space（或长按节点/修复键）约 1.8 秒完成更换；修复全部节点后迅速返回发光的绿色气闸舱门。',
      },
    ],
    controlsHint:
      'WASD/方向键 微推移动 ｜ Space 抓扶手/长按维修 ｜ Q 制冷 / X 平衡 / E 加热 ｜ C 挂扣锚点 ｜ 鼠标可直接点击锚点或长按推进',
    levels: [
      {
        index: 0,
        name: '气闸舱外巡检',
        subtitle: '掌握扶手抓握、安全绳转挂与舱外维修',
        objective: '沿扶手前往 2 处故障传感器长按修复，完成后返回绿色气闸舱门',
      },
      {
        index: 1,
        name: '明暗交界线抢修',
        subtitle: '+120°C 阳照与 -100°C 阴影热控切换',
        objective: '切换液冷制冷/加热模式，横跨明暗交界线修复 2 处节点并返航',
      },
      {
        index: 2,
        name: '微流星撞击堵漏',
        subtitle: '移动晨昏线、全舱锚点接力与限时抢修',
        objective: '多锚点接力修复上下桁架共 3 处破损点，并在氧气耗尽前返回气闸',
      },
    ],
    codexIds: ['eva-tether', 'eva-thermal', 'eva-airlock'],
  },
  {
    id: 'robotic-arm',
    number: '04',
    shortTitle: '空间机械臂',
    title: '空间机械臂载荷转位',
    enTitle: 'ROBOTIC ARM TRANSFER',
    moduleName: '舱外大机械臂',
    genre: '逆运动学精准操控',
    tagline: '控制多关节空间臂平滑抑制惯性振摆，实现“尺蠖”跨舱爬行',
    accent: '#a78bfa',
    hubAnchor: { x: 0.65, y: 0.30 },
    briefingSteps: [
      {
        title: '逆运动学末端牵引',
        desc: '用鼠标拖动发光目标十字（或使用 WASD/方向键）牵引机械臂末端移动；按 Q 可切换肘部拱起姿态，灵活绕开舱外天线与散热翼。',
      },
      {
        title: '平滑抑振控制应力',
        desc: '微重力下重型实验载荷仍具有显著惯性！急拉猛甩会引发机械臂弹性弯曲与关节应力飙升（绿→琥珀→红），匀速缓慢牵引即可保持低应力拿满 3★。',
      },
      {
        title: '载荷捕获与尺蠖爬行',
        desc: '靠近金色实验载荷按 Space 抓取/对接；第 3 关需先将空载末端对准中转适配器 A2 按 E（或 Shift）切换锚定基座，跨舱触达远端工位！',
      },
    ],
    controlsHint:
      '鼠标拖拽目标十字 / WASD 移控末端 ｜ Space 抓取/释放载荷 ｜ E/Shift 尺蠖切换基座 ｜ Q 切换肘部姿态',
    levels: [
      {
        index: 0,
        name: '暴露载荷精准转位',
        subtitle: '逆运动学牵引与微重力柔性抑振入门',
        objective: '抓取工位 A 的科学实验载荷箱，低速平稳转位对接至目标槽位 B',
      },
      {
        index: 1,
        name: '绕障精细搬运',
        subtitle: 'S 波段天线与热控辐射翼安全走廊作业',
        objective: '平滑绕过中继天线与辐射散热翼，避免碰撞并低应力送达槽位 B',
      },
      {
        index: 2,
        name: '尺蠖式跨舱爬行',
        subtitle: '双端对称机构交替锚定实现跨舱作业',
        objective: '先将自由端对准中转适配器 A2 按 E 切换基座，再跨舱抓取载荷送入接口 B',
      },
    ],
    codexIds: ['arm-kinematics', 'arm-inchworm', 'arm-flex-inertia'],
  },
  {
    id: 'eclss',
    number: '05',
    shortTitle: '环控生保',
    title: '环控生保化学闭环',
    enTitle: 'LIFE SUPPORT LOOP (ECLSS)',
    moduleName: '核心舱生保段',
    genre: '化学管网动态平衡',
    tagline: '调度电解制氧、萨巴蒂尔反应釜与水回收，守住人类生存绿区',
    accent: '#22c55e',
    hubAnchor: { x: 0.5, y: 0.78 },
    briefingSteps: [
      {
        title: '守住三大生命体征绿区',
        desc: '乘组持续消耗 O₂ 并排出 CO₂ 与水汽。动态调节 4 套生保装置功率，确保氧分压 19.5–23.5 kPa、CO₂ < 0.60 kPa、净水 > 20%。',
      },
      {
        title: '打通萨巴蒂尔化学闭环',
        desc: '电解制氧槽消耗纯水并产生 H₂；分子筛捕获的 CO₂ 与 H₂ 进入萨巴蒂尔反应釜，重新合成 2H₂O 回注净水箱！',
      },
      {
        title: '应对代谢峰值与供电限额',
        desc: '太空健身时代谢飙升且分子筛会饱和，点击“滤芯再生”恢复吸附；六人轮换受 100 kW 总功率上限与催化剂过热约束。',
      },
    ],
    controlsHint: '点击设备或底部按键调档 · Q/A 制氧 · W/S 除碳 · E/D 萨巴 · T/G 水循 · Space 维护再生',
    levels: [
      {
        index: 0,
        name: '三人常态驻留',
        subtitle: '45秒常态化学闭环平衡',
        objective: '平衡 4 大生保子系统，使 O₂ (19.5–23.5 kPa)、CO₂ (< 0.60 kPa) 与净水 (> 20%) 全程安全',
      },
      {
        index: 1,
        name: '太空健身代谢峰值',
        subtitle: '55秒运动代谢冲击与滤芯再生',
        objective: '抵御太空健身引发的 O₂/CO₂ 波动，并在分子筛饱和时及时点击“滤芯再生”',
      },
      {
        index: 2,
        name: '六人乘组轮换满载',
        subtitle: '65秒双倍负荷 + 100kW母线限额',
        objective: '在 100 kW 供电上限内调度六人轮换满载，防止萨巴蒂尔催化剂过热并守住生命绿区',
      },
    ],
    codexIds: ['eclss-electrolysis', 'eclss-sabatier', 'eclss-water-cycle'],
  },
  {
    id: 'debris',
    number: '06',
    shortTitle: '碎片避碰',
    title: '空间碎片避碰与轨道机动',
    enTitle: 'DEBRIS AVOIDANCE',
    moduleName: '测控与推进舱',
    genre: '轨道雷达策略',
    tagline: '预判7.8 km/s碎片交会窗口，实施Δv霍曼升轨/降轨规避',
    accent: '#f43f5e',
    hubAnchor: { x: 0.83, y: 0.78 },
    briefingSteps: [
      {
        title: '观察雷达交会窗口与预警盒',
        desc: '右侧来袭碎片正以 10–14 km/s 相对速度迫近。红色盒为高危碰撞包络，黄色盒为警戒错开带，绿色虚线为空间站未来 8 秒预测轨迹。',
      },
      {
        title: '提前施加 ±Δv 脉冲并圆化稳态',
        desc: '轨道机动存在惯性延迟！按 W/↑ 升轨或 S/↓ 降轨提前变轨，待绿色预测线安全绕过红盒后，按 Space 圆化平飞停靠在目标高度。',
      },
      {
        title: '节约推进剂并抗御大气衰减',
        desc: '减少反复折返可大幅节省 Δv 推进剂；关卡 3 太阳风暴会加剧高层大气阻力，务必定期 +Δv 再抬升严防跌破 380 km 红线！',
      },
    ],
    controlsHint: 'W / ↑ 升轨 (+Δv) · S / ↓ 降轨 (-Δv) · Space 轨道圆化平飞 · 点击雷达上下区域亦可点火',
    levels: [
      {
        index: 0,
        name: '单星高危交会',
        subtitle: '42秒霍曼变轨避碰入门',
        objective: '预判 5 批单星高危交会，提前 ±Δv 变轨并圆化稳态，守住 380–425 km 走廊',
      },
      {
        index: 1,
        name: '碎片云密集过境',
        subtitle: '52秒多高度碎片群连续穿越',
        objective: '规划升轨/降轨顺序高效穿越密集碎片云，兼顾零红盒侵入与推进剂余量',
      },
      {
        index: 2,
        name: '太阳风暴大气衰减',
        subtitle: '60秒地磁暴阻力衰减 + 再抬升',
        objective: '对抗太阳风暴导致的高层大气沉降，穿行碎片云并定期 +Δv 再抬升守住 380 km 底线',
      },
    ],
    codexIds: ['debris-kinetic', 'debris-hohmann', 'debris-drag'],
  },
  {
    id: 'botany',
    number: '07',
    shortTitle: '太空植物',
    title: '微重力太空植物工坊',
    enTitle: 'MICROGRAVITY BOTANY',
    moduleName: '问天生物生态柜',
    genre: '微生态策略培育',
    tagline: '调控红蓝LED光谱、毛细滴灌与强制气流，完成太空从种子到种子培育',
    accent: '#4ade80',
    hubAnchor: { x: 0.27, y: 0.52 },
    briefingSteps: [
      {
        title: '向光性定向 + 红蓝光谱',
        desc: '失重下植物失去重力方向感，移动顶部 LED 灯架以向光性引导茎尖生长；营养期偏蓝光(450nm)，开花结籽期切红光(660nm)。',
      },
      {
        title: '多孔基质毛细微量滴灌',
        desc: '将根部湿度保持在 45%–75% 绿区。切忌短时间狂按滴灌，否则表面张力会形成失重漂浮水球并闷坏根系；点击水球可抽吸回收。',
      },
      {
        title: '强制循环风机破除气膜',
        desc: '微重力没有自然对流，叶片周围易形成缺 CO₂ 的灰白静止边界层；开启风机可吹散气膜恢复光合，但会略微加快水分蒸发。',
      },
    ],
    controlsHint:
      'A/D 或拖动灯架：移灯 ｜ Q/C 或滑块：红蓝光谱 ｜ Space：毛细滴灌 ｜ E：循环风机 ｜ 点击水球：抽吸回收',
    levels: [
      {
        index: 0,
        name: '拟南芥定向萌发',
        subtitle: '向光性引导 + 毛细湿度稳控',
        objective:
          '移动顶部 LED 灯架，利用向光性引导拟南芥茎尖沿绿色光学通道生长，保持湿度 45–75% 培育至 100%',
      },
      {
        index: 1,
        name: '矮秆小麦全周期结穗',
        subtitle: '四阶段光谱切换 + 破除静止边界层',
        objective:
          '萌发/拔节期用蓝光壮苗，抽穗/结籽期切换红光促熟；及时开启循环风机吹散叶片灰白 CO₂ 静止气膜',
      },
      {
        index: 2,
        name: '密闭氧碳共生挑战',
        subtitle: '动态热控蒸发 + 游离水球捕获',
        objective:
          '应对高代谢与舱温波动，及时点击回收漂浮水球、协调光谱与通风，以 >70% 活力收获 100% 成熟种子',
      },
    ],
    codexIds: ['botany-phototropism', 'botany-capillary', 'botany-convection'],
  },
  {
    id: 'zero-g-lab',
    number: '08',
    shortTitle: '天宫实验',
    title: '天宫微重力物理实验室',
    enTitle: 'ZERO-G LAB PUZZLES',
    moduleName: '梦天流体与燃烧柜',
    genre: '天宫课堂物理闯关',
    tagline: '亲手复现水球光学双成像、微重力球形蓝焰与太空控制力矩陀螺',
    accent: '#c084fc',
    hubAnchor: { x: 0.72, y: 0.52 },
    briefingSteps: [
      {
        title: 'L1 水球光学“一正一反”双成像',
        desc: '先向微重力金属环注水成球，获得凸透镜倒立实像；再向球心注入空气泡并调节焦距屏，让外倒像与内正像同时清晰锁入绿环！',
      },
      {
        title: 'L2 微重力球形冷焰平衡',
        desc: '太空中没有浮力，火焰呈淡蓝球体。按 Space 点火后平衡 O₂ 浓度与微气流，既要吹走 CO₂ 废气壳防窒息，又不能气流过猛吹熄火焰。',
      },
      {
        title: 'L3 太空控制力矩陀螺 (CMG)',
        desc: '按住 W 加速中心飞轮提升角动量 L=Iω 增强定轴刚度，再用 A/D 施加进动反力矩抵消扰动，不耗一滴燃料稳住激光锁定 12 秒！',
      },
    ],
    controlsHint:
      '滑块 / 按钮 / 画布拖动直接交互 ｜ L2：Space 点火、G 切换1g对照 ｜ L3：W 提速飞轮、A/D 进动调姿',
    levels: [
      {
        index: 0,
        name: '水球光学双成像',
        subtitle: '天宫课堂凸/凹透镜一正一反实验',
        objective:
          '① 注水成球 → ② 向球心注入气泡 → ③ 调节气泡尺寸与屏距，让外倒像与内正像同时清晰锁入绿环 2.5s',
      },
      {
        index: 1,
        name: '微重力球形冷焰',
        subtitle: '梦天燃烧柜无浮力扩散蓝焰实验',
        objective:
          '按 Space 点火并协调 O₂ 浓度与微气流，维持稳定球形蓝焰将四周 3 组环形温度传感器全部加热至 100%',
      },
      {
        index: 2,
        name: '控制力矩陀螺 CMG',
        subtitle: '角动量定轴性与无推进剂姿控',
        objective:
          '提升飞轮 RPM 增强定轴刚度并施加进动反力矩，抵御 3 波微重力扰动、累计锁定激光 12 秒',
      },
    ],
    codexIds: ['zerog-water-lens', 'zerog-spherical-flame', 'zerog-gyroscope'],
  },
];

export function isValidGameId(id: string): id is GameId {
  return GAME_METAS.some((m) => m.id === id);
}
