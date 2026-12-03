# 天宫·轨道实验室 — Endfield + SpaceX FUI 视觉重构交接文档

> **编写目的**：供后续接手本仓库的 AI 助手或开发者快速了解 **2026-12-04** 对界面样式、核心 Canvas 2D 工具与 `05`–`08` 关卡进行的视觉工程重构、已落地的代码规范以及后续演进方向。

---

## 1. 当前重构方向与核心视觉规范（FUI Standard）

本次重构将界面与 2D 画布从早期的“深蓝渐变 + 发光描边 + 圆角文字底框”风格，统一升级为 **《明日方舟：终末地》工业科幻 + SpaceX 航天测控屏（FUI）** 精密视觉体系，后续改造其他页面或关卡时请继续严格遵守以下规则：

1. **色彩收敛与底图**
   - 画布基底统一为哑光深空炭黑 `#090B0E`，取消发蓝渐变与紫/靛色。
   - 全局 85% 面积保持冷灰/纯白/深炭黑无彩色；主强调色仅使用 **工业黄 `#FFE600`** 与 **冷青 `#38BDF8`**；告警、衰减、阻塞统一使用 **朱红 `#FF3B30`**。
   - 网格、经纬线与轨道弧线统一使用极细 `1px` 线（`rgba(255, 255, 255, 0.08)`）。

2. **安全边距与排版层级**
   - Canvas 坐标系与 `.hud-layer` 强制预留 `24px` 安全边距（`FUI_SAFE_MARGIN = 24` / `--hud-inset: 24px`）。
   - 高度标尺、纬度标尺统一内缩并配 `4px` 刻度短线；在 `1280×800` 等常见视口下需保证标注不与左上角 `目标` 面板、右上角遥测卡或画布节点发生重叠，近右边缘的工程引线需支持自动向内（向左）翻转。
   - HUD 面板（`@arwes/frames` 与 `augmented-ui`）边框收敛至 `1px rgba(255, 255, 255, 0.22)`，背景采用 `rgba(9, 11, 14, 0.75)` + `backdrop-filter: blur(8px)`。
   - 所有动态数值（`.hud-metric-val`）强制使用 `JetBrains Mono` 与 `font-variant-numeric: tabular-nums`，拉开“大字号纯白数值（`#FFFFFF`）”与“小字号 50% 透明度灰标（`rgba(255, 255, 255, 0.5)`）”的层级对比。
   - **重要 CSS 顺序提醒**：`src/main.ts` 中 `endfield-buttons.css` 在 `hud.css` 之后导入，调整 `.hud-metric-val` / `.hud-metric-head` 时必须同步检查 `src/styles/endfield-buttons.css` 的覆盖规则。

3. **Canvas 2D 工程与性能硬规范（零 `shadowBlur`、帧内零 GC）**
   - **禁用 `shadowBlur`**：禁止在 `requestAnimationFrame` 主循环中使用 `shadowBlur`。
   - **消除帧内 GC 分配**：
     - 不在 `render` / `stepSimulation` 中每帧新建 `createRadialGradient` / `createLinearGradient`（静态元素如地球边缘使用离屏 Canvas 仅在尺寸变化时预烘焙）。
     - 预分配 `setLineDash` 使用的虚线数组（复用 `canvas-utils.ts` 中的 `FUI_DASH_*` 常量）。
     - 复用布局矩形（`StageGeom` / `MapRect` / `StageRect`）、临时坐标对象及轨迹/路由缓冲容器。
   - **特定图形语言**：
     - **危险区/衰减区**（雷暴带、电离层延迟、台风浓云、380 km 大气坠毁区、碎片红盒、CBD 高楼）：禁用模糊径向渐变椭圆，改为 `materials.ts` 中的 `getHatchingPattern()` 离屏预生成 45° 斜线阴影 `CanvasPattern` 填充 + 双层细虚线等压轮廓 + CAD `[!]` 告警引线。
     - **零圆角文字底框**：彻底移除画布文字背后的深色 `roundedRect` 胶囊框，改为 45° 折线 + 水平底线的 FUI 工程引线标注（`drawFuiLeader`）或极简水平底线。
     - **目标锁定框**：在卫星、空间站、取景框与关键目标外围叠加 `1px` 四角锁定括号（`drawCornerBrackets`）与微弱雷达刻度环（`drawRadarTickRing`）。
     - **信号与激光束**：采用 `globalCompositeOperation = 'lighter'` 三层叠加绘制（`drawFuiBeam3Layer`：低透明度宽光晕 + `1.2px` 纯白核心线 + `lineDashOffset` 动态数据脉冲）。
     - **中文工程标注**：画布引线、轨道名称、告警条与 HUD 状态角标（`遥测`/`正常`/`预警`/`告警`）统一使用中文表述，保留标准单位符号（`km`、`Gbps`、`ns`、`°N`、`LEO-A`、`SAR`、`IR` 等）。

