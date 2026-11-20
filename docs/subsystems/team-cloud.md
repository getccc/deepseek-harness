# Hosted Team conversations

English | [中文](team-cloud.zh.md)

The [cloud Host](../../packages/bundle/team-cloud-agent/README.md) serves employee Web and visitor Chatbox requests. The [Control Plane](../../packages/bundle/team-control-plane/README.md) authenticates organization identities, holds upstream credentials, and authorizes model and knowledge calls.

## Session identity and recovery

An employee Session belongs to an organization and an account. The browser holds an opaque login cookie. The Host checks ownership for prompts, history, event subscriptions and files. The [Session controller](../../packages/api/session-controller/README.md) deduplicates prompt deliveries by request ID. Its persisted history survives a cloud Host restart.

An application Session belongs to an organization, application, visitor and release. Its published model, knowledge sources, skills and tools are pinned at creation. Each resource call also requires the application's current role to authorize it. A new publication changes the version selected for new visitors. An administrator can disable the application or restore an earlier release in the [console](../../packages/team/team-agent-apps/README.md).

## Conversation files

The [document worker](../../packages/team/team-cloud-worker/README.md) resolves selected file IDs inside the current Session. A job receives its selected input bytes and returns one output file. The browser fetches previews and downloads through the same ownership check.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxagentapps--agentapplications"></a>

### `ctx.agentApps` — `AgentApplications`

Owns drafts, immutable version snapshots and the delegation of an application's current resource role.

```ts cordis-catalog
/** Create an unpublished application with a distinct, noninteractive service subject.
 * @param org - managing organization.
 * @param role - live resource role assigned by an authorized administrator.
 * @param draft - validated configuration for the first draft.
 * @returns the draft and its edit generation. */
async create(org: OrgId, role: RoleId, draft: ApplicationDefinition): Promise<AgentApplication>

/** List the configurations visible to an organization administrator.
 * @param org - managing organization.
 * @returns applications ordered by creation. */
list(org: OrgId): AgentApplication[]

/** Replace a draft if its generation still matches the editor's copy.
 * @param org - managing organization.
 * @param id - application being edited.
 * @param expected - generation observed by the editor.
 * @param draft - complete replacement configuration.
 * @returns the updated application. */
save(org: OrgId, id: ApplicationId, expected: number, draft: ApplicationDefinition): AgentApplication

/** Publish a draft or point new visits at an earlier published version.
 * @param org - managing organization.
 * @param id - public application locator.
 * @param expected - editor's generation.
 * @param version - existing published version for rollback, omitted to publish the draft.
 * @returns the application and selected version. */
publish(org: OrgId, id: ApplicationId, expected: number, version?: number): AgentApplication

/** Replace the current service role or suspend the application and revoke outstanding visits.
 * @param org - managing organization.
 * @param id - application to govern.
 * @param expected - administrator's generation.
 * @param role - role whose current grants govern every resource call.
 * @param enabled - whether visits may start or continue.
 * @returns the updated application. */
async setAccess(org: OrgId, id: ApplicationId, expected: number, role: RoleId, enabled: boolean): Promise<AgentApplication>

/** Mint a single-use test ticket for the exact draft the editor sees.
 * @param org - managing organization.
 * @param id - application to test.
 * @param expected - generation seen in the editor.
 * @returns the one-time ticket and its absolute expiration. */
preview(org: OrgId, id: ApplicationId, expected: number): { ticket: string; expiresAt: number }

/** Start a visitor conversation against the current publication or a single-use preview.
 * @param org - configured organization of the calling deployment.
 * @param id - public application locator.
 * @param ticket - administrator-issued ticket when testing a draft.
 * @returns the server-only delegation and pinned visit. */
open(org: OrgId, id: ApplicationId, ticket?: string): { visit: ApplicationVisit; accessToken: string }

/** Resolve an unexpired visitor whose application is still enabled.
 * @param token - private delegation presented by the cloud Host.
 * @returns the visitor and pinned runtime configuration, or undefined after revocation. */
resolve(token: string): ApplicationVisit | undefined

/** Revoke a single visitor without affecting other conversations for the same service identity.
 * @param token - delegation belonging to the departing visitor. */
end(token: string): void
```

