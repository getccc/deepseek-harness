---
description: "Team Remote methods for authorized knowledge bases, document previews, ranked retrieval, and Session scope."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-knowledge-controller

English | [中文](README.zh.md)

## Summary

`dsh-api-knowledge-controller` exposes Team knowledge to clients. The document browser reads authorized knowledge bases and documents. The `/knowledge` picker reads and records the scope for one Session. Clients may also request ranked passages directly. The Host provider holds the device token and checks the member’s access.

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

Mount it in a composition that already mounts a knowledge provider; it registers the `knowledge` Remote namespace.

### Minimal configuration

`searchDocuments` sets the number of distinct documents ranked by `search`. It defaults to `10`. The provider may impose a lower limit.

```yaml
- name: '@deepseek-ai/dsh-knowledge-team'
  config:
    controlPlaneUrl: https://dsh.company.com
- name: '@deepseek-ai/dsh-api-knowledge-controller'
```

### Remote methods

| Method | Answers | Needs a Session |
|---|---|---|
| `scope(sessionId)` | What one Session may choose from, what it has chosen, and which selected references the directory no longer holds | Yes |
| `choose(sessionId, mode, knowledgeRefs?)` | Records `off`, `all`, or the knowledge bases selected, and answers the same view | Yes |
| `chooseDocuments(sessionId, documents)` | Narrows the Session to documents inside one authorized knowledge base, each recorded with the title it was chosen by, and answers the same view | Yes |
| `directory()` | The knowledge bases this member may search right now, each with the document count and creation time the Control Plane reports for it | No |
| `folders(knowledgeRef)` | The space’s folder paths, with each parent before its children | No |
| `folderDocuments(knowledgeRef, path, page, keyword)` | Direct documents in the folder matching the title or file name. An empty keyword lists all direct documents. | No |
| `documents(knowledgeRef, page?)` | One page of one knowledge base's documents, each named by a governed reference | No |
| `documentContent(docRef, signal)` | Original file with an optional Word or PowerPoint preview PDF, or bounded parsed text | No |
| `documentText(docRef)` | The source’s parsed text and truncation flag, or `null` when it has no preview text | No |
| `search(query, mode, knowledgeRefs?)` | The best passages of the `searchDocuments` most relevant documents, grouped by document, and the knowledge bases actually searched | No |

The directory is read on every call rather than cached: a grant revoked since the last look should narrow the picker, and a knowledge base an administrator switched off should leave it.

Browsing folders, listing or opening documents, and searching all work without an open Session. These calls append no Session events and start no model turn. The Control Plane authorizes each request against the member’s current grants.

### Why a document carries the title it was chosen by

`chooseDocuments` records each title the browser sends rather than looking one up. There is no governed operation that describes a single document, and adding one would put a Control Plane round trip in front of opening a conversation for a label. The title is not an authorization fact — the knowledge base holding the document is, and that is authorized against the directory on this call — so it is folded to one line of at most 200 characters, because it reaches the prompt, and recorded as the member saw it.

### Why a choice carries names

The scope event records a display name beside each reference, because the prompt names the chosen knowledge bases and a model-visible name has to be reconstructable from the Session log. The names come from the directory as it stands at the moment of choice.

That is also why a reference the directory does not hold is refused rather than recorded. The Control Plane would refuse it at search time anyway, and recording it would put a name in the log that no search can honour.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Design philosophy

Nothing here authorizes. The directory this controller offers is one the Control Plane already narrowed to what the member holds, and a search over the recorded choice is authorized again on its own. What this owns is the difference between a member's intent and what the log says — which is why a stale selection is reported rather than silently shrunk.

### Source map

| File | Holds |
|---|---|
| [`src/index.ts`](src/index.ts) | The `knowledge` Remote namespace, its request validation, the scope projection, the document listing and read, and the member-run retrieval |

<a id="further-exploration"></a>
## Further Exploration

- [dsh-client-ui-knowledge](../../client/ui-knowledge/README.md) — the picker and chip this namespace answers.
- [dsh-client-ui-knowledge-panels](../../client/ui-knowledge-panels/README.md) — the sidebar that browses the directory and previews documents.
- [Knowledge subsystem](../../../docs/subsystems/knowledge.md) — the scope value this records.
- [Team private knowledge Agent Note](../../../.agents/notes/proposed/feature/2026-09-01-team-private-knowledge-control-plane.md) — why the scope lives in the Session log.

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-knowledge`: the scope this records is what its prompt section names and what decides whether its tool is offered. This controller contributes no prompt and registers no schema. A retrieval run through `search`, and a listing or read run through `documents` and `documentContent`, reach no model at all — what they answer goes to the browser and ends there.

#### KV Cache effect

No direct invalidation, but a recorded choice causes one: the named consumer's prompt section and tool list both change, so the following request re-reads its prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the controller is incomplete on its own. They are current package constraints.

- **A choice needs a live Session** — `scope` and `choose` resolve an agent by Session id and refuse when none is open, so a scope cannot be set for a conversation that is not running. `directory` and `search` need no Session.
- **A member-run retrieval is not recorded anywhere** — `search` appends no Session event, and what the Control Plane audits is the retrieval, not which browser surface asked for it.
- **Document size and conversion.** The Controller encodes the original and optional PDF as base64. For DOC, DOCX, PPT and PPTX, the Host Office converter rechecks access on a cache miss and verifies the source digest before rendering. Closing the tab cancels the reader. If conversion is unavailable, the browser can request parsed text separately.
- **No change notification** — a browser that has the picker open does not learn that a grant changed; it sees the narrowed directory the next time it opens.
- **No per-choice audit** — recording a scope writes only the Session event. Which knowledge bases a member searched is audited by the Control Plane at search time, which is where the decision is.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

A method declares only the parameters a caller sets. The generated Remote client counts *declared* parameters, so a browser call that omits a trailing optional is refused before it reaches the wire (`expected 3 argument(s), got 2`). A bound nobody passes therefore has to be a Control Plane setting rather than an unused optional here; that is why paging size and the byte and result maxima are not on this surface. `apps/web/tests/knowledge-panels.e2e.ts` is the only tier that would catch a regression, because it runs the generated client.

</details>

**Runtime invariant:** No companion is published: the controller holds nothing between calls and owns no registry; that a recorded scope names only knowledge bases the member could search when they chose is enforced inside `choose` against a directory read in the same call, and asserted by the package's tests.
