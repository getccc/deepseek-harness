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
    previous: "2026-11-25-latest-reminder-source"
    after: "82cc8dd076f189279991f035038305478bab126d7f3586825e99e0a90bfad942"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "f755354dd946189b103f31f42f8c9518c95130716241b5a4241fd01ca6b80b59"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "fbcfb87ab4dd1af0c1575a91087f37b2c1f0929c4fa7106c019c7df35d742d34"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "5109cbd862ef8bde035713ab9ceee5936e08a9ece94f7fc28697ad641b427891"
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
