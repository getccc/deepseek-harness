---
description: "为员工和应用对话验证浏览器身份、检查会话归属，并按授权访问组织资源。"
kind: "package-reference"
---

# @deepseek-ai/dsh-team-cloud-bff

[English](README.md) | 中文

## 概述

云端监听器接收员工对话与公开应用的访客请求。浏览器 Cookie 和访客令牌向 Host 表明来访身份。Host 使用独立的受托凭据在组织控制面访问模型、知识和文件工具权限。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

通过[云端 Agent profile](../../bundle/team-cloud-agent/README.zh.md)装配本包。员工登录后可以选择已获授权的知识库，创建或恢复会话、发送消息并订阅回复。应用 Chatbox 通过已发布应用标识或一次性预览票据获取当前访客的令牌。

<a id="understand-the-implementation"></a>
## 理解实现

员工会话属于组织及账号。应用会话绑定组织、应用、访客和固定版本。发送、读历史、订阅事件和访问文件均检查归属。相同的消息请求标识由原生[会话接入](../../api/session-controller/README.zh.md)去重。员工通过 WebSocket 接收订阅初始快照及增量。访客通过流式 HTTP 响应接收筛选后的文本、文件名和轮次状态。

<a id="further-exploration"></a>
## 延伸阅读

[隔离文档执行](../team-cloud-worker/README.zh.md) · [应用定义](../team-agent-apps/README.zh.md)

<a id="model-experience"></a>
## 模型体验

### 已发布应用的说明

#### 模型看到什么

访客所用发布版本的应用说明和具名技能说明进入系统提示词。这些说明进入 `published-application` 提示词分段。发布版本的工具清单限定该 Agent 可以使用的工具。

#### Token 影响

同一访客会话每次请求都会带上这些说明。已开放工具的 schema 各自产生相应的输入开销。

#### KV Cache 影响

同一访客会话内的说明固定。使用其他发布版本的新会话可以有不同前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 一个在线订阅属于一个云端 Host。重新打开时需要有效的浏览器凭据，以及持有该会话持久数据的 Host。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

归属索引保存身份绑定。对话历史和工具结果由原生会话持久化服务保存。

</details>
