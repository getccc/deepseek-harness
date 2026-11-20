/** Exercises the shipped cloud profile against a governed, keyless organization deployment. */
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { strFromU8, unzipSync } from 'fflate'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { AgentApplication, ApplicationDefinition, VisitorEvent } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { startControlPlane, publicKb, internalKb } from './control-plane.ts'
import { request, result, signIn } from './browser-client.ts'
import { startCloudHost } from './profile-host.ts'

let tmp: string
let cp: Awaited<ReturnType<typeof startControlPlane>>
let host: Awaited<ReturnType<typeof startCloudHost>>
let cloud: string

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'dsh-cloud-profile-'))
  cp = await startControlPlane(tmp)
  host = await startCloudHost(join(tmp, 'home'), cp.origin)
  cloud = host.origin
}, 45000)

afterAll(async () => {
  try {
    await host?.close()
  } finally {
    try { await cp?.close() } finally { if (tmp) await rm(tmp, { recursive: true, force: true }) }
  }
})

it('restores only the employee’s own history and delivers one native turn for concurrent retries', async () => {
  const [alice, bob] = await Promise.all([signIn(cloud, 'alice'), signIn(cloud, 'bob')])
  const session = await result<{ sessionId: string }>(await request(cloud, '/cloud/api/sessions', { ...alice, body: {} }))
  const path = '/cloud/api/sessions/' + session.sessionId
  expect((await request(cloud, path + '/history', bob)).status).toBe(404)
  const message = { text: 'Employee integration message', requestId: 'retry-one' }
  await Promise.all([1, 2].map(async () => {
    await result(await request(cloud, path + '/prompt', { ...alice, body: message }))
  }))
  const history = async () => result<{ records: { event: { type: string } }[] }>(await request(cloud, path + '/history', alice))
  await expect.poll(async () => (await history()).records.some(record => record.event.type === 'turn/end'), { timeout: 10000 }).toBe(true)
  const types = (await history()).records.map(record => record.event.type)
  expect(types.filter(type => type === 'user/message')).toHaveLength(1)
  expect(types.filter(type => type === 'assistant/message')).toHaveLength(1)
  expect(await result(await request(cloud, '/cloud/api/sessions', bob))).toEqual({ items: [] })
  expect((await request(cloud, '/api')).status).toBe(404)
  expect((await request(cloud, '/connect')).status).toBe(404)
  await result(await request(cloud, '/cloud/api/logout', { ...alice, body: {} }))
  expect((await request(cloud, path + '/history', alice)).status).toBe(401)
}, 20000)

it('applies the current model grant and organization budget to an employee conversation', async () => {
  const employee = await signIn(cloud, 'alice')
  const { sessionId } = await result<{ sessionId: string }>(await request(cloud, '/cloud/api/sessions', { ...employee, body: {} }))
  const path = '/cloud/api/sessions/' + sessionId
  const period = new Date().toISOString().slice(0, 7)
  const send = (text: string) => request(cloud, path + '/prompt', { ...employee, body: { text, requestId: randomUUID() } })
  const failedTurns = async () => {
    const page = await result<{ records: { event: { type: string; data: { reason?: { kind: string } } } }[] }>(
      await request(cloud, path + '/history', employee))
    return page.records.filter(({ event }) => event.type === 'turn/end' && event.data.reason?.kind === 'error').length
  }
  const grant = (await cp.ctx.accessControl.listRoleGrants(cp.staff)).find(row => row.action === 'model.invoke' && row.kind === 'type')
  if (!grant) throw new Error('Missing fixture model permission.')
  const start = cp.calls.length
  await cp.ctx.quota.setLimit(cp.org, period, 1)
  try {
    await result(await send('Check the organization budget'))
    await expect.poll(failedTurns, { timeout: 12000 }).toBe(1)
    expect(cp.calls).toHaveLength(start)
  } finally { await cp.ctx.quota.setLimit(cp.org, period, undefined) }
  await cp.ctx.accessControl.revokeGrant(grant.id)
  try {
    await result(await send('Check the current model grant'))
    await expect.poll(failedTurns, { timeout: 12000 }).toBe(2)
    expect(cp.calls).toHaveLength(start)
  } finally { await cp.ctx.accessControl.grantType(cp.staff, 'model', 'model.invoke') }
  await result(await send('Continue once authorized'))
  await expect.poll(() => cp.calls.some(call => call.text.includes('Continue once authorized')), { timeout: 12000 }).toBe(true)
}, 45000)

