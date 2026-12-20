#!/usr/bin/env node
/**
 * 校验更新清单的 RSA 签名并打印版本元数据。
 *
 * 用法：
 *   node tools/update-channel/verify-manifest.mjs --manifest latest.json --public-key tools/update-channel/secrets/mg4-update-public.pem [--platform android]
 *   node tools/update-channel/verify-manifest.mjs --manifest latest.json --public-base64 <Base64 SPKI> [--platform android]
 */
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const manifestPath = option('--manifest');
if (!manifestPath) { console.error('缺少参数 --manifest'); process.exit(1); }

const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
const payloadBytes = Buffer.from(String(manifest.payload ?? ''), 'base64');
const signature = Buffer.from(String(manifest.signature ?? ''), 'base64');

let publicKey;
if (option('--public-key')) publicKey = createPublicKey(readFileSync(resolve(option('--public-key')), 'utf8'));
else if (option('--public-base64')) {
  publicKey = createPublicKey({ key: Buffer.from(option('--public-base64'), 'base64'), format: 'der', type: 'spki' });
} else { console.error('需要 --public-key 或 --public-base64'); process.exit(1); }

if (!verify('sha256', payloadBytes, publicKey, signature)) {
  console.error('签名校验失败：清单可能被篡改，或公钥与签名私钥不匹配。');
  process.exit(2);
}
const metadata = JSON.parse(payloadBytes.toString('utf8'));
const expectedPlatform = option('--platform');
if (expectedPlatform && metadata.platform !== expectedPlatform) {
  console.error('平台不匹配：清单为 ' + metadata.platform + '，期望 ' + expectedPlatform);
  process.exit(3);
}
console.log('签名有效');
console.log(JSON.stringify(metadata, null, 2));
