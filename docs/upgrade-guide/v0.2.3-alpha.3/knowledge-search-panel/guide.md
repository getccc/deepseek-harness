---
kind: upgrade-guide
description: "Team clients remove the standalone knowledge-search panel and its browser exports."
---

# Team knowledge navigation

English | [中文](guide.zh.md)

## Change

The Team sidebar’s **Knowledge base search** entry opens the authorized knowledge bases and their documents. The standalone ranked search page (`knowledge-search`) and its result-to-chat action have been removed. Plugins that open that page or import its presentation helpers need to update.

## Migration

1. To open the document browser, import `BASES_PANEL` from `@deepseek-ai/dsh-client-ui-knowledge-panels/client` and pass it to `ctx.layout.selectPanel`. Its panel ID is `knowledge`. Replace links that use `SEARCH_PANEL` or the literal `knowledge-search`.
2. Remove imports of `DiscussTarget`, `KnowledgeSearchInjected` and `KnowledgeSearchPanelProps`. Plugins that provide their own search UI can call `ctx.remote.knowledge.search` and render the results themselves. The client package also removes its ranking and feed helpers (`groupByDocument`, `highlight`, `formatScore`, `feedOf`, `FEED_LIMIT`) and their types (`DocumentGroup`, `TextRun`, `FeedDocument`).
3. If your plugin supplies `KnowledgeBasesInjected`, add `search(knowledgeRef, query)` and return the result of `ctx.remote.knowledge.search(query, 'selected', [knowledgeRef])` after unwrapping the Remote response.
4. Provide `folders(knowledgeRef)` and `folderDocuments(knowledgeRef, path, page, keyword)` in the panel injection by forwarding the corresponding Remote calls. Custom knowledge, source and gateway providers must implement folder listing and honor the direct-folder filter before pagination.
5. Deploy the folder-capable source and Control Plane (knowledge protocol version 4). Rebuild the plugin, open **Knowledge base search** and select a space and a nested folder to verify its document list.
