/**
 * The governed gateway against a real access-control provider and a real audit
 * store, because the guarantees worth proving here are relationships between
 * three stores rather than one function's return value: what a role admits,
 * what the catalog holds, and what an audit row is allowed to say.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AccessControlSqlite from '@deepseek-ai/dsh-access-control-sqlite'
import type { AccessControl, ResourceId, Role, RoleId } from '@deepseek-ai/dsh-access-control'
import SqliteAccountStore from '@deepseek-ai/dsh-account-store-sqlite'
import type { AccountStore, OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import AuditSqlite from '@deepseek-ai/dsh-audit-sqlite'
import type { Audit } from '@deepseek-ai/dsh-audit'
import { KnowledgeDocRef, KnowledgeError, KnowledgeRef, type KnowledgeScopeSelection } from '@deepseek-ai/dsh-knowledge'
import {
  KNOWLEDGE_CATALOG_RESOURCE,
  KNOWLEDGE_RESOURCE_TYPE,
  type KnowledgeGateway,
} from '@deepseek-ai/dsh-knowledge-gateway'
import {
  KnowledgeSource,
  type UpstreamDocument,
  type UpstreamDocumentContent,
  type UpstreamDocumentPage,
  type UpstreamDocumentPlacement,
  type UpstreamDocumentRequest,
  type UpstreamDocumentsRequest,
  type UpstreamKnowledgeBase,
  type UpstreamPassage,
  type UpstreamSearchRequest,
} from '@deepseek-ai/dsh-knowledge-source'
import SqliteKnowledgeGateway, {
  KNOWLEDGE_GATEWAY_SQLITE_APPLICATION_ID,
  SCHEMA_VERSION,
} from '@deepseek-ai/dsh-knowledge-gateway-sqlite'
import { applySchema } from '@deepseek-ai/dsh-knowledge-gateway-sqlite/src/schema.ts'

const A = '690c0727-1af5-4b7a-8465-ebd2845f2266'
const B = '08f25606-8876-49cc-b509-70e84828db08'
const REF_A = KnowledgeRef(`stub:prod:${A}`)
const REF_B = KnowledgeRef(`stub:prod:${B}`)

/** A knowledge source whose listing and answers a test scripts. */
/** One document as a source describes it, for a placement answer. */
function documentOf(upstreamDocId: string): UpstreamDocument {
  return {
    upstreamDocId,
    title: '运维手册',
    description: '',
    fileName: '运维手册.pdf',
    fileType: 'pdf',
    byteSize: 20480,
    state: 'ready',
    updatedAt: undefined,
  }
}

class ScriptedSource extends KnowledgeSource {
  override readonly providerKind = 'stub'
  override readonly sourceCode = 'prod'
  /** What the next listing returns, or the failure it raises. */
  listing: readonly UpstreamKnowledgeBase[] | Error = []
  /** The scopes `search` was called with, so a test can assert what left. */
  readonly searched: UpstreamSearchRequest[] = []
  /** What the next search returns, or the failure it raises. */
  hits: readonly UpstreamPassage[] | Error = []
  /** The listings `listDocuments` was called with, so a test can assert what left. */
  readonly listed: UpstreamDocumentsRequest[] = []
  /** What the next document listing returns, or the failure it raises. */
  documents: readonly UpstreamDocument[] | Error = []
  /** The total the next document listing reports. */
  documentTotal: number | undefined = undefined

  list(): Promise<readonly UpstreamKnowledgeBase[]> {
    return this.listing instanceof Error ? Promise.reject(this.listing) : Promise.resolve(this.listing)
  }

  /** Every document `describeDocument` was asked about, in order. */
  readonly described: string[] = []
  /** The knowledge base the source says holds any document, or the failure it raises. */
  placement: string | Error = ''
  /** Every content request `fetchDocument` received, in order. */
  readonly fetched: UpstreamDocumentRequest[] = []
  /** What the next content read answers, or the failure it raises. */
  content: UpstreamDocumentContent | Error =
    { kind: 'text', fileName: '运维手册.pdf', text: '一级故障 30 分钟内响应。', truncated: false }

  listFolders(): Promise<readonly string[]> {
    return Promise.resolve([])
  }

  listDocuments(request: UpstreamDocumentsRequest): Promise<UpstreamDocumentPage> {
    this.listed.push(request)
    return this.documents instanceof Error
      ? Promise.reject(this.documents)
      : Promise.resolve({ documents: this.documents, pageSize: request.pageSize, total: this.documentTotal })
  }

  describeDocument(upstreamDocId: string): Promise<UpstreamDocumentPlacement> {
    this.described.push(upstreamDocId)
    if (this.placement instanceof Error) return Promise.reject(this.placement)
    return Promise.resolve({ upstreamId: this.placement, document: documentOf(upstreamDocId) })
  }

  fetchDocument(request: UpstreamDocumentRequest): Promise<UpstreamDocumentContent> {
    this.fetched.push(request)
    return this.content instanceof Error ? Promise.reject(this.content) : Promise.resolve(this.content)
  }

  /** Answers each search in place of {@link hits}, when a test needs per-call answers. */
  answer: ((request: UpstreamSearchRequest) => Promise<readonly UpstreamPassage[]>) | undefined = undefined

  search(request: UpstreamSearchRequest): Promise<readonly UpstreamPassage[]> {
    this.searched.push(request)
    if (this.answer !== undefined) return this.answer(request)
    return this.hits instanceof Error ? Promise.reject(this.hits) : Promise.resolve(this.hits)
  }
}

