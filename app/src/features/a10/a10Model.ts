/**
 * 零跑 A10（2026 款）车型档案与补能/续航估算模型。
 * 参数来源：零跑官网 A10 参数配置页、公开报道与易车配置表（2026 年 12 月整理）。
 * 所有计算均为估算，实际以车辆状态、充电桩与官方数据为准。
 */

export interface A10Trim {
  id: string;
  name: string;
  priceWan: number;
  batteryKwh: number;
  cltcKm: number;
  motorKw: number;
  zeroToHundredS: number;
  /** 直流快充 30%-80% 官方参考时间（分钟） */
  dc30to80Min: number;
  /** 交流慢充 30%-80% 官方参考时间（小时） */
  ac30to80Hours: number;
  /** 百公里电耗（kWh/100km，公开配置表） */
  consumptionKwhPer100Km: number;
  lidar: boolean;
  tag: string;
}

export const A10_TRIMS: readonly A10Trim[] = [
  { id: '403-shuxiang', name: '403 舒享版', priceWan: 6.58, batteryKwh: 39.8, cltcKm: 403, motorKw: 70, zeroToHundredS: 12.2, dc30to80Min: 30, ac30to80Hours: 4, consumptionKwhPer100Km: 10.7, lidar: false, tag: '入门即标配' },
  { id: '403-yuexiang', name: '403 悦享版', priceWan: 6.98, batteryKwh: 39.8, cltcKm: 403, motorKw: 70, zeroToHundredS: 12.2, dc30to80Min: 30, ac30to80Hours: 4, consumptionKwhPer100Km: 10.7, lidar: false, tag: '城市通勤' },
  { id: '505-yuexiang', name: '505 悦享版', priceWan: 7.68, batteryKwh: 53, cltcKm: 505, motorKw: 90, zeroToHundredS: 10.6, dc30to80Min: 16, ac30to80Hours: 5, consumptionKwhPer100Km: 11.3, lidar: false, tag: '均衡之选' },
  { id: '505-lidar', name: '505 激光雷达版', priceWan: 8.68, batteryKwh: 53, cltcKm: 505, motorKw: 90, zeroToHundredS: 10.6, dc30to80Min: 16, ac30to80Hours: 5, consumptionKwhPer100Km: 11.3, lidar: true, tag: '车位到车位' },
  { id: '505s', name: '505S', priceWan: 9.28, batteryKwh: 53, cltcKm: 505, motorKw: 90, zeroToHundredS: 10.6, dc30to80Min: 16, ac30to80Hours: 5, consumptionKwhPer100Km: 11.3, lidar: true, tag: '2026 年 10 月新增' },
] as const;

export const DEFAULT_TRIM_ID = '505-lidar';

export const A10_COLORS = [
  { id: 'acorn', name: '橡果棕', hex: '#8A6A4F', note: '温暖大地色' },
  { id: 'seaweed', name: '海苔绿', hex: '#6C7A5B', note: '自然森系' },
  { id: 'berry', name: '莓莓蓝', hex: '#6F8FB3', note: '清爽果味蓝' },
  { id: 'tundra', name: '苔原灰', hex: '#8C918E', note: '冷静中性灰' },
  { id: 'galaxy', name: '星河银', hex: '#C8CCD0', note: '金属质感银' },
  { id: 'morgan', name: '摩根粉', hex: '#D5A0AD', note: '柔和复古粉' },
] as const;

export const A10_HIGHLIGHTS: readonly { title: string; value: string }[] = [
  { title: '车身尺寸', value: '4270 × 1810 × 1635 mm' },
  { title: '轴距', value: '2605 mm · 5 门 5 座' },
  { title: '后备箱', value: '602 L / 放倒后排 1549 L' },
  { title: '下沉储物舱', value: '106 L 可冲洗' },
  { title: '电池', value: '39.8 / 53 kWh 磷酸铁锂' },
  { title: '电机', value: '70 / 90 kW 前置前驱 · 150 N·m' },
  { title: '快充', value: '30%-80% 最快 16 分钟（最高 133 kW）' },
  { title: '座舱', value: '骁龙 8295 + 14.6 英寸 2.5K 中控屏' },
  { title: '智驾', value: '激光雷达版配骁龙 8650 · 车位到车位' },
  { title: '操控', value: '最小转弯半径 5.1 m · 离地间隙 175 mm' },
] as const;

export function findTrim(id: string | undefined): A10Trim {
  return A10_TRIMS.find(trim => trim.id === id) ?? A10_TRIMS.find(trim => trim.id === DEFAULT_TRIM_ID)!;
}