---

## 2. 本次已完成修改清单

### A. 样式系统与 HUD 外壳
- `src/styles/tokens.css`：基底色改为 `#090B0E`，收敛强调色（`#FFE600` / `#38BDF8` / `#FF3B30`），边框收敛至 `rgba(255, 255, 255, 0.22)`，`--hud-inset` 强制 `24px`，同步设置 `@arwes/frames` 线条为 `1px`。
- `src/styles/hud.css`：`.hud-layer` 与 `.hud-bottom-right` 强制 `24px` 安全边距；任务卡、目标卡、遥测卡、底栏控制舱与科普提示卡全部切换为深色毛玻璃（`rgba(9, 11, 14, 0.75)` + `blur(8px)`）+ `1px` 弱化边框；`.hud-metric-head` / `.hud-metric-val` 强化灰白字阶对比。
- `src/styles/endfield-buttons.css`：`--ef-signal` 统一为 `#ffe600`，修正第 3/4 节中对 `.hud-metric-val` 与 `.hud-metric-head` 的字体/字号覆盖，确保 `JetBrains Mono` 与 `tabular-nums` 生效。
- `src/ui/hud-kit.ts`：`attachArwesFrame` 线宽调整为 `1`，右上角 `STATUS_BADGE` 状态标签改为中文（`遥测` / `正常` / `预警` / `告警`）。

### B. 核心离屏材质与 FUI 公共绘图基元
- `src/core/materials.ts`：
  - 新增 `getHatchingPattern(ctx, strokeColor, spacing, lineWidth, bgColor)`，基于模块级离屏 Canvas 缓存与按 `ctx` 索引的 `WeakMap` 缓存 45° 斜线阴影 `CanvasPattern`（零帧内分配）。
  - 将 `drawBackdropImage`、`drawBakedBackdrop`、`drawCinematicVignette` 的暗角与背景填充色统一为 `#090B0E`。
- `src/core/canvas-utils.ts`：
  - `StarfieldRenderer.draw` 新增 `clearBg = true` 可选参数，并将默认清屏色改为 `#090B0E`。
  - `drawVectorArrow` 去除 `roundRect` 文字底框，改为 FUI 水平底线标注。
  - 导出公共 FUI 基元：`FUI_SAFE_MARGIN`、`FUI_DASH_*` 预分配虚线常量、`drawCornerBrackets`、`drawRadarTickRing`、`drawFuiLeader`、`drawFuiBeam3Layer`。

### C. 已完成重构的关卡模块（`05` / `06` / `07` / `08`）
1. **05 北斗高精度定位**（`src/games/05-eclss/index.ts`）
   - 哑光 `#090B0E` / `#0B0E13` 地图视口 + 左侧 `4px` 纬度刻度尺；CBD 高楼与电离层扰动区改用 45° 斜线阴影填充 + CAD 引线；北斗卫星（中文 `北斗 01`~`06`）配四角锁定括号、雷达刻度环与自动避界工程引线；测距信号改为三层 `'lighter'` 光束；星空图标题移至地图外框上方；移除帧内对象/数组/渐变分配。