/** One upstream knowledge base, as a listing describes it. */
function upstream(upstreamId: string, patch: Partial<UpstreamKnowledgeBase> = {}): UpstreamKnowledgeBase {
  return {
    upstreamId,
    name: upstreamId === A ? '临港知识库' : '南昌知识库',
    description: '',
    kind: 'document',
    documentCount: 1,
    processingCount: 0,
    embeddingModelId: 'emb-shared',
    updatedAt: undefined,
    createdAt: undefined,
    ...patch,
  }
}

/** One passage, as a source answers with it. */
function passage(upstreamId: string): UpstreamPassage {
  return { upstreamId, title: '运维手册', text: '一级故障 30 分钟内响应。', truncated: false, score: 0.3 }
}

let home: string
let ctx: Context
let source: ScriptedSource
let access: AccessControl
let audit: Audit
let gateway: KnowledgeGateway
let ORG: OrgId
let ALICE: UserId
let BOB: UserId

/** Everything the gateway injects, mounted over one home directory. */
async function dependencies(root: string): Promise<Context> {
  const assembled = new Context()
  await assembled.plugin(SqliteAccountStore, { path: join(root, 'accounts.sqlite') }).await()
  await assembled.plugin(AccessControlSqlite, { path: join(root, 'access.sqlite') }).await()
  await assembled.plugin(AuditSqlite, { path: join(root, 'audit.sqlite'), maxQueryRows: 500 }).await()
  await assembled.plugin(ScriptedSource).await()
  return assembled
}

/** Mount the whole Control Plane half over one home directory. */
async function assemble(root: string): Promise<Context> {
  const assembled = await dependencies(root)
  await assembled.plugin(SqliteKnowledgeGateway, { path: join(root, 'knowledge.sqlite') }).await()
  return assembled
}

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'dsh-knowledge-'))
  ctx = await assemble(home)
  source = ctx.get('knowledgeSource') as ScriptedSource
  access = ctx.get('accessControl') as AccessControl
  audit = ctx.get('audit') as Audit
  gateway = ctx.get('knowledgeGateway') as KnowledgeGateway
  const store = ctx.get('accountStore') as AccountStore
  ORG = (await store.createOrganization('Acme')).id
  ALICE = (await store.createUser({ orgId: ORG, loginName: 'alice', displayName: 'Alice' })).id
  BOB = (await store.createUser({ orgId: ORG, loginName: 'bob', displayName: 'Bob' })).id
})

afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(home, { recursive: true, force: true })
})

/** Create a role bound to one member. */
async function roleFor(userId: UserId, name: string): Promise<Role> {
  const role = await access.createRole({ orgId: ORG, name })
  await access.bindUserRole(userId, role.id)
  return role
}

/** The managed resource one knowledge reference is governed as. */
async function resourceOf(ref: string): Promise<ResourceId> {
  const resources = await access.listResources(ORG, KNOWLEDGE_RESOURCE_TYPE)
  const match = resources.find(resource => resource.externalRef === ref)
  if (match === undefined) throw new Error(`no managed resource for ${ref}`)
  return match.id
}

/** Sync a catalog holding both knowledge bases. */
async function syncBoth(): Promise<void> {
  source.listing = [upstream(A), upstream(B)]
  await gateway.sync(ORG)
}

/** A `selected` scope over the given references. */
function selected(...refs: string[]): KnowledgeScopeSelection {
  return { mode: 'selected', refs: refs.map(ref => KnowledgeRef(ref)) }
}

describe('synchronizing the catalog', () => {
  it('mints a stable reference and governs each knowledge base', async () => {
    await syncBoth()
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.ref)).toEqual([REF_B, REF_A].sort())
    expect(view.source).toMatchObject({ sourceCode: 'prod', providerKind: 'stub', health: 'healthy' })
    const resources = await access.listResources(ORG, KNOWLEDGE_RESOURCE_TYPE)
    expect(resources.map(resource => resource.externalRef).sort()).toEqual([REF_B, REF_A].sort())
  })

  it('keeps identity and grants across an upstream rename', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.listing = [upstream(A, { name: '临港知识库（2026）' }), upstream(B)]
    await gateway.sync(ORG)
    const view = await gateway.catalogView(ORG)
    expect(view.entries.find(entry => entry.ref === REF_A)?.displayName).toBe('临港知识库（2026）')
    // The grant still admits: the reference, not the name, is the identity.
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.map(entry => entry.ref)).toEqual([REF_A])
  })

  it('retires a vanished entry, with the grants that named it', async () => {
    // The catalog says what the source says: an administrator reading it sees
    // the knowledge bases that exist, not a history of ones that did.
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    const grant = await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.listing = [upstream(B)]
    await gateway.sync(ORG)
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.ref)).toEqual([REF_B])
    expect((await access.listRoleGrants(role.id)).map(held => held.id)).not.toContain(grant)
    expect(await gateway.directory({ orgId: ORG, principalId: ALICE })).toEqual([])
  })

  it('gives a returning entry a fresh identity, and no grant comes back with it', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.listing = [upstream(B)]
    await gateway.sync(ORG)
    await syncBoth()
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.ref)).toContain(REF_A)
    // Access is granted again by an administrator, not resurrected by a
    // listing: what came back is a knowledge base, not the old authorization.
    expect(await gateway.directory({ orgId: ORG, principalId: ALICE })).toEqual([])
  })



  it('never overrides an administrator’s disable', async () => {
    await syncBoth()
    await gateway.setEnabled(ORG, REF_A, false)
    await syncBoth()
    const view = await gateway.catalogView(ORG)
    expect(view.entries.find(entry => entry.ref === REF_A)).toMatchObject({
      adminEnabled: false,
      effectiveEnabled: false,
    })
  })

  it('keeps the last successful snapshot when the source stops answering', async () => {
    await syncBoth()
    source.listing = new KnowledgeError('upstream-unavailable')
    const view = await gateway.sync(ORG)
    expect(view.entries).toHaveLength(2)
    expect(view.source).toMatchObject({ health: 'failing', lastFailure: 'upstream-unavailable' })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.catalog.sync' })
    expect(row).toMatchObject({
      outcome: 'error',
      resourceId: KNOWLEDGE_CATALOG_RESOURCE,
      metadata: { knowledgeFailure: 'upstream-unavailable' },
    })
  })

  it('reports a source nobody has synced yet', async () => {
    const view = await gateway.catalogView(ORG)
    expect(view.source).toMatchObject({ health: 'never-synced', lastAttemptAt: undefined })
    expect(view.entries).toEqual([])
  })

  it('joins concurrent callers to one reconciliation', async () => {
    source.listing = [upstream(A)]
    const [first, second] = await Promise.all([
      gateway.sync(ORG),
      gateway.sync(ORG),
    ])
    expect(first).toEqual(second)
    expect((await audit.query({ orgId: ORG, action: 'knowledge.catalog.sync' }))).toHaveLength(1)
  })

  it('refuses to switch an entry the catalog does not hold', async () => {
    await expect(gateway.setEnabled(ORG, REF_A, false))
      .rejects.toMatchObject({ reason: 'not-allowed' })
  })
})

