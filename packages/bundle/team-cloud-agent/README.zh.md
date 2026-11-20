---
description: "为组织托管员工 Web 和应用 Chatbox 的云端启动组合。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-team-cloud-agent

[English](README.md) | 中文

## 概述

云端 Host 在一个进程内接收员工 Web 和嵌入式 Chatbox 的请求，并运行原生 Agent 会话。组织控制面持有账号、应用发布版本、资源授权和上游凭据。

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

先按[团队控制面说明](../team-control-plane/README.zh.md)配置组织资源。在控制面设置 `DSH_TEAM_ORGANIZATION_ID` 和 `DSH_CLOUD_PUBLIC_ORIGIN`。在两个服务各自的凭据存储或服务端环境中配置相同的 `DSH_CLOUD_SERVICE_SECRET`。两个 profile 使用各自的 `DSH_HOME`。

在主仓根目录启动控制面，先应用组织资源补丁，再应用云端接入补丁。接入补丁会安装本地凭据提供方。部署已使用其他凭据提供方时，可以在最后一层补丁中禁用 `cloud-local-credentials` 行。

```sh
pnpm dsh --profile team-control-plane --patch /etc/dsh/company.patch.yml --patch packages/bundle/team-control-plane/cloud-members.patch.yml
```

在云端 Host 环境中，将 `DSH_CLOUD_CONTROL_PLANE` 设为受信任的控制面源地址，`DSH_CLOUD_PUBLIC_ORIGIN` 设为员工访问的 HTTPS 源地址，`DSH_CLOUD_MODEL` 设为员工获准使用的目录模型。启用文件工具时先构建[文档 Worker 镜像](../../team/team-cloud-worker/README.zh.md#use-this-package)。在第二个进程中启动云端 profile。

```sh
pnpm dsh --profile team-cloud-agent
```

云端服务默认监听 `127.0.0.1:3096`。反向代理将 `/cloud/` 和 `/chatbox/` 转发到该服务，并启用 WebSocket 升级和流式传输。员工在 `/cloud/` 登录。有权限的管理员在现有控制台 `/team/admin/` 发布 Agent，可复制 Chatbox 链接或嵌入代码。

员工可在侧栏新建对话或打开历史会话，在消息框中选择知识库，并使用账号获准的文件操作。

打开已发布的 Chatbox 链接或网页中的嵌入式 Chatbox，点击「开始对话」即可以访客身份向应用提问。刷新当前标签页会恢复这次对话。点击「结束对话」后可以发起一次独立的新对话。

<a id="understand-the-implementation"></a>
## 理解实现

[组合补丁](cordis.patch.yml)装配原生会话控制器、持久化、Agent Loop、受控模型与知识传输，以及隔离的[浏览器接入层](../../team/team-cloud-bff/README.zh.md)。会话日志和文件存在云端主目录下，资源授权和发布记录存放在控制面。

`cloud-employee` 预设提供个人助手的工具。`cloud-application` 加载访客会话固定的发布版本。会话检查点保存已受理的消息，并在调用模型或工具前写入请求记录。进程中断后，再次订阅历史会显示未完成的轮次。浏览器重新连接仍在运行的进程时，可以继续接收当前回复。

<a id="further-exploration"></a>
## 延伸阅读

[应用发布与访客会话](../../team/team-agent-apps/README.zh.md) · [控制面云端接入补丁](../team-control-plane/cloud-members.patch.yml)

<a id="model-experience"></a>
## 模型体验

间接，通过该 profile 装配的受控模型适配器、应用说明与工具。

#### KV Cache 影响

运行时依据当前 Agent 配置构建请求前缀。该组合本身不追加独立的请求文本。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 每个云端主目录使用一个写入实例。部署多个云端 Host 时，路由和存储需要维持同一会话的归属。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

对外监听器单独使用一个 Cordis Web 服务。只有员工和应用接入插件在该服务注册公开路由。

验证测试用 WeKnora 部署时，将 `DSH_CLOUD_E2E_WEKNORA_CONFIG` 指向私有 JSON 文件，填写源地址 `origin`、空间凭据 `key`、员工文档库 ID `handbook` 和公开 FAQ 库 ID `faq`。提供两个知识库都可命中的 `query`，并用 `employeeMarker`、`publicMarker` 分别指定预期段落中不同的短语。构建后运行 `DSH_EXAMPLE_MODE=lib pnpm exec vitest run --config vitest.e2e.config.ts apps/cli/tests/profiles/team-cloud-agent/tests/deployment.e2e.ts`。测试读取知识源，启动使用临时数据目录的控制面和云端服务。本地测试模型从实际工具结果中引用命中的短语。

</details>