/** 根据车型字段判断是否为 A10；用于展示识别状态，不阻断其他车型使用工具。 */
export function isA10Vehicle(vehicle?: { model?: string; carType?: string; nickname?: string } | null): boolean {
  if (!vehicle) return false;
  return /A10/i.test([vehicle.model, vehicle.carType].filter(Boolean).join(' '));
}

/** 根据车况显示的续航与电量粗略推断电池版本（仅作默认配置，可手动改）。 */
export function guessTrimId(rangeKm: number | null | undefined, soc: number | null | undefined): string {
  if (!rangeKm || !soc || soc < 15) return DEFAULT_TRIM_ID;
  const fullRange = rangeKm / (soc / 100);
  const nearest = A10_TRIMS.reduce((best, trim) =>
    Math.abs(trim.cltcKm - fullRange) < Math.abs(best.cltcKm - fullRange) ? trim : best, A10_TRIMS[0]);
  // 同续航优先推荐 505 激光雷达版（默认主推配置）或 403 悦享版。
  const preferred = A10_TRIMS.find(trim => trim.cltcKm === nearest.cltcKm && trim.id === (nearest.cltcKm === 403 ? '403-yuexiang' : '505-lidar'));
  return (preferred ?? nearest).id;
}

export function clampSoc(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** 从 a% 充到 b% 需要充入的电池电量（kWh，未计充电损耗） */
export function energyBetween(trim: A10Trim, fromSoc: number, toSoc: number): number {
  const low = Math.min(clampSoc(fromSoc), clampSoc(toSoc));
  const high = Math.max(clampSoc(fromSoc), clampSoc(toSoc));
  return (high - low) / 100 * trim.batteryKwh;
}

/** 剩余续航的两种口径：按 CLTC 比例折算；按官方百公里电耗折算。 */
export function estimateRemainingRange(trim: A10Trim, soc: number): { cltcKm: number; byConsumptionKm: number } {
  const percent = clampSoc(soc);
  const usableKwh = percent / 100 * trim.batteryKwh;
  return {
    cltcKm: trim.cltcKm * percent / 100,
    byConsumptionKm: usableKwh / trim.consumptionKwhPer100Km * 100,
  };
}

/** 官方 30%-80% 窗口折算出的平均直流充电功率（kW） */
export function averageDcPowerKw(trim: A10Trim): number {
  const windowKwh = trim.batteryKwh * 0.5;
  return windowKwh / (trim.dc30to80Min / 60);
}

export type ChargeMode = 'ac' | 'dc';

export interface ChargeInput {
  trim: A10Trim;
  fromSoc: number;
  toSoc: number;
  mode: ChargeMode;
  /** 交流：充电桩额定功率（kW）；直流：充电桩最大输出功率（kW） */
  pileKw: number;
  /** 充电效率 0-1，交流默认 0.9，直流默认 0.92 */
  efficiency: number;
  /** 电价（元/kWh） */
  pricePerKwh: number;
}

export interface ChargeEstimate {
  addedKwh: number;
  gridKwh: number;
  minutes: number;
  costYuan: number;
  effectivePowerKw: number;
  isOfficialWindow: boolean;
  /** 本次估算是否直接采用了官方 30%-80% 参考时间（桩功率需达到测试条件） */
  usesOfficialTime: boolean;
  officialMinutes: number;
}

/**
 * 补能估算：
 * - 交流：时间 = 充入电量 ÷（桩功率 × 效率）；
 * - 直流：以官方 30%-80% 时间折算平均功率，再受充电桩最大功率封顶；
 * - 费用 = 充入电量 ÷ 效率 × 电价。
 */
export function estimateCharge(input: ChargeInput): ChargeEstimate {
  const { trim, mode, efficiency, pricePerKwh } = input;
  const low = Math.min(clampSoc(input.fromSoc), clampSoc(input.toSoc));
  const high = Math.max(clampSoc(input.fromSoc), clampSoc(input.toSoc));
  const addedKwh = (high - low) / 100 * trim.batteryKwh;
  const eff = Math.min(1, Math.max(0.5, efficiency));
  const pileKw = input.pileKw > 0 ? input.pileKw : mode === 'ac' ? 7 : 120;
  const officialMinutes = mode === 'ac' ? trim.ac30to80Hours * 60 : trim.dc30to80Min;
  const officialAcWindow = mode === 'ac' && pileKw >= 7;
  const officialDcWindow = mode === 'dc' && pileKw >= averageDcPowerKw(trim);
  const isOfficialWindow = low === 30 && high === 80;
  let effectivePowerKw: number;
  let minutes: number;
  if (mode === 'ac') {
    effectivePowerKw = pileKw * eff;
    minutes = addedKwh / effectivePowerKw * 60;
  } else {
    effectivePowerKw = Math.min(averageDcPowerKw(trim), pileKw);
    minutes = addedKwh / effectivePowerKw * 60;
  }
  const gridKwh = addedKwh / eff;
  const usesOfficialTime = isOfficialWindow && (officialAcWindow || officialDcWindow);
  return {
    addedKwh,
    gridKwh,
    // 只有桩功率足以达到官方测试条件时，30%-80% 才直接采用官方参考时间。
    minutes: usesOfficialTime ? officialMinutes : minutes,
    costYuan: gridKwh * Math.max(0, pricePerKwh),
    effectivePowerKw,
    isOfficialWindow,
    usesOfficialTime,
    officialMinutes,
  };
}

export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 分钟';
  const total = Math.round(minutes);
  if (total < 60) return total + ' 分钟';
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? hours + ' 小时 ' + rest + ' 分钟' : hours + ' 小时';
}