describe('who may see what', () => {
  it('shows a principal holding nothing an empty directory', async () => {
    await syncBoth()
    expect(await gateway.directory({ orgId: ORG, principalId: ALICE })).toEqual([])
  })

  it('shows every enabled base under a type grant', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.map(entry => entry.ref).sort()).toEqual([REF_A, REF_B].sort())
  })

  it('carries the count and creation time the last listing recorded', async () => {
    source.listing = [upstream(A, { documentCount: 9, createdAt: 1756857600000 }), upstream(B)]
    await gateway.sync(ORG)
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.find(entry => entry.ref === REF_A))
      .toMatchObject({ documentCount: 9, createdAt: 1756857600000 })
    // A source that reports no creation time leaves the field out; the count
    // is always recorded, so it is always answered.
    const other = directory.find(entry => entry.ref === REF_B)
    expect(other).toMatchObject({ documentCount: 1 })
    expect(other).not.toHaveProperty('createdAt')
  })

  it('never offers the administration catalog resource as a knowledge base', async () => {
    await syncBoth()
    // The catalog administration resource shares the knowledge_scope type, so a
    // type grant on knowledge.search admits it too. It is not a knowledge base,
    // and enumerating the durable catalog rather than listResources is what
    // keeps it out.
    await access.registerResource({
      orgId: ORG,
      type: KNOWLEDGE_RESOURCE_TYPE,
      externalRef: KNOWLEDGE_CATALOG_RESOURCE,
      displayName: 'Knowledge catalog administration',
    })
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.map(entry => entry.ref)).not.toContain(KNOWLEDGE_CATALOG_RESOURCE)
    expect(directory).toHaveLength(2)
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.ref)).not.toContain(KNOWLEDGE_CATALOG_RESOURCE)
  })

  it('gives two principals with disjoint grants disjoint directories', async () => {
    await syncBoth()
    const alice = await roleFor(ALICE, 'lingang')
    const bob = await roleFor(BOB, 'nanchang')
    await access.grantResource(alice.id, await resourceOf(REF_A), 'knowledge.search')
    await access.grantResource(bob.id, await resourceOf(REF_B), 'knowledge.search')
    expect((await gateway.directory({ orgId: ORG, principalId: ALICE })).map(e => e.ref)).toEqual([REF_A])
    expect((await gateway.directory({ orgId: ORG, principalId: BOB })).map(e => e.ref)).toEqual([REF_B])
  })

  it('checks each published application base before reading and audits refusals under its service identity', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'Application service')
    const grant = await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    const principal = { orgId: ORG, principalId: ALICE, application: { knowledgeRefs: [REF_A] } }
    expect((await gateway.directory(principal)).map(entry => entry.ref)).toEqual([REF_A])
    await gateway.search({ ...principal, scope: { mode: 'all' }, query: 'travel' })
    expect(source.searched.map(request => request.upstreamIds)).toEqual([[A]])
    await expect(gateway.documents({ ...principal, ref: REF_B })).rejects.toMatchObject({ reason: 'not-allowed' })
    await expect(gateway.documentContent({ ...principal, docRef: KnowledgeDocRef(`${REF_B}/doc-1`) })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.listed).toHaveLength(0)
    expect(source.described).toHaveLength(0)
    await access.revokeGrant(grant)
    await expect(gateway.search({ ...principal, scope: { mode: 'all' }, query: 'travel' })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.searched).toHaveLength(1)
    const refused = await audit.query({ orgId: ORG, principalId: ALICE, outcome: 'denied' })
    expect(refused.map(row => row.action)).toEqual(['knowledge.search', 'knowledge.document.read', 'knowledge.document.list'])
  })

  it('unions the grants of several roles', async () => {
    await syncBoth()
    const first = await roleFor(ALICE, 'lingang')
    const second = await roleFor(ALICE, 'nanchang')
    await access.grantResource(first.id, await resourceOf(REF_A), 'knowledge.search')
    await access.grantResource(second.id, await resourceOf(REF_B), 'knowledge.search')
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.map(entry => entry.ref).sort()).toEqual([REF_A, REF_B].sort())
  })

  it('drops a base an administrator disabled', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    await gateway.setEnabled(ORG, REF_A, false)
    const directory = await gateway.directory({ orgId: ORG, principalId: ALICE })
    expect(directory.map(entry => entry.ref)).toEqual([REF_B])
  })
})

