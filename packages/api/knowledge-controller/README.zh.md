---
description: "Team Remote 提供已授权知识库、文档预览、检索排名及会话范围的接口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-knowledge-controller

[English](README.md) | 中文

## 概述

`dsh-api-knowledge-controller` 向客户端提供 Team 知识库接口。文档浏览页可读取已授权的知识库和文档，`/knowledge` 选择器可读取并记录会话的检索范围。客户端也可以直接请求按相关性排名的段落。Host 提供方持有设备 Token，并检查成员的访问权限。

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

在已挂载知识提供方的组合中挂载它；它注册 `knowledge` Remote 命名空间。

### 最小配置

`searchDocuments` 设置 `search` 返回的排名所包含的不同文档数，默认为 `10`。提供方可以设置更低的上限。

```yaml
- name: '@deepseek-ai/dsh-knowledge-team'
  config:
    controlPlaneUrl: https://dsh.company.com
- name: '@deepseek-ai/dsh-api-knowledge-controller'
```

### 远程方法

| 方法 | 回答什么 | 需要会话 |
|---|---|---|
| `scope(sessionId)` | 某个会话可以从什么中选择、它选了什么，以及已选引用中哪些已不在目录里 | 是 |
| `choose(sessionId, mode, knowledgeRefs?)` | 记录 `off`、`all` 或所选知识库，并回答同样的视图 | 是 |
| `chooseDocuments(sessionId, documents)` | 把会话收窄到一个已授权知识库中的文档，每份文档连同它被选中时的标题一起记录，并回答同样的视图 | 是 |
| `directory()` | 该成员此刻可以检索的知识库，并带上 Control Plane 为每个知识库报告的文档数量与创建时间 | 否 |
| `folders(knowledgeRef)` | 空间内的文件夹路径，父目录排在子目录前 | 否 |
| `folderDocuments(knowledgeRef, path, page, keyword)` | 按标题或文件名筛选该文件夹的直属文档，关键词为空时列出所有直属文档 | 否 |
| `documents(knowledgeRef, page?)` | 某个知识库中文档的一页，每份都由受治理引用命名 | 否 |
| `documentContent(docRef, signal)` | 原文件及可选的 Word 或 PowerPoint 预览 PDF，或有长度限制的解析正文 | 否 |
| `documentText(docRef)` | 源提供的解析文本与截断标记，无预览文本时返回 `null` | 否 |
| `search(query, mode, knowledgeRefs?)` | 相关度最高的 `searchDocuments` 份文档中的最佳段落（按文档分组），以及实际被检索的知识库 | 否 |

目录在每次调用时重新读取而不缓存：上次查看之后被撤销的授权应当让选择器变窄，管理员停用的知识库应当从中消失。

成员随时可浏览目录、查看文档或检索知识。上述操作无需打开会话，也不会追加会话事件或启动模型轮次。Control Plane 对每次请求按成员的当前权限授权。

### 文档为何带着它被选中时的标题

`chooseDocuments` 记录浏览器发来的每个标题，而不是去查一次。并不存在描述单份文档的受治理操作，而为了一个标签加一个这样的操作，会让打开对话之前多一次 Control Plane 往返。标题不是授权事实——装着这份文档的知识库才是，它在本次调用里对照目录被授权——因此标题被折叠为一行、至多 200 个字符（因为它会进入提示词），并按成员看到的样子记录下来。

### 选择为何携带名字

范围事件在每个引用旁记录一个显示名称，因为提示词会写出所选知识库，而模型可见的名字必须能从会话日志重建。名字取自做出选择那一刻的目录。

这也是目录中不存在的引用被拒绝而不是被记录的原因。Control Plane 在检索时本来也会拒绝它，而记录它等于在日志里放进一个任何检索都无法兑现的名字。

<a id="understand-the-implementation"></a>
## 理解实现

### 设计理念

这里不做任何授权。本 controller 提供的目录，是 Control Plane 已经按成员持有的权限收窄过的；而基于已记录选择的检索会被再次单独授权。它拥有的是成员意图与日志所述之间的差异——这正是陈旧选择被报告而不是被静默收窄的原因。

### 源码地图

| 文件 | 内容 |
|---|---|
| [`src/index.ts`](src/index.ts) | `knowledge` Remote 命名空间、其请求校验、范围投影、文档列表与阅读，以及成员自行运行的检索 |

<a id="further-exploration"></a>
## 延伸阅读

- [dsh-client-ui-knowledge](../../client/ui-knowledge/README.zh.md) —— 本命名空间服务的选择器与 Chip。
- [dsh-client-ui-knowledge-panels](../../client/ui-knowledge-panels/README.zh.md) —— 侧边栏的知识库浏览与文档预览入口。
- [知识子系统](../../../docs/subsystems/knowledge.zh.md) —— 本包记录的范围值。
- [Team 私有知识 Agent Note](../../../.agents/notes/proposed/feature/2026-09-01-team-private-knowledge-control-plane.zh.md) —— 范围为何存在于会话日志中。

<a id="model-experience"></a>
## 模型体验

间接影响，通过 `dsh-tool-knowledge`：本包记录的范围决定它的提示词章节写出什么，也决定它的工具是否被提供。本 controller 不贡献提示词，也不注册 schema。通过 `search` 运行的检索，以及通过 `documents` 和 `documentContent` 运行的列表与阅读，都完全不到达模型——它们回答的内容交给浏览器，到此为止。

#### KV Cache 影响

无直接失效，但一次已记录的选择会造成失效：具名消费方的提示词章节和工具列表都会改变，因此随后的请求会重读其前缀。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了本 controller 自身在何处不完整。它们是当前的包约束。

- **选择需要一个活跃会话** —— `scope` 与 `choose` 按会话 id 解析 agent，没有活跃 agent 时拒绝，因此无法为一个没在运行的会话设置范围。`directory` 与 `search` 不需要会话。
- **成员自行运行的检索不被记录在任何地方** —— `search` 不追加会话事件，而 Control Plane 审计的是这次检索本身，不是哪个浏览器界面发起了它。
- **文档大小与转换。** Controller 将原文件和可选的 PDF 编码为 base64。转换 DOC、DOCX、PPT 和 PPTX 时，Host 的 Office 转换器在缓存未命中时重新核验权限，并在渲染前校验原文件摘要。关闭标签页会取消读取。无法转换时，浏览器可单独请求解析正文。
- **没有变更通知** —— 已打开选择器的浏览器不会得知授权发生了变化；它在下次打开时看到收窄后的目录。
- **没有逐次选择的审计** —— 记录范围只写会话事件。成员检索了哪些知识库由 Control Plane 在检索时审计，判定发生在那里。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 —— 点击展开</summary>

方法只声明调用方会传的参数。生成的 Remote 客户端按*声明*的参数个数校验，因此浏览器一旦省略末尾的可选参数，调用在到达传输层之前就被拒绝（`expected 3 argument(s), got 2`）。于是没人会传的上界只能作为 Control Plane 的配置项存在，而不是这里一个无人使用的可选参数；分页大小、字节上界与结果条数上界都不在本接口上。能发现这类回归的只有 `apps/web/tests/knowledge-panels.e2e.ts`，因为只有它跑生成的客户端。

</details>

**运行时不变量：**不发布伴随文件：controller 在调用之间不持有任何状态，也不拥有注册表；记录的范围只引用成员选择时可检索的知识库，这一点在 `choose` 内对同一次调用读取的目录强制执行，并由本包测试断言。
