---
description: "组织接入、本地成员会话、云端对话与应用发布。"
kind: "package-group"
---

# 团队接入与云端对话

[English](README.md) | 中文

## 概述

Team 包将本地 Runner 和独立部署的云端对话服务接入组织资源。本地工作区与会话日志保存在成员电脑上。员工 Web 和访客对话使用云端 Host 自有的会话存储。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

下表列出各包的部署位置与服务。

| 包 | 所在侧 | 作用 | ctx key |
|---|---|---|---|
| [`team-control-plane-http/`](team-control-plane-http/README.zh.md) | Control Plane | 面向 Runner 的账户认证与设备凭据端点 | — |
| [`agent-team/`](agent-team/README.zh.md) | Host | 通过共享任务板协调子代理 | `ctx.agentTeams` |
| [`tool-agent-team/`](tool-agent-team/README.zh.md) | Host | 为智能体注册任务板工具 | — |
| [`team-account-client/`](team-account-client/README.zh.md) | Runner | 设备密钥、凭据，以及对 Control Plane 的调用 | `ctx.teamAccountClient` |
| [`team-local-login/`](team-local-login/README.zh.md) | Runner | 默认本地成员登录、入口与退出 | — |
| [`team-desktop-update/`](team-desktop-update/README.zh.md) | Runner | 桌面外壳更新桥之上的侧边栏更新控件 | — |
| [`team-local-handoff/`](team-local-handoff/README.zh.md) | Runner | 可选公司站点浏览器 Handoff | — |
| [`team-release/`](team-release/README.zh.md) | Control Plane | 已发布的版本、每个版本提供给谁，以及版本下限 | `ctx.teamReleases` |
| [`team-release-http/`](team-release-http/README.zh.md) | Control Plane | 面向 Runner、答复成员被提供哪个版本的路由 | — |
| [`team-update-source/`](team-update-source/README.zh.md) | Runner | 桌面外壳读取自身版本的回环路由 | — |
| [`team-admin-api/`](team-admin-api/README.zh.md) | Control Plane | 管理控制台的 JSON API：会话、授权、审计 | — |
| [`team-admin-app/`](team-admin-app/README.zh.md) | Control Plane | 提供构建好的管理控制台 | — |
| [`team-agent-apps/`](team-agent-apps/README.zh.md) | Control Plane | 应用版本、发布与访客授权 | `ctx.agentApps` |
| [`team-cloud-bff/`](team-cloud-bff/README.zh.md) | 云端 Host | 员工与访客认证、会话归属 | `ctx.cloudAccess` |
| [`team-cloud-worker/`](team-cloud-worker/README.zh.md) | 云端 Host | 会话文件与隔离文档任务 | `ctx.cloudFiles` |
| [`team-console-menu/`](team-console-menu/README.zh.md) | Control Plane | 控制台的导航树，以及每条菜单所声明的权限 | `ctx.consoleMenu` |
| [`team-console-menu-sqlite/`](team-console-menu-sqlite/README.zh.md) | Control Plane | SQLite 版导航，由本构建随附的树播种 | `ctx.consoleMenu` |
| [`team-browser-session/`](team-browser-session/README.zh.md) | Control Plane | 会话 cookie、它的 CSRF 值与同源判定 | — |
| [`team-shell/`](team-shell/README.zh.md) | Control Plane | 供 `team-local-handoff` 使用的可选浏览器确认 | — |
| [`team-update/`](team-update/README.zh.md) | Runner | 一个被提供的发行版是否可以安装，以及安装程序所写入的服务定义 | — |
| [`team-governed-wire/`](team-governed-wire/README.zh.md) | 两侧 | 库：知识库、BI 与 GMO 端点共用的请求开场与调用 | — |

-----

<a id="related-documentation"></a>
## 相关文档

- [团队登录子系统](../../docs/subsystems/team-handoff.zh.md)——3090 成员流程与仅供管理员使用的 3095 边界。
- [设备授权子系统](../../docs/subsystems/device-authorization.zh.md)——这些端点所暴露、这个客户端所驱动的接缝。
- [`client/connection`](../client/connection/README.zh.md)——拥有这些端点所发放的本地浏览器会话。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>面向维护者的工作上下文 —— 点击展开</summary>

默认 Team Bundle 组合 `team-local-login`，不组合可选 Handoff 与 Shell。如果部署刻意恢复浏览器 Handoff，其 `/team/callback` 必须保留该包文档所述的自我导航 200 响应。

</details>
