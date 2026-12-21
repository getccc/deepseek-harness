---
description: "Control Plane 面向 Runner 的账户认证与设备凭据端点。"
kind: "package-reference"
---

# @deepseek-ai/dsh-team-control-plane-http

[English](README.md) | 中文

## 概述

`dsh-team-control-plane-http` 提供 Team Runner 调用的端点，用于认证设备 Transaction、兑换一次性 Code、刷新设备凭据及修改已登录成员的密码。成员浏览器始终留在 Runner 源上。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与推迟事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

可选的 `cloud` 配置接受受信 Host 的凭据引用和员工授权有效期。云端登录、访客接入、实时授权和登出通过服务间接口完成。面向员工的登录由[云端 profile](../../bundle/team-cloud-agent/README.zh.md)提供。

```yaml
plugins:
  '@deepseek-ai/dsh-team-control-plane-http':
    organizationId: 019400a1-0000-7000-8000-000000000000
    pathPrefix: /team/device
    maxRequestBodyBytes: 16384
```

`pathPrefix` 下的 POST 路径为 `/start`、`/login`、`/redeem`、`/refresh`、`/refresh/rotate` 和 `/password`。用 `organizationId` 指定账户命名空间。`/login` 成功时返回一次性 Code 和已认证账户的 `loginName` 与 `displayName`。账户凭据无效时返回 401。设备授权拒绝时返回 403 并携带 `reason`，请求体格式错误时返回 400。

`/refresh/rotate` 要求后继令牌的 SHA-256 摘要采用规范的 base64url 编码，并且该摘要和 Refresh Token 一并签名。设备授权的[轮换结果](../../../docs/subsystems/device-authorization.zh.md#refresh-token-families)区分首次提交与提交确认。`/refresh` 服务于使用服务端生成后继令牌的 Runner。

两个刷新接口都接受可选的字符串字段 `runnerVersion`。省略该字段时保留已记录的版本。传入非字符串或空白字符串时，接口返回 HTTP 400。

`/password` 需要 `Authorization: Bearer <访问 Token>`，请求体为 `currentSecret` 与 `newSecret`。Token 说明是哪个账户、哪台设备在请求；当前密码经 `accountAuth.authenticate` 再次校验，说明持有 Runner 的人就是该账户的主人。缺失、过期、已吊销或属于其他组织的 Token 回答 401；当前密码错误回答 403 `current-secret-incorrect`；新旧密码相同回答 400 `secret-unchanged`；不满足部署策略的新密码回答 400 `weak-secret`，并携带 `policy`（`minLength`、`requiredClasses`），让 Runner 用自己的语言陈述规则。成功后，该账户的 Control Plane 浏览器 Session 全部结束，该账户其余所有有效设备被吊销，发起请求的设备保持绑定。每次尝试都以 `member.password.change` 记入审计，允许或拒绝皆记。输错当前密码与登录失败共用同一个锁定计数。

-----

<a id="understand-the-implementation"></a>
## 理解实现

### 每一个请求体在接缝看到它之前都被解析

接缝的类型是它的调用方所许下的承诺，而一个经 HTTP 到达的调用方并未许下这样的承诺。每个端点逐字段构造接缝自己的请求，因此缺失的 `publicKey` 或设备词表不治理的平台在这里就是 400，而不是更深处的一次约束违反。

### 不是拒绝的失败不说明自己

一次拒绝携带接缝的词。其他任何情况回答 500 并附 `{"error":"internal"}`：Runner 得知这个部署有问题，除此之外什么也不知道。

### 源码地图

| 路径 | 角色 |
|---|---|
| [`src/index.ts`](src/index.ts) | 四条路由、账户认证、请求体解析与拒绝映射 |
| [`src/protocol.ts`](src/protocol.ts) | 两侧共同导入的路径与协议版本 |

-----

<a id="further-exploration"></a>
## 延伸阅读

- [团队 Handoff 子系统](../../../docs/subsystems/team-handoff.zh.md)——两侧的完整流程。
- [`device-authorization`](../../account/device-authorization/README.zh.md)——这些端点所暴露的接缝。
- [`team-account-client`](../team-account-client/README.zh.md)——调用它们的那个 Runner。

<a id="model-experience"></a>
## 模型体验

无，因为这些端点只存在于服务端，不注册任何 Prompt 段、工具或 Request Context。

#### KV Cache 影响

这里没有任何东西进入模型请求，因此本包没有请求前缀，也没有缓存影响。

## 已知限制与推迟事项

<a id="known-limitations-and-deferred-work"></a>

这些是当前契约的约束，不是任务清单。

- **没有面向成员浏览器的端点**——Runner 拥有账户表单，并通过配置好的 Control Plane 源调用这些路由。
- **没有限速** —— 接缝会拒绝错误的 Code 或签名，但这里没有任何东西在两次尝试之间放慢调用方。
- **协议版本是发送的，不是协商的** —— Runner 声明它说哪个版本，接缝拒绝不匹配。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文 —— 点击展开</summary>

这些端点是对着一个真实的设备授权组合而不是桩来测试的，因为值得测的是：一个经 HTTP 到达的请求体，能以接缝所要求的形态抵达接缝。

</details>

**运行时不变量：**不发布伴随文件：本包注册三条 HTTP 路由，解析请求体后交给设备授权 seam；每个值得检查的关系（code 只用一次、签名可验证、重放即吊销 family）都属于该 seam 及其存储。
