---
kind: upgrade-guide
description: "Team 客户端移除了独立的知识检索页面及其浏览器端导出。"
---

# Team 知识库导航

[English](guide.md) | 中文

## 变更

Team 侧边栏的**知识库检索**入口打开已授权的知识库与文档。独立的检索排名页（`knowledge-search`）及其从结果发起对话的操作已移除。打开该页或导入其展示辅助函数的插件需要更新。

## 迁移

1. 要打开文档浏览页，请从 `@deepseek-ai/dsh-client-ui-knowledge-panels/client` 导入 `BASES_PANEL`，并将其传给 `ctx.layout.selectPanel`。该面板 ID 为 `knowledge`。替换使用 `SEARCH_PANEL` 或字面值 `knowledge-search` 的链接。
2. 移除对 `DiscussTarget`、`KnowledgeSearchInjected` 和 `KnowledgeSearchPanelProps` 的导入。自行提供检索界面的插件可调用 `ctx.remote.knowledge.search` 并展示结果。客户端包同时移除了排名与文档列表辅助函数（`groupByDocument`、`highlight`、`formatScore`、`feedOf`、`FEED_LIMIT`）及其类型（`DocumentGroup`、`TextRun`、`FeedDocument`）。
3. 如果插件提供 `KnowledgeBasesInjected`，请增加 `search(knowledgeRef, query)`，调用 `ctx.remote.knowledge.search(query, 'selected', [knowledgeRef])`，解包并返回 Remote 的结果。
4. 面板注入还需提供 `folders(knowledgeRef)` 和 `folderDocuments(knowledgeRef, path, page, keyword)`，分别转发到对应的 Remote。自定义知识服务、数据源和网关提供方需实现文件夹列表，并在分页前按文件夹筛选直属文档。
5. 部署支持文件夹的数据源和控制面（知识协议第 4 版）。重新构建插件，打开**知识库检索**，选择一个空间及其嵌套文件夹，验证文档列表。