it('lets a delegated editor see and edit one application and keeps publishing and role assignment separate', async () => {
  const admin = await signIn(cp.origin, 'admin', true)
  const role = await cp.ctx.accessControl.createRole({ orgId: cp.org, name: 'Travel desk editors' })
  await cp.ctx.accessControl.grantType(role.id, 'organization', 'organization.admin.access')
  const bob = await cp.ctx.accountStore.findUserByLogin(cp.org, 'bob')
  if (!bob) throw new Error('Missing fixture editor.')
  await cp.ctx.accessControl.bindUserRole(bob.id, role.id)
  const draft: ApplicationDefinition = { title: 'Travel desk', instructions: 'Travel questions only.', modelRef: 'company-v4',
    knowledgeRefs: [], skills: [], tools: [] }
  const create = async (title: string) => result<AgentApplication>(await request(cp.origin, '/team/api/agent-apps',
    { ...admin, body: { roleId: cp.staff, draft: { ...draft, title } } }))
  const [travel, privateApp] = await Promise.all([create('Travel'), create('Internal')])
  const base = '/team/api/agent-apps/'
  const change = (action: string, allowed: boolean) => request(cp.origin, base + travel.appId + '/permission',
    { ...admin, body: { roleId: role.id, action, allowed } })
  await result(await change('agent.app.read', true))
  await result(await change('agent.app.manage', true))
  const editor = await signIn(cp.origin, 'bob', true)
  const info = await result<{ permissions: string[] }>(await request(cp.origin, '/team/api/session', editor))
  expect(info.permissions).toContain('agent_app|agent.app.read')
  const list = await result<{ apps: AgentApplication[]; permissions: Record<string, object> }>(await request(cp.origin, '/team/api/agent-apps', editor))
  expect(list.apps.map(app => app.appId)).toEqual([travel.appId])
  expect(list.permissions[travel.appId]).toEqual({ manage: true, publish: false })
  const edit = (id: string, generation: number) => request(cp.origin, base + id, { ...editor, method: 'PATCH', body: { generation, draft } })
  const updated = await result<AgentApplication>(await edit(travel.appId, travel.generation))
  expect((await edit(privateApp.appId, privateApp.generation)).status).toBe(403)
  expect((await request(cp.origin, base + travel.appId + '/publish', { ...editor, body: { generation: updated.generation } })).status).toBe(403)
  expect((await request(cp.origin, base + travel.appId + '/permission', { ...editor,
    body: { roleId: role.id, action: 'agent.app.publish', allowed: true } })).status).toBe(403)
  await result(await change('agent.app.manage', false))
  expect((await edit(travel.appId, updated.generation)).status).toBe(403)
}, 20000)

