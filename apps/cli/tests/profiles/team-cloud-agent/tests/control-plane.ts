/** A real organization control plane with synthetic model and knowledge upstreams for profile integration. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import Accounts from '@deepseek-ai/dsh-account-store-sqlite'
import Password from '@deepseek-ai/dsh-account-auth-password'
import Access from '@deepseek-ai/dsh-access-control-sqlite'
import Audit from '@deepseek-ai/dsh-audit-sqlite'
import Devices from '@deepseek-ai/dsh-device-authorization-sqlite'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Quota from '@deepseek-ai/dsh-quota-sqlite'
import Models from '@deepseek-ai/dsh-model-gateway-sqlite'
import * as modelHttp from '@deepseek-ai/dsh-model-gateway-http'
import { KnowledgeSource, type UpstreamSearchRequest, type UpstreamDocumentsRequest, type UpstreamDocumentRequest } from '@deepseek-ai/dsh-knowledge-source'
import Knowledge from '@deepseek-ai/dsh-knowledge-gateway-sqlite'
import * as knowledgeHttp from '@deepseek-ai/dsh-knowledge-gateway-http'
import { KnowledgeRef } from '@deepseek-ai/dsh-knowledge'
import Applications from '@deepseek-ai/dsh-team-agent-apps'
import Menus from '@deepseek-ai/dsh-team-console-menu-sqlite'
import * as admin from '@deepseek-ai/dsh-team-admin-api'
import * as adminSite from '@deepseek-ai/dsh-team-admin-app'
import * as identity from '@deepseek-ai/dsh-team-control-plane-http'

export const testSecret = 'Fixture-Pass-123'
export const cloudSecret = 'profile-test-service'
const first = 'a15f0d10-be21-48c7-b37e-1daaa5908418'
const second = '176016c7-e15b-47b5-800c-247df09834e4'
export const publicKb = 'fixture:company:' + first
export const internalKb = 'fixture:company:' + second
export const handbookRef = 'weknora:company:' + first

class KnowledgeFixture extends KnowledgeSource {
  readonly providerKind = 'fixture'
  readonly sourceCode = 'company'
  readonly requests: string[][] = []
  async list() {
    return [first, second].map((upstreamId, i) => ({ upstreamId, name: i === 0 ? 'Published FAQ' : 'Staff only',
      kind: 'document' as const, description: '', documentCount: 1, processingCount: 0, embeddingModelId: 'embed',
      updatedAt: undefined, createdAt: undefined }))
  }
  listFolders(): Promise<readonly string[]> {
    return Promise.resolve([])
  }

  async listDocuments(request: UpstreamDocumentsRequest) { return { documents: [], pageSize: request.pageSize, total: 0 } }
  async describeDocument(_id: string): Promise<never> { throw new Error('Fixture document unavailable.') }
  async fetchDocument(_request: UpstreamDocumentRequest): Promise<never> { throw new Error('Fixture document unavailable.') }
  async search(request: UpstreamSearchRequest) {
    this.requests.push([...request.upstreamIds])
    return request.upstreamIds.map(upstreamId => ({ upstreamId, title: 'Policy', text: upstreamId === first ? 'Published travel guidance' : 'Internal records',
      truncated: false, score: 1 }))
  }
}

/** Upstream wire deltas for one recorded model response. */
export interface FixtureDelta { delta: object; finish?: string }

/** Start the credential, resource, publication and administration services used by the cloud profile.
 * @param root - directory exclusively owned and removed by the test.
 * @param options - optional recorded responses and durable seed data for a separately launched organization.
 * @returns authorities, observations and quiescent cleanup for the fixture. */
