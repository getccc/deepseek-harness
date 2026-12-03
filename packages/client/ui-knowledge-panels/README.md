---
description: "Browse authorized Team knowledge bases and preview their documents from the sidebar."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge-panels

English | [中文](README.zh.md)

## Summary

**Knowledge base search** opens the first knowledge base the Team member may access. Use the directory to switch bases, browse the document table or search the current base for matching passages.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the panel alongside `@deepseek-ai/dsh-client-ui-knowledge`, which provides the Team client’s `knowledge` Remote namespace.

### Minimal configuration

The plugin has no configuration.

```yaml
- name: '@deepseek-ai/dsh-api-knowledge-controller'
- name: '@deepseek-ai/dsh-client-ui-knowledge'
- name: '@deepseek-ai/dsh-client-ui-knowledge-panels'
```

### Sidebar navigation

The **Knowledge base search** entry in `sidebar.panellist` opens the `knowledge` panel in `main`. The directory lists authorized knowledge bases. Filter by name or description to find a base. Filtering keeps the current base open.

### How a member moves through it

Choose a knowledge space on the left, then a folder in the middle. The list on the right shows the documents filed directly in that folder. Search a folder by title or file name, or select **All documents** to search the full space by title or content. Select a document title to open its preview.

The drawer shows the document title, a copy control for visible text, and a download when the Control Plane serves the original file. The `document.view` renderers display Markdown and PDF pages. PDF pages scroll within the zoom viewport to keep its controls visible. The drawer displays other text and images directly. When a file exceeds the byte limit, the Control Plane supplies its parsed text and indicates whether the text was truncated.

The document table shows the title, retrieval status, summary, attachment, and last update. Select a summary to expand its two-line preview. Narrow panels place both navigation lists above the documents.

The pager holds the panel's bottom right. With a total it names the total and at most seven page slots: the first and last page, the current one with its neighbours, and an ellipsis for the runs between, sliding to either end near it so the pager keeps one width. Without a total it names only the current page and offers the next while the page is full.

### When the panel reads data

Switching spaces loads a fresh folder directory and the first page of all documents. Switching folders clears the previous query and opens page one. Each read checks the current grant.

The selected base’s description, document count and creation date come from the directory. The count and date reflect the last catalog reconciliation and appear when the Control Plane supplies them. Pagination follows the document listing’s own total.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Source map

| File | Holds |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registers the sidebar entry and document browser, and calls the knowledge Remote |
| [`src/client/KnowledgeBasesPanel.tsx`](src/client/KnowledgeBasesPanel.tsx) | Authorized directory, filtering and base selection |
| [`src/client/KnowledgeDocuments.tsx`](src/client/KnowledgeDocuments.tsx) | Pagination, search submission and preview selection for one base |
| [`src/client/DocumentTable.tsx`](src/client/DocumentTable.tsx) | Document metadata and ranked passages |
| [`src/client/DocumentDrawer.tsx`](src/client/DocumentDrawer.tsx) | One document in the drawer: its read, its copy and download controls, and the `document.view` chain with the drawer's own drawing as fallback |
| [`src/client/SpaceBrowser.tsx`](src/client/SpaceBrowser.tsx) | Selects folders in the current space |
| [`src/client/documents.ts`](src/client/documents.ts) | Formats document titles and dates |
| [`src/client/Pager.tsx`](src/client/Pager.tsx) | The document list's pager |
| [`src/client/paging.ts`](src/client/paging.ts) | How many pages a total spans, and which of them the pager names |

<a id="further-exploration"></a>
## Further Exploration

- [dsh-client-ui-knowledge](../ui-knowledge/README.md) — the `/knowledge` picker and the Team knowledge Remote namespace.
- [dsh-api-knowledge-controller](../../api/knowledge-controller/README.md) — the Remote methods for the directory, document pages, and original files.
- [dsh-client-ui-sidebar-documentpreview](../ui-sidebar-documentpreview/README.md) — the `document.view` chain and the Markdown and PDF renderers that draw a document in the drawer.

<a id="model-experience"></a>
## Model Experience

None, as directory reads, scoped retrieval and document previews run outside a Session.

#### KV Cache effect

Document reads do not affect the model’s KV cache.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Office and other files without a viewer** — The drawer requests the source’s parsed text for the selected document. Members can read and copy it alongside the original download. An empty preview or failed text request leaves the download available.
- **Search coverage** — the source ranks indexed passages. The result limit applies across the selected base. A passage without a document reference can be read in the results. Opening the original requires a document reference.
- **Preview access** — opening a document again reads it under the member’s current permissions.
- **No change notification** — a panel left open does not learn that a grant changed; it sees the narrowed directory the next time it is opened.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The `knowledge` Remote namespace is mounted once per Client, by `dsh-client-ui-knowledge`. This plugin injects `remote.knowledge` and never mounts it: a second mount is refused as a namespace collision, which would take down whichever plugin lost the race.

</details>

**Runtime invariant:** No companion is published: every relationship this package owns is between a row and the panel of the same id, which the slot registry already refuses to break, and a panel holds no state a second observation could disagree with.
