# Private Knowledge

English | [中文](knowledge.zh.md)

The private-knowledge seam — a [capability seam](../../.agents/notes/implemented/architecture/2026-06-13-capability-seams.md) spanning **four operations** (directory, document listing, document content, and search) on one `ctx.knowledge` service. The Service Definition is [dsh-knowledge](../../packages/knowledge/knowledge); its Team providers and the model-facing tool arrive with the [Control Plane knowledge capability](../../.agents/notes/proposed/feature/2026-09-01-team-private-knowledge-control-plane.md). Knowledge is **one optional capability**, not part of the agent-loop spine, so its vocabulary lives here rather than in [core.md](core.md).

The seam names product operations, never upstream ones. A Runner holding `ctx.knowledge` cannot name an address, a tenant, a credential, or an upstream document id, because no operation has a place for one. That is what lets a governed deployment put every knowledge decision — which member, which device, which knowledge bases, right now — behind a service the member's own process cannot bypass.

Source: [`packages/knowledge/knowledge/src/types.ts`](../../packages/knowledge/knowledge/src/types.ts)

## Naming a knowledge base

A `KnowledgeRef` is `<providerKind>:<sourceCode>:<upstreamId>` — for example `weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266`. It is the knowledge base's identity across upstream renames, and the only knowledge identifier that leaves a Control Plane. The upstream id inside it is meaningful only to the provider that minted it; nothing outside the Control Plane can turn a reference back into an upstream address.

Three bounds hold, and all three fail where a reference is built rather than where one is used:

| Bound | Value | Why |
|---|---|---|
| Reference length | 64 characters | The audit store's `resource_id` carries `AUDIT_TOKEN`; a longer reference is one no operation could record |
| Segment alphabet | letters, digits, `. _ @ -` | The audit token alphabet without `:`, which separates the segments |
| Source code length | 19 characters | What `weknora`, two separators, and a 36-character UUID leave inside the reference maximum |

`formatKnowledgeRef` throws `InvalidKnowledgeRefError` naming which bound failed. `parseKnowledgeRef` answers `undefined` instead, because its callers — a wire decoder, a log reader, a stored-row validator — are deciding whether to accept a value rather than diagnosing one.

Source: [`packages/knowledge/knowledge/src/brand.ts`](../../packages/knowledge/knowledge/src/brand.ts)

## Naming a document

A `KnowledgeDocRef` is a knowledge reference, a `/`, and the upstream document id — `weknora:prod:690c0727-…/doc-7`. It is a separate brand rather than a longer `KnowledgeRef` because the two are bounded by different things: a knowledge reference has to fit the audit token, and a document is never an audit resource. What an operation on a document records is the knowledge base it belongs to, which is also what a grant names and what an administrator disables.

The document id is bounded at 64 characters over the same alphabet. `formatKnowledgeDocRef` throws `InvalidKnowledgeRefError`; `parseKnowledgeDocRef` answers `undefined`, for the same reason its knowledge-base counterpart does.

## The Session knowledge scope

Which private knowledge a Session may search is recorded in the Session log as `knowledge/scope`, a versioned whole-value replace where the last event wins:

```ts
import { KnowledgeDocRef, KnowledgeRef, type KnowledgeScope } from '@deepseek-ai/dsh-knowledge'

const ref = KnowledgeRef('weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266')

export const off: KnowledgeScope = { version: 1, mode: 'off' }
export const all: KnowledgeScope = { version: 1, mode: 'all' }
export const selected: KnowledgeScope = {
  version: 1,
  mode: 'selected',
  bases: [{ ref, displayName: '临港知识库' }],
}
export const documents: KnowledgeScope = {
  version: 1,
  mode: 'selected',
  bases: [{ ref, displayName: '临港知识库', documents: [{ ref: KnowledgeDocRef(`${ref}/doc-7`), title: '运维手册.pdf' }] }],
}
```

A log with no such event folds to `off`, so every Session starts with knowledge unavailable and stays there until a member chooses. `foldKnowledgeScope(events, end?)` performs that fold; the optional `end` folds a prefix, which is how rewind and fork read what the log said at a point.

Scope is model-visible input twice over — it decides the prompt section that names the chosen knowledge bases, and whether the search tool is offered at all — so it lives in the log and nowhere else. That is also why the `selected` arm records a display name beside each reference: a model may only be told names the log holds. The names are a snapshot of the moment of choice, so an administrator who renames a knowledge base afterwards does not change what an already-recorded Session's prompt says, while the picker and the input chip resolve current names from the authorized directory.

`all` records no names, because the set it denotes is whatever the principal is authorized for at each call and cannot be snapshotted honestly.

