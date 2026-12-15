---
description: "Choose Word, Excel, PowerPoint or charts above the work composer."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-office` places four buttons above the workspace picker on new tasks and above the composer in existing work sessions. Choose Write a document, Create slides, Export to Excel or Visualize data to set the output for this conversation. Choose another format to switch, or press the selected button again to clear it. The buttons read the `office` projection, so reloading or opening a second browser shows the same choice.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin with the Team `office` Remote. It registers the format buttons in `conversation.input.shortcuts` and needs no configuration. Chat sessions and Hosts without the office projection omit the group. The buttons wrap on narrow screens. A failed save leaves the previous selection visible and allows another attempt.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `office/kind` event that the `office` Remote records and `dsh-tool-office` uses to specify the output format in the prompt.

#### KV Cache effect

Changing the selection changes the `office:kind` system prompt section, so the next request’s prefix differs from that section onward.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The choice lives in one conversation** — there is no remembered default, so every new conversation starts with no office format chosen.
- **Delivery is the model's call** — a `.docx`, `.xlsx`, or `.pptx` reaches the deliverables row and the Sidebar only through the `present` tool the office section asks for; a file written without that call stays reachable from the file tree.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The buttons list the four formats locally and import the `OfficeKind` type from `@deepseek-ai/dsh-office`. Client plugins cannot import runtime values from other feature plugins.

</details>

**Runtime invariant:** The Host owns the choice. Disposing the plugin removes its controls and Remote registration without changing the session.
