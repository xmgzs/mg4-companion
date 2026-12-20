# NOTICE · 来源说明与开源许可

## 上游项目

本项目（**A10 随行 / A10 Companion**）是基于下列开源项目修改的衍生作品：

- **LeapMore** — 开源免费的零跑车辆助手
  - 仓库：https://github.com/MiRaToo/LeapMore
  - 许可：GNU General Public License v3.0（GPL-3.0-only），全文见根目录 `LICENSE`
  - 版权归 LeapMore 及其贡献者所有

依据 GPL-3.0，本衍生作品同样以 **GPL-3.0-only** 发布。分发本应用的二进制或源码时，必须同时提供完整的对应源码并保留本说明与 `LICENSE`。

## 更新通道格式参考

自建更新通道的“Base64 payload + SHA256withRSA signature + SHA-256 / 文件大小校验 + 多镜像”设计参考了：

- **nanamitk/leap-updates** — 小零助手 APK 更新通道
  - 仓库：https://github.com/nanamitk/leap-updates
  - 本项目仅复用其清单思路与字段命名，未包含其代码、密钥或安装包；`upstream-leap-updates-tools/` 仅作对照留档，不参与构建。

## 本项目的修改（相对 LeapMore 0.1.13）

1. 品牌与包名独立：应用名「A10 随行」，Android applicationId / iOS Bundle ID / URL Scheme 调整为 `com.a10mate.app`，重绘应用图标与启动图标。
2. 新增 **A10 专区**：A10 五款在售配置档案、按车况续航推荐配置、电池容量同步、续航两种口径估算、交/直流补能时间与电费估算、六款官方车色近似取色（可一键设为外观色）、参数速览。
3. 更新机制重写：移除上游 LeapMore 的 GitHub / GitCode 更新检查与下载入口，改为自建签名清单通道（RSA-2048 验签、SHA-256 与文件大小校验、多镜像回退、强制更新标记）。
4. 移除上游赞赏入口与微信赞赏码资源；保留 GPL 许可与上游署名。
5. 补充 A10 模型与更新通道的单元测试、浏览器端自测脚本与签名清单工具（`tools/update-channel/`）。

## 商标与非隶属声明

“零跑”“Leapmotor”“A10”等为浙江零跑科技股份有限公司的商标或产品名称。本项目为非官方第三方工具，与零跑汽车无隶属关系，也未获得其认可或授权。所有车型参数依据公开资料整理，实际以官方与实车为准。