A scope naming exactly one knowledge base may narrow further, to documents inside it, through that entry's `documents`, each a reference with the title it was chosen by. It is an optional property rather than a mode of its own: a union change is a Session format-version bump under the [persistence rules](../persistence-changes/README.md#compatibility-rules), while an optional property is a same-version addition ([record](../persistence-changes/2026-09-16-knowledge-scope-documents.md)). The cost is stated there rather than hidden — a build that predates the field ignores it and searches the whole knowledge base, which is wider than the member chose and never narrower. Every document reference must resolve to the knowledge base carrying it, and a scope naming several knowledge bases may not carry documents at all, because the upstream narrowing applies inside one. The title is recorded for the reason a knowledge base's name is: the prompt names the document, so the name has to come from the log. It is the title the member saw, folded to one line of at most 200 characters by the controller that records it, not an authorization fact — what is authorized is the knowledge base holding the document.

Scope only ever narrows current authorization. It never adds a knowledge base, and a stale or forged reference still reaches an authorization decision that cannot be widened from a Session log.

Source: [`packages/knowledge/knowledge/src/scope.ts`](../../packages/knowledge/knowledge/src/scope.ts)

## Directory, documents, and search

`catalog()` answers the knowledge bases the current principal may search right now — reference, display name, description, and kind. It is a permission-shaped view, not a listing of what exists: a knowledge base the principal holds nothing on is absent rather than marked.

`folders(ref)` returns the paths in one authorized knowledge base, with parents before children. Pass a folder’s path to `documents({ ref, folder: { path } })` to page through its direct documents. An optional `folder.keyword` filters the title and file name before pagination.

`documents()` answers one page of one knowledge base's documents, each carrying its governed reference, what the source holds about the file, and a `KnowledgeDocumentState` — `ready`, `processing`, or `unavailable`. The state is the source's own parse and enablement words read as the three things a member can act on: use it, wait, or ask an administrator. A state this build does not know reads as `unavailable`, which promises least. The page reports the source's `total` only when the source gives one; absent means "the source did not say" and must not be read as zero.

`documentContent()` answers one document as a `KnowledgeDocumentContent`, which says which of two things it is. `bytes` is the original file with the media type its name implies, and is never partial. `text` is the source's parsed text, which is what is served when the file is over the caller's or the deployment's bound, when the source holds no file, and when the text had to be cut. A document the source will serve neither from is `document-unavailable` — it exists, and there is nothing to read. With `maxBytes: 0` the caller requests only the source’s parsed text, within the deployment’s text limit.

`search()` takes the query, the scope resolved from the Session, and the caller's bounds. `KnowledgeScopeSelection` keeps `all` as a mode rather than an expanded list, because expanding it is an authorization act only the Control Plane can perform; a Runner that expanded it would be asserting authorization it cannot compute.

No operation returns a partial answer. A directory that could not be authorized, a listing on a refused knowledge base, and a search whose scope was refused all raise, because a quietly narrowed result is indistinguishable from a correct one to the model that reads it.

## Failures

Every failure is a `KnowledgeError` carrying one reason from a closed set, so a Runner, a tool result, and a UI all distinguish "sign in again" from "ask an administrator" from "try later" without parsing a message.

| Reason | Means |
|---|---|
| `unauthenticated` | No valid device token, an inactive member, or a revoked device |
| `not-allowed` | No grant admits the operation, or a named resource is unknown or disabled |
| `document-unavailable` | The document exists for the source but has no content it will serve |
| `scope-unavailable` | A selected reference is no longer in the principal's authorized directory |
| `scope-incompatible` | Selected knowledge bases cannot be searched together by the upstream |
| `upstream-unavailable` | The knowledge service did not answer in time or at all |
| `upstream-invalid` | The knowledge service answered something this build cannot read |
| `control-plane-unreachable` | The Control Plane could not be reached from this computer |
| `update-required` | The Control Plane refuses this operation's protocol version; operations it does serve keep working |
| `cancelled` | The caller aborted the operation |

`not-allowed` deliberately covers an unknown reference as well as an unauthorized one, so a refusal never confirms that a knowledge base exists to a principal holding nothing on it. No upstream response body reaches any of these: the reason is the whole diagnosis a product surface receives.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxknowledge--knowledge-abstract-seam"></a>

### `ctx.knowledge` — `Knowledge` (abstract seam)

Private knowledge, as a Runner sees it. A provider mounts this service; consumers inject `knowledge`.

These operations fail with KnowledgeError carrying a closed reason. Reads require current authorization: a directory that could not be authorized and a search whose scope was refused both raise, because a quietly narrowed result is indistinguishable from a correct one to the model that reads it.