2. **06 空间碎片避碰与轨道机动**（`src/games/06-debris/index.ts`）
   - 移除夜间地球渐变底图，改用哑光 `#090B0E` 雷达框并避让顶部 HUD（`rTop` 净空）；`380 km` 大气坠毁带、`425 km` 上限与碎片高危包络采用 45° 斜线阴影填充；天宫站叠加雷达刻度环、四角括号及 FUI 引线；碎片交会预测线（`[!] 预计与 ... 交会`）支持右边缘自动向内翻转并避开 `400 km` 标签；预分配预测轨迹点缓冲消除帧内 GC。
3. **07 星载对地遥感测绘**（`src/games/07-botany/index.ts`）
   - 地形与波段配色收敛为哑光炭黑/冷灰基调 + `#FFFFFF`（RGB）/ `#FFE600`（IR）/ `#38BDF8`（SAR）/ `#FF3B30`（告警）；晨昏夜暗区、台风浓云区与热红外火点/溢油区消除每帧渐变，改用 45° 斜线阴影与双层虚线轮廓；取景框使用三层 `'lighter'` 视线、中心雷达环、四角锁定括号与 FUI 底线提示；全部标注转为中文（`0° 星下点`、`风眼 48m/s` 等），物理剖视面板避让左侧纬度标尺。
4. **08 星地高速激光通信**（`src/games/08-zero-g-lab/index.ts`）
   - 哑光 `#090B0E` 底图 + `1px` 轨道弧线/网格 + 内缩左侧高度标尺（`402 KM · 天宫轨` / `780 KM · LEO-B` / `550 KM · LEO-A` / `100 KM · 大气顶界`）；`ensureEarthCache` 离屏预烘焙锐利 `15px` 大气边缘与自动避让信标的经度刻度尺；雷暴带采用双层 45° 斜线阴影 + CAD 告警引线；天宫主站（复用 `tiangong-hub` 精灵）与中继星叠加四角锁定括号与雷达环；激光束采用 `'lighter'` 三层绘制；地面终端改为极简三角（`△`）/菱形（`◇`）信标；所有画布文案统一中文并实现帧内零 GC。

---

## 3. 验证记录

- **类型检查与生产构建**：执行 `npm.cmd run build`（`tsc --noEmit && vite build`）全部通过，零报错。
- **实时浏览器实测（`1280×800`）**：依次在 `http://localhost:5175/#eclss`（05）、`#debris`（06）、`#botany`（07）、`#zero-g-lab`（08）完成加载与实机截图核查，确认零控制台/运行时错误，所有中文标注、FUI 引线与安全边距清晰无重叠。

---

## 4. 后续 AI 接手方向（Backlog）

1. **将其余关卡统一迁移至本 FUI 规范**：
   - 目前 **01（交会对接）`src/games/01-docking/index.ts`**、**02（太阳翼能源）`src/games/02-solar/index.ts`**、**03（舱外漫步）`src/games/03-eva/index.ts`**、**04（空间机械臂）`src/games/04-robotic-arm/index.ts`** 尚未按本次 FUI 标准重构。
   - 后续重构 `01`–`04` 时，可直接导入 `src/core/canvas-utils.ts` 导出的 FUI 基元与 `src/core/materials.ts` 的 `getHatchingPattern()`，保持同样的色彩收敛、零 `shadowBlur`、零圆角文字底框与帧内零 GC。
2. **中枢总览页与契约同步**：
   - `src/ui/station-hub.ts` 与 `src/styles/shell.css` 仍保留部分原有蓝色渐变与旧版风格；若需全站视觉一致，可同步收敛为 `#090B0E` + `#FFE600` / `#38BDF8` FUI 风格。
   - `specs/tiangong-orbital-lab/contracts/style-contract.yaml` 仍记录早期 `#050A14` / `14px` 规范，后续如需继续驱动设计工作流，建议先同步更新该契约文件。
3. **本地环境小贴士**：
   - Windows PowerShell 执行策略拦截 `.ps1` 脚本时，请统一使用 `npm.cmd` / `npx.cmd`（例如 `npm.cmd run build`）。
