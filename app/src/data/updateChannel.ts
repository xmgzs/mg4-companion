/**
 * 自建更新通道客户端（参考 nanamitk/leap-updates 的签名清单格式）。
 *
 * 清单结构：{ payload: base64(UTF-8 JSON), signature: base64(SHA256withRSA(payload 字节)) }
 * - 客户端先做 RSA 验签，验签通过后才解析版本元数据；
 * - 下载前校验 URL、SHA-256 与文件大小格式，展示给用户核对；
 * - 支持多镜像里依次尝试，任一验签通过即采用。
 */

export type UpdatePlatform = 'android' | 'ios' | 'openharmony';

export interface UpdatePayload {
  platform: UpdatePlatform;
  versionName: string;
  versionCode: number;
  downloadUrl: string;
  releaseNote: string;
  forceUpdate: boolean;
  sha256: string;
  fileSize: number;
  minSupportedVersionCode?: number;
  publishedAt?: string;
}

export interface SignedUpdateManifest {
  payload: string;
  signature: string;
}

export interface UpdateChannelConfig {
  /** 更新清单地址，按顺序尝试（例如 GitHub Raw + 多个代理镜像） */
  manifestUrls: string[];
  /** 下载镜像前缀：原始 downloadUrl 前拼接前缀 */
  downloadMirrors: string[];
  /** RSA 公钥（SPKI DER 的 Base64） */
  publicKeySpki: string;
}

export interface DownloadOption {
  label: string;
  url: string;
  file: boolean;
}

export interface UpdateInfo {
  payload: UpdatePayload;
  manifestUrl: string;
  fileName: string;
  options: DownloadOption[];
}

export type UpdateChannelErrorCode =
  | 'unsupported'
  | 'invalid-manifest'
  | 'bad-signature'
  | 'invalid-payload'
  | 'unreachable';

export class UpdateChannelError extends Error {
  code: UpdateChannelErrorCode;
  constructor(code: UpdateChannelErrorCode, message: string) {
    super(message);
    this.name = 'UpdateChannelError';
    this.code = code;
  }
}

const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const sha256Pattern = /^[0-9a-f]{64}$/;
const versionPattern = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export function base64ToBytes(value: string): Uint8Array | null {
  const clean = value.trim();
  if (!clean || clean.length % 4 !== 0 || !base64Pattern.test(clean)) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function isAllowedUrl(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
}

/** 校验并规整版本元数据；不合法返回 null。 */
export function parseUpdatePayload(value: unknown, expectedPlatform: UpdatePlatform): UpdatePayload | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.platform !== expectedPlatform) return null;
  if (typeof raw.versionName !== 'string' || !versionPattern.test(raw.versionName)) return null;
  if (typeof raw.versionCode !== 'number' || !Number.isInteger(raw.versionCode) || raw.versionCode < 1 || raw.versionCode > 2147483647) return null;
  if (typeof raw.downloadUrl !== 'string' || !isAllowedUrl(raw.downloadUrl)) return null;
  if (typeof raw.sha256 !== 'string' || !sha256Pattern.test(raw.sha256.toLowerCase())) return null;
  if (typeof raw.fileSize !== 'number' || !Number.isInteger(raw.fileSize) || raw.fileSize <= 0) return null;
  const releaseNote = raw.releaseNote === undefined ? '' : raw.releaseNote;
  if (typeof releaseNote !== 'string' || releaseNote.length > 8000) return null;
  if (raw.forceUpdate !== undefined && typeof raw.forceUpdate !== 'boolean') return null;
  const minSupported = raw.minSupportedVersionCode;
  if (minSupported !== undefined && (typeof minSupported !== 'number' || !Number.isInteger(minSupported) || minSupported < 0)) return null;
  return {
    platform: expectedPlatform,
    versionName: raw.versionName,
    versionCode: raw.versionCode,
    downloadUrl: raw.downloadUrl,
    releaseNote,
    forceUpdate: raw.forceUpdate === true,
    sha256: raw.sha256.toLowerCase(),
    fileSize: raw.fileSize,
    ...(minSupported !== undefined ? { minSupportedVersionCode: minSupported as number } : {}),
    ...(typeof raw.publishedAt === 'string' && raw.publishedAt.length <= 40 ? { publishedAt: raw.publishedAt } : {}),
  };
}

/**
 * 验证签名清单并返回版本元数据。
 * 验签算法与 leap-updates 一致：SHA256withRSA（RSASSA-PKCS1-v1_5 + SHA-256）。
 */