Types: [OrgId](account.md) · [RoleId](access-control.md)

Source: [`packages/team/team-agent-apps/src/index.ts`](../../packages/team/team-agent-apps/src/index.ts)

<a id="ctxcloudaccess--cloudaccess"></a>

### `ctx.cloudAccess` — `CloudAccess`

Keeps browser cookies distinct from upstream bearers and binds every resource call to its Session.

```ts cordis-catalog
/** Create a separate opaque browser cookie after a successful organization login.
 * @param loginName - member account.
 * @param password - submitted password.
 * @returns the new cookie and member assertion. */
async login(loginName: string, password: string): Promise<{ cookie: string; login: CloudLogin }>

/** Validate a browser login against the Control Plane for this operation.
 * @param cookie - opaque value presented by the browser.
 * @returns the current member and its server-only delegation. */
async authenticate(cookie: string): Promise<CloudLogin>

/** End the login at the gateway and remove the cloud Host's copy.
 * @param cookie - browser session being withdrawn. */
async logout(cookie: string): Promise<void>

/** Supply the verified requesting member to admission-time catalog reads.
 * @param login - result of this request's authentication.
 * @param operation - Session operation initiated by the member.
 * @returns the operation result. */
withLogin<T>(login: CloudLogin | VisitLogin, operation: () => T): T

/** Obtain and privately store a visit for a newly opened Chatbox.
 * @param appId - public locator.
 * @param ticket - single-use test ticket, if previewing.
 * @returns a browser-only bearer and its private login. */
async openVisit(appId: ApplicationId, ticket?: string): Promise<{ bearer: string; login: VisitLogin }>

/** Validate the browser bearer against its application and the live Control Plane.
 * @param bearer - browser's opaque Chatbox grant.
 * @param appId - public application being addressed.
 * @returns the isolated visitor and private credential. */
async authenticateVisit(bearer: string, appId: ApplicationId): Promise<VisitLogin>

/** Revoke an ended visit and erase its server-side credential.
 * @param login - the verified visitor login. */
async endVisit(login: VisitLogin): Promise<void>

/** Resolve a resource bearer for the actual initiating Agent, or the authenticated admission request.
 * @returns the credential bound to this Session or request. */
async accessToken(): Promise<string>

/** Look up the file capabilities of the current human or application grant.
 * @param token - verified delegation retained on the server.
 * @param signal - cancellation of the calling request or Agent step.
 * @returns the currently allowed document operations.
 */
fileTools(token: string, signal?: AbortSignal): Promise<readonly string[]>

/** Resolve the private delegation for a specific authorized cloud Session.
 * @param session - native Session under which a tool is preparing or running.
 * @returns private credential used to ask the Control Plane.
 */
async sessionToken(session: SessionId): Promise<string>
```

Types: [SessionId](core.md)

Source: [`packages/team/team-cloud-bff/src/index.ts`](../../packages/team/team-cloud-bff/src/index.ts)

<a id="ctxcloudauthorization--cloudauthorization"></a>

### `ctx.cloudAuthorization` — `CloudAuthorization`

Issues and resolves revocable cloud member credentials within one organization.

```ts cordis-catalog
/**
 * Resolve the active member for each cloud request or resource operation.
 * @param token - opaque member credential.
 * @returns the current organization, account and expiration, or undefined after refusal.
 */
async member(token: string): Promise<CloudMember | undefined>
```

Source: [`packages/team/team-control-plane-http/src/cloud-authorization.ts`](../../packages/team/team-control-plane-http/src/cloud-authorization.ts)