describe('searching', () => {
  /** Grant one member search on both bases and script two hits. */
  async function grantBoth(): Promise<RoleId> {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    source.hits = [passage(A), passage(B)]
    return role.id
  }

  it('sends the authorized upstream ids and maps hits back to references', async () => {
    await grantBoth()
    const result = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假',
    })
    expect(source.searched[0]?.upstreamIds.slice().sort()).toEqual([A, B].sort())
    expect(result.passages.map(hit => hit.ref).sort()).toEqual([REF_A, REF_B].sort())
    expect(result.searched.map(entry => entry.displayName).sort()).toEqual(['临港知识库', '南昌知识库'].sort())
  })

  it('passes a document ranking to the source, and calls it full at the documents asked for', async () => {
    await grantBoth()
    source.hits = [
      { ...passage(A), upstreamDocId: 'doc-1' },
      { ...passage(A), upstreamDocId: 'doc-1', text: '二级故障 2 小时内响应。' },
      { ...passage(B), upstreamDocId: 'doc-2' },
    ]
    const full = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年度报告', maxDocuments: 2,
    })
    expect(source.searched[0]?.maxDocuments).toBe(2)
    // Three passages, two documents: full for a document ranking of two.
    expect(full.truncated).toBe(true)
    const room = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年度报告', maxDocuments: 3,
    })
    expect(room.truncated).toBe(false)
    // A passage naming no document counts once per title, as a reader groups it.
    source.hits = [passage(A), passage(A)]
    const titled = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年度报告', maxDocuments: 1,
    })
    expect(titled.truncated).toBe(true)
  })

  it('narrows to a selected subset without widening it', async () => {
    await grantBoth()
    source.hits = [passage(A)]
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    })
    expect(source.searched[0]?.upstreamIds).toEqual([A])
  })

  it('refuses the whole request when one selected base is unauthorized', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = [passage(A)]
    await expect(gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A, REF_B), query: '年假',
    })).rejects.toMatchObject({ reason: 'not-allowed' })
    // Not even a partial search: nothing reached the source.
    expect(source.searched).toHaveLength(0)
  })

  it('answers an unknown reference exactly as it answers an unauthorized one', async () => {
    await grantBoth()
    const unknown = KnowledgeRef('stub:prod:00000000-0000-0000-0000-000000000000')
    const refused = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(unknown), query: '年假',
    }).catch((error: unknown) => error)
    expect(refused).toMatchObject({ reason: 'not-allowed' })
    await syncBoth()
    const bob = await roleFor(BOB, 'none')
    expect(bob.id).toBeDefined()
    const unauthorized = await gateway.search({
      orgId: ORG, principalId: BOB, scope: selected(REF_A), query: '年假',
    }).catch((error: unknown) => error)
    expect((unauthorized as KnowledgeError).reason).toBe((refused as KnowledgeError).reason)
  })

  it('refuses an all-mode search for a principal holding nothing', async () => {
    await syncBoth()
    await expect(gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假',
    })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.searched).toHaveLength(0)
  })

  it('takes effect on the next call after a grant is revoked', async () => {
    const roleId = await grantBoth()
    await gateway.search({ orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假' })
    const grants = await access.listRoleGrants(roleId)
    for (const grant of grants) await access.revokeGrant(grant.id)
    await expect(gateway.search({
      orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假',
    })).rejects.toMatchObject({ reason: 'not-allowed' })
  })

  describe('across embedding models', () => {
    /** Grant one member search on A and B, which two embedding models index. */
    async function grantMixed(): Promise<void> {
      source.listing = [upstream(A), upstream(B, { embeddingModelId: 'emb-other' })]
      await gateway.sync(ORG)
      const role = await roleFor(ALICE, 'all-knowledge')
      await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    }

    /** One passage of one base, carrying its own text, score, and document. */
    function ranked(upstreamId: string, text: string, score: number, upstreamDocId?: string): UpstreamPassage {
      return { ...passage(upstreamId), text, score, ...(upstreamDocId === undefined ? {} : { upstreamDocId }) }
    }

    it('searches each model with its own call and alternates the answers by rank', async () => {
      await grantMixed()
      source.answer = request => Promise.resolve(request.upstreamIds[0] === A
        ? [ranked(A, 'a1', 0.9), ranked(A, 'a2', 0.8), ranked(A, 'a3', 0.7)]
        : [ranked(B, 'b1', 0.01)])
      const result = await gateway.search({
        orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假', maxResults: 3,
      })
      // Catalog order: REF_B sorts before REF_A.
      expect(source.searched.map(request => request.upstreamIds)).toEqual([[B], [A]])
      expect(source.searched.map(request => request.maxResults)).toEqual([3, 3])
      // B's lower score does not cost its first place: scores of separate calls are not compared.
      expect(result.passages.map(hit => hit.text)).toEqual(['b1', 'a1', 'a2'])
      expect(result.truncated).toBe(true)
    })

    it('alternates whole documents in a document ranking', async () => {
      await grantMixed()
      source.answer = request => Promise.resolve(request.upstreamIds[0] === A
        ? [ranked(A, 'a1', 0.9, 'doc-1'), ranked(A, 'a1 again', 0.5, 'doc-1'), ranked(A, 'a2', 0.8, 'doc-3')]
        // A passage naming no document stands for its title inside its base.
        : [ranked(B, 'b1', 0.01)])
      const result = await gateway.search({
        orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年度报告', maxDocuments: 2,
      })
      expect(source.searched.map(request => request.maxDocuments)).toEqual([2, 2])
      expect(result.passages.map(hit => hit.text)).toEqual(['b1', 'a1', 'a1 again'])
      expect(result.truncated).toBe(true)
    })

    it('aborts the other calls when one fails, and fails the whole search', async () => {
      await grantMixed()
      const signals: AbortSignal[] = []
      source.answer = (request) => {
        if (request.signal !== undefined) signals.push(request.signal)
        if (request.upstreamIds[0] === B) return Promise.reject(new KnowledgeError('upstream-unavailable'))
        // Settles only once aborted, as a provider's fetch does.
        return new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => { reject(new KnowledgeError('upstream-unavailable')) })
        })
      }
      await expect(gateway.search({
        orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假',
      })).rejects.toMatchObject({ reason: 'upstream-unavailable' })
      expect(signals.map(signal => signal.aborted)).toEqual([true, true])
    })

    it('passes the caller’s cancellation to every call', async () => {
      await grantMixed()
      const caller = new AbortController()
      const signals: AbortSignal[] = []
      source.answer = (request) => {
        if (request.signal !== undefined) signals.push(request.signal)
        return Promise.resolve([])
      }
      await gateway.search({
        orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假', signal: caller.signal,
      })
      expect(signals.map(signal => signal.aborted)).toEqual([false, false])
      caller.abort()
      expect(signals.map(signal => signal.aborted)).toEqual([true, true])
    })

    it('keeps a scope inside one model to one call', async () => {
      await grantMixed()
      source.hits = [passage(A)]
      await expect(gateway.search({
        orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
      })).resolves.toMatchObject({ passages: [expect.objectContaining({ ref: REF_A })] })
      expect(source.searched.map(request => request.upstreamIds)).toEqual([[A]])
    })
  })

  it('drops a hit from a base the request did not scope', async () => {
    await grantBoth()
    source.hits = [passage(A), passage('00000000-0000-0000-0000-000000000000')]
    const result = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    })
    expect(result.passages.map(hit => hit.ref)).toEqual([REF_A])
  })

  it('raises the source’s own reason when it fails after authorization', async () => {
    await grantBoth()
    source.hits = new KnowledgeError('upstream-unavailable')
    await expect(gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    })).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })
})