```ts cordis-catalog
/**
 * The knowledge bases the current principal may search right now.
 * @param signal - aborts the operation.
 * @returns the authorized directory, empty when the principal holds nothing.
 * @throws {KnowledgeError} when the principal cannot be established or the directory cannot be read.
 */
abstract catalog(signal?: AbortSignal): Promise<readonly KnowledgeBaseEntry[]>

/**
 * Read the folder paths in an authorized knowledge base, with parents before children.
 * @param ref - the knowledge base to browse.
 * @param signal - aborts the operation.
 * @returns canonical slash-separated paths relative to the knowledge base.
 */
abstract folders(ref: KnowledgeRef, signal?: AbortSignal): Promise<readonly string[]>

/**
 * One page of the documents in one authorized knowledge base.
 *
 * The knowledge base is authorized on this call, like every other operation:
 * a reference that was in the directory a moment ago is not standing
 * permission to list it now.
 * @param request - the knowledge base, and which page of it.
 * @returns the page, empty when the knowledge base holds no document.
 * @throws {KnowledgeError} when the knowledge base is refused or the upstream does not answer usably.
 */
abstract documents(request: KnowledgeDocumentsRequest): Promise<KnowledgeDocumentPage>

/**
 * One document's content: the original file, or the source's parsed text
 * when the file is larger than the caller accepts or the source holds none.
 *
 * The document's knowledge base is resolved from the source and authorized
 * on this call, and a reference whose two halves disagree is refused before
 * any content is read: holding a reference proves nothing.
 * @param request - the document, and the most bytes the caller can accept.
 * @returns the content, saying which of the two it is.
 * @throws {KnowledgeError} when the knowledge base is refused, the document has no
 * content to serve (`document-unavailable`), or the upstream does not answer usably.
 */
abstract documentContent(request: KnowledgeDocumentRequest): Promise<KnowledgeDocumentContent>

/**
 * Search the knowledge bases one operation names.
 * @param request - the query, the scope resolved from the Session, and the caller's bounds.
 * @returns the passages, with the knowledge bases actually searched.
 * @throws {KnowledgeError} when any named knowledge base is refused, the scope
 * cannot be searched together, or the upstream does not answer usably.
 */
abstract search(request: KnowledgeSearchRequest): Promise<KnowledgeSearchResult>
```

Source: [`packages/knowledge/knowledge/src/index.ts`](../../packages/knowledge/knowledge/src/index.ts)

<a id="ctxknowledgegateway--knowledgegateway-abstract-seam"></a>

### `ctx.knowledgeGateway` — `KnowledgeGateway` (abstract seam)

The governed catalog and the decision in front of it. A provider mounts this service; consumers inject `knowledgeGateway`.

Administration methods take an organization because an administrator has already been authorized by the route that called them. Member-facing methods take a principal because they authorize it themselves, per knowledge base, on every call.

```ts cordis-catalog
/**
 * Reconcile the durable catalog against one successful full listing.
 *
 * Serialized: concurrent callers join the operation already in flight rather
 * than racing two reconciliations over the same rows. A source that does not
 * answer leaves the last successful snapshot in place and records the
 * failure, because one failed listing must not disable every knowledge base
 * an organization governs.
 * @param orgId - the organization whose catalog is reconciled.
 * @returns the catalog as it stands after the attempt, successful or not.
 */
abstract sync(orgId: OrgId): Promise<KnowledgeCatalogView>

/**
 * Read the durable catalog without contacting the source.
 * @param orgId - the organization to read.
 * @returns every governed entry and the source's health.
 */
abstract catalogView(orgId: OrgId): Promise<KnowledgeCatalogView>

/**
 * Switch one entry on or off for the whole organization.
 *
 * Synchronization never overrides this choice: an administrator who disabled
 * a knowledge base finds it still disabled after the next listing.
 * @param orgId - the organization the entry belongs to.
 * @param ref - the entry to change.
 * @param enabled - whether it may be searched at all.
 * @throws {KnowledgeError} `not-allowed` when the catalog holds no such entry.
 */
abstract setEnabled(orgId: OrgId, ref: KnowledgeRef, enabled: boolean): Promise<void>

/**
 * The knowledge bases this principal may search right now.
 * @param principal - who is asking, from a verified token.
 * @returns the authorized directory, empty when the principal holds nothing.
 */
abstract directory(principal: KnowledgePrincipal): Promise<readonly KnowledgeBaseEntry[]>

/**
 * List folder paths under the same grant as document listings.
 * @param principal - who is asking, from a verified token.
 * @param ref - the knowledge base containing the folders.
 * @param signal - aborts the source read.
 * @returns canonical paths in parent-before-child order.
 */
abstract folders(principal: KnowledgePrincipal, ref: KnowledgeRef, signal?: AbortSignal): Promise<readonly string[]>

/**
 * Authorize one document listing and perform it.
 *
 * The knowledge base is evaluated on this call, as a search's is. A member
 * who may retrieve from a knowledge base may list what is in it: the
 * decision is the same permission, asked separately so it can be tightened
 * without a new authorization path.
 * @param request - who is asking, which knowledge base, and which page.
 * @returns the page, with the documents addressed by governed references.
 * @throws {KnowledgeError} with the reason the operation was refused or failed.
 */
abstract documents(request: GovernedDocumentsRequest): Promise<KnowledgeDocumentPage>

/**
 * Authorize one document read and perform it.
 *
 * Two things are proved before any content is read: the knowledge base the
 * reference names admits this principal now, and the source agrees that the
 * document belongs to that knowledge base. The second is what makes an
 * unsigned reference safe — a reference whose halves disagree is refused,
 * and possession of one is never authority.
 * @param request - who is asking, which document, and the caller's byte bound.
 * @returns the original file, or the parsed text when the file does not fit or does not exist.
 * @throws {KnowledgeError} with the reason the operation was refused or failed.
 */
abstract documentContent(request: GovernedDocumentRequest): Promise<KnowledgeDocumentContent>

/**
 * Authorize one search and perform it.
 *
 * Every knowledge base the scope resolves to is evaluated before the source
 * is called, and one refusal fails the whole request: a partial result is
 * indistinguishable from a complete one to the model that reads it.
 * @param request - who is asking, the scope, the query, and the caller's bounds.
 * @returns the passages, with the knowledge bases actually searched.
 * @throws {KnowledgeError} with the reason the operation was refused or failed.
 */
abstract search(request: GovernedSearchRequest): Promise<KnowledgeSearchResult>
```

