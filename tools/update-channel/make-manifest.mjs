#!/usr/bin/env node
/**
 * 为已签名的安装包生成更新清单 latest.json（格式对齐 nanamitk/leap-updates）。
 *
 * 用法：
 *   node tools/update-channel/make-manifest.mjs \
 *     --artifact dist/mg4-companion-1.0.1.apk \
 *     --platform android \
 *     --version 1.0.1 \
 *     --code 2 \
 *     --url https://github.com/OWNER/mg4-updates/releases/download/v1.0.1/mg4-companion-1.0.1.apk \
 *     --note "修复问题并优化体验" \
 *     --key tools/update-channel/secrets/mg4-update-private.pem \
 *     --out latest.json [--force] [--min-supported 1]
 *
 * 说明：
 * - sha256 与 fileSize 由脚本对安装包实体计算，避免手填出错；
 * - payload 为 UTF-8 紧凑 JSON 的 Base64，signature 为对 payload 字节的 SHA256withRSA 签名；
 * - 生成后会立即用公钥自检签名，自检失败直接退出非零。
 */
import { createPrivateKey, createPublicKey, sign, verify, createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const required = name => {
  const value = option(name);
  if (value === undefined) { console.error('缺少参数 ' + name); process.exit(1); }
  return value;
};

const artifact = resolve(required('--artifact'));
const platform = required('--platform');
const versionName = required('--version');
const versionCode = Number(required('--code'));
const downloadUrl = required('--url');
const releaseNote = option('--note', '');
const keyPath = resolve(required('--key'));
const outPath = resolve(required('--out'));

if (!['android', 'ios', 'openharmony'].includes(platform)) throw new Error('platform 须为 android / ios / openharmony');
if (!/^\d+\.\d+\.\d+$/.test(versionName)) throw new Error('version 须为 x.y.z');
if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2147483647) throw new Error('code 须为正整数');
if (!/^https:\/\//.test(downloadUrl)) throw new Error('downloadUrl 须为 https 地址');

const stat = statSync(artifact);
if (!stat.isFile() || stat.size === 0) throw new Error('安装包不存在或为空：' + artifact);
const data = readFileSync(artifact);
const sha256 = createHash('sha256').update(data).digest('hex');

const metadata = {
  platform,
  versionName,
  versionCode,
  downloadUrl,
  releaseNote,
  forceUpdate: flag('--force'),
  sha256,
  fileSize: stat.size,
};
const minSupported = option('--min-supported');
if (minSupported !== undefined) metadata.minSupportedVersionCode = Number(minSupported);
const publishedAt = option('--published-at');
if (publishedAt) metadata.publishedAt = publishedAt;

const payloadBytes = Buffer.from(JSON.stringify(metadata), 'utf8');
const privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
const signature = sign('sha256', payloadBytes, privateKey);
const publicKey = createPublicKey(privateKey);
if (!verify('sha256', payloadBytes, publicKey, signature)) throw new Error('签名自检失败');

const manifest = {
  payload: payloadBytes.toString('base64'),
  signature: signature.toString('base64'),
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n');

console.log('已生成更新清单：' + outPath);
console.log('  ' + platform + ' v' + versionName + ' (' + versionCode + ')');
console.log('  sha256  ' + sha256);
console.log('  size    ' + stat.size + ' bytes');
console.log('  payload ' + payloadBytes.toString('base64'));
