---
description: "团队身份、DeepSeek 账号登录和请求认证。"
kind: "package-group"
---

# account/ — 账号服务

[English](README.md) | 中文

## 概述

Team Edition 使用这一组包保存组织和成员账户、校验密码，并通过浏览器登录绑定设备。账户存储、锁定策略和设备绑定分别由各自的提供方负责。

DeepSeek 通过浏览器登录，并把授权保存在 [`credentials/`](../credentials/README.zh.md)。模型和 Web 提供方通过 `ctx.deepseekAuth` 获取绑定到请求目标的凭据，客户端通过 `account` Remote 命名空间获取账号状态。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 作用 | ctx key |
|---|---|---|
| [`account-store/`](account-store/README.zh.md) | Service Definition：组织、成员账户与登录状态 | `ctx.accountStore` |
| [`account-store-sqlite/`](account-store-sqlite/README.zh.md) | 把它们保存在一个 SQLite 数据库文件中 | 注册 `ctx.accountStore` |
| [`account-auth/`](account-auth/README.zh.md) | Service Definition：把登录名与密钥变成一个账户 | `ctx.accountAuth` |
| [`account-auth-password/`](account-auth-password/README.zh.md) | 对着已存哈希校验，并拥有锁定策略 | 注册 `ctx.accountAuth` |
| [`device-authorization/`](device-authorization/README.zh.md) | Service Definition：把浏览器会话绑定到一台电脑，以及两侧共同导出的那些值 | `ctx.deviceAuthorization` |
| [`device-authorization-sqlite/`](device-authorization-sqlite/README.zh.md) | 运行绑定状态机并持有设备注册表 | 注册 `ctx.deviceAuthorization` |
| [`deepseek-account/`](deepseek-account/README.zh.md) | 浏览器登录、已存授权、Platform 资料、余额与通知读取，以及面向允许目标的仅限 Host 的请求凭据 | `ctx.deepseekAccount` |
| [`deepseek-auth/`](deepseek-auth/README.zh.md) | 面向所有 DeepSeek API 消费方的请求鉴权：按计费方式排定 API 密钥与账号登录的顺序，把每一种绑定到其部署，并释放请求头 | `ctx.deepseekAuth` |
| [`deepseek-chat-import/`](deepseek-chat-import/README.zh.md) | 在通用设置中从已登录的账号或上传的导出导入 DeepSeek 官网会话，存为所选工作区中的会话 | `ctx.deepseekChatImport` |

-----

<a id="related-documentation"></a>
## 相关文档

- [账户子系统](../../docs/subsystems/account.zh.md)——身份模型、Credential 格式，以及一次登录如何被回答。
- [设备授权子系统](../../docs/subsystems/device-authorization.zh.md)——浏览器会话如何变成一台电脑上的凭据。
- [能力接缝](../../docs/capability-seams.zh.md)——本能力族遵循的 Service Definition / Service Provider / Consumer 拆分。
- [`team-control-plane/`](../bundle/team-control-plane/README.zh.md)——这些包被组合进的服务端 profile。
- [凭据子系统参考](../../docs/subsystems/credentials.zh.md)——保存授权的凭据记录。
- [生成配置目录](../../docs/config-catalog.zh.md#deepseek-aidsh-deepseek-account)——账号服务的每个受支持字段。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