Types: [OrgId](account.md)

Source: [`packages/knowledge/knowledge-gateway/src/index.ts`](../../packages/knowledge/knowledge-gateway/src/index.ts)

<a id="ctxknowledgesource--knowledgesource-abstract-seam"></a>

### `ctx.knowledgeSource` — `KnowledgeSource` (abstract seam)

One upstream knowledge product. A provider mounts this service; the governed gateway injects `knowledgeSource`.

Failures are raised as `KnowledgeError` with `upstream-unavailable` or `upstream-invalid`. A provider never raises an authorization reason: it does not know who is asking, which is the point.

```ts cordis-catalog
/**
 * Everything the configured source holds.
 * @param signal - aborts the operation.
 * @returns every knowledge base, in whatever order the source lists them.
 * @throws {KnowledgeError} `upstream-unavailable` or `upstream-invalid`.
 */
abstract list(signal?: AbortSignal): Promise<readonly UpstreamKnowledgeBase[]>

/**
 * List canonical folder paths in source order, with parents before children.
 * @param upstreamId - the already-authorized knowledge base.
 * @param signal - aborts the operation.
 * @returns slash-separated folder paths relative to the knowledge base.
 */
abstract listFolders(upstreamId: string, signal?: AbortSignal): Promise<readonly string[]>

/**
 * One page of the documents in one already-authorized knowledge base.
 * @param request - the authorized upstream id, and which page of it.
 * @returns the page, empty when the knowledge base holds no document.
 * @throws {KnowledgeError} `upstream-unavailable` or `upstream-invalid`.
 */
abstract listDocuments(request: UpstreamDocumentsRequest): Promise<UpstreamDocumentPage>

/**
 * Where one document sits, so the gateway can authorize the knowledge base
 * that holds it before asking for anything in it.
 * @param upstreamDocId - the source's own document id.
 * @param signal - aborts the operation.
 * @returns the knowledge base it belongs to, and the document.
 * @throws {KnowledgeError} `upstream-unavailable`, `upstream-invalid`, or
 * `document-unavailable` when the source holds no such document.
 */
abstract describeDocument(upstreamDocId: string, signal?: AbortSignal): Promise<UpstreamDocumentPlacement>

/**
 * One already-authorized document's content.
 * @param request - the document and the caller's bounds.
 * @returns the original file, or the parsed text when the file does not fit or does not exist.
 * @throws {KnowledgeError} `upstream-unavailable`, `upstream-invalid`, or
 * `document-unavailable` when the source will serve neither a file nor text.
 */
abstract fetchDocument(request: UpstreamDocumentRequest): Promise<UpstreamDocumentContent>

/**
 * Search an explicit, already-authorized set of knowledge bases.
 * @param request - the authorized upstream ids, the query, and the result bound.
 * @returns the passages, at most `maxResults` of them.
 * @throws {KnowledgeError} `upstream-unavailable` or `upstream-invalid`.
 */
abstract search(request: UpstreamSearchRequest): Promise<readonly UpstreamPassage[]>
```

Source: [`packages/knowledge/knowledge-source/src/index.ts`](../../packages/knowledge/knowledge-source/src/index.ts)
<!-- END GENERATED cordis-surface -->
