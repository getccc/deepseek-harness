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
3. 重新构建插件，在 Team 侧边栏打开**知识库检索**，选择一个知识库并打开文档，验证导航。