<a id="ctxcloudfilepolicy--cloudfilepolicy"></a>

### `ctx.cloudFilePolicy` — `CloudFilePolicy`

Current document tool grants for a hosted employee or an application visitor.

```ts cordis-catalog
/** Recheck the current principal's effective file tools before use.
 * @param session - conversation whose resource credential authorizes the operation.
 * @param signal - cancellation of the current request.
 * @returns permitted document tool names. */
allowed(session: SessionId, signal: AbortSignal): Promise<readonly string[]>
```

Types: [SessionId](core.md)

Source: [`packages/team/team-cloud-worker/src/index.ts`](../../packages/team/team-cloud-worker/src/index.ts)

<a id="ctxcloudfiles--cloudfiles"></a>

### `ctx.cloudFiles` — `CloudFiles`

Provides scoped file metadata, attachment storage, reads and isolated execution.

```ts cordis-catalog
/** List only the authorized Session's files.
 * @param session - Session resolved from the authenticated request or the initiating Agent.
 * @returns public metadata in arrival order.
 */
list(session: SessionId): CloudFile[]

/** Resolve a file within the authorized Session.
 * @param session - authorized Session.
 * @param id - scoped public handle.
 * @returns its private native attachment reference.
 */
resolve(session: SessionId, id: CloudFileId): FileAttachmentRef

/** Resolve either file identifier supplied to a model tool.
 * @param session - initiating Agent's Session.
 * @param value - a listed file ID or a native projected attachment address.
 * @returns the Session-local file ID.
 */
input(session: SessionId, value: string): CloudFileId

/** Read an authorized attachment as a verified stream.
 * @param session - authorized Session.
 * @param id - scoped public handle.
 * @param signal - receiver cancellation.
 * @returns display name, byte length and content.
 */
download(session: SessionId, id: CloudFileId, signal: AbortSignal): CloudDownload

/** Admit one bounded upload. Retrying a committed or in-flight upload returns the original file.
 * @param session - authorized Session.
 * @param key - browser-generated submission identifier.
 * @param name - decoded display filename.
 * @param data - raw HTTP body.
 * @param declared - content length when advertised.
 * @param signal - receiver cancellation.
 * @returns the committed public file.
 */
async upload( session: SessionId, key: string, name: string, data: AsyncIterable<Uint8Array>, declared: number | undefined, signal: AbortSignal, ): Promise<CloudFile>

/** Run a file-producing task and publish its result in the initiating Session.
 * @param session - initiating Agent's Session.
 * @param key - durable tool call identifier.
 * @param action - file operation.
 * @param ids - input handles from the same Session.
 * @param signal - Agent turn cancellation.
 * @returns the deliverable's public handle.
 */
async generate( session: SessionId, key: string, action: DocumentAction, ids: readonly CloudFileId[], signal: AbortSignal, ): Promise<CloudFile>

/** Extract a page of text from an attached document inside the Worker.
 * @param session - initiating Session.
 * @param id - one attached text, PDF or Office file.
 * @param offset - starting Unicode character offset.
 * @param signal - turn cancellation.
 * @returns text and the next offset if more text exists.
 */
async extract( session: SessionId, id: CloudFileId, offset: number, signal: AbortSignal, ): Promise<{ text: string; nextOffset: number | null }>

/** Resolve safe browser preview content or render an Office document to PDF inside the Worker.
 * @param session - authorized Session.
 * @param id - scoped file handle.
 * @param signal - browser cancellation.
 * @returns safe response media type, name, size and bytes.
 */
async preview(session: SessionId, id: CloudFileId, signal: AbortSignal): Promise<CloudDownload & { mediaType: string }>
```

Types: [FileAttachmentRef](attachment.md) · [SessionId](core.md)

Source: [`packages/team/team-cloud-worker/src/index.ts`](../../packages/team/team-cloud-worker/src/index.ts)
<!-- END GENERATED cordis-surface -->
