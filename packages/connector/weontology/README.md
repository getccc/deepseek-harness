---
description: "Install and configure read-only WeOntology Studio catalog queries from a local export or a live endpoint."
kind: "package-bundle"
---

# @deepseek-ai/dsh-weontology

English | [中文](README.zh.md)

## Summary

Query WeOntology Studio models, reusable assets, mappings, business semantics, and observations in a DSH conversation. Use an exported catalog or a configured Studio service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Install and build the checkout's package, then link it into the profile you use. For example, run the following from the repository root for the Web profile.

```sh
pnpm dsh plugin --profile web add "link:$PWD/packages/connector/weontology"
```

Unzip the Studio skill export outside the repository. For a 1.1 export, keep `library.json`, `semantic.json`, `playbook.json`, and `live.json` beside `ontology.json`. To use business questions and document drafts, also copy the matching `scripts/engine.js` from the Studio 2026-12-10 or 2026-12-11 export into that directory. Enable the `weontology` row in the profile's `cordis.patch.yml` with the absolute path to the unpacked `data/ontology.json`.

```yaml
- id: weontology
  disabled: false
  config:
    snapshotPath: /absolute/path/ontology-model-catalog/data/ontology.json
```

Restart the profile and open a work task that offers the tool. Ask about a WeOntology business entity directly, or type `/weontology`, select the skill, and add a question. For live queries configure `endpoint` with the Studio base URL. Keep `snapshotPath` in the same `config` block if this profile uses snapshots. A profile can set `answerEnginePath` to an absolute path to a supported Studio engine for business questions without a snapshot. If Studio requires authentication, set `WEO_TOKEN` in the Host process environment or use `tokenEnv` to select another variable.

The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-weontology) lists the live design scope and per-call limits. Mount the connector only in a profile whose users and model provider may receive the catalog fields.

<a id="understand-the-implementation"></a>
## Understand the implementation

Business questions and observation queries use the configured Studio service by default. If Studio is unreachable or temporarily unavailable, the tool can use a configured snapshot with the same design scope. The result identifies the snapshot and its data timestamp. Other catalog operations prefer the snapshot when configured. Set `source: live` to require Studio or `source: snapshot` to use only the export.

The tool distinguishes models from assets and returns design and object IDs with ambiguous matches. Object overviews, attributes, incoming and outgoing relationships, and action definitions are separate sections. Pages preserve export order and provide `nextOffset` while more matching records remain. If a page would exceed the byte budget, the tool reduces the page size or reports that the first item exceeds the configured limit.

Use `inspect` for data sources, tables and columns, entity templates, platform library entries and classes, semantics, playbooks, observations, releases, and validation findings. Use `ask` for business questions or to generate document drafts supported by the Studio model. The December 11 engine reports when a named model falls outside the available catalog.

<a id="model-experience"></a>
## Model Experience

### Catalog tool

#### What the model sees

The [WeOntology tool schema](../../../docs/tool-catalog.md#deepseek-aidsh-weontology) is available in enabled profiles. Each result contains the source, export timestamp, and a bounded page of catalog records or match candidates.

#### Token effect

The tool schema adds a fixed cost when visible. Catalog data contributes tokens only when queried, up to the configured UTF-8 result budget per call.

#### KV Cache effect

Tool replies append to the Session. Mounting or removing the connector can replace the earlier tool declaration set. Changes to the catalog affect future tool replies and preserve earlier results.

### Explicit skill invocation

#### What the model sees

When a user selects `/weontology`, the request includes the instructions for the configured source.

##### Verbatim skill instructions

```markdown
使用 `weontology` 并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。业务问答与观测查询默认尝试实时，工具返回快照时注明快照时间。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。工具不可用时，请用户在工作任务的标准模式中使用 `/weontology`。
```

##### Skill instructions for live-only profiles

```markdown
使用 `weontology` 查询 Studio 实时数据，并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。Studio 查询失败时，报告工具返回的原因。
```

#### Token effect

The instructions add context only when the user selects the skill. Catalog data enters the request through the tool result.

#### KV Cache effect

The skill instructions append to the Session. Changes to the skill list preserve earlier request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Catalog lookups support Studio schema 1.0 and 1.1. The `inspect` and `ask` operations require 1.1. Studio owns direct SQL, connection management, model edits, and action execution.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer working context — click to expand</summary>

The keyless snapshot under `snapshots/session/weontology-catalog/` uses a synthetic export.

</details>