describe('what a search records', () => {
  it('records identity, the governed resource, and a bounded count', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = [passage(A)]
    await gateway.search({
      orgId: ORG, principalId: ALICE, deviceId: 'device-1', correlationId: 'c-9f2a',
      scope: selected(REF_A), query: '年假怎么算',
    })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    expect(row).toMatchObject({
      outcome: 'allowed',
      principalId: ALICE,
      resourceId: REF_A,
      deviceId: 'device-1',
      correlationId: 'c-9f2a',
      metadata: { itemCount: 1 },
    })
    // The question and the passage it returned are nowhere in the row.
    expect(rendered(row)).not.toMatch(/年假|一级故障/u)
  })

  it('records a refusal with a closed reason and no result count', async () => {
    await syncBoth()
    await roleFor(ALICE, 'none')
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    }).catch(() => undefined)
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    expect(row).toMatchObject({ outcome: 'denied', reason: 'no-grant', resourceId: REF_A })
    expect(row?.metadata).toEqual({})
  })

  it('labels an upstream failure without carrying the upstream’s words', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = new KnowledgeError('upstream-invalid', 'connect ECONNREFUSED 10.0.0.4:8500')
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    }).catch(() => undefined)
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    expect(row).toMatchObject({ outcome: 'error', metadata: { knowledgeFailure: 'upstream-invalid' } })
    expect(rendered(row)).not.toMatch(/ECONNREFUSED|10\.0\.0\.4/u)
  })

  it('records one row per knowledge base a search covered', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    source.hits = [passage(A), passage(B)]
    await gateway.search({ orgId: ORG, principalId: ALICE, scope: { mode: 'all' }, query: '年假' })
    const rows = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    expect(rows.map(row => row.resourceId).sort()).toEqual([REF_A, REF_B].sort())
  })
})

