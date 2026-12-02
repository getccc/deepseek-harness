---
description: "从侧边栏浏览已获授权的 Team 知识库并预览文档。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge-panels

[English](README.md) | 中文

## 概述

Team 成员从侧边栏打开**知识库检索**，可以看到自己有权访问的知识库。选择一个知识库即可浏览文档，再选择一份文档即可预览原文件或解析后的文本。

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

`sidebar.panellist` 中的**知识库检索**入口打开 `main` 里的 `knowledge` 面板。每张卡片对应一个成员有权访问的知识库。若有文档数或创建日期，卡片也会显示这些信息。

### 成员如何在其中移动

选择知识库即可查看其中的文档。点击面包屑中的**知识库检索**可返回目录。文档在右侧抽屉中打开，点击关闭按钮或抽屉外部、按 Esc 键都可关闭。抽屉遵循系统的减弱动态效果设置。

抽屉顶部是文档名，关闭控件旁提供复制文档文本（当文档有文本时）和保存原文件（当 Control Plane 提供了原文件时）。文档放在下方的纸面上。Markdown 文件按文档绘制，PDF 按页面绘制，分别由 `dsh-client-ui-sidebar-documentpreview` 在 `document.view` 链中注册的渲染器完成；没有渲染器认领的文本按原样显示，图片由其字节绘制，其他文件说明这里无法显示，同时仍提供下载。PDF 的页面在渲染器的缩放视口内滚动，视口填满纸面，缩放控件因此保持可见；其他文档随抽屉滚动。超出限额的文件由 Control Plane 回落为解析文本，这份文本从不交给 PDF 渲染器，并在被截断时给出提示。

文档卡片底部显示文件类型、大小和日期。正在处理或无法检索的文档还会显示「解析中」或「不可检索」。

分页器固定在面板右下角。有总数时，它给出总数和至多七个页码位：首页、末页、当前页及其前后各一页，中间省去的部分用省略号表示；靠近两端时窗口滑向那一端，让分页器保持同一宽度。没有总数时，它只给出当前页，并在本页已满时提供下一页。

### 面板何时读取数据

每次打开面板都会读取已获授权的目录。切换知识库或翻页会读取相应的文档列表，打开文档会读取其内容。Control Plane 在每次读取时检查访问权限。

卡片上的数量与创建日期是 Control Plane 上次对账时记录的，不是实时读数：目录是一个授权答案，不会触及知识源。两者都不上报的部署会直接省掉卡片底部那一行，而不是显示 0 —— 比这两个字段更早的 Control Plane 就是这种情况。

<a id="understand-the-implementation"></a>
## 理解实现

### 源码地图

| 文件 | 内容 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 注册侧边栏入口和文档浏览面板，并调用知识库 Remote |
| [`src/client/KnowledgeBasesPanel.tsx`](src/client/KnowledgeBasesPanel.tsx) | 知识库卡片、面包屑、文档卡片，以及抽屉何时打开与离开 |
| [`src/client/DocumentDrawer.tsx`](src/client/DocumentDrawer.tsx) | 抽屉中的一份文档：它的读取、复制与下载控件，以及以抽屉自身绘制为兜底的 `document.view` 链 |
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

无。浏览知识库和预览文档不会发起模型请求。

#### KV 缓存影响

读取文档不影响模型的 KV 缓存。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **Office 文件不在这里绘制** —— 抽屉绘制 `document.view` 渲染器认领的文档（目前是 Markdown 与 PDF）、文本和图片。`.docx`、`.xlsx` 或 `.pptx` 会以字节到达，显示为「这里还不能显示」并提供下载，因为 Office 渲染器只注册在右侧 Sidebar 按会话划分的文档槽中。没有 `dsh-client-ui-sidebar-documentpreview` 的组合里，Markdown 也只按纯文本显示，PDF 显示为「这里还不能显示」。
- **文档列表一次一页** —— 知识库内没有搜索、没有排序、也没有文件夹树，因此要在成千上万份文档里找到一份，只能一页页翻过去。
- **预览权限** —— 再次打开同一份文档时，会按成员当前的权限读取内容。
- **没有变更通知** —— 一直开着的面板不会得知授权发生了变化；它会在下次打开时看到收窄后的目录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文 —— 点击展开</summary>

`knowledge` Remote 命名空间每个 Client 只挂载一次，由 `dsh-client-ui-knowledge` 挂载。本插件注入 `remote.knowledge` 且从不挂载它：第二次挂载会因命名空间冲突被拒绝，而竞争失败的那个插件会因此下线。

</details>

**运行时不变量：** 不发布伴随包：本包拥有的每条关系都在同名 id 的行与面板之间，而槽注册表本就不允许破坏它；面板也不持有任何第二次观察可能与之不一致的状态。