export async function verifySignedManifest(raw: unknown, publicKeySpki: string, expectedPlatform: UpdatePlatform): Promise<UpdatePayload> {
  if (!raw || typeof raw !== 'object') throw new UpdateChannelError('invalid-manifest', '更新清单格式不正确');
  const manifest = raw as Partial<SignedUpdateManifest>;
  if (typeof manifest.payload !== 'string' || typeof manifest.signature !== 'string') {
    throw new UpdateChannelError('invalid-manifest', '更新清单缺少 payload 或 signature');
  }
  const payloadBytes = base64ToBytes(manifest.payload);
  const signatureBytes = base64ToBytes(manifest.signature);
  const keyBytes = base64ToBytes(publicKeySpki);
  if (!payloadBytes || !signatureBytes || !keyBytes) throw new UpdateChannelError('invalid-manifest', '更新清单编码不正确');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new UpdateChannelError('unsupported', '当前环境不支持更新签名校验');
  let valid = false;
  try {
    const key = await subtle.importKey('spki', keyBytes.buffer as ArrayBuffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    valid = await subtle.verify('RSASSA-PKCS1-v1_5', key, signatureBytes.buffer as ArrayBuffer, payloadBytes.buffer as ArrayBuffer);
  } catch {
    throw new UpdateChannelError('invalid-manifest', '更新公钥无效，无法校验清单');
  }
  if (!valid) throw new UpdateChannelError('bad-signature', '更新清单签名校验失败');
  let decoded: unknown;
  try { decoded = JSON.parse(new TextDecoder().decode(payloadBytes)); }
  catch { throw new UpdateChannelError('invalid-manifest', '更新清单内容不是有效的 JSON'); }
  const payload = parseUpdatePayload(decoded, expectedPlatform);
  if (!payload) throw new UpdateChannelError('invalid-payload', '更新清单字段不完整或格式不正确');
  return payload;
}

export function isNewerUpdate(payload: Pick<UpdatePayload, 'versionCode'>, currentVersionCode: number): boolean {
  return payload.versionCode > currentVersionCode;
}

/** 版本号比较（主.次.修订，忽略预发布后缀差异，仅用于展示与灰度判断）。 */
export function compareVersionNames(a: string, b: string): number {
  const parse = (value: string) => value.split(/[-+]/)[0].split('.').map(Number);
  const left = parse(a), right = parse(b);
  if (left.length !== 3 || right.length !== 3 || [...left, ...right].some(n => !Number.isFinite(n))) return 0;
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}

export function fileNameFromUrl(url: string): string {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    return /^[A-Za-z0-9._-]{1,120}$/.test(name) ? name : 'update-package';
  } catch { return 'update-package'; }
}

/** 生成主下载地址 + 各镜像地址；镜像前缀必须为 https（本机调试除外）。 */
export function buildDownloadOptions(payload: UpdatePayload, mirrors: string[]): DownloadOption[] {
  const options: DownloadOption[] = [{ label: 'GitHub 发布包（直链）', url: payload.downloadUrl, file: true }];
  mirrors.forEach((mirror, index) => {
    const prefix = mirror.endsWith('/') ? mirror : mirror + '/';
    if (!isAllowedUrl(prefix + payload.downloadUrl)) return;
    let host = '镜像 ' + (index + 1);
    try { host = new URL(prefix).hostname; } catch { /* keep fallback */ }
    options.push({ label: '镜像加速 · ' + host, url: prefix + payload.downloadUrl, file: true });
  });
  return options;
}

export interface FetchUpdateOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** 依次尝试各清单镜像；返回首个验签通过且平台匹配的更新信息。 */
export async function fetchUpdateInfo(
  config: UpdateChannelConfig, platform: UpdatePlatform, options: FetchUpdateOptions = {},
): Promise<UpdateInfo> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 9000;
  const failures: string[] = [];
  for (const url of config.manifestUrls) {
    if (!isAllowedUrl(url)) { failures.push('清单地址不合法'); continue; }
    let response: Response;
    try {
      response = await doFetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), credentials: 'omit' });
    } catch {
      failures.push('无法连接 ' + hostOf(url));
      continue;
    }
    if (!response.ok) { failures.push(hostOf(url) + ' 返回 HTTP ' + response.status); continue; }
    let raw: unknown;
    try { raw = await response.json(); }
    catch { failures.push(hostOf(url) + ' 清单不是有效 JSON'); continue; }
    try {
      const payload = await verifySignedManifest(raw, config.publicKeySpki, platform);
      return {
        payload, manifestUrl: url, fileName: fileNameFromUrl(payload.downloadUrl),
        options: buildDownloadOptions(payload, config.downloadMirrors),
      };
    } catch (error) {
      failures.push(error instanceof UpdateChannelError ? error.message : '清单校验失败');
    }
  }
  throw new UpdateChannelError('unreachable', failures.length ? '暂时无法获取更新：' + [...new Set(failures)].slice(0, 3).join('；') : '没有可用的更新清单地址');
}

function hostOf(url: string) {
  try { return new URL(url).hostname; } catch { return url; }
}

/** 下载完成后核对安装包 SHA-256（仅依赖 WebCrypto，不依赖 Node）。 */
export async function verifyArtifactDigest(data: ArrayBuffer, expectedSha256: string): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new UpdateChannelError('unsupported', '当前环境不支持 SHA-256 校验');
  const digest = new Uint8Array(await subtle.digest('SHA-256', data));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return hex === expectedSha256.toLowerCase();
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}