describe('when the two stores disagree', () => {
  it('hides a catalog row whose managed resource is gone, until the next sync repairs it', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    // An interrupted registration looks like this: the catalog row is written
    // and the governed resource is not.
    await access.deleteResource(await resourceOf(REF_A))
    expect((await gateway.catalogView(ORG)).entries.map(entry => entry.ref)).toEqual([REF_B])
    expect((await gateway.directory({ orgId: ORG, principalId: ALICE })).map(entry => entry.ref)).toEqual([REF_B])
    await syncBoth()
    expect((await gateway.catalogView(ORG)).entries).toHaveLength(2)
  })

  it('switching an entry whose resource is gone changes the catalog and waits for the sync', async () => {
    await syncBoth()
    await access.deleteResource(await resourceOf(REF_A))
    await gateway.setEnabled(ORG, REF_A, false)
    await syncBoth()
    expect((await gateway.catalogView(ORG)).entries.find(entry => entry.ref === REF_A))
      .toMatchObject({ adminEnabled: false, effectiveEnabled: false })
  })

  it('re-enables an entry an administrator had switched off', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    await gateway.setEnabled(ORG, REF_A, false)
    await gateway.setEnabled(ORG, REF_A, true)
    expect((await gateway.directory({ orgId: ORG, principalId: ALICE })).map(entry => entry.ref).sort())
      .toEqual([REF_A, REF_B].sort())
  })

  it('refuses to switch an entry the source has stopped listing, because there is none', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'all-knowledge')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    source.listing = [upstream(B)]
    await gateway.sync(ORG)
    await expect(gateway.setEnabled(ORG, REF_A, true)).rejects.toThrow(/no such knowledge base/u)
    expect((await gateway.directory({ orgId: ORG, principalId: ALICE })).map(entry => entry.ref)).toEqual([REF_B])
  })

  it('rolls the whole listing back when the catalog refuses one row', async () => {
    await syncBoth()
    // A kind this schema does not govern: the row is refused where it is
    // written, and a half-written listing would leave the catalog describing
    // one answer for some knowledge bases and another for the rest.
    source.listing = [
      upstream(A, { name: 'renamed' }),
      { ...upstream(B), kind: 'spreadsheet' as UpstreamKnowledgeBase['kind'] },
    ]
    await expect(gateway.sync(ORG)).rejects.toThrow(/CHECK constraint/u)
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.displayName)).not.toContain('renamed')
    expect(view.entries).toHaveLength(2)
  })

  it('rolls the whole listing back when one entry cannot be given a reference', async () => {
    await syncBoth()
    // An upstream id too long to fit the audit token bound: minting its
    // reference throws partway through the listing, and a half-written catalog
    // would leave knowledge bases governed under one listing and not the next.
    source.listing = [upstream(A, { name: 'renamed' }), upstream('u'.repeat(60))]
    await expect(gateway.sync(ORG)).rejects.toThrow(/knowledge reference/u)
    const view = await gateway.catalogView(ORG)
    expect(view.entries.map(entry => entry.displayName)).not.toContain('renamed')
    expect(view.entries).toHaveLength(2)
  })

  it('folds two listing entries claiming the same upstream base into one row', async () => {
    source.listing = [upstream(A), upstream(A, { name: 'second claim' })]
    await gateway.sync(ORG)
    const view = await gateway.catalogView(ORG)
    // One upstream base is one governed identity with one set of grants, so the
    // second claim updates the row rather than creating a rival for it.
    expect(view.entries).toHaveLength(1)
    expect(view.entries[0]).toMatchObject({ ref: REF_A, displayName: 'second claim' })
  })

  it('labels a listing failure that is not a knowledge failure at all', async () => {
    source.listing = new Error('the disk is on fire')
    const view = await gateway.sync(ORG)
    expect(view.source).toMatchObject({ health: 'failing', lastFailure: 'upstream-invalid' })
  })

  it('refuses a database a newer build wrote', () => {
    // A downgrade cannot know what a column it has never seen means, so it
    // refuses the file rather than writing rows the newer build will misread.
    const db = new DatabaseSync(join(home, 'newer.sqlite'))
    try {
      db.exec(`PRAGMA application_id = ${KNOWLEDGE_GATEWAY_SQLITE_APPLICATION_ID}`)
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`)
      expect(() => { applySchema(db) }).toThrow(/is newer than this build/u)
    } finally {
      db.close()
    }
  })

  it('refuses a database an older build wrote', () => {
    // The DDL only creates tables it does not find, so an older file would keep
    // a column this build no longer writes and fail on the first insert. The
    // catalog is one synchronization away from being rebuilt, so it is refused
    // at the door instead.
    const db = new DatabaseSync(join(home, 'older.sqlite'))
    try {
      db.exec(`PRAGMA application_id = ${KNOWLEDGE_GATEWAY_SQLITE_APPLICATION_ID}`)
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`)
      expect(() => { applySchema(db) }).toThrow(/is older than this build/u)
    } finally {
      db.close()
    }
  })

  it('refuses a database another application wrote', () => {
    const db = new DatabaseSync(join(home, 'foreign.sqlite'))
    try {
      db.exec('PRAGMA application_id = 12345')
      expect(() => { applySchema(db) }).toThrow(/belongs to another application/u)
    } finally {
      db.close()
    }
  })
})

describe('cancelling and unexpected failures', () => {
  it('forwards the caller’s signal to the source', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = [passage(A)]
    const controller = new AbortController()
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假', signal: controller.signal,
    })
    expect(source.searched[0]?.signal).toBe(controller.signal)
  })

  it('records a cancellation without a failure label', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = new KnowledgeError('cancelled')
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    }).catch(() => undefined)
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    // A cancellation is the caller's, not the source's; no upstream class applies.
    expect(row).toMatchObject({ outcome: 'error' })
    expect(row?.metadata).toEqual({})
  })

  it('records a search failure that is not a knowledge failure at all', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'lingang')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = new Error('the disk is on fire')
    await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A), query: '年假',
    }).catch(() => undefined)
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.search' })
    expect(row).toMatchObject({ outcome: 'error', metadata: { knowledgeFailure: 'upstream-invalid' } })
  })
})

