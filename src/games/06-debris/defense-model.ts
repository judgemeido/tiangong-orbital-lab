/**
 * 空间碎片防护教学模型。
 *
 * 本模块中的公式均为游戏抽象，用于展示变量之间的定性关系；不是工程
 * 设计、任务规划或真实航天器防护/轨道计算工具。
 */

export interface PressureConnection {
  /** 相连舱段的 ID。 */
  a: string;
  b: string;
}

export interface PressureSimulationInput {
  /** 各舱段初始压力，单位 kPa。 */
  initialPressureKpa: Record<string, number>;
  /** 受损并向外泄漏的舱段 ID。 */
  breachedCompartments: string[];
  /** 已隔离舱段 ID；隔离会阻断舱段间的压力传播。 */
  isolatedCompartments?: string[];
  /** 未隔离舱段之间的连通关系（例如舱门仍开启）。 */
  connections?: PressureConnection[];
  /** 每步受损舱段直接损失的压力，单位 kPa。 */
  leakKpaPerStep?: number;
  /** 每步连通舱段压力趋同的比例，范围 0–1。 */
  propagationRate?: number;
  /** 模拟步数。 */
  steps: number;
}

export interface PressureSimulationResult {
  /** 模拟结束时各舱段压力，单位 kPa。 */
  compartmentPressureKpa: Record<string, number>;
  /** 所有舱段压力的算术平均值，单位 kPa。 */
  stationAveragePressureKpa: number;
}

/**
 * 估算太阳翼 feather 角对应的有效投影面积比例。
 * 0° 表示正对来流，90° 表示边缘朝向来流；下限用于避免游戏中面积归零。
 */
export function getSolarArrayProjectedAreaRatio(
  featherAngleDeg: number,
  minimumRatio = 0.05,
): number {
  const angleRad = (featherAngleDeg * Math.PI) / 180;
  const floor = clamp(minimumRatio, 0, 1);
  return Math.max(Math.abs(Math.cos(angleRad)), floor);
}

/**
 * 模拟碰撞后失压及舱段隔离效果。每一步先施加破口泄漏，再让未隔离且
 * 相连的舱段按 propagationRate 部分趋同。该离散过程仅用于教学演示。
 */
export function simulateCompartmentPressure(
  input: PressureSimulationInput,
): PressureSimulationResult {
  const pressure = { ...input.initialPressureKpa };
  const compartmentIds = Object.keys(pressure);
  const isolated = new Set(input.isolatedCompartments ?? []);
  const breached = new Set(input.breachedCompartments);
  const links = input.connections ?? [];
  const steps = Math.max(0, Math.floor(input.steps));
  const leak = Math.max(0, input.leakKpaPerStep ?? 8);
  const rate = clamp(input.propagationRate ?? 0.25, 0, 1);

  for (let step = 0; step < steps; step += 1) {
    for (const id of breached) {
      if (id in pressure && !isolated.has(id)) {
        pressure[id] = Math.max(0, pressure[id] - leak);
      }
    }

    const changes: Record<string, number> = Object.fromEntries(
      compartmentIds.map((id) => [id, 0]),
    );
    for (const { a, b } of links) {
      if (!(a in pressure) || !(b in pressure) || isolated.has(a) || isolated.has(b)) {
        continue;
      }
      const transfer = ((pressure[a] - pressure[b]) * rate) / 2;
      changes[a] -= transfer;
      changes[b] += transfer;
    }
    for (const id of compartmentIds) {
      pressure[id] = Math.max(0, pressure[id] + changes[id]);
    }
  }

  const stationAveragePressureKpa = compartmentIds.length
    ? compartmentIds.reduce((sum, id) => sum + pressure[id], 0) / compartmentIds.length
    : 0;
  return { compartmentPressureKpa: pressure, stationAveragePressureKpa };
}

export interface ShieldImpactInput {
  /** 碎片质量，单位 kg。 */
  massKg: number;
  /** 相对撞击速度，单位 km/s。 */
  relativeSpeedKmPerSec: number;
  /** 游戏设定的盾体吸收能量容量，单位 J。 */
  shieldCapacityJ: number;
}

export interface ShieldImpactResult {
  impactEnergyJ: number;
  absorbedEnergyJ: number;
  residualEnergyJ: number;
  penetrates: boolean;
}

/**
 * 用动能与设定的吸收容量比较，演示微小碎片撞击的吸收/穿透结果。
 * 盾体容量是游戏参数，不代表任何真实材料或防护结构性能。
 */
export function simulateShieldImpact(input: ShieldImpactInput): ShieldImpactResult {
  const massKg = Math.max(0, input.massKg);
  const speedMPerSec = Math.max(0, input.relativeSpeedKmPerSec) * 1000;
  const capacityJ = Math.max(0, input.shieldCapacityJ);
  const impactEnergyJ = 0.5 * massKg * speedMPerSec ** 2;
  const absorbedEnergyJ = Math.min(impactEnergyJ, capacityJ);
  const residualEnergyJ = Math.max(0, impactEnergyJ - absorbedEnergyJ);

  return {
    impactEnergyJ,
    absorbedEnergyJ,
    residualEnergyJ,
    penetrates: residualEnergyJ > 0,
  };
}

/**
 * 估算切向 Δv 经过一段时间产生的沿轨相位间距：距离约为 3·|Δv|·t。
 * 这是小扰动、近圆轨道情形的游戏教学近似，不是精确轨道传播。
 */
export function estimatePhasingSafetyDistanceM(
  deltaVMPerSec: number,
  timeSeconds: number,
): number {
  return 3 * Math.abs(deltaVMPerSec) * Math.max(0, timeSeconds);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