export async function startControlPlane(root: string, options: {
  replay?: readonly (readonly FixtureDelta[])[]
  controlHome?: string
  knowledgeProbe?: { query: string; markers: readonly string[] }
} = {}) {
  const { replay, controlHome } = options
  const database = (name: string): string => controlHome ? join(controlHome, 'control-plane', name + '.sqlite') : ':memory:'
  if (controlHome) await mkdir(join(controlHome, 'control-plane'), { recursive: true })
  const ctx = new Context()
  const calls: { model: string; text: string; tools: string[] }[] = []
  let knowledgeSearches = 0
  const upstream = createServer((req, res) => { void respond(req, res).catch(() => { res.destroy() }) })
  async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let raw = ''
    for await (const part of req) raw += String(part)
    if (req.url?.startsWith('/api/v1/')) {
      if (req.headers['x-api-key'] !== 'synthetic-space-key') { res.writeHead(401).end(); return }
      let data: object[]
      if (req.url === '/api/v1/knowledge-bases' && req.method === 'GET') {
        data = [{ id: first, name: 'Employee handbook', type: 'document', description: '',
          knowledge_count: 1, processing_count: 0, embedding_model_id: 'fixture-embed' }]
      } else if (req.url === '/api/v1/knowledge-bases/' + first + '/hybrid-search' && req.method === 'POST') {
        knowledgeSearches++
        data = [{ knowledge_base_id: first, id: 'policy', knowledge_title: 'Travel policy', content: 'Published travel guidance',
          chunk_type: 'text', chunk_index: 0, score: 1 }]
      } else { res.writeHead(404).end(); return }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, data }))
      return
    }
    const body = JSON.parse(raw) as {
      model: string
      messages: { role: string; content: unknown; tool_call_id?: string }[]
      tools?: { function: { name: string } }[]
    }
    const text = JSON.stringify(body.messages)
    const last = body.messages.at(-1)
    const workbookFromInput = text.includes('Create a workbook from the attached travel file')
    const tools = body.tools?.map(tool => tool.function.name) ?? []
    calls.push({ model: body.model, text, tools })
    const delta = (d: object, reason: string | null = null) => 'data: ' + JSON.stringify({ id: 'fixture', model: body.model,
      object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta: d, finish_reason: reason }] }) + '\n\n'
    if (replay && !replay[calls.length - 1]) {
      res.writeHead(500).end('Recorded response sequence exhausted')
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    if (last?.role === 'user' && JSON.stringify(last.content).includes('Wait for the cloud process restart')) {
      res.write(delta({ role: 'assistant', content: 'Uncommitted reply' }))
      return
    }
    if (replay) {
      for (const item of replay[calls.length - 1]!) res.write(delta(item.delta, item.finish))
    } else if ((workbookFromInput || text.includes('Read the attached travel file')) && last?.role !== 'tool' && tools.includes('read_session_file')) {
      const address = /\/session-files\/[a-f0-9]{64}\/[A-Za-z0-9%._-]+/u.exec(text)?.[0]
      res.write(delta({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_fixture_read', type: 'function',
        function: { name: 'read_session_file', arguments: JSON.stringify({ file_id: address }) } }] }))
      res.write(delta({}, 'tool_calls'))
    } else if (((workbookFromInput && last?.tool_call_id === 'call_fixture_read') || (text.includes('Create the cloud workbook') && last?.role !== 'tool'))
      && tools.includes('create_office_file')) {
      const row = workbookFromInput ? /EXPENSE-[a-f0-9-]+,\d+/u.exec(JSON.stringify(last?.content))?.[0] : '杭州,42'
      res.write(delta({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_fixture_office', type: 'function',
        function: { name: 'create_office_file', arguments: JSON.stringify({ name: 'expenses.xlsx', title: 'Expenses', content: 'Entry,Amount\n' + (row ?? '') }) } }] }))
      res.write(delta({}, 'tool_calls'))
    } else if (text.includes('Search for travel guidance') && last?.role !== 'tool' && tools.includes('knowledge_search')) {
      res.write(delta({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_fixture', type: 'function',
        function: { name: 'knowledge_search', arguments: JSON.stringify({ query: options.knowledgeProbe?.query ?? 'travel guidance' }) } }] }))
      res.write(delta({}, 'tool_calls'))
    } else {
      res.write(delta({ role: 'assistant', content: 'Cloud reply ' }))
      const quoted = last?.role === 'tool' && options.knowledgeProbe?.markers.find(marker => JSON.stringify(last.content).includes(marker))
      res.write(delta({ content: quoted || (text.includes('Published travel guidance') ? 'with published travel guidance.' : 'from the governed model.') }))
      res.write(delta({}, 'stop'))
    }
    res.end('data: [DONE]\n\n')
  }
  let released: Promise<void> | undefined
  const releaseStores = () => released ??= Promise.resolve(ctx.fiber.dispose()).then(() => {})
  const close = async () => {
    await releaseStores()
    if (upstream.listening) {
      const closed = once(upstream, 'close')
      upstream.close(); upstream.closeAllConnections()
      await closed
    }
  }
  try {
    const listening = once(upstream, 'listening')
    upstream.listen(0, '127.0.0.1')
    await listening
    const address = upstream.address()
    if (!address || typeof address !== 'object') throw new Error('Unbound fixture model.')
    await ctx.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    await ctx.plugin(LocalCredentials, { path: join(root, 'test-credentials.yml'), watch: false }).await()
    await ctx.plugin(Accounts, { path: database('accounts') }).await()
    await ctx.plugin(Password, { minSecretLength: 8, requiredClasses: ['digit'], maxFailedAttempts: 5, lockDurationMs: 60000,
      cost: 2, blockSize: 8, parallelization: 1 }).await()
    await ctx.plugin(Audit, { path: ':memory:', maxQueryRows: 500 }).await()
    await ctx.plugin(Access, { path: database('access') }).await()
    await ctx.plugin(Devices, { path: ':memory:', transactionTtlMs: 60000, codeTtlMs: 60000, accessTokenTtlMs: 60000, refreshTokenTtlMs: 60000 }).await()
    await ctx.plugin(Quota, { path: database('quota'), reservationTtlMs: 60000 }).await()
    await ctx.plugin(Models, { path: database('models') }).await()
    await ctx.plugin(Menus, { path: ':memory:' }).await()
    await ctx.plugin(KnowledgeFixture).await()
    await ctx.plugin(Knowledge, { path: ':memory:' }).await()
    await ctx.plugin(Applications, { path: join(root, 'test-apps.sqlite'), busyTimeoutMs: 1000,
      visitorTtlMs: 3600000, previewTtlMs: 600000, maxActiveVisitsPerApp: 50 }).await()
    const org = (await ctx.accountStore.createOrganization('Cloud profile test')).id
    const staff = (await ctx.accessControl.createRole({ orgId: org, name: 'Resource operators' })).id
    const manager = (await ctx.accessControl.createRole({ orgId: org, name: 'Console managers' })).id
    await ctx.accessControl.syncCatalogRole(manager)
    for (const loginName of ['alice', 'bob', 'admin']) {
      const account = await ctx.accountStore.createUser({ orgId: org, loginName, displayName: loginName })
      await ctx.accountAuth.setSecret(account.id, testSecret)
      await ctx.accessControl.bindUserRole(account.id, loginName === 'admin' ? manager : staff)
    }
    await ctx.credentials.set(credentialRef('FIXTURE_CLOUD'), cloudSecret)
    await ctx.credentials.set(credentialRef('FIXTURE_MODEL'), 'synthetic-model-secret')
    for (const modelRef of ['company-v4', 'staff-model']) {
      await ctx.modelGateway.register({ orgId: org, modelRef, displayName: modelRef, providerRef: 'deepseek', upstreamModel: modelRef,
        endpoint: `http://127.0.0.1:${address.port}`, credentialRef: 'FIXTURE_MODEL', maxOutputTokens: 16000, inputModalities: ['text'] })
    }
    for (const action of ['model.discover', 'model.invoke']) await ctx.accessControl.grantType(staff, 'model', action)
    const knowledgeGrant = await ctx.accessControl.grantType(staff, 'knowledge_scope', 'knowledge.search')
    await ctx.knowledgeGateway.sync(org)
    for (const ref of [publicKb, internalKb]) await ctx.knowledgeGateway.setEnabled(org, KnowledgeRef(ref), true)
    await ctx.plugin(modelHttp, { maxRequestBodyBytes: 1048576, upstreamTimeoutMs: 30000 }).await()
    await ctx.plugin(knowledgeHttp, knowledgeHttp.Config({})).await()
    await ctx.plugin(identity, { organizationId: org, pathPrefix: '/team/device', maxRequestBodyBytes: 16384,
      cloud: { serviceCredentialRef: 'FIXTURE_CLOUD', sessionTtlMs: 3600000 } }).await()
    await ctx.plugin(admin, { organizationId: org, sessionMaxAgeSeconds: 3600, secureCookie: false, maxRequestBodyBytes: 65536 }).await()
    await ctx.plugin(adminSite).await()
    return { ctx, org, staff, knowledgeGrant, origin: ctx.webServer.getOrigin(), upstreamOrigin: `http://127.0.0.1:${address.port}`,
      calls, get knowledgeSearches() { return knowledgeSearches }, releaseStores, close }
  } catch (error) {
    await close()
    throw error
  }
}
