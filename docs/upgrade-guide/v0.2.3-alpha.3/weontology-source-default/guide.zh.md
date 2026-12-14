---
kind: upgrade-guide
description: "WeOntology 业务问答与观测查询优先使用已配置的 Studio 服务。"
---

# WeOntology 业务查询默认使用 Studio

[English](guide.md) | 中文

## 变更

同时配置 `endpoint` 和 `snapshotPath` 时，过去 `weontology` 在调用省略 `source` 时读取快照。现在 `ask` 和 `resource: observations` 的 `inspect` 优先查询 Studio，Studio 暂不可用时会返回快照时间。

WeWork 内网插件的所有查询均使用 Studio 实时数据，问答引擎随插件分发。内网插件从 0.2.x 升级后，既有目录查询的数据来源也切换到 Studio。

## 迁移

1. 在配置了快照的 DSH profile 中，设置 `source: snapshot` 可继续只查导出文件，设置 `source: live` 可要求实时 Studio 结果。
2. 使用 WeWork 内网插件时，省略 `source` 或设置 `source: live`。
3. 运行查询，核对返回的来源与数据时间。