describe('the catalog outlives the process', () => {
  it('reads back what an earlier gateway wrote', async () => {
    await syncBoth()
    await gateway.setEnabled(ORG, REF_B, false)
    const reopened = await assemble(home)
    const view = await (reopened.get('knowledgeGateway') as KnowledgeGateway).catalogView(ORG)
    expect(view.entries.map(entry => ({ ref: entry.ref, adminEnabled: entry.adminEnabled })).sort(byRef))
      .toEqual([{ ref: REF_A, adminEnabled: true }, { ref: REF_B, adminEnabled: false }].sort(byRef))
  })
})

/** Render a stored audit row as text; its seq and revision are BigInts. */
function rendered(row: unknown): string {
  return JSON.stringify(row, (_key, value: unknown) => typeof value === 'bigint' ? String(value) : value)
}

/** Order two projected entries by reference, for a stable comparison. */
function byRef(left: { ref: string }, right: { ref: string }): number {
  return left.ref.localeCompare(right.ref)
}

/** One document, as a source answers with it. */
function document(upstreamDocId: string, patch: Partial<UpstreamDocument> = {}): UpstreamDocument {
  return {
    upstreamDocId,
    title: '运维手册',
    description: '',
    fileName: '运维手册.pdf',
    fileType: 'pdf',
    byteSize: 20480,
    state: 'ready',
    updatedAt: undefined,
    ...patch,
  }
}

describe('listing one knowledge base’s documents', () => {
  it('addresses every document by a governed reference over its knowledge base', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.documents = [document('doc-1'), document('doc-2', { state: 'processing' })]
    source.documentTotal = 7
    const page = await gateway.documents({ orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A), page: 2 })
    expect(page.documents.map(row => row.docRef)).toEqual([`${REF_A}/doc-1`, `${REF_A}/doc-2`])
    expect(page.documents.map(row => row.state)).toEqual(['ready', 'processing'])
    expect(page).toMatchObject({ ref: REF_A, page: 2, total: 7 })
    // The upstream id is what leaves the Control Plane for the source, and the
    // governed reference is what comes back; neither crosses the other way.
    expect(source.listed).toEqual([{ upstreamId: A, page: 2, pageSize: 20 }])
  })

  it('applies the deployment page size when a caller names none', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.documents = []
    await gateway.documents({ orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A) })
    expect(source.listed).toEqual([{ upstreamId: A, page: 1, pageSize: 20 }])
  })

  it('carries the caller\u2019s cancellation to the source', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.documents = []
    const controller = new AbortController()
    await gateway.documents({
      orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A), signal: controller.signal,
    })
    expect(source.listed[0]?.signal).toBe(controller.signal)
  })

  it.each([
    ['a knowledge base no grant admits', async () => { await syncBoth() }],
    ['a knowledge base an administrator switched off', async () => {
      await syncBoth()
      await gateway.setEnabled(ORG, KnowledgeRef(REF_A), false)
    }],
    ['a knowledge base the catalog does not hold', async () => { /* nothing synced */ }],
  ])('refuses %s identically, and asks the source nothing', async (_label, arrange) => {
    await arrange()
    // The grant, where one exists at all, is on the other knowledge base.
    const role = await roleFor(ALICE, 'reader')
    if ((await access.listResources(ORG, KNOWLEDGE_RESOURCE_TYPE)).length > 0) {
      await access.grantResource(role.id, await resourceOf(REF_B), 'knowledge.search')
    }
    await expect(gateway.documents({ orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A) }))
      .rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.listed).toEqual([])
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.list' })
    expect(row).toMatchObject({ outcome: 'denied', reason: 'no-grant', resourceId: REF_A })
  })

  it('records the listing against the knowledge base, with what it answered', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.documents = [document('doc-1')]
    await gateway.documents({ orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A) })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.list' })
    // The knowledge base is the audited resource; no document, title, or file
    // name reaches the store.
    expect(row).toMatchObject({ outcome: 'allowed', resourceId: REF_A, metadata: { itemCount: 1 } })
    expect(rendered(row)).not.toContain('doc-1')
  })

  it('records an upstream failure under its closed class and raises it unchanged', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.documents = new KnowledgeError('upstream-unavailable', 'the source did not answer')
    await expect(gateway.documents({ orgId: ORG, principalId: ALICE, ref: KnowledgeRef(REF_A) }))
      .rejects.toMatchObject({ reason: 'upstream-unavailable' })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.list' })
    expect(row).toMatchObject({ outcome: 'error', metadata: { knowledgeFailure: 'upstream-unavailable' } })
  })

  it('admits a listing on a knowledge base a type grant covers', async () => {
    await syncBoth()
    const role = await roleFor(BOB, 'everything')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    source.documents = [document('doc-1')]
    const page = await gateway.documents({ orgId: ORG, principalId: BOB, ref: KnowledgeRef(REF_A) })
    expect(page.documents).toHaveLength(1)
  })
})

