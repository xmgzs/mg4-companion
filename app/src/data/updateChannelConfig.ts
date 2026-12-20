import type { UpdateChannelConfig } from './updateChannel';

/**
 * 自建更新通道配置（参考 nanamitk/leap-updates）。
 *
 * 发布前需要改动的只有两处：
 * 1. repository：承载 latest.json 与 Release 安装包的 GitHub 仓库（owner/repo），可通过 VITE_UPDATE_REPOSITORY 覆盖；
 * 2. publicKeySpki：RSA 公钥（Base64 SPKI）。在仓库根目录执行
 *    `node tools/update-channel/keygen.mjs --write-config` 会生成新密钥对并自动回填下方标记之间的内容。
 *
 * 注意：私钥只保存在发布设备本地（默认 tools/update-channel/secrets/，已加入 .gitignore），
 * 不要提交到仓库，也不要放进 App 包内。
 */

// <public-key>
const generatedPublicKeySpki = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoQrV6fySJs3y4wW0bRNfI2U+zXW5MvkItHHNOZnKB8QktSLilhwiufmufslhIltGes6te+WI3U59vDeDjdhDRYz1yc1fTRhtD9glRNLYgwfNFPcXrpYuB2NPmrrVp3Ve8p0ZcusgdpJeMeSDFHqfIZhm8LneiR4jO4gSapN8sgsN9E5TwVy/eDtDKE6lyN4BE2egl8G+hy9qRoRz9SclLWjuv0vt5NmtnfzGSm+WQx94e+oldg9lvTE/4r+HPyYx0qJdJx5+cFBGcMol58e79A57xWQc01ThsA+cmfuwmgj0AdHurfjvXOXTJBQTimiLaQqojfmq9PaR0IXEYocaOQIDAQAB';
// </public-key>

const env = import.meta.env;
const repository = String(env.VITE_UPDATE_REPOSITORY ?? 'YOUR_GITHUB_OWNER/mg4-companion').trim();
const giteeRepository = String(env.VITE_UPDATE_GITEE_REPOSITORY ?? 'YOUR_GITEE_OWNER/mg4-companion').trim();
const branch = String(env.VITE_UPDATE_BRANCH ?? 'main').trim();
// 主清单源：Gitee（国内访问快），备用：GitHub raw + gh-proxy 镜像
const giteeManifest = 'https://gitee.com/' + giteeRepository + '/raw/' + branch + '/latest.json';
const githubManifest = 'https://raw.githubusercontent.com/' + repository + '/' + branch + '/latest.json';
const downloadMirrors = ['https://gh-proxy.org/', 'https://ghproxy.net/'];

// 可选：用 VITE_UPDATE_MANIFEST_URLS 指定以英文逗号分隔的清单地址（QA/内网测试用，优先于仓库拼接）。
const manifestOverride = String(env.VITE_UPDATE_MANIFEST_URLS ?? '').split(',').map(item => item.trim()).filter(Boolean);

export const updateChannelConfig: UpdateChannelConfig = {
  manifestUrls: manifestOverride.length ? manifestOverride : [giteeManifest, githubManifest, ...downloadMirrors.map(mirror => mirror + githubManifest)],
  downloadMirrors,
  publicKeySpki: String(env.VITE_UPDATE_PUBLIC_KEY ?? generatedPublicKeySpki).trim(),
};

/** 是否已完成仓库与公钥配置；未配置时界面显示引导而不是报错。 */
export const updateChannelConfigured =
  /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(repository) && !/^YOUR_/i.test(repository) &&
  updateChannelConfig.publicKeySpki !== '__UNCONFIGURED__' && updateChannelConfig.publicKeySpki.length > 60;

export const updateChannelRepository = repository;

/** 运行时自定义清单地址（localStorage），用于内网/自建通道调试，无需重新构建。 */
const overrideKey = 'updateManifestUrlOverride';
export function readManifestUrlOverride(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(overrideKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim());
  } catch { return []; }
}
export function writeManifestUrlOverride(urls: string[]) {
  try { globalThis.localStorage?.setItem(overrideKey, JSON.stringify(urls)); } catch { /* 忽略存储失败 */ }
}

/** 返回运行时生效的更新通道配置：自定义清单地址优先，其次环境变量 / 仓库拼接。 */
export function effectiveUpdateChannelConfig(): UpdateChannelConfig {
  const override = readManifestUrlOverride();
  return override.length ? { ...updateChannelConfig, manifestUrls: override } : updateChannelConfig;
}
export const updateChannelOverridden = () => readManifestUrlOverride().length > 0;