it('publishes in the console, runs an isolated versioned Agent, and keeps its resource role live', async () => {
  const admin = await signIn(cp.origin, 'admin', true)
  const draft: ApplicationDefinition = { title: 'Travel desk', instructions: 'Private test persona ONE.', modelRef: 'company-v4',
    knowledgeRefs: [publicKb], tools: ['knowledge_search'], skills: [{ name: 'Travel check', instructions: 'Private published skill ONE.' }] }
  const app = await result<AgentApplication>(await request(cp.origin, '/team/api/agent-apps', { ...admin, body: { roleId: cp.staff, draft } }))
  const manage = '/team/api/agent-apps/' + app.appId
  const route = '/chatbox/api/' + app.appId
  const open = async (ticket?: string) => result<{ bearer: string; version: number }>(
    await request(cloud, route + '/start', { body: ticket ? { ticket } : {} }), 201)
  expect((await request(cloud, route + '/start', { body: {} })).status).toBe(404)
  const test = await result<{ ticket: string }>(await request(cp.origin, manage + '/preview', { ...admin, body: { generation: app.generation } }))
  const preview = await open(test.ticket)
  expect((await request(cloud, route + '/start', { body: { ticket: test.ticket } })).status).toBe(403)
  await result(await request(cloud, route + '/end', { bearer: preview.bearer, body: {} }))
  const first = await result<AgentApplication>(await request(cp.origin, manage + '/publish', { ...admin, body: { generation: app.generation } }))
  const original = await open()
  const saved = await result<AgentApplication>(await request(cp.origin, manage, { ...admin, method: 'PATCH',
    body: { generation: first.generation, draft: { ...draft, instructions: 'Private test persona TWO.', tools: [], skills: [] } } }))
  const published = await result<AgentApplication>(await request(cp.origin, manage + '/publish', { ...admin, body: { generation: saved.generation } }))
  const newer = await open()
  expect([original.version, newer.version]).toEqual([1, 2])
  const body = { text: 'Search for travel guidance', requestId: 'visitor-query' }
  await result(await request(cloud, route + '/prompt', { bearer: original.bearer, body }))
  const history = async (bearer: string) => result<{ events: VisitorEvent[] }>(await request(cloud, route + '/history', { bearer }))
  await expect.poll(async () => JSON.stringify(await history(original.bearer)), { timeout: 12000 }).toContain('with published travel guidance')
  const oldHistory = await history(original.bearer)
  expect(oldHistory.events).toEqual([
    expect.objectContaining({ role: 'user', text: body.text }), expect.objectContaining({ role: 'assistant', text: 'Cloud reply with published travel guidance.' }),
  ])
  const privateDetails = /Private test persona|Private published skill|Internal records|system\/message|tool\/result/u
  expect(JSON.stringify(oldHistory)).not.toMatch(privateDetails)
  expect((await history(newer.bearer)).events).toEqual([])
  expect(cp.calls.find(call => call.text.includes('Private published skill ONE.') && call.tools.includes('knowledge_search'))?.model).toBe('company-v4')
  expect(cp.calls.some(call => call.text.includes('Internal records'))).toBe(false)
  await result(await request(cloud, route + '/prompt', { bearer: newer.bearer, body: { text: 'Greetings', requestId: 'v2' } }))
  await expect.poll(() => cp.calls.some(call => call.text.includes('Private test persona TWO.') && !call.tools.includes('knowledge_search'))).toBe(true)
  const pinned = cp.ctx.agentApps.open(cp.org, app.appId)
  const models = await result<{ models: { modelRef: string }[] }>(await request(cp.origin, '/team/model/catalog', { bearer: pinned.accessToken }))
  expect(models.models.map(m => m.modelRef)).toEqual(['company-v4'])
  const rolled = await result<AgentApplication>(await request(cp.origin, manage + '/rollback', { ...admin, body: { generation: published.generation, version: 1 } }))
  const withKnowledge = cp.ctx.agentApps.open(cp.org, app.appId)
  const search = (scope: object) => request(cp.origin, '/team/knowledge/search', { bearer: withKnowledge.accessToken,
    body: { protocolVersion: 1, query: 'travel', scope } })
  expect((await search({ mode: 'selected', refs: [internalKb] })).status).toBe(403)
  await cp.ctx.accessControl.revokeGrant(cp.knowledgeGrant)
  expect((await search({ mode: 'all' })).status).toBe(403)
  const denied = () => cp.ctx.audit.query({ orgId: cp.org, principalId: app.serviceId, action: 'knowledge.search', outcome: 'denied' })
  const priorDenials = (await denied()).length
  await result(await request(cloud, route + '/prompt', { bearer: original.bearer,
    body: { text: 'Search for travel guidance after access was withdrawn', requestId: 'revoked-visit' } }))
  await expect.poll(async () => (await denied()).length, { timeout: 12000 }).toBeGreaterThan(priorDenials)
  await result(await request(cp.origin, manage + '/access', { ...admin, body: { generation: rolled.generation, roleId: cp.staff, enabled: false } }))
  expect((await request(cloud, route + '/me', { bearer: original.bearer })).status).toBe(401)
  expect((await request(cp.origin, '/team/model/catalog', { bearer: pinned.accessToken })).status).toBe(401)
}, 40000)

