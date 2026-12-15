---
kind: upgrade-guide
description: "Team 成员安装「GMO供应链」插件后，即可使用分类选择器和五个查询工具。"
---

# 在 WeWork 中启用 GMO供应链

[English](guide.md) | 中文

## 变更

Team 默认停用 GMO 服务提供方、工具、Remote 接口和输入栏控件。已有会话保留历史记录。已内置 GMO 的旧版客户端会复用原有入口，卸载插件后恢复内置行为。

## 迁移

1. 在 WeWork 的**插件空间 → 发现**中安装 **GMO供应链**（`@wework/gmo-supply-chain`）。如果升级前已安装，请确认插件已启用。如有重启提示，请按提示操作。
2. 新建工作任务，在输入框下方选择已授权的分类。可查询的分类仍由账号角色决定。
3. 如果你维护自定义 Team 配置，请保留 `gmo` 的服务地址和 CA 证书，移除本地对 `gmo`、`tool-gmo`、`api-gmo-controller` 和 `client-ui-gmo` 启用状态的覆盖，让成员的插件选择生效。
