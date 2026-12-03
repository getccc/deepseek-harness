---
description: "WeKnora 知识源提供方：Control Plane 调用的那组固定端点、逐操作凭据解析、结果上界，以及封闭失败映射。"
kind: "package-reference"
---

# @deepseek-ai/dsh-knowledge-weknora

[English](README.md) | 中文

## 概述

`dsh-knowledge-weknora` 在一个 WeKnora 部署之上提供 `ctx.knowledgeSource`。它是 Control Plane 中唯一持有知识凭据并讲知识产品协议的地方：调用一组固定端点，按操作解析 API 密钥，限定返回内容的规模，并把每个失败映射到封闭的原因。它对提问者一无所知；前面受治理的 gateway 已经做出了决定。只在 Control Plane 中挂载它。它的契约钉在一个真实部署自己的响应上，而不是上游的 Markdown——后者描述了部署并不提供的端点。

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

在 `team-control-plane` 组合中，与消费它的受治理知识网关并排挂载。

### 何时选用

当部署的私有知识存放在 WeKnora 时选用。使用其他知识产品的部署针对同一接缝再写一个提供方；本包之上的任何东西都不需要改。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-knowledge-weknora'
  config:
    sourceCode: prod
    baseUrl: http://127.0.0.1:8080
    credentialRef: WEKNORA_API_KEY
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sourceCode` | — | 本部署对该数据源的代码，`KnowledgeRef` 的第二个分段 |
| `baseUrl` | — | WeKnora API 所在的来源 |
| `credentialRef` | — | 解析为 WeKnora **空间** Key 的凭据引用 |
| `includeShared` | `false` | 同时列出其他空间共享进该 Key 所属空间的知识库 |
| `requestTimeoutMs` | `30000` | 一次上游调用可用的时长 |
| `maxSearchResults` | `20` | 一次检索最多返回的段落数 |
| `maxSearchDocuments` | `20` | 一次按文档排名的检索至多回答的文档数 |
| `documentSearchCandidates` | `200` | 按文档排名的检索在分组之前向知识源请求的段落数 |
| `passagesPerDocument` | `3` | 按文档排名的答案中每份文档至多携带的段落数 |
| `maxPassageChars` | `4000` | 一个段落最多携带的字符数 |

`sourceCode`、`credentialRef` 和 `baseUrl` 在插件加载时校验。数据源代码被限制为审计 token 字符集下的 19 个字符，因为它是 `KnowledgeRef` 中由部署选择的部分，而整个引用必须放得进审计存储会记录的内容。

### 使用空间 Key，不要用平台 Key

WeKnora 以 `X-API-Key` 认证。**空间** Key 固定访问其所属空间；**平台** Key 能访问任意空间，并通过 `X-Tenant-ID` 请求头指定是哪一个。持有平台 Key 的 Control Plane 可以读到它所治理空间之外的知识，因此部署配置的是空间 Key——这也是本提供方没有租户字段的原因：使用空间 Key 时无需指名任何租户。

### 其他空间共享的知识

每个 WeKnora 账号都拥有一个空间，所以其他成员创建的知识库位于该成员的空间里，空间 Key 列不到它。WeKnora 只通过共享空间（上游称 `organization`）跨空间访问：各空间加入共享空间，各自的所有者把选定的知识库共享进去。`includeShared: true` 时，提供方还会列出其他空间共享进该 Key 所属空间的知识库，网关像治理本空间的知识库一样治理它们。除非部署要求，它保持关闭，因为它把本 Control Plane 读取的范围从一个空间扩大到其他成员选择共享进来的任何内容。WeKnora 只向拥有完全访问权限或 `manage_spaces` 能力的 Key 列出共享，因此权限更窄的 Key 会让每次列举都失败。

共享知识库保留其所在空间的 embedding 模型，而该 Key 所属空间的任何知识库都不与之共享这个模型，因此跨越两者的检索按 embedding 模型各发一次上游调用。

### 上界与成本

`maxSearchResults` 被应用两次：作为上游的 `match_count`，以及在解码结果之后再应用一次。第二次不是多此一举。在 WeKnora 的上下文增强开启时——本提供方保持它开启，因为周边上下文正是本阶段所没有的文档阅读的部分替代——`match_count` 不是硬上限：端点返回最佳命中及其父级、邻近和关联分片，因此请求十条会返回十一条。

设置了 `maxDocuments` 的检索改为按文档排名。段落会聚集在长文档里——年度报告的每个页眉都匹配「年度报告」，因此在线上部署中，前 10 个段落来自 2 份报告，前 100 个来自 8 份——按段落数设上限所能点出的文档很少。提供方向知识源请求 `documentSearchCandidates` 个段落，让每份文档排在其第一个段落的名次上，每份至多保留 `passagesPerDocument` 个段落并维持其原有顺序，在受 `maxSearchDocuments` 限制的 `maxDocuments` 处停止；答案按文档依次分组。在探测过的查询中，200 个候选在约一秒内覆盖 18 到 39 份不同文档，而离开 Control Plane 的只有分组后的答案。

`match_count` 同时是跨所检索知识库的全局预算而非逐库预算，因此一个知识库可能占满整个结果集，把其余的挤出去。

<a id="understand-the-implementation"></a>
## 理解实现

### 设计理念

任何未经决定放进去的上游内容都不被转发。提供方读取 `content`、`score`、`knowledge_title` 和 `knowledge_base_id`，丢弃 WeKnora 返回的其余全部字段。某个字段仅仅因为出现在响应里就到达模型或审计行——这正是本形状要防止的失效模式。

### 源码地图

| 文件 | 内容 |
|---|---|
| [`src/wire.ts`](src/wire.ts) | 端点、信封、错误码和这些信封读取器 |
| [`src/index.ts`](src/index.ts) | 提供方：配置校验、各个操作、上界和失败映射 |

### 这些端点

`GET /api/v1/knowledge-bases` 列出该空间的知识库，`GET /api/v1/shared-knowledge-bases` 列出共享进该空间的知识库，每个都嵌套在 `knowledge_base` 下；两边都列出的知识库算作本空间的。检索、列文档和读取单个文档在共享知识库上走同样的端点，由 WeKnora 通过共享关系授权。`POST /api/v1/knowledge-bases/{id}/hybrid-search` 检索段落；其请求体的 `knowledge_base_ids` 覆盖范围，但路径仍要求一个 id，且该 id 必须是列表的成员——列表之外的路径 id 会以 `ErrNotFound` 被拒。因此提供方把一个已授权 id 放在路径上、把完整已授权集合放在请求体里，使路径永远无法扩大范围。

`GET /api/v1/knowledge-bases/{id}/knowledge/folders` 返回文件夹树。提供方沿用源目录的路径及顺序。按目录读取文档时，请求传入 `folder_path` 和可选的 `keyword`，返回的每份文档都必须属于该路径。

`GET /api/v1/knowledge-bases/{id}/knowledge?page&page_size` 列出某个知识库中的文档，它的信封与分块列表的一样在 `data` 旁携带计数。提供方只在 `total` 是整数计数时读取它，用 `maxDocumentsPerPage` 限制 `page_size`，并拒绝 `id` 无法装进受治理文档引用的行。行上的 `description` 是知识源生成的摘要，在其摘要任务运行之前为空；它作为展示文本携带，与段落相同。

`GET /api/v1/knowledge/{id}` 是一份文档自己的记录，也是持有它的知识库唯一的来源。`GET /api/v1/knowledge/{id}/preview` 提供原始文件，`GET /api/v1/chunks/{id}` 提供在调用方无法接受该文件时代替它的解析文本。用 `preview` 而不是 `download`：两者提供同样的字节，但上游给 `download` 加的是 contributor 加写权限的守卫，而 `preview` 只需读权限，只读的产品界面不应建立在写守卫之上。

只有当源报告了文件名和一个在上界之内的大小时才提供文件，而这个上界还会再对声明的长度以及实际到达的内容各校验一次——低报长度的源无权决定本进程花多少内存。装不下不是失败：提供方改为回答解析文本，按源自己的分块顺序拼接。分块列表在未指定时每页返回 10 个分块、最多 100 个，因此提供方按每页 100 个分块逐页读取，直到文本超过上界或读完源计数的全部分块；不带 total 的页会结束读取，若该页是满页，文本会被报告为已截断。连文本分块也没有的文档是 `document-unavailable`，它说的是源持有这份文档，但没有任何可提供的内容。

媒体类型来自文件名，从不来自源。这些字节会到达浏览器，而由源选定的类型，就是由源选定的「让浏览器把文件当作别的东西」的方式。

`parse_status` 取值 `pending`、`processing`、`finalizing`、`completed`、`failed`、`cancelled` 或 `deleting`，`enable_status` 取值 `enabled` 或 `disabled`。提供方只对既 `completed` 又已启用的文档宣称 `ready`，把三个进行中的词读作 `processing`，其余一切——包括本次构建不认识的词——读作 `unavailable`，即承诺最少的那个状态。

### 不可能返回可加载 URL

`hybrid-search` 不接受 `resource_urls` 参数。该开关只存在于 WeKnora 的聊天与会话端点，在那里 `public` 会把 `resource://` 引用改写为可加载链接，而这些端点都不在本路径上。因此不变量 10 依托的是检索端点根本无法产生可加载上游 URL，而不是本提供方请求它不要产生。一条约定测试断言任何被转发字段都不携带 `http` 或 `https` URL，因为后续 WeKnora 版本可能加入该参数或改变其默认值。

