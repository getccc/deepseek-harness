---
description: "为云端 Host 提供按会话授权的附件与隔离执行的文档任务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-team-cloud-worker

[English](README.md) | 中文

## 概述

员工和应用访客可以上传文件、将文件用于提问、预览结果并下载原始文档。每次读取都在当前会话内解析文件标识。文档生成与 Office 渲染在一次性离线容器中执行。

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

在云端 Host 使用的容器引擎上构建 Worker。在主仓根目录执行以下命令。使用其他本地镜像名时，同时设置 `DSH_CLOUD_WORKER_IMAGE`。

```sh
docker build -t dsh-cloud-worker:1 packages/team/team-cloud-worker/image
```

在控制台向员工或应用的角色授予所需的云端文档操作。Chatbox 还需在应用发布版本中选择对应工具。Office 生成支持 Word、Excel 和 PowerPoint。Office 预览为 PDF。上传、原文件下载和纯文本预览使用原生附件存储。

<a id="understand-the-implementation"></a>
## 理解实现

文件索引记录会话归属、浏览器使用的不透明文件标识、原生附件引用和重试键。每个会话同时运行一个任务，任务只接收选中的输入字节。Host 以非特权用户运行容器，并限制只读根文件系统、临时磁盘、CPU、内存、进程数和时间。Worker 接收一个输出文件，正常完成或取消后确认容器已移除。

<a id="further-exploration"></a>
## 延伸阅读

[浏览器文件访问](../../client/cloud-files/README.zh.md) · [Worker 镜像](image/Dockerfile)

<a id="model-experience"></a>
## 模型体验

### 会话文件与文档工具

#### 模型看到什么

模型会收到选中附件的文件名和会话文件地址。附件地址以 `/session-files/` 开头。五个受控工具分别列出文件、按页读取文本、创建 Office 文档、用 Python 处理所选文件或运行受支持的文本命令。工具返回有上限的文本或输出文件标识。

#### Token 影响

仅已授权的工具会加入 schema。读取的文本页进入会话。模型收到生成二进制文件的引用。

#### KV Cache 影响

文件选择与工具结果追加到会话历史。角色或应用发布权限发生变化时，下一次模型请求的工具 schema 集合可能变化。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 文档处理需要本地镜像和可用的 Docker 兼容命令行。单文件大小、会话存储、并发和临时磁盘各自有独立限额。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文</summary>

镜像通过标准输入接收 JSON，通过标准输出返回生成的数据。容器在无网络、无主机目录挂载、无上游凭据的环境运行。

</details>
