---
description: "员工与访客共用的会话文件上传、选择、预览和下载组件。"
kind: "package-library"
---

# @deepseek-ai/dsh-client-cloud-files

[English](README.md) | 中文

## 概述

在员工 Web 会话和应用 Chatbox 内显示文件面板。调用方提供已授权的 HTTP 端点、认证信息、语言和附件选择回调。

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

使用本包导出的 `ConversationFiles` 组件并导入其样式。员工页面提供会话文件集合地址与 CSRF 请求头。Chatbox 提供应用文件端点和访客令牌。选择回调返回下一条消息要提交的文件标识。

<a id="understand-the-implementation"></a>
## 理解实现

每次文件请求使用当前对话的端点。上传重试沿用操作标识。预览和下载先读取带认证的响应，再创建浏览器对象 URL。切换会话或关闭预览时会取消过期请求并释放对象 URL。

<a id="further-exploration"></a>
## 延伸阅读

[云端文件接口](../../team/team-cloud-bff/README.zh.md) · [文档 Worker](../../team/team-cloud-worker/README.zh.md)

<a id="model-experience"></a>
## 模型体验

间接，通过提交消息时选中的原生附件。

#### KV Cache 影响

组件渲染浏览器状态。Agent 的附件投影决定模型请求中的对应文本。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 组件可以预览文本和 PDF 响应。其他格式可以下载原文件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

两个前端共享浏览器类型。Host 在每次操作时校验会话归属和当前角色权限。

</details>