检索返回已授权知识库的 `text` 段落以及 `faq` 命中项中的问题和答案。提供方将内嵌的 `resource://` 引用替换为中性占位符，并丢弃其他分块类型。

### 失败

两种信封都会被解码：成功为 `{ data, success: true }`，失败为 `{ error: { code, message, details }, success: false }`——后者把 `AppError` 嵌套起来，而不是像 OpenAPI 文档声明的那样平铺返回。只读取 `code`。`message` 和 `details` 是可能指名内部地址的上游散文，它们绝不离开本包。

可用性与可读性是调用方唯一能据以行动的两个区分：对于正在等待的成员，配置错误的 Key、被撤销的 Key 和限流都是「这个数据源现在没有回应我们」。

<a id="further-exploration"></a>
## 延伸阅读

- [知识子系统](../../../docs/subsystems/knowledge.zh.md) —— 本提供方供给的受治理词汇。
- [Team 私有知识 Agent Note](../../../.agents/notes/proposed/feature/2026-09-01-team-private-knowledge-control-plane.zh.md) —— 凭据和上游地址为何留在这里。

<a id="model-experience"></a>
## 模型体验

无，因为提供方运行在 Control Plane，而 Control Plane 不挂载 agent 也不挂载工具注册表，模型永远到不了它。