it('scopes file handles to their employee or visitor, deduplicates uploads and enforces current role grants', async () => {
  const grant = await cp.ctx.accessControl.grantType(cp.staff, 'cloud_tool', 'cloud.files.read')
  try {
    const alice = await signIn(cloud, 'alice')
    const bob = await signIn(cloud, 'bob')
    const create = async (login: typeof alice) => (await result<{ sessionId: string }>(
      await request(cloud, '/cloud/api/sessions', { ...login, body: {} }))).sessionId
    const path = '/cloud/api/sessions/' + await create(alice)
    const other = '/cloud/api/sessions/' + await create(bob)
    const upload = (url: string, headers: Record<string, string>) => fetch(cloud + url + '/files', {
      method: 'POST', headers: { ...headers, origin: cloud, 'content-type': 'application/octet-stream',
        'x-dsh-upload-id': 'same-upload', 'x-dsh-filename': encodeURIComponent('杭州差旅.txt') }, body: '员工手册流水',
    })
    const aliceHeaders = { cookie: alice.cookie, 'x-dsh-csrf': alice.csrf }
    const file = await result<{ fileId: string; bytes: number; name: string }>(await upload(path, aliceHeaders))
    expect(file.name).toBe('杭州差旅.txt')
    expect(await result(await upload(path, aliceHeaders))).toEqual(file)
    expect(await result(await request(cloud, path + '/files', alice))).toEqual({ items: [file] })
    expect(await (await request(cloud, path + '/files/' + file.fileId + '/preview', alice)).text()).toBe('员工手册流水')
    expect((await request(cloud, other + '/files/' + file.fileId + '/download', bob)).status).toBe(404)
    expect((await request(cloud, other + '/prompt', { ...bob, body: { text: 'Read', fileIds: [file.fileId], requestId: 'foreign' } })).status).toBe(404)
    if (process.env.DSH_CLOUD_WORKER_IMAGE) {
      await result(await request(cloud, path + '/prompt', { ...alice, body: { text: 'Read the attached travel file', fileIds: [file.fileId], requestId: 'read-file' } }))
      await expect.poll(() => cp.calls.some(call => call.text.includes('员工手册流水')), { timeout: 20000 }).toBe(true)
      expect(cp.calls.filter(call => call.text.includes('Read the attached travel file')).every(call => !call.text.includes('/attachments/v1/'))).toBe(true)
    }
    const admin = await signIn(cp.origin, 'admin', true)
    const draft = { title: 'File reader', modelRef: 'company-v4', instructions: 'Read visitor files.', tools: ['read_session_file'], skills: [], knowledgeRefs: [] }
    const app = await result<AgentApplication>(await request(cp.origin, '/team/api/agent-apps', { ...admin, body: { roleId: cp.staff, draft } }))
    await result(await request(cp.origin, '/team/api/agent-apps/' + app.appId + '/publish', { ...admin, body: { generation: app.generation } }))
    const visitPath = '/chatbox/api/' + app.appId
    const open = async () => result<{ bearer: string; files: { upload: boolean } }>(await request(cloud, visitPath + '/start', { body: {} }), 201)
    const [one, two] = await Promise.all([open(), open()])
    expect(one.files.upload).toBe(true)
    const visitorFile = await result<{ fileId: string }>(await upload(visitPath, { authorization: 'Bearer ' + one.bearer }))
    expect((await request(cloud, visitPath + '/files/' + visitorFile.fileId + '/download', two)).status).toBe(404)
    expect((await request(cloud, visitPath + '/files/' + file.fileId + '/download', one)).status).toBe(404)
    await cp.ctx.accessControl.revokeGrant(grant)
    expect((await request(cloud, visitPath + '/files/' + visitorFile.fileId + '/download', one)).status).toBe(403)
    expect((await request(cloud, path + '/files/' + file.fileId + '/preview', alice)).status).toBe(403)
  } finally { await cp.ctx.accessControl.revokeGrant(grant) }
}, 40000)

