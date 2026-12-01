---
description: "构建 WeWork 企业客户端安装包，从安装包验收版本、白鸽图标和成员可见的插件分类。"
---

# WeWork 客户端打包手册

[English](packaging-wework.md) | 中文

收到「WeWork 打包」时，默认交付本地测试用的 Apple 芯片 Mac 安装包。使用 Team 桌面外壳和 `team` 配置档。指令指定 Windows、Intel Mac 或正式分发时，按指定目标准备。覆盖成员已安装的客户端、上传、调整插件上架状态和发布更新分别按明确指令执行。

## 1. 确定源码和版本

选定本次 Harness 工作树，以及包含目标企业目录代码的 `wework-plugins` 工作树。记录两边的 Git 提交、参与打包的未提交修改、目标系统和架构。如果打包期间还有人编辑其中一个工作树，使用独立工作树。`WEWORK_PLUGINS_ROOT` 默认取仓库旁的 `wework-plugins`。它的 `branding/wework.png` 是应用和安装器使用的小微白鸽原图。

核对控制台「客户端发布」中的正式和预发布记录、两个平台的更新清单、本机已装版本及上次验收通过的本地包。按三段数字比较，取最高值作为 `WEWORK_VERSION_FLOOR`。打包入口还会从部署更新地址读取 `latest-mac.yml` 和 `latest.yml`，目标低于任何一端都会报错。离线复验可用 `WEWORK_UPDATE_METADATA_DIR` 指向留有日期的两份清单副本，并在交付时注明日期。

`DSH_TEAM_APP_VERSION` 使用指令指定的三段式客户端版本。新打包任务未指定版本时，在已核对的最高版本上将末位加一，同一批重试和不同架构沿用该号。明确要求复验已有本地版本时可以同号重打。DSH 运行时版本查 Harness 工作树，企业目录包版本查它自己的 `package.json`，WebI 版本查内网上架索引中与该运行时兼容的记录。

## 2. 准备企业版输入

使用项目要求的 Node 和 pnpm。全新工作树先在两个仓库分别执行 `pnpm install --frozen-lockfile` 安装依赖。将 `WEWORK_PLUGINS_ROOT` 设为企业插件工作树绝对路径，在 Harness 根目录构建 Apple 芯片 Runner 和所选企业目录包。Intel 的目标改为 `node24-macos-x64`，Windows Runner 在 Windows x64 上使用 `node24-win-x64` 构建。[Runner 构建说明](../../python/development.zh.md)

```sh
pnpm exec tsc -b packages/team/team-local-login/tsconfig.client.json
pnpm exec tsx scripts/build-exe-for-python-sdk.ts --targets=node24-macos-arm64
pnpm --dir "$WEWORK_PLUGINS_ROOT" --filter @wework/company-plugins run build
```

| 输入 | 取值和核对方法 |
|---|---|
| `DSH_TEAM_RUNNER_EXECUTABLE`、`DSH_TEAM_OFFICE_SIDECAR` | 使用本次 `dist-exe/` 里的 Runner 及同批伴随程序。用目标架构的 Runner 执行 `DSH_RUNTIME_DOWNLOAD=office`，取它报告的 Office 目录。 |
| `DSH_TEAM_PLUGIN_TREE` | 准备目标平台的完整插件目录，包含兼容的 `dsh-univer-office`、`@dsh-external/dsh-echarts` 和 `@wework/company-plugins`。在打包专用配置档安装指定的企业目录包。内网 npm 落后时，对选定且已构建的企业目录包执行 `npm pack`，用生成的包配备目录。入口会校验连接器所需最低版本，并比对工作树与待打包目录的版本、入口文件和 bundle 补丁内容。 |
| `DSH_TEAM_CONTROL_PLANE_URL`、`DSH_TEAM_CONTROL_PLANE_CA` | 使用企业 HTTPS 地址及其 CA 证书。用该证书读取 `/team/plugins/index.json`，将 `WEWORK_WEBI_VERSION` 设为与运行时兼容、预期展示且 `versions[].pluginType` 为 `connector` 的已上架 WebI 版本。安装器内置企业目录入口。WebI 连接器与 EHS 普通插件均由成员自行安装。 |
| `DSH_TEAM_TRAY_ICON`、`DSH_TEAM_PPT_TEMPLATE`、`DSH_TEAM_SKILLS` | 提供部署使用的 `trayTemplate.png` 及同目录的 `trayTemplate@2x.png`、Welinkin PPT 模板，以及含 `amec-ppt`、`office-word`、`office-excel` 的技能目录。WeWork 专用入口负责设置产品名、应用标识、主图标和技能名。 |
| macOS 电脑操作助手 | 提供匹配的官方 `DSH_TEAM_CUA_HELPER`。本地测试也可通过 `WEWORK_LOCAL_CUA_DIRECTORY` 指向本地编译助手生成的含 `current.json` 的架构目录。正式分发须使用官方签名并公证的助手。[原生助手构建说明](../../packages/experimental/cua-macos/native/README.zh.md) |

