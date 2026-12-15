---
description: "在工作任务输入框上方选择 Word、Excel、PPT 或可视化。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office

[English](README.md) | 中文

## 概述

`dsh-client-ui-office` 在新任务的工作区选择器上方显示「创作文档」「制作PPT」「输出Excel」「可视化数据」四个按钮。进入已有工作会话后，按钮位于输入框上方。点击一个按钮即可指定本次会话的输出格式。点击另一个按钮可切换格式，再次点击已选按钮可取消选择。按钮从 `office` 投影读取当前选择，刷新页面或在其他浏览器中打开同一会话时，选中状态保持一致。

## 目录

- [使用本包](#use-this-package)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Team 中随 `office` Remote 挂载此插件。插件将格式按钮注册到 `conversation.input.shortcuts`，无需额外配置。普通对话和未提供办公格式投影的 Host 不显示这组按钮。空间不足时按钮会换行。保存失败时保留原有选择，用户可再次点击重试。

-----

<a id="model-experience"></a>
## Model Experience

`office` Remote 将选择记录为 `office/kind` 事件。`dsh-tool-office` 根据该事件在提示词中告诉模型应生成哪种格式。

#### KV Cache effect

切换选择会改变系统提示词中的 `office:kind` 段落，下一次请求的前缀从该段落起发生变化。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **选择只存在于一次对话** —— 没有被记住的默认值，因此每个新对话都以未选择任何办公格式开始。
- **交付由模型完成** —— `.docx`、`.xlsx` 或 `.pptx` 只有经办公分节所要求的 `present` 工具才会进入交付物行与 Sidebar；未经该调用写出的文件仍可从文件树打开。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作背景——点击展开</summary>

按钮在本地列出四种格式，并从 `@deepseek-ai/dsh-office` 导入 `OfficeKind` 类型。客户端插件不能从其他功能插件导入运行时值。

</details>

**运行时不变量：** Host 保存选择。卸载插件时，按钮和 Remote 注册一并移除，会话记录保持不变。
