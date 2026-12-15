---
description: "安装和配置 WeOntology Studio 只读查询，可使用本地导出文件或实时服务。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-weontology

[English](README.md) | 中文

## 概述

在 DSH 对话中查询 WeOntology Studio 的本体模型、可复用资产、数据映射、业务语义和观测数据。可使用导出目录，也可查询已配置的 Studio 服务。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

安装工作区依赖并构建插件，再将本地插件链接到所用的 profile。例如，在仓库根目录运行以下命令，将插件装入 Web profile。

```sh
pnpm dsh plugin --profile web add "link:$PWD/packages/connector/weontology"
```

在仓库外解压 Studio 导出的 skill 包。使用 1.1 版导出时，将 `library.json`、`semantic.json`、`playbook.json` 和 `live.json` 与 `ontology.json` 放在同一目录。需要业务问答和单据草稿时，再将 Studio 2026-12-10 或 2026-12-11 导出包内配套的 `scripts/engine.js` 复制到此目录。在 profile 的 `cordis.patch.yml` 中启用 `weontology` 条目，并填入解压后的 `data/ontology.json` 绝对路径。

```yaml
- id: weontology
  disabled: false
  config:
    snapshotPath: /absolute/path/ontology-model-catalog/data/ontology.json
```

重启 profile，打开支持该工具的工作任务，直接询问 WeOntology 里的业务实体。也可以在输入框键入 `/weontology`，选中技能并附上问题。需要实时查询时，将 Studio 的基础地址填入 `endpoint`。如果该 profile 也使用快照，将 `snapshotPath` 保留在同一个 `config` 块。使用 `answerEnginePath` 指定受支持引擎的绝对路径后，业务问答可直接使用实时数据。如果 Studio 要求认证，在 Host 进程环境中设置 `WEO_TOKEN`，或者通过 `tokenEnv` 指定另一个环境变量。

[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-weontology)列出了实时导出的设计稿范围及单次查询的限制。仅在用户和模型提供方均有权限接收目录字段的 profile 中配置插件。

<a id="understand-the-implementation"></a>
## 了解实现

业务问答与观测查询默认连接已配置的 Studio 服务。Studio 无法连接或暂不可用时，工具可读取相同设计稿范围的已配置快照，结果会注明快照来源和数据时间。其他目录操作优先使用已配置的快照。设置 `source: live` 可要求只查实时数据，设置 `source: snapshot` 可只查导出文件。

工具区分本体模型和资产，出现同名对象时会返回设计稿和对象的 ID。对象概要、属性、入向和出向关系以及行动定义可分项查询。分页按导出顺序返回记录，还有匹配项时提供 `nextOffset`。超出字节预算时，工具会缩减当页条目数，或报告首条结果超限。

`inspect` 可查询数据源、表与字段、实体模板、平台本体库条目与类、业务语义、业务手册、观测数据、发布版本和校验问题。`ask` 可回答业务问题或按 Studio 模型生成支持的单据草稿。12 月 11 日版引擎会提示点名查询的模型是否超出可用目录范围。

<a id="model-experience"></a>
## 模型体验

### 目录查询工具

#### 模型看到什么

启用插件的 profile 提供 [WeOntology 工具 schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-weontology)。每次调用返回数据来源、导出时间，以及有大小限制的一页目录记录或匹配候选。

#### Token 影响

工具 schema 可见时带来固定的 token 开销。目录只在查询时进入模型上下文，每次结果受配置的 UTF-8 字节预算限制。

#### KV Cache 影响

工具回复追加到 Session。挂载或移除插件可能替换先前的工具声明集合。目录变更影响后续调用，先前的结果随 Session 保留。

### 显式技能调用

#### 模型看到什么

用户选中 `/weontology` 时，对应当前配置来源的指引作为技能调用进入该次请求。

##### 技能指引原文

```markdown
使用 `weontology` 并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。业务问答与观测查询默认尝试实时，工具返回快照时注明快照时间。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。工具不可用时，请用户在工作任务的标准模式中使用 `/weontology`。
```

##### 仅配置实时来源时的技能指引

```markdown
使用 `weontology` 查询 Studio 实时数据，并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。Studio 查询失败时，报告工具返回的原因。
```

#### Token 影响

指引只在用户选中技能时增加上下文，目录数据在工具返回结果后进入请求。

#### KV Cache 影响

技能指引追加到会话。技能列表变化对先前的请求内容没有影响。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 目录查询兼容 Studio 1.0 和 1.1 格式。`inspect` 和 `ask` 需要 1.1。直接执行 SQL、管理数据连接、编辑模型和执行行动均由 Studio 负责。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

`snapshots/session/weontology-catalog/` 下的无密钥回放使用合成导出数据。

</details>
