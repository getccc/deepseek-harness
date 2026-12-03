---
description: "从侧边栏浏览已获授权的 Team 知识库并预览文档。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge-panels

[English](README.md) | 中文

## 概述

Team 成员打开**知识库检索**后即可看到第一个有权访问的知识库。可以从目录切换知识库，在表格中浏览文档，也可以检索当前库中的相关片段。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与 `@deepseek-ai/dsh-client-ui-knowledge` 一起挂载本面板，该插件提供 Team 客户端的 `knowledge` Remote 命名空间。

### 最小配置

本插件没有配置项。

```yaml
- name: '@deepseek-ai/dsh-api-knowledge-controller'
- name: '@deepseek-ai/dsh-client-ui-knowledge'
- name: '@deepseek-ai/dsh-client-ui-knowledge-panels'
```

### 侧边栏导航

`sidebar.panellist` 中的**知识库检索**入口打开 `main` 里的 `knowledge` 面板。目录列出已授权的知识库，支持按名称或简介筛选。筛选时，当前知识库保持打开。

### 成员如何在其中移动

在左栏选择知识空间，中栏会显示该空间的文件夹。选择文件夹后，右栏列出直接存放在其中的文档，可按标题或文件名筛选。选择**全部文档**可按标题或内容检索整个空间。点击文档标题即可预览。

抽屉顶部显示文档名，有正文时可复制，有原文件时可下载。`document.view` 渲染器显示 Markdown 和 PDF 页面。PDF 页面在缩放视口内滚动，缩放控件保持可见。抽屉直接显示其他文本和图片。文件超过字节上限时，Control Plane 提供解析文本，并标记正文是否已截断。

文档表格显示标题、检索状态、知识简介、附件和更新日期。简介默认显示两行，点开可查看全文。窄屏上，知识空间和文件夹并排显示在文档上方。

分页器固定在面板右下角。有总数时，它给出总数和至多七个页码位：首页、末页、当前页及其前后各一页，中间省去的部分用省略号表示；靠近两端时窗口滑向那一端，让分页器保持同一宽度。没有总数时，它只给出当前页，并在本页已满时提供下一页。

### 面板何时读取数据

切换空间会重新读取文件夹目录，并打开全部文档的第一页。切换文件夹会清空上一次查询，并从第一页开始。每次读取都会检查当前授权。

所选知识库的简介、文档数和创建日期取自目录。数量和日期反映最近一次目录对账时的记录，Control Plane 提供时才显示。分页使用文档列表返回的总数。

<a id="understand-the-implementation"></a>
## 理解实现

### 源码地图

| 文件 | 内容 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 注册侧边栏入口和文档浏览面板，并调用知识库 Remote |
| [`src/client/KnowledgeBasesPanel.tsx`](src/client/KnowledgeBasesPanel.tsx) | 已授权知识库目录、筛选和切换 |
| [`src/client/KnowledgeDocuments.tsx`](src/client/KnowledgeDocuments.tsx) | 当前知识库的分页、检索和预览选择 |
| [`src/client/DocumentTable.tsx`](src/client/DocumentTable.tsx) | 文档信息和按相关性排序的片段 |
| [`src/client/DocumentDrawer.tsx`](src/client/DocumentDrawer.tsx) | 抽屉中的一份文档：它的读取、复制与下载控件，以及以抽屉自身绘制为兜底的 `document.view` 链 |
| [`src/client/SpaceBrowser.tsx`](src/client/SpaceBrowser.tsx) | 切换当前空间的文件夹 |
| [`src/client/documents.ts`](src/client/documents.ts) | 格式化文档标题和日期 |
| [`src/client/Pager.tsx`](src/client/Pager.tsx) | 文档列表的分页器 |
| [`src/client/paging.ts`](src/client/paging.ts) | 总数跨多少页，以及分页器给出哪些页码 |

<a id="further-exploration"></a>
## 延伸阅读

- [dsh-client-ui-knowledge](../ui-knowledge/README.zh.md) —— `/knowledge` 选择器和 Team 知识库 Remote 命名空间。
- [dsh-api-knowledge-controller](../../api/knowledge-controller/README.zh.md) —— 读取目录、文档分页和原文件的 Remote 方法。
- [dsh-client-ui-sidebar-documentpreview](../ui-sidebar-documentpreview/README.zh.md) —— `document.view` 链，以及在抽屉中绘制文档的 Markdown 与 PDF 渲染器。

<a id="model-experience"></a>
## 模型体验

无。读取目录、检索指定知识库和预览文档都在会话之外进行。

#### KV 缓存影响

读取文档不影响模型的 KV 缓存。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **Office 等缺少查看器的文件** —— 抽屉读取所选文档在知识源中的解析正文，成员可阅读、复制或下载原文件。没有解析正文或读取失败时，仍可下载原文件。
- **检索范围** —— 知识源对已编入索引的片段排序，结果数量上限作用于整个所选知识库。未附文档引用的片段可在结果中阅读。有文档引用时可打开原文。
- **预览权限** —— 再次打开同一份文档时，会按成员当前的权限读取内容。
- **没有变更通知** —— 一直开着的面板不会得知授权发生了变化；它会在下次打开时看到收窄后的目录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文 —— 点击展开</summary>

`knowledge` Remote 命名空间每个 Client 只挂载一次，由 `dsh-client-ui-knowledge` 挂载。本插件注入 `remote.knowledge` 且从不挂载它：第二次挂载会因命名空间冲突被拒绝，而竞争失败的那个插件会因此下线。

</details>

**运行时不变量：** 不发布伴随包：本包拥有的每条关系都在同名 id 的行与面板之间，而槽注册表本就不允许破坏它；面板也不持有任何第二次观察可能与之不一致的状态。
