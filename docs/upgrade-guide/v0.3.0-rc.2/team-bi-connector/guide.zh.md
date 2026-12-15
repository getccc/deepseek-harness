---
kind: upgrade-guide
description: "Team 默认配置移除了内置 BI 项目选择器和图表工具。"
---

# 在 WeWork 中使用 WebI 连接器

[English](guide.md) | 中文

## 变更

默认的 `team` 配置不再加载「BI 分析」选择器、对应的 Remote 接口以及 `bi_list_charts` 和 `bi_query_chart` 工具。已有会话保留历史记录。之前在会话中选择的项目不会为 WebI 连接器授权。

## 迁移

1. 如果你维护自定义 Team 部署，请从部署补丁和 `profiles/team/cordis.patch.yml` 中移除针对 `bi`、`tool-bi`、`api-bi-controller` 和 `client-ui-bi` 的覆盖项。WeWork 启动时会重新生成桌面端部署补丁。
2. 在 WeWork 的**插件空间 → 连接器**中，从内网连接器列表找到 `@wework/webi-charts`。如果尚未安装，请安装并检查 WebI 授权状态。
3. 打开新对话，确认输入栏已移除「BI 分析」，再请连接器列出你的 WebI 账号可访问的仪表盘。
