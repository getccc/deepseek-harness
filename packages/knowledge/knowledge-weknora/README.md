---
description: "The WeKnora knowledge-source provider: the fixed endpoints a Control Plane calls, per-operation credential resolution, result bounds, and closed failure mapping."
kind: "package-reference"
---

# @deepseek-ai/dsh-knowledge-weknora

English | [中文](README.zh.md)

## Summary

`dsh-knowledge-weknora` provides `ctx.knowledgeSource` over a WeKnora deployment. It is the one place in a Control Plane that holds a knowledge credential and speaks a knowledge product's protocol: it calls a fixed set of endpoints, resolves the API key per operation, bounds what comes back, and maps every failure onto a closed reason. It knows nothing about who is asking; the governed gateway in front of it has already decided that. Mount it in the Control Plane only. Its contract is pinned against a live deployment's own responses, not the upstream Markdown, which describes an endpoint deployments do not serve.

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

Mount it in a `team-control-plane` composition beside the governed knowledge gateway that consumes it.

### When to choose it

Choose it when a deployment's private knowledge lives in WeKnora. A deployment with another knowledge product writes another provider against the same seam; nothing above this package changes.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-knowledge-weknora'
  config:
    sourceCode: prod
    baseUrl: http://127.0.0.1:8080
    credentialRef: WEKNORA_API_KEY