describe('reading one document', () => {
  /** Grant Alice the knowledge base holding both test documents. */
  async function grantA(): Promise<void> {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.placement = A
  }

  it('authorizes the knowledge base in the reference, then proves the source agrees', async () => {
    await grantA()
    source.content = { kind: 'bytes', fileName: '运维手册.pdf', contentType: 'application/pdf', bytes: new Uint8Array([1, 2]) }
    const content = await gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`), maxBytes: 4096,
    })
    expect(source.described).toEqual(['doc-1'])
    expect(source.fetched).toEqual([{ upstreamDocId: 'doc-1', maxBytes: 4096, maxTextChars: 200_000 }])
    expect(content).toEqual({
      kind: 'bytes',
      docRef: `${REF_A}/doc-1`,
      fileName: '运维手册.pdf',
      contentType: 'application/pdf',
      bytes: new Uint8Array([1, 2]),
    })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.read' })
    expect(row).toMatchObject({ outcome: 'allowed', resourceId: REF_A })
    expect(rendered(row)).not.toContain('运维手册')
  })

  it('applies the deployment byte bound when a caller names none', async () => {
    await grantA()
    await gateway.documentContent({ orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`) })
    expect(source.fetched[0]?.maxBytes).toBe(16 * 1024 * 1024)
  })

  it('refuses a reference whose knowledge base the source does not agree with, reading nothing', async () => {
    await grantA()
    // The document is real and the knowledge base in the reference is
    // authorized — but the source says the document is in the other one.
    source.placement = B
    await expect(gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`),
    })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.fetched).toEqual([])
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.read' })
    expect(row).toMatchObject({ outcome: 'denied', reason: 'no-grant' })
  })

  it.each([
    ['a knowledge base no grant admits', `${REF_B}/doc-1`],
    ['a reference that is not one', 'not-a-reference'],
  ])('refuses %s without asking the source anything', async (_label, docRef) => {
    await grantA()
    await expect(gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(docRef),
    })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.described).toEqual([])
  })

  it('carries a source failure back under its closed class', async () => {
    await grantA()
    source.content = new KnowledgeError('document-unavailable', 'nothing to serve')
    await expect(gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`),
    })).rejects.toMatchObject({ reason: 'document-unavailable' })
    // `document-unavailable` is the source's answer about this document, not
    // an upstream outage, so it carries no failure label.
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.read' })
    expect(row).toBeUndefined()
  })

  it('records an upstream outage against the knowledge base', async () => {
    await grantA()
    source.content = new KnowledgeError('upstream-unavailable', 'the source did not answer')
    await expect(gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`),
    })).rejects.toMatchObject({ reason: 'upstream-unavailable' })
    const [row] = await audit.query({ orgId: ORG, action: 'knowledge.document.read' })
    expect(row).toMatchObject({ outcome: 'error', metadata: { knowledgeFailure: 'upstream-unavailable' } })
  })

  it('passes parsed text through as the text it is', async () => {
    await grantA()
    source.content = { kind: 'text', fileName: '运维手册.pdf', text: '一级故障 30 分钟内响应。', truncated: true }
    const content = await gateway.documentContent({
      orgId: ORG, principalId: ALICE, docRef: KnowledgeDocRef(`${REF_A}/doc-1`), signal: new AbortController().signal,
    })
    expect(content).toEqual({
      kind: 'text',
      docRef: `${REF_A}/doc-1`,
      fileName: '运维手册.pdf',
      text: '一级故障 30 分钟内响应。',
      truncated: true,
    })
  })
})

describe('a search narrowed to documents', () => {
  it('authorizes the one knowledge base and passes the document ids on', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantResource(role.id, await resourceOf(REF_A), 'knowledge.search')
    source.hits = [{ ...passage(A), upstreamDocId: 'doc-1' }]
    const result = await gateway.search({
      orgId: ORG,
      principalId: ALICE,
      scope: { mode: 'documents', ref: KnowledgeRef(REF_A), docRefs: [KnowledgeDocRef(`${REF_A}/doc-1`)] },
      query: '故障响应',
    })
    // Narrowing to documents is a filter, never an admission: the knowledge
    // base is authorized exactly as a selection of one would be.
    expect(source.searched).toEqual([{
      upstreamIds: [A], upstreamDocIds: ['doc-1'], query: '故障响应', maxResults: 10,
    }])
    expect(result.searched.map(entry => entry.ref)).toEqual([REF_A])
    expect(result.passages[0]?.docRef).toBe(`${REF_A}/doc-1`)
  })

  it('refuses a document scope on a knowledge base no grant admits', async () => {
    await syncBoth()
    await roleFor(ALICE, 'reader')
    await expect(gateway.search({
      orgId: ORG,
      principalId: ALICE,
      scope: { mode: 'documents', ref: KnowledgeRef(REF_A), docRefs: [KnowledgeDocRef(`${REF_A}/doc-1`)] },
      query: '故障响应',
    })).rejects.toMatchObject({ reason: 'not-allowed' })
    expect(source.searched).toEqual([])
  })

  it('names the document on every hit that came from one', async () => {
    await syncBoth()
    const role = await roleFor(ALICE, 'reader')
    await access.grantType(role.id, KNOWLEDGE_RESOURCE_TYPE, 'knowledge.search')
    source.hits = [{ ...passage(A), upstreamDocId: 'doc-1' }, passage(B)]
    const result = await gateway.search({
      orgId: ORG, principalId: ALICE, scope: selected(REF_A, REF_B), query: '故障响应',
    })
    expect(result.passages.map(row => row.docRef)).toEqual([`${REF_A}/doc-1`, undefined])
  })
})

describe('the database file', () => {
  it('writes ahead of the database unless a rollback journal is configured', async () => {
    const root = mkdtempSync(join(tmpdir(), 'knowledge-gateway-sqlite-journal-'))
    try {
      for (const journalMode of ['wal', 'delete'] as const) {
        const path = join(root, `${journalMode}.sqlite`)
        const mode = journalMode === 'wal' ? {} : { journalMode }
        const opened = await dependencies(root)
        await opened.plugin(SqliteKnowledgeGateway, { path, ...mode }).await()
        const probe = new DatabaseSync(path)
        expect(probe.prepare('PRAGMA journal_mode').get()).toMatchObject({ journal_mode: journalMode })
        probe.close()
        await opened.fiber.dispose()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