it.skipIf(!process.env.DSH_CLOUD_WORKER_IMAGE)('creates an owned workbook and PDF preview from an attached employee record', async () => {
  const grants = await Promise.all(['cloud.files.read', 'cloud.files.create'].map(action => cp.ctx.accessControl.grantType(cp.staff, 'cloud_tool', action)))
  try {
    const alice = await signIn(cloud, 'alice')
    const s = await result<{ sessionId: string }>(await request(cloud, '/cloud/api/sessions', { ...alice, body: {} }))
    const path = '/cloud/api/sessions/' + s.sessionId
    const marker = 'EXPENSE-' + randomUUID()
    const input = await result<{ fileId: string }>(await fetch(cloud + path + '/files', { method: 'POST', headers: { origin: cloud,
      cookie: alice.cookie, 'x-dsh-csrf': alice.csrf, 'content-type': 'application/octet-stream', 'x-dsh-upload-id': 'employee-record',
      'x-dsh-filename': 'travel.txt' }, body: marker + ',436' }))
    await result(await request(cloud, path + '/prompt', { ...alice, body: { text: 'Create a workbook from the attached travel file',
      fileIds: [input.fileId], requestId: 'generate-workbook' } }))
    const list = async () => (await result<{ items: { fileId: string; name: string; origin: string }[] }>(await request(cloud, path + '/files', alice))).items
    const records = async () => (await result<{ records: { event: { type: string; data?: object } }[] }>(await request(cloud, path + '/history', alice))).records
    await expect.poll(async () => (await records()).some(r => r.event.type === 'turn/end'), { timeout: 45000 }).toBe(true)
    const trace = (await records()).filter(r => ['tool/result', 'turn/end'].includes(r.event.type))
    expect((await list()).map(row => row.name), JSON.stringify({ trace, tools: cp.calls.at(-1)?.tools })).toContain('expenses.xlsx')
    const file = (await list()).find(row => row.name === 'expenses.xlsx' && row.origin === 'generated')
    if (!file) throw new Error('The workbook was not delivered.')
    const recovered = await signIn(cloud, 'alice')
    const download = await request(cloud, path + '/files/' + file.fileId + '/download', recovered)
    expect(download.status).toBe(200)
    const sheets = unzipSync(new Uint8Array(await download.arrayBuffer()))
    const cells = Object.entries(sheets).filter(([name]) => name === 'xl/sharedStrings.xml' || name.startsWith('xl/worksheets/'))
      .map(([, xml]) => strFromU8(xml)).join('\n')
    expect(cells).toContain(marker)
    expect(cells).toContain('436')
    const preview = await request(cloud, path + '/files/' + file.fileId + '/preview', recovered)
    expect(preview.status).toBe(200)
    expect(Buffer.from(await preview.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
    expect((await request(cloud, path + '/files/' + file.fileId + '/download', await signIn(cloud, 'bob'))).status).toBe(404)
  } finally { await Promise.all(grants.map(grant => cp.ctx.accessControl.revokeGrant(grant))) }
}, 90000)