```

| Field | Default | Meaning |
|---|---|---|
| `sourceCode` | — | This deployment's code for the source, the second `KnowledgeRef` segment |
| `baseUrl` | — | Origin the WeKnora API is served from |
| `credentialRef` | — | Credential reference resolving to a WeKnora **space** key |
| `includeShared` | `false` | Also list the knowledge bases other spaces shared into the key's space |
| `requestTimeoutMs` | `30000` | How long one upstream call may take |
| `maxSearchResults` | `20` | The most passages one search may return |
| `maxSearchDocuments` | `20` | The most documents one document-ranked search may answer |
| `documentSearchCandidates` | `200` | How many passages a document-ranked search asks the source for before grouping them |
| `passagesPerDocument` | `3` | The most passages each document carries in a document-ranked answer |
| `maxPassageChars` | `4000` | The most characters one passage may carry |

`sourceCode`, `credentialRef`, and `baseUrl` are validated at plugin load. A source code is bounded at 19 characters over the audit token alphabet, because it is the part of a `KnowledgeRef` a deployment chooses and the reference as a whole must fit what the audit store will record.

### Use a space key, not a platform key

WeKnora authenticates with `X-API-Key`. A **space** key is fixed to the space it belongs to; a **platform** key reaches any space and takes an `X-Tenant-ID` header to say which. A Control Plane holding a platform key could read knowledge outside the space it governs, so a deployment configures a space key — which is also why this provider has no tenant field: with a space key there is nothing to name.

### Knowledge another space shared

Every WeKnora account owns a space, so a knowledge base another member created sits in that member's space, which a space key does not list. WeKnora reaches across spaces only through a shared space (`organization` upstream): the spaces join it, and each owner shares chosen knowledge bases into it. With `includeShared: true` the provider also lists what other spaces shared into the key's space, and the gateway governs those knowledge bases like the space's own. It is off unless a deployment asks, because it widens what this Control Plane reads from one space to whatever other members choose to share into it. WeKnora lists shares only to a key with full access or the `manage_spaces` capability, so with a narrower key every listing fails.

A shared knowledge base keeps its own space's embedding model, which no knowledge base of the key's space shares, so a search across both is one upstream call per embedding model.

### Bounds and cost

`maxSearchResults` is applied twice: as the upstream `match_count`, and again over the decoded results. The second application is not belt-and-braces. While WeKnora's context enrichment is on — and this provider keeps it on, because surrounding context is what partly stands in for a document read this delivery does not have — `match_count` is not a hard cap: the endpoint returns the top matches plus their parent, nearby, and relation chunks, so a request for ten answers with eleven.

A search that sets `maxDocuments` ranks documents instead. Passages cluster in long documents — every page header of an annual report matches 年度报告, so on a live deployment the first ten passages came from two reports, the first hundred from eight — and a passage bound therefore names few documents. The provider asks for `documentSearchCandidates` passages, keeps each document at the rank of its first passage, gives it at most `passagesPerDocument` passages in their own order, and stops at `maxDocuments` bounded by `maxSearchDocuments`; the answer is grouped one document after another. Two hundred candidates reached 18 to 39 distinct documents across probed queries in about a second, and only the grouped answer leaves the Control Plane.

`match_count` is also a global budget across the searched knowledge bases rather than a per-base one, so one base can fill the whole result set and crowd the others out.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Design philosophy

Nothing upstream is forwarded that a decision did not put there. The provider reads `content`, `score`, `knowledge_title`, and `knowledge_base_id`, and drops every other field WeKnora returns. A field reaching a model or an audit row because it happened to be in a response is the failure mode this shape exists to prevent.

### Source map

| File | Holds |
|---|---|
| [`src/wire.ts`](src/wire.ts) | The endpoints, envelopes, error codes, and the envelope readers |
| [`src/index.ts`](src/index.ts) | The provider: config validation, the operations, bounds, and failure mapping |

### The endpoints

`GET /api/v1/knowledge-bases` lists the space's knowledge bases, and `GET /api/v1/shared-knowledge-bases` the ones shared into it, each nested under `knowledge_base`; a knowledge base both list is the space's own. Searching, listing documents, and reading one work on a shared knowledge base through the same endpoints, which WeKnora authorizes through the share. `POST /api/v1/knowledge-bases/{id}/hybrid-search` retrieves passages; its body's `knowledge_base_ids` overrides the scope, but the path still requires an id and that id must be a member of the list — a path id outside it is refused with `ErrNotFound`. The provider therefore puts an authorized id in the path and the full authorized set in the body, so the path can never widen scope.

`GET /api/v1/knowledge-bases/{id}/knowledge/folders` returns the folder tree. The provider preserves its paths and order. Folder listings send `folder_path` and an optional `keyword` and require each returned document to belong to that path.

`GET /api/v1/knowledge-bases/{id}/knowledge?page&page_size` lists one knowledge base's documents, and its envelope carries counts beside `data`, as the chunk listing's does. The provider reads `total` only when it is a whole count, bounds `page_size` by `maxDocumentsPerPage`, and refuses a row whose `id` a governed document reference could not carry. A row's `description` is the source's generated summary and stays empty until its summarization has run; it is carried as display text, like a passage.

`GET /api/v1/knowledge/{id}` is one document's own record, and the only place the knowledge base holding it comes from. `GET /api/v1/knowledge/{id}/preview` serves the original file, and `GET /api/v1/chunks/{id}` the parsed text that stands in for a file the caller cannot accept. `preview` rather than `download`: the two serve the same bytes, but upstream guards `download` with a contributor-and-write check while `preview` needs only read access, and a read-only product surface must not be built on a write guard.

A file is served only when the source reports a name and a size within the bound, and the bound is enforced again against the declared length and against what actually arrived — a source that under-reports a length does not get to decide how much memory this process spends. Not fitting is not a failure: the provider answers the parsed text instead, joined in the source's own chunk order. The chunk listing answers ten chunks a page unless asked and at most 100, so the provider reads 100-chunk pages until the text passes the bound or it has read every chunk the source counts; a page with no total ends the read, and a full one leaves the text reported as truncated. A document with no text chunks either is `document-unavailable`, which says the source has the document and nothing it will serve from it.

The media type comes from the file name, never from the source. These bytes reach a browser, and a source-chosen type is a source-chosen way to have a browser treat a file as something else.

`parse_status` is `pending`, `processing`, `finalizing`, `completed`, `failed`, `cancelled`, or `deleting`, and `enable_status` is `enabled` or `disabled`. The provider claims `ready` only for a document that is both `completed` and enabled, reads the three in-progress words as `processing`, and reads everything else — including a word this build does not know — as `unavailable`, which is the state that promises least.

### No loadable URL can come back

`hybrid-search` takes no `resource_urls` parameter. That switch exists only on WeKnora's chat and session endpoints, where `public` rewrites `resource://` references into loadable links, and none of those endpoints is on this path. Invariant 10 therefore rests on the retrieval endpoint having no way to produce a loadable upstream URL rather than on this provider asking it not to. A contract test asserts that no forwarded field carries an `http` or `https` URL, because a later WeKnora version could add the parameter or change its default.

