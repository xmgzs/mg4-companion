/**
 * 国内版名爵（上汽乘用车）车联网 API 客户端。
 *
 * 接口来源：社区对官方"名爵 APP"的抓包（国内版走斑马 ebanma 体系，与海外 soimt 不互通）。
 * 端点：POST https://mp.ebanma.com/app-mp/vp/1.1/getVehicleStatus
 * 参数：timestamp（毫秒）、token（ACCESS_TOKEN）、vin —— body 明文，无签名。
 *
 * 说明：
 *   - 这些接口未官方公开，随时可能变更；本实现仅用于个人读取本人车辆。
 *   - 每次成功请求都会唤醒车机，务必配合缓存与低频率轮询（见 client.ts），避免耗尽 12V 小电瓶。
 *   - 远控（锁车/空调等）写接口需要 PIN 且逆向资料不开源，本层不实现，留作后续。
 */
import type { Mg4Credentials } from './credentials.ts';

export const MG4_API_BASE = 'https://mp.ebanma.com';
export const VEHICLE_STATUS_PATH = '/app-mp/vp/1.1/getVehicleStatus';

/** 车联网请求失败分类，UI 据此给出不同提示。 */
export type Mg4ErrorKind = 'auth' | 'vehicle' | 'network' | 'response';
export class Mg4ApiError extends Error {
  readonly kind: Mg4ErrorKind;
  readonly httpStatus?: number;
  readonly businessCode?: number;
  constructor(message: string, kind: Mg4ErrorKind, httpStatus?: number, businessCode?: number) {
    super(message);
    this.name = 'Mg4ApiError';
    this.kind = kind;
    this.httpStatus = httpStatus;
    this.businessCode = businessCode;
  }
}

/** 国内版 getVehicleStatus 返回的扁平字段（字段以抓包为准，缺失即留空）。 */
export interface Mg4VehicleStatus {
  // 位置
  latitude?: string | number | null;
  longitude?: string | number | null;
  gps_status?: number | null;
  satellites?: number | null;
  altitude?: number | string | null;
  update_time?: number | string | null;
  // 数值
  fuel_level_prc?: number | null;
  fuel_range?: number | null;
  driving_range?: number | null;
  odometer?: number | null;
  battery_pack_prc?: number | null;
  battery_pack_range?: number | null;
  interior_temperature?: number | null;
  exterior_temperature?: number | null;
  chrgng_rmnng_time?: number | null;
  charge_status?: number | null;
  speed?: number | null;
  vehicle_battery?: number | null;
  front_left_tyre_pressure?: number | null;
  front_right_tyre_pressure?: number | null;
  rear_left_tyre_pressure?: number | null;
  rear_right_tyre_pressure?: number | null;
  // 状态
  lock?: boolean | number | null;
  door?: boolean | number | null;
  driver_door?: boolean | number | null;
  passenger_door?: boolean | number | null;
  rear_left_door?: boolean | number | null;
  rear_right_door?: boolean | number | null;
  boot?: boolean | number | null;
  sunroof?: boolean | number | null;
  window?: boolean | number | null;
  engine?: boolean | number | null;
  charge?: boolean | number | null;
  climate?: boolean | number | null;
  light?: boolean | number | null;
  [key: string]: unknown;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * 从响应中提取车辆状态对象。国内版响应结构存在多种包装（data / result / 直接扁平），
 * 逐一探测以兼容不同 APP 版本；都不会命中时抛出 response 错误。
 */
export function extractStatus(payload: Record<string, unknown>): Mg4VehicleStatus {
  const status = Number(payload._status);
  if (status === 401 || status === 403) throw new Mg4ApiError('凭证已失效，请重新抓取 Token。', 'auth', status);

  const code = Number(payload.code ?? payload.resultCode ?? payload.errcode);
  if (Number.isFinite(code) && code !== 0 && code !== 200 && code !== 1) {
    const auth = [401, 403, 10001, 10002, 10003].includes(code);
    throw new Mg4ApiError(auth ? '凭证已失效，请重新抓取 Token。' : '车联网返回错误码 ' + code, auth ? 'auth' : 'vehicle', status, code);
  }

  // 常见包装层：data / result / vehicleStatus / body，再退化为顶层字段。
  const candidates = [
    record(payload.data),
    record(payload.result),
    record(record(payload.data).vehicleStatus),
    record(payload.vehicleStatus),
    record(payload.body),
    payload,
  ];
  const statusKeys = ['battery_pack_prc', 'driving_range', 'charge_status', 'lock', 'latitude', 'odometer'];
  const hit = candidates.find(candidate => statusKeys.some(key => candidate[key] != null));
  if (!hit) throw new Mg4ApiError('车况响应不含可识别字段，可能接口已变更。', 'response', status);
  return hit as Mg4VehicleStatus;
}

/**
 * 拉取车辆状态。每次调用都会唤醒车辆，调用方必须做缓存/限频。
 */
export async function fetchVehicleStatus(credentials: Mg4Credentials, signal?: AbortSignal): Promise<Mg4VehicleStatus> {
  const params = new URLSearchParams({
    timestamp: String(Date.now()),
    token: credentials.token,
    vin: credentials.vin,
  });
  const url = MG4_API_BASE + VEHICLE_STATUS_PATH + '?' + params.toString();
  let response: Record<string, unknown>;
  try {
    // 动态引入平台网络层，使纯函数（extractStatus/toBool/toNumber）可在 Node 单测中独立加载。
    const { requestJson } = await import('../cloud/liveHttp.ts');
    // requestJson 走 CapacitorHttp / fetch，signal 由上层轮询控制；此处用超时兜底。
    response = await requestJson('POST', url, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        // 抓包中的 UA；部分网关对 UA 敏感，保留可配置空间。
        'User-Agent': 'mg4-companion/0.1',
      },
      body: params.toString(),
      timeoutMs: 20_000,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Mg4ApiError('无法连接车联网服务，请检查网络后重试。', 'network');
  }
  if (response._raw) throw new Mg4ApiError('车联网返回了非预期响应，请稍后重试。', 'response', Number(response._status));
  return extractStatus(response);
}

/** 把国内版的数值状态归一化为 0/1 布尔或 null，兼容布尔、数字与字符串。 */
export function toBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 0) return false;
    if (value === 1) return true;
    return null;
  }
  if (typeof value === 'string') {
    if (value === '0' || value === 'false') return false;
    if (value === '1' || value === 'true') return true;
  }
  return null;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}