export const AC_POWER_OPTIONS = [3.5, 7, 11] as const;
export const DC_POWER_OPTIONS = [60, 120, 180, 240] as const;
export const ELECTRICITY_PRICE_PRESETS: readonly { label: string; price: number }[] = [
  { label: '家充谷电', price: 0.3 },
  { label: '家充平电', price: 0.6 },
  { label: '公共快充', price: 1.2 },
  { label: '高速快充', price: 1.8 },
] as const;

export const A10_TABS = [
  ['status', '车况'], ['battery', '电池'], ['charge', '补能'], ['use', '用车'], ['trim', '选配'],
] as const;

export type A10Tab = typeof A10_TABS[number][0];

export type A10ChargeState = 'unplugged' | 'plugged' | 'charging' | 'done' | 'unknown';

export const CHARGE_STATE_LABELS: Record<A10ChargeState, string> = {
  unplugged: '未插枪', plugged: '已插枪', charging: '充电中', done: '充电完成', unknown: '状态未知',
};

export function chargeTypeLabel(type: 'ac' | 'dc' | null | undefined): string {
  return type === 'dc' ? '直流快充' : type === 'ac' ? '交流慢充' : '未识别';
}

export interface BatterySnapshotInput {
  soc: number | null;
  capacityKwh: number;
  temperatureC: number | null;
  heating?: boolean | null;
  voltageV: number | null;
  currentA: number | null;
  charging: A10ChargeState;
  /** 车况/云端直接给出的充电功率（kW） */
  powerKw?: number | null;
}

export interface BatterySnapshot {
  /** 当前电量对应的电池能量（kWh） */
  packKwh: number | null;
  /** 充到 100% 还差的电量（kWh） */
  toFullKwh: number | null;
  /** 由车况或电压 × 电流折算的功率（kW） */
  powerKw: number | null;
  /** 电流方向：充电 / 放电 / 静置 / 未上报 */
  currentLabel: string;
  /** 电池温度状态：正常 / 偏低 / 偏高 / 加热中 / 未上报 */
  temperatureLabel: string;
}

/**
 * 电池信息汇总：把车况里的电量、容量、温度、电压、电流整理成页面可直接展示的口径。
 * 电压与电流缺一不可时才由 V×I 折算功率；LFP 电池以 0–45°C 作为常规温度区间。
 */
export function batterySnapshot(input: BatterySnapshotInput): BatterySnapshot {
  const soc = input.soc == null ? null : clampSoc(input.soc);
  const packKwh = soc == null ? null : soc / 100 * input.capacityKwh;
  const toFullKwh = soc == null ? null : (100 - soc) / 100 * input.capacityKwh;
  const measuredKw = input.voltageV != null && input.currentA != null ? Math.abs(input.voltageV * input.currentA) / 1000 : null;
  const powerKw = input.powerKw != null ? input.powerKw : measuredKw;
  const currentLabel = input.currentA == null ? '未上报'
    : Math.abs(input.currentA) < 0.3 ? '静置'
    : input.currentA < 0 ? '充电' : '放电';
  const temperatureLabel = input.heating === true ? '加热中'
    : input.temperatureC == null ? '未上报'
    : input.temperatureC < 0 ? '偏低'
    : input.temperatureC > 45 ? '偏高' : '正常';
  return { packKwh, toFullKwh, powerKw, currentLabel, temperatureLabel };
}

export type TireStatus = 'normal' | 'low' | 'high' | 'missing';

export const TIRE_POSITIONS = ['左前', '右前', '左后', '右后'] as const;

export const TIRE_STATUS_LABELS: Record<TireStatus, string> = {
  normal: '正常', low: '偏低', high: '偏高', missing: '未上报',
};

export function tireStatus(kpa: number | null | undefined, min: number, max: number): TireStatus {
  if (kpa == null) return 'missing';
  return kpa < min ? 'low' : kpa > max ? 'high' : 'normal';
}