Search returns `text` passages and the question and answers contained in a `faq` hit from an authorized knowledge base. The provider replaces embedded `resource://` references with a neutral placeholder and discards other chunk types.

### Failures

Both envelopes are decoded: `{ data, success: true }` on success, and `{ error: { code, message, details }, success: false }` on failure — the second nests `AppError` rather than returning it flat, as the OpenAPI document declares. Only `code` is read. `message` and `details` are upstream prose that can name an internal address, and they never leave this package.

Availability and readability are the only two distinctions a caller can act on: a misconfigured key, a revoked key, and a rate limit are all "this source is not answering us right now" to the member waiting on it.

<a id="further-exploration"></a>
## Further Exploration

- [Knowledge subsystem](../../../docs/subsystems/knowledge.md) — the governed vocabulary this provider feeds.
- [Team private knowledge Agent Note](../../../.agents/notes/proposed/feature/2026-09-01-team-private-knowledge-control-plane.md) — why the credential and the upstream address stay here.

<a id="model-experience"></a>
## Model Experience

None, as the provider runs in the Control Plane, which mounts no agent and no tool registry, so a model never reaches it.

#### KV Cache effect

No request prefix changes here. Retrieved passages become model-visible only after a gateway authorizes them and a Runner-side tool renders them, which is where their prefix cost lands.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the provider is incomplete on its own. They are current package constraints.

- **Multi-base retrieval needs one embedding model** — WeKnora's `knowledge_base_ids` spans several knowledge bases only when they share an embedding model, and the API declares no error for a set that does not; a set spanning two spaces answers from one of its bases alone. The provider reports `embeddingModelId` so the gateway can split a mixed set into one call per model. Scores from separate calls are not comparable, so the gateway alternates their answers by rank instead of ranking across them.
- **An unknown knowledge base id is silently ignored upstream** — a list mixing a real id with an unknown one answers `success` with results from the real base alone. The provider drops hits from bases the request did not name, but existence and authorization must be settled before the call, not after it.
- **No paged document text** — the parsed text of one document is assembled from the source's chunk pages up to a bound and answered in one piece. A document longer than the bound cannot be read past it, because nothing here carries an offset.
- **No chunk-level addressing** — the text arrives as one string. A passage a search returned cannot be located inside it, because a chunk id never leaves this module.
- **No chunk count** — the listing's `chunk_count` reads zero on knowledge bases whose chunks a search plainly returns, so this provider does not read it and nothing downstream carries one. `knowledge_count`, `processing_count`, `created_at`, and `updated_at` are taken as the listing gives them.
- **No incremental listing** — `list()` fetches every knowledge base; WeKnora offers no paging or change cursor on that endpoint. Only the document listing pages, and it has no change cursor either, so a page read twice can differ.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and undecided directions. It is explicitly non-authoritative — shipped behavior, limits, and rationale live in the sections above.

#### The published API documentation and a deployment disagree

WeKnora's repository Markdown describes a top-level `POST /knowledge-search` taking `knowledge_base_ids`, which a deployment does not serve; its search result omits fields deployments return; and it presents `AppError` flat rather than nested under `error`. The fixtures here are pinned against a deployment's own OpenAPI document and responses. An upgrade owner re-reads that document rather than the prose.

</details>

**Runtime invariant:** No companion is published: the provider holds no mutable state between calls and publishes no event stream; that every returned passage came from a knowledge base the request named is enforced inside `search` and asserted by the package's contract tests.
