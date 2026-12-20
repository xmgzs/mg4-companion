/**
 * 国内版名爵车况字段 → A10 项目稳定领域模型 CarState 的映射。
 *
 * 映射表（来自 MR Linker / MG Linker 抓包字段）：
 *   battery_pack_prc    → soc（电量百分比）
 *   battery_pack_range  → rangeKm（纯电续航）
 *   driving_range       → 综合续航（无单独字段时兜底）
 *   fuel_level_prc      → fuelPercent（MG4 为纯电，通常为 null）
 *   odometer            → odometer（里程）
 *   interior_temperature→ insideTempC
 *   exterior_temperature→ outsideTempC
 *   chrgng_rmnng_time   → remainingChargeMinutes
 *   charge_status       → charging（充电状态枚举，见下）
 *   speed               → speedKmh
 *   vehicle_battery     → batteryVoltageV（12V 电压，非动力电池；仅作参考）
 *   front/rear_*_tyre_pressure → tirePressureKpa（kPa）
 *   lock / door / boot / ...   → locked / trunkOpen / windowOpen 等
 *   latitude / longitude       → GPS 坐标
 *
 * charge_status 枚举国内版未公开，社区常见约定：0=未插枪 1=充电中 2=充满 3=已插枪未充。
 * 若与实车不符，改 CHARGE_STATUS_MAP 一处即可，不影响 UI。
 */
import type { CarState } from '../types.ts';
import { toBool, toNumber, type Mg4VehicleStatus } from './api.ts';

/** 充电状态映射。数值以抓包核对为准，这里是初始约定。 */
const CHARGE_STATUS_MAP: Record<number, CarState['charging']> = {
  0: 'unplugged',
  1: 'charging',
  2: 'done',
  3: 'plugged',
  4: 'plugged',
};

export function mapChargeStatus(value: unknown): CarState['charging'] {
  const n = toNumber(value);
  if (n === null) return 'unknown';
  return CHARGE_STATUS_MAP[n] ?? 'unknown';
}

/** 判断车辆是否驻车：车速为 0 或缺失（MG4 国内接口不返回挡位）。 */
function parkedFrom(speed: number | null): boolean {
  return speed === null || speed === 0;
}

export function mapMg4State(vehicleId: string, raw: Mg4VehicleStatus, fetchedAt = Date.now()): CarState {
  const soc = toNumber(raw.battery_pack_prc);
  const evRange = toNumber(raw.battery_pack_range);
  const combined = toNumber(raw.driving_range);
  const speed = toNumber(raw.speed);
  const rangeKm = evRange ?? combined;

  const tires = [
    toNumber(raw.front_left_tyre_pressure),
    toNumber(raw.front_right_tyre_pressure),
    toNumber(raw.rear_left_tyre_pressure),
    toNumber(raw.rear_right_tyre_pressure),
  ];

  const doorFlags = [raw.driver_door, raw.passenger_door, raw.rear_left_door, raw.rear_right_door]
    .map(toBool).filter(v => v !== null) as boolean[];
  const anyDoor = toBool(raw.door);
  const doorOpen = anyDoor ?? (doorFlags.length ? doorFlags.some(Boolean) : null);

  const latitude = toNumber(raw.latitude);
  const longitude = toNumber(raw.longitude);
  const reported = toNumber(raw.update_time);
  // 国内接口时间为秒级 epoch；大于 1e12 视为毫秒。
  const reportedAt = reported !== null && reported > 0
    ? (reported > 1_000_000_000_000 ? reported : reported * 1000)
    : null;

  return {
    vehicleId,
    updatedAt: fetchedAt,
    reportedAt,
    freshness: 'fresh',
    soc,
    rangeKm,
    rangeReadings: {
      live: rangeKm,
      ev: rangeKm,
      total: rangeKm,
      fuel: null,
      combined: null,
      evidence: null,
      mode: 'CLTC',
      cycles: { total: null, combined: null },
    },
    fuelPercent: toNumber(raw.fuel_level_prc),
    fuelRangeKm: toNumber(raw.fuel_range),
    locked: toBool(raw.lock),
    trunkOpen: toBool(raw.boot),
    windowOpen: toBool(raw.window),
    sunshadeOpen: null,
    insideTempC: toNumber(raw.interior_temperature),
    outsideTempC: toNumber(raw.exterior_temperature),
    tirePressureKpa: tires,
    charging: mapChargeStatus(raw.charge_status),
    climateOn: toBool(raw.climate),
    isDriving: speed !== null && speed > 0 ? true : parkedFrom(speed) ? false : null,
    parked: parkedFrom(speed),
    odometer: toNumber(raw.odometer),
    speedKmh: speed,
    remainingChargeMinutes: toNumber(raw.chrgng_rmnng_time),
    // 国内接口的 vehicle_battery 是 12V 小电瓶电压，不是动力电池；不填入 batteryVoltageV 以免误导。
    latitude: latitude !== null && Math.abs(latitude) <= 90 ? latitude : null,
    longitude: longitude !== null && Math.abs(longitude) <= 180 ? longitude : null,
  };
}
