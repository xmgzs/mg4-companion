/**
 * MG4 国内版凭证管理。
 *
 * 国内版名爵 APP 没有面向个人的开放登录 API，凭证需由用户从官方 APP 抓包获取：
 *   - token:  形如 "xxx-prod_SAIC" 的 ACCESS_TOKEN（等同于车控权限，属最高敏感信息）
 *   - vin:    车架号，以 LSJ 开头
 *   - userId: 官方 APP 的用户 ID（用于本地数据隔离，可选）
 *
 * 安全约定（铁律）：
 *   - 凭证只保存在系统安全存储（Android Keystore），明文不落盘到普通文件；
 *   - 仅用于读取本人车辆，禁止外泄、禁止批量抓取他人车辆数据；
 *   - 与官方 APP 单会话互斥，第三方登录会把官方 APP 顶下线。
 */
// 动态引入平台安全存储，使纯校验函数可在 Node 单测中独立加载。
const secureStore = () => import('../../platform/secure.ts');

const KEY = 'mg4-credentials';

import type { Vehicle } from '../types.ts';

export interface Mg4Credentials {
  token: string;
  vin: string;
  userId?: string;
  /** 您在官方 APP 里设置的远程控车安全码 PIN。仅远控需要，只读车况可不填。 */
  pin?: string;
  savedAt: number;
}

export function normalizeVin(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

export function validVin(value: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(normalizeVin(value));
}

export function validToken(value: string): boolean {
  return value.trim().length >= 16 && !/\s/.test(value.trim());
}

export async function loadCredentials(): Promise<Mg4Credentials | null> {
  const { secureGet } = await secureStore();
  return secureGet<Mg4Credentials>(KEY);
}

export async function saveCredentials(input: Pick<Mg4Credentials, 'token' | 'vin' | 'userId' | 'pin'>): Promise<Mg4Credentials> {
  const token = input.token.trim();
  const vin = normalizeVin(input.vin);
  if (!validToken(token)) throw new Error('Token 格式不正确（至少 16 位且不含空格）。');
  if (!validVin(vin)) throw new Error('VIN 应为 17 位车架号。');
  const next: Mg4Credentials = {
    token, vin,
    ...(input.userId?.trim() ? { userId: input.userId.trim() } : {}),
    ...(input.pin?.trim() ? { pin: input.pin.trim() } : {}),
    savedAt: Date.now(),
  };
  const { secureSet } = await secureStore();
  await secureSet(KEY, next);
  return next;
}

export async function clearCredentials(): Promise<void> {
  const { secureRemove } = await secureStore();
  await secureRemove(KEY);
}

/** 凭证是否足以发起只读车况请求。 */
export function canReadState(credentials: Mg4Credentials | null): credentials is Mg4Credentials {
  return !!credentials && validToken(credentials.token) && validVin(credentials.vin);
}

/** 由凭证构造用于适配层的 Vehicle 描述。 */
export function mg4VehicleOf(credentials: Pick<Mg4Credentials, 'vin'>): Vehicle {
  const vin = normalizeVin(credentials.vin);
  return {
    id: 'mg4-' + vin.slice(-6),
    vin,
    nickname: '我的 MG4',
    model: '名爵 MG4',
    year: 0,
    declaredPowertrain: 'bev',
    source: 'live',
  };
}
