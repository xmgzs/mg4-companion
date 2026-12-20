import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  UpdateChannelError, base64ToBytes, buildDownloadOptions, compareVersionNames, fetchUpdateInfo,
  fileNameFromUrl, formatFileSize, isNewerUpdate, parseUpdatePayload, verifyArtifactDigest,
  verifySignedManifest, type SignedUpdateManifest, type UpdatePayload,
} from '../src/data/updateChannel.ts';

const subtle = webcrypto.subtle;

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

async function makeKeys() {
  const pair = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
  return { privateKey: pair.privateKey, publicKeySpki: toBase64(spki) };
}

function payload(overrides: Partial<UpdatePayload> = {}): UpdatePayload {
  return {
    platform: 'android', versionName: '1.0.1', versionCode: 2,
    downloadUrl: 'https://github.com/example/a10-updates/releases/download/v1.0.1/a10-companion-1.0.1.apk',
    releaseNote: '### 更新\n- 修复已知问题', forceUpdate: false,
    sha256: 'a'.repeat(64), fileSize: 12345678, ...overrides,
  };
}

async function signManifest(privateKey: CryptoKey, body: unknown): Promise<SignedUpdateManifest> {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const signature = new Uint8Array(await subtle.sign('RSASSA-PKCS1-v1_5', privateKey, bytes));
  return { payload: toBase64(bytes), signature: toBase64(signature) };
}

test('签名清单验签通过并解析元数据', async () => {
  const { privateKey, publicKeySpki } = await makeKeys();
  const manifest = await signManifest(privateKey, payload());
  const verified = await verifySignedManifest(manifest, publicKeySpki, 'android');
  assert.equal(verified.versionName, '1.0.1');
  assert.equal(verified.versionCode, 2);
  assert.equal(verified.platform, 'android');
});

test('payload 被篡改后验签失败', async () => {
  const { privateKey, publicKeySpki } = await makeKeys();
  const manifest = await signManifest(privateKey, payload());
  const tampered = JSON.parse(Buffer.from(manifest.payload, 'base64').toString('utf8'));
  tampered.versionCode = 999;
  const forged = { payload: Buffer.from(JSON.stringify(tampered)).toString('base64'), signature: manifest.signature };
  await assert.rejects(() => verifySignedManifest(forged, publicKeySpki, 'android'),
    (error: unknown) => error instanceof UpdateChannelError && error.code === 'bad-signature');
});

test('换用其他公钥验签失败', async () => {
  const { privateKey } = await makeKeys();
  const other = await makeKeys();
  const manifest = await signManifest(privateKey, payload());
  await assert.rejects(() => verifySignedManifest(manifest, other.publicKeySpki, 'android'),
    (error: unknown) => error instanceof UpdateChannelError && error.code === 'bad-signature');
});

test('平台不匹配的清单被拒绝', async () => {
  const { privateKey, publicKeySpki } = await makeKeys();
  const manifest = await signManifest(privateKey, payload());
  await assert.rejects(() => verifySignedManifest(manifest, publicKeySpki, 'ios'),
    (error: unknown) => error instanceof UpdateChannelError && error.code === 'invalid-payload');
});

test('字段校验拒绝非 https、超大版本与非法 sha256', () => {
  assert.ok(parseUpdatePayload(payload(), 'android'));
  assert.equal(parseUpdatePayload(payload({ downloadUrl: 'http://example.com/a.apk' }), 'android'), null);
  assert.ok(parseUpdatePayload(payload({ downloadUrl: 'http://127.0.0.1:8080/a.apk' }), 'android'));
  assert.equal(parseUpdatePayload(payload({ downloadUrl: 'https://user:pass@example.com/a.apk' }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ versionCode: 0 }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ versionCode: 1.5 }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ sha256: 'xyz' }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ fileSize: -1 }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ versionName: 'v1.0' }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ platform: 'ios' }), 'android'), null);
  assert.equal(parseUpdatePayload(payload({ forceUpdate: 'yes' as unknown as boolean }), 'android'), null);
});

test('多镜像按顺序重试，首个验签通过的清单生效', async () => {
  const { privateKey, publicKeySpki } = await makeKeys();
  const manifest = await signManifest(privateKey, payload());
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('mirror-a')) throw new Error('network');
    if (url.includes('mirror-b')) return new Response(JSON.stringify({ payload: 'bad', signature: 'bad' }), { status: 200 });
    return new Response(JSON.stringify(manifest), { status: 200 });
  }) as typeof fetch;
  const info = await fetchUpdateInfo({
    manifestUrls: ['https://mirror-a.example/latest.json', 'https://mirror-b.example/latest.json', 'https://raw.githubusercontent.com/example/a10-updates/main/latest.json'],
    downloadMirrors: ['https://gh-proxy.org/'],
    publicKeySpki,
  }, 'android', { fetchImpl });
  assert.equal(calls.length, 3);
  assert.equal(info.payload.versionCode, 2);
  assert.equal(info.manifestUrl, 'https://raw.githubusercontent.com/example/a10-updates/main/latest.json');
  assert.equal(info.options.length, 2);
  assert.equal(info.options[1].url, 'https://gh-proxy.org/' + payload().downloadUrl);
});

test('全部镜像失败时抛出可读错误', async () => {
  const { publicKeySpki } = await makeKeys();
  const fetchImpl = (async () => new Response('not found', { status: 404 })) as typeof fetch;
  await assert.rejects(() => fetchUpdateInfo({
    manifestUrls: ['https://raw.githubusercontent.com/example/a10-updates/main/latest.json'],
    downloadMirrors: [], publicKeySpki,
  }, 'android', { fetchImpl }), (error: unknown) => error instanceof UpdateChannelError && error.code === 'unreachable');
});

test('下载选项仅接受 https 镜像前缀', () => {
  const options = buildDownloadOptions(payload(), ['https://gh-proxy.org/', 'http://insecure.example/', 'https://ghproxy.net/']);
  assert.equal(options.length, 3);
  assert.ok(options.every(option => option.url.startsWith('https://')));
});

test('版本比较、文件名与安装包摘要校验', async () => {
  const bytes = new TextEncoder().encode('a10-companion');
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  const hex = Buffer.from(digest).toString('hex');
  assert.equal(await verifyArtifactDigest(bytes.buffer as ArrayBuffer, hex), true);
  assert.equal(await verifyArtifactDigest(bytes.buffer as ArrayBuffer, '0'.repeat(64)), false);
  assert.equal(isNewerUpdate({ versionCode: 2 }, 1), true);
  assert.equal(isNewerUpdate({ versionCode: 1 }, 1), false);
  assert.equal(compareVersionNames('1.0.10', '1.0.2') > 0, true);
  assert.equal(fileNameFromUrl('https://github.com/o/r/releases/download/v1/a10-companion-1.0.1.apk'), 'a10-companion-1.0.1.apk');
  assert.equal(fileNameFromUrl('https://example.com/'), 'update-package');
  assert.equal(formatFileSize(16516969), '15.75 MB');
  assert.equal(base64ToBytes('not-base64!'), null);
});
