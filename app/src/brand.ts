/**
 * MG4 随行 品牌与合规信息（单一事实来源）。
 * 改名只需修改本文件，并同步 capacitor.config.ts 的 appId / appName 与原生工程标识。
 */
export const brand = {
  name: 'MG4 随行',
  nameEn: 'MG4 Companion',
  packageId: 'com.mg4mate.app',
  tagline: '名爵 MG4 专属车联助手',
  disclaimer: 'MG4 随行 是第三方非官方工具，与上汽名爵（SAIC MG）无隶属关系。车况来自你本人授权的国内版名爵 APP 数据，仅个人自用；Token 等同于车控权限，请勿外泄。历史记录存于本机。',
  upstream: {
    name: 'A10 随行',
    repository: 'https://gitee.com/wwl716/a10-companion',
    license: 'GNU GPL v3.0',
  },
  /** 车型数据来源说明，展示在 MG4 专区页脚 */
  dataSourceNote: 'MG4 参数依据名爵官网配置表与公开资料整理，实际以实车与官方最新公布为准。',
} as const;
