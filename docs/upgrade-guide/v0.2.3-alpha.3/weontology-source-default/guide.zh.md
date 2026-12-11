---
kind: upgrade-guide
description: "WeOntology 业务问答与观测查询优先使用已配置的 Studio 服务。"
---

# WeOntology 业务查询默认使用 Studio

[English](guide.md) | 中文

## 变更

同时配置 `endpoint` 和 `snapshotPath` 时，过去 `weontology` 在调用省略 `source` 时读取快照。现在 `ask` 和 `resource: observations` 的 `inspect` 优先查询 Studio，Studio 暂不可用时会返回快照时间。

## 迁移

1. 需要继续只查导出文件时，为这些调用设置 `source: snapshot`。需要实时 Studio 结果时，设置 `source: live`。
2. 运行查询，检查返回的 `source` 与 `dataAsOf` 字段。