#### KV Cache 影响

这里不会改变任何请求前缀。检索到的段落只有在网关授权、且 Runner 侧工具渲染之后才成为模型可见内容，前缀开销落在那里。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了本提供方自身在何处不完整。它们是当前的包约束。

- **多库检索需要同一个 embedding 模型** —— WeKnora 的 `knowledge_base_ids` 只在各知识库共享同一 embedding 模型时跨越多个库，而 API 没有为不满足该条件的集合声明任何错误；跨越两个空间的集合只从其中一个知识库返回结果。提供方上报 `embeddingModelId`，使网关能把混合集合拆成每个模型一次调用。不同调用的分数不可比较，因此网关按名次交替合并各调用的答案，而不是跨调用排序。
- **未知知识库 id 在上游被静默忽略** —— 一个真实 id 与一个未知 id 混在一起的列表会以 `success` 返回，且结果只来自那个真实知识库。提供方会丢弃请求未指名的知识库的命中，但存在性与授权必须在调用之前定下来，而不是之后。
- **解析文本不分页** —— 一份文档的解析文本由源的分块页拼到上界为止，并一次性整体返回。超过上界的文档无法继续往后读，因为这里没有任何东西携带偏移量。
- **没有分块级寻址** —— 文本以一个字符串到达。检索返回的某个段落无法在其中定位，因为分块 id 从不离开本模块。
- **不带分片计数** —— 列表接口的 `chunk_count` 在检索明明能返回分片的知识库上读作零，因此本提供方不再读取它，下游也不再携带该计数。`knowledge_count`、`processing_count`、`created_at` 与 `updated_at` 按列表给出的值原样采用。
- **没有增量列表** —— `list()` 取回全部知识库；WeKnora 在该端点上不提供分页或变更游标。只有文档列表分页，而它同样没有变更游标，因此同一页读两次可能不同。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 —— 点击展开</summary>

本开发备注是维护者的工作上下文：开放问题与尚未决定的探索方向。它明确不具权威性——已交付的行为、限制与既定理由以上文为准。

#### 已发布的 API 文档与部署不一致

WeKnora 仓库的 markdown 描述了一个接受 `knowledge_base_ids` 的顶层 `POST /knowledge-search`，而部署并不提供它；其搜索结果少列了部署实际返回的字段；它还把 `AppError` 呈现为平铺结构，而不是嵌套在 `error` 之下。这里的 fixture 依据部署自身的 OpenAPI 文档与响应固定。升级负责人重读该文档，而不是散文。

</details>

**运行时不变量：**不发布伴随文件：该 provider 在调用之间不持有可变状态，也不发布事件流；返回的每个段落都来自请求指定的知识库，这一点在 `search` 内强制执行，并由本包的契约测试断言。
