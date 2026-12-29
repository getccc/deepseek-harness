---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-20-cloud-message-principals

[English](2026-11-20-cloud-message-principals.md) | 中文

## 概述

在自动恢复和最新提醒来源的基础上，记录提交云端提示词的员工或已发布应用的访客身份。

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
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "fe6cae0168d2783150108018d78136a81dbe3d07e00064c5cc8a36764e478a24"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "e27139294e7ca306f5b380206d8d5c22cf4adf61c14920cca899db567662fcc9"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "7219caaa6d882b122072e9b8a266621bb2c66d1333367b1d8dae5d9a3004dbe5"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "d82d21f2a8305347c8c6951fe3c37d5a2eb95a69cb8ef75f486c9d8644ed3d17"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

用户和重试来源的可选 principal 字段增加 cloud-member 与 cloud-visitor 两种身份。消息、收件箱和标题请求记录保留原有外层来源标记及载荷。未携带身份的消息、IM 转发、自动恢复和最新提醒仍沿用原来的含义。版本 4 读取器恢复消息时保留嵌套的身份信息。Host 根据已认证连接和当前授权检查访问权限，恢复的身份信息本身不授予权限。

<a id="verification"></a>
## 验证

分别使用员工身份、应用访客身份和不带身份的消息回放 employee-knowledge 会话。三份版本 4 日志均在收件箱插入记录和用户消息中保留了预期的身份信息，且各自还原了两次模型调用。team-cloud-agent 的员工知识库快照也在完整云端 Host 上通过，覆盖已发布知识的可见性及受限知识的隔离。

<a id="dev-note"></a>
## 开发备注

无。
