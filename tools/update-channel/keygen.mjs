#!/usr/bin/env node
/**
 * 生成更新通道签名密钥对（RSA-2048）。
 *
 * 用法：
 *   node tools/update-channel/keygen.mjs [--write-config] [--force] [--out <目录>]
 *
 * - 私钥默认写到 tools/update-channel/secrets/mg4-update-private.pem（不要提交到仓库）；
 * - --write-config 会把公钥（Base64 SPKI）回填到 app/src/data/updateChannelConfig.ts。
 */
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const outDir = resolve(option('--out', resolve(here, 'secrets')));
const privatePath = resolve(outDir, 'mg4-update-private.pem');
const publicPath = resolve(outDir, 'mg4-update-public.pem');
const textPath = resolve(outDir, 'mg4-update-public-key.txt');
const configPath = resolve(root, 'app/src/data/updateChannelConfig.ts');

if (existsSync(privatePath) && !flag('--force')) {
  console.error('已存在私钥：' + privatePath + '\n如确认要轮换密钥（旧版本客户端将无法验证新清单），请加 --force。');
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicExponent: 0x10001,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const spkiBase64 = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');

mkdirSync(outDir, { recursive: true });
writeFileSync(privatePath, privateKey, { mode: 0o600 });
writeFileSync(publicPath, publicKey);
writeFileSync(textPath, spkiBase64 + '\n');

console.log('已生成 RSA-2048 密钥对：');
console.log('  私钥（务必离线保存，不要提交）：' + privatePath);
console.log('  公钥 PEM：' + publicPath);
console.log('  公钥 Base64（SPKI）：');
console.log('  ' + spkiBase64);

if (flag('--write-config')) {
  const source = readFileSync(configPath, 'utf8');
  const pattern = /(\/\/ <public-key>\r?\n)([\s\S]*?)(\r?\n\/\/ <\/public-key>)/;
  if (!pattern.test(source)) throw new Error('未在 updateChannelConfig.ts 找到公钥标记');
  const next = source.replace(pattern, (_match, head, _body, tail) =>
    head + 'const generatedPublicKeySpki = \'' + spkiBase64 + '\';' + tail);
  writeFileSync(configPath, next);
  console.log('已将公钥写入 ' + configPath);
} else {
  console.log('\n提示：加 --write-config 可自动写入 app/src/data/updateChannelConfig.ts，或手动填入 publicKeySpki。');
}