输入均使用绝对路径。上一版安装包中的固定部署资源经比对后可复用。Runner、Office 引擎和完整插件目录都要按本次源码、版本和架构重新构建或验证后再使用。[Team 桌面部署参数](../../apps/team-runner-desktop/README.zh.md#deployment-inputs)

## 3. 构建安装包

每批次、每个目标使用新输出目录。导出上述变量后，在仓库根目录执行以下命令生成默认的 Mac 本地测试包。打包命令会构建 Electron 外壳并关闭自动上传。

```sh
mkdir -p apps/team-runner-desktop/release
work=$(mktemp -d "$PWD/apps/team-runner-desktop/release/wework-XXXXXXXX")
export WEWORK_PACKAGE_MODE=local DSH_TEAM_MAC_ARCH=arm64
pnpm --filter @deepseek-ai/dsh-team-runner-desktop run package:wework --mac dmg --arm64 --config.directories.output="$work/installer"
```

Mac 本地包以 `-local.dmg` 结尾。Intel 使用 `DSH_TEAM_MAC_ARCH=x64` 和 `--mac dmg --x64`，Windows 使用 `--win nsis --x64`。指定正式分发时设置 `WEWORK_PACKAGE_MODE=release`，提供部署发布公钥和签名材料，Mac 产出 `dmg zip`，Windows 产出 `nsis`。正式发布另按发布流程执行。[桌面更新说明](../../apps/team-runner-desktop/README.zh.md#update-an-installed-build)

## 4. 验收最终安装包

Mac 上只读挂载新 DMG，直接验收里面的应用。保留 `DSH_TEAM_APP_VERSION`、`DSH_TEAM_CONTROL_PLANE_URL`、`WEWORK_PLUGINS_ROOT`、`WEWORK_WEBI_VERSION` 和本次打包模式。验收使用 Playwright Chromium，也可用 `WEWORK_TEST_BROWSER` 指向本机 Chrome 可执行文件。

```sh
(
  set -eu
  dmg=$(find "$work/installer" -maxdepth 1 -name "*.dmg" -type f)
  mkdir "$work/mount"
  hdiutil attach -readonly -nobrowse -mountpoint "$work/mount" "$dmg"
  trap 'hdiutil detach "$work/mount"' EXIT
  app="$work/mount/WeWork.app"
  codesign --verify --deep --strict "$app"
  pnpm --filter @deepseek-ai/dsh-team-runner-desktop run verify:wework "$app/Contents/Resources" "$work/evidence"
  shasum -a 256 "$dmg"
)
```

验收程序核对包内产品名、目标客户端版本、Runner 实际报告的 DSH 版本、企业目录和登录页图标。Mac 还会核对 `com.welinkin.work`、应用版本，并将安装图标与白鸽原图逐像素比对。程序用包内 CA 获取真实企业索引，将同一份数据交给临时测试账号服务，登录包内 Team Runner。验收程序在**连接器 → 内网连接器**打开 WebI 安装确认框核对版本，并核对**发现**中的 EHS 条目和 WebI 分类。两张截图保存在验收目录。

如本次改动涉及企业插件的升级加载，再用上一版已初始化的测试配置档副本启动新包，核对重启后的分类、成员已装插件及停用选择。Windows 在测试账号里运行安装程序，核对安装器和应用图标、产品版本，并对安装后的 `resources` 目录运行 `verify:wework`。正式分发另验平台签名，以及 Mac 公证票据或 Windows Authenticode 状态。

交付时给出安装包路径、SHA-256、客户端版本、系统和架构、源码提交、DSH 与企业目录包版本、验收的 WebI 版本、签名状态及截图。失败或未执行的项目逐项写明并保留输出。只有通过对应验收的安装包才标为已验证。
