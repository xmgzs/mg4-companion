/**
 * MG4 客户端：实现项目稳定的 VehicleClient 适配层接口，让上层 UI 零改动复用。
 *
 * 关键工程约束（社区踩坑总结，务必保留）：
 *   1. 每次 getState 都会唤醒车辆并短时激活车机；频繁轮询会耗尽 12V 小电瓶。
 *      → 默认缓存 10 分钟；两次真实请求最小间隔 10 分钟（MIN_REFRESH_MS）。
 *   2. 单会话互斥：第三方登录会把官方 APP 顶下线约 900 秒。
 *      → 提示用户主账号给本 App、官方 APP 用副账号；本层不主动重试登录。
 *   3. 只读优先：远控写接口（锁车/空调/蓝牙钥匙）需 PIN 且逆向资料不开源，本层不实现。
 */
import type { Capability, CarState, ChargeSession, EnergyDay, Vehicle, VehicleClient } from '../types.ts';
import type { Mg4Credentials } from './credentials.ts';
import { fetchVehicleStatus, Mg4ApiError } from './api.ts';
import { mapMg4State } from './mapState.ts';

/** 两次真实车况请求的最小间隔（毫秒）。10 分钟是社区普遍采用的安全值。 */
export const MIN_REFRESH_MS = 10 * 60_000;

export class Mg4VehicleClient implements VehicleClient {
  private cachedState: CarState | null = null;
  private lastFetchAt = 0;
  private inFlight: Promise<CarState> | null = null;
  private readonly credentials: Mg4Credentials;
  private readonly vehicle: Vehicle;

  constructor(credentials: Mg4Credentials, vehicle: Vehicle) {
    this.credentials = credentials;
    this.vehicle = vehicle;
  }

  async getVehicles(): Promise<Vehicle[]> {
    return [this.vehicle];
  }

  /**
   * 读取车况。默认返回缓存；仅当缓存缺失或超过 minAgeMs 且距上次真实请求超过 MIN_REFRESH_MS 时才唤醒车辆。
   * force=true 仍需遵守 MIN_REFRESH_MS 硬下限，防止用户狂点刷新把电瓶耗光。
   */
  async getState(_id?: string, minAgeMs = MIN_REFRESH_MS, force = false): Promise<CarState> {
    const now = Date.now();
    const age = now - this.lastFetchAt;
    const freshEnough = this.cachedState && now - this.cachedState.updatedAt < minAgeMs;
    if (freshEnough && !force) return this.cachedState!;
    if (age < MIN_REFRESH_MS) {
      // 冷却期内：有缓存就给缓存并标注 stale，没有则复用最后一次或抛错。
      if (this.cachedState) return { ...this.cachedState, freshness: 'stale' };
      throw new Mg4ApiError('车况请求过于频繁，请 ' + Math.ceil((MIN_REFRESH_MS - age) / 1000) + ' 秒后再试。', 'vehicle');
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = (async () => {
      try {
        const raw = await fetchVehicleStatus(this.credentials);
        this.cachedState = mapMg4State(this.vehicle.id, raw, Date.now());
        this.lastFetchAt = Date.now();
        return this.cachedState;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  async getCapabilities(): Promise<Capability[]> {
    // 只读能力：车况字段可见即标 available；远控一律 unavailable 并注明原因。
    return [
      { key: 'tpms', label: '胎压', status: 'available' },
      { key: 'location', label: '车辆定位', status: 'available' },
      { key: 'charge', label: '充电状态', status: 'available' },
      { key: 'lock', label: '车门锁', status: 'unavailable', reason: '远控需官方 PIN，当前版本仅只读' },
      { key: 'windows', label: '车窗', status: 'unavailable', reason: '远控需官方 PIN，当前版本仅只读' },
      { key: 'trunk', label: '后备箱', status: 'unavailable', reason: '远控需官方 PIN，当前版本仅只读' },
      { key: 'climate', label: '空调', status: 'unavailable', reason: '远控需官方 PIN，当前版本仅只读' },
    ];
  }

  // 能量/充电历史：国内版接口不提供，交给上层本地记录（A10 项目本来就是本地算的）。
  async getEnergy(): Promise<EnergyDay[]> {
    return [];
  }

  async getCharges(): Promise<ChargeSession[]> {
    return [];
  }

  /** 清空缓存（换车 / 重新抓 Token 后调用）。 */
  reset() {
    this.cachedState = null;
    this.lastFetchAt = 0;
  }
}
