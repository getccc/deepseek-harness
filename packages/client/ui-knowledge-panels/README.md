---
description: "Browse authorized Team knowledge bases and preview their documents from the sidebar."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge-panels

English | [中文](README.zh.md)

## Summary

**Knowledge base search** opens the Team member’s authorized knowledge bases. Select a knowledge base to browse its documents, then select a document to preview the original file or its parsed text.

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

The **Knowledge base search** entry in `sidebar.panellist` opens the `knowledge` panel in `main`. Each card shows a knowledge base the member can access, along with its document count and creation date when available.

### How a member moves through it

Select a knowledge base to see its documents. Select **Knowledge base search** in the breadcrumb to return to the directory. A document opens in a drawer on the right. Close it with the close button, a click outside the drawer, or Escape. The drawer respects reduced motion.

The drawer names the document at the top and offers, beside its close control, to copy the document's text when it has any and to save the original file when the Control Plane served one. The document sits on a sheet below. A Markdown file is drawn as a document and a PDF as its pages, each by the renderer `dsh-client-ui-sidebar-documentpreview` registers in the `document.view` chain; text no renderer claims is shown as served, an image is drawn from its bytes, and any other file says it cannot be shown here while still offering the file. A PDF's pages scroll inside the renderer's zoom viewport, which fills the sheet so its zoom controls stay in view; every other document scrolls with the drawer. The Control Plane's parsed text for a file over its bound is never offered to a PDF renderer, and a note says when that text was cut.

The document footer shows the file type, size and date. It also identifies documents that are processing or unavailable for retrieval.

The pager holds the panel's bottom right. With a total it names the total and at most seven page slots: the first and last page, the current one with its neighbours, and an ellipsis for the runs between, sliding to either end near it so the pager keeps one width. Without a total it names only the current page and offers the next while the page is full.

### When the panel reads data

The panel reads the authorized directory on each mount, the document list on each knowledge base or page change, and the content whenever a document opens. The Control Plane checks access on each read.

A card shows the count and creation day the Control Plane recorded at its last reconcile, not a live reading: the directory is an authorization answer and reaches no source. A deployment that reports neither leaves the card's footer out rather than showing a zero, which is what a Control Plane older than those fields does.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Source map

| File | Holds |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registers the sidebar entry and document browser, and calls the knowledge Remote |
| [`src/client/KnowledgeBasesPanel.tsx`](src/client/KnowledgeBasesPanel.tsx) | The knowledge-base cards, the breadcrumb, the document cards, and when the drawer opens and leaves |
| [`src/client/DocumentDrawer.tsx`](src/client/DocumentDrawer.tsx) | One document in the drawer: its read, its copy and download controls, and the `document.view` chain with the drawer's own drawing as fallback |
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

None, as browsing knowledge bases and previewing documents makes no model request.

#### KV Cache effect

Document reads do not affect the model’s KV cache.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Office files are not drawn here** — the drawer draws what a `document.view` renderer claims (Markdown and PDF today), text, and images. A `.docx`, `.xlsx`, or `.pptx` arrives as bytes and reads as "not here yet" with the file offered for download, because the Office renderers register only in the right Sidebar's session-scoped document slot. A composition without `dsh-client-ui-sidebar-documentpreview` also shows Markdown as plain text and a PDF as "not here yet".
- **A document list is a page at a time** — there is no search within a knowledge base, no sort, and no folder tree, so finding one document in thousands means paging to it.
- **Preview access** — opening a document again reads it under the member’s current permissions.
- **No change notification** — a panel left open does not learn that a grant changed; it sees the narrowed directory the next time it is opened.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The `knowledge` Remote namespace is mounted once per Client, by `dsh-client-ui-knowledge`. This plugin injects `remote.knowledge` and never mounts it: a second mount is refused as a namespace collision, which would take down whichever plugin lost the race.

</details>

**Runtime invariant:** No companion is published: every relationship this package owns is between a row and the panel of the same id, which the slot registry already refuses to break, and a panel holds no state a second observation could disagree with.
