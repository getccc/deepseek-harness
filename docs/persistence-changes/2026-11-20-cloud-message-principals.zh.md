---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-20-cloud-message-principals

[English](2026-11-20-cloud-message-principals.md) | 中文

## 概述

云端提示词沿用现有消息来源字段，记录提交请求的组织员工或已发布应用的访客。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-cloud-message-principals
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-19-cua-input-notices"
    after: "b2111a76d206ea4779013b0297e67690b357f06bc71d413339e6ca7aaae1dba7"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-19-cua-input-notices"
    after: "5a282f6011fc86c33ed1ee6bf527d0ffd574cd0383a60a05a65b8bf75e1c418e"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-19-cua-input-notices"
    after: "83d09870bbd11381917e2106e7339b86f8e8ef2b4e626039c0a75eea36da8bec"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-19-cua-input-notices"
    after: "fe098f60b4beb8b2476b34c17534074854c4dfd4a23781d09fef760732b3e074"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

外层 user 与 retry 类型、消息内容和提供方请求保持原有含义。可选的 principal 字段通过 cloud-member 和 cloud-visitor 记录来源。读取方根据当前连接的身份与授权决定资源访问权限。已有历史记录以及省略 principal 的所有者消息含义相同。旧版读取方重建消息时保留这些嵌套字段。会话格式继续使用第 4 版。

<a id="verification"></a>
## 验证

引入云端主体类型前的第 4 版读取方分别以省略 principal、cloud-member 和 cloud-visitor 三种来源解码 employee-knowledge 示例。收件箱条目和用户消息均保留来源，每种情况都还原出两次可回放的模型调用。远程访问、子 Agent 控制和冷会话控制器的 50 个测试通过。employee-knowledge 快照通过云端 profile 验证当前读取方。

<a id="dev-note"></a>
## 开发备注

无。
