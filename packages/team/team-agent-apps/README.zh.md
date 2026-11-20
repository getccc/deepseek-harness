---
description: "保存组织内的 Agent 应用草稿、不可变发布版本和受限访客授权。"
kind: "package-reference"
---

# @deepseek-ai/dsh-team-agent-apps

[English](README.md) | 中文

## 概述

保存组织应用的说明、模型、知识引用、工具和具名技能。管理员可以预览草稿、发布和回滚到已有版本。每个应用有服务身份，绑定组织中当前有效的角色。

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

在[管理控制台](../team-admin-app/README.zh.md)创建 Agent 应用，选择角色和模型引用，再配置说明、知识和工具。预览票据只允许开启一次访问。发布后，新访客会使用所选版本。

<a id="understand-the-implementation"></a>
## 理解实现

SQLite 存储在编辑、发布和修改访问状态时检查预期修订号。每次访问记录私有令牌的哈希与固定版本。禁用应用会令访问失效。模型、知识和文件权限还取决于使用时应用角色的当前授权。

<a id="further-exploration"></a>
## 延伸阅读

[云端浏览器接入](../team-cloud-bff/README.zh.md) · [管理 API](../team-admin-api/README.zh.md)

<a id="model-experience"></a>
## 模型体验

间接，通过云端 Agent 打开应用会话时读取的已发布配置。

#### KV Cache 影响

本服务提供不可变配置。读取方负责生成提示词与工具 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 发布新版本会影响新访客。已有访客一直使用固定的版本定义，直到结束、到期或失去访问权限。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

服务将角色成员关系赋予应用服务身份。公开应用标识用于定位。私有访客授权保留在服务端。

</details>
