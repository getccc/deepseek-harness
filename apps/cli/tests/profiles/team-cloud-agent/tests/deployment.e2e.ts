/** Exercise the packaged employee and published application surfaces of two independently launched profiles. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import type { AgentApplication } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { followSnapshot, request, result, signIn } from './browser-client.ts'
import { cloudSecret, handbookRef, startControlPlane } from './control-plane.ts'
import { startCloudHost, startProfile } from './profile-host.ts'

async function launchControl(
  root: string, seed: Awaited<ReturnType<typeof startControlPlane>>, knowledge?: { origin: string; key: string },
) {
  await seed.releaseStores()
  const listener = join(root, 'listener.mjs')
  await writeFile(listener, [
    "export const name = 'company-listener-fixture'",
    "export const inject = ['webServer', 'cloudAuthorization']",
    "export function apply(ctx) { console.log('company profile: ' + ctx.webServer.getOrigin()) }",
  ].join('\n'))
  const sources = ['knowledge-source', 'bi-source', 'gmo-source'].map(id => ({ id, config: {
    sourceCode: 'company', baseUrl: id === 'knowledge-source' && knowledge ? knowledge.origin : seed.upstreamOrigin,
    credentialRef: id === 'knowledge-source' ? 'FIXTURE_KNOWLEDGE' : 'FIXTURE_SOURCE',
  } }))
  const patch = join(root, 'company.patch.yml')
  await writeFile(patch, JSON.stringify([{ id: 'webserver', config: { host: '127.0.0.1', port: 0 } }, ...sources,
    { insert: [{ name: pathToFileURL(listener).href }] }]))
  const overlay = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-team-control-plane/cloud-members.patch.yml')
  return startProfile('team-control-plane', join(root, 'company'), { DSH_TEAM_ORGANIZATION_ID: seed.org,
    DSH_CLOUD_PUBLIC_ORIGIN: 'https://chat.example.test', DSH_CLOUD_SERVICE_SECRET: cloudSecret,
    FIXTURE_MODEL: 'synthetic-model-secret', FIXTURE_SOURCE: 'synthetic-space-key', FIXTURE_KNOWLEDGE: knowledge?.key ?? 'synthetic-space-key' },
  [patch, overlay], /^company profile: (http:\/\/127\.0\.0\.1:\d+)$/u)
}

it('recovers an interrupted employee turn and the pinned visitor release through the two deployment profiles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-company-deployment-'))
  const company = join(root, 'company')
  const workspace = join(root, 'cloud')
  let seed: Awaited<ReturnType<typeof startControlPlane>> | undefined
  let control: Awaited<ReturnType<typeof startProfile>> | undefined
  let host: Awaited<ReturnType<typeof startCloudHost>> | undefined
  try {
    seed = await startControlPlane(root, { controlHome: company })
    control = await launchControl(root, seed)
    const companyOrigin = control.origin
    const admin = await signIn(companyOrigin, 'admin', true)
    expect((await request(companyOrigin, '/team/admin/')).status).toBe(200)
    await result(await request(companyOrigin, '/team/api/knowledge-bases/sync', { ...admin, body: {} }))
    await result(await request(companyOrigin, '/team/api/knowledge-bases/' + encodeURIComponent(handbookRef),
      { ...admin, method: 'PATCH', body: { enabled: true } }))
    const draft = await result<AgentApplication>(await request(companyOrigin, '/team/api/agent-apps', { ...admin, body: {
      roleId: seed.staff, draft: { title: 'Travel desk', instructions: 'Answer questions about employee travel.',
        modelRef: 'company-v4', tools: [], skills: [], knowledgeRefs: [] },
    } }))
    const manage = '/team/api/agent-apps/' + draft.appId
    const firstRelease = await result<AgentApplication>(await request(companyOrigin, manage + '/publish',
      { ...admin, body: { generation: draft.generation } }))
    host = await startCloudHost(workspace, companyOrigin)
    const cloud = host.origin
    const employee = await signIn(cloud, 'alice')
    const { sessionId } = await result<{ sessionId: string }>(await request(cloud, '/cloud/api/sessions', { ...employee, body: {} }))
    const path = '/cloud/api/sessions/' + sessionId
    await result(await request(cloud, path + '/knowledge', { ...employee, body: { mode: 'selected', refs: [handbookRef] } }))
    await result(await request(cloud, path + '/prompt', { ...employee, body: { requestId: 'employee-trip', text: 'Search for travel guidance' } }))
    const history = async (origin: string, login: typeof employee) => JSON.stringify(await result(await request(origin, path + '/history', login)))
    await expect.poll(() => history(cloud, employee), { timeout: 15000 }).toContain('with published travel guidance.')
    expect(seed.knowledgeSearches).toBe(1)
    const chat = '/chatbox/api/' + draft.appId
    const visitor = await result<{ bearer: string; version: number }>(await request(cloud, chat + '/start', { body: {} }), 201)
    expect(visitor.version).toBe(1)
    await result(await request(cloud, chat + '/prompt', { bearer: visitor.bearer, body: { text: 'Hello', requestId: 'visitor-hello' } }))
    await expect.poll(async () => JSON.stringify(await result(await request(cloud, chat + '/history', { bearer: visitor.bearer }))),
      { timeout: 15000 }).toContain('from the governed model.')
    expect(seed.calls.map(call => call.model)).toEqual(['staff-model', 'staff-model', 'company-v4'])
    const revised = await result<AgentApplication>(await request(companyOrigin, manage, { ...admin, method: 'PATCH',
      body: { generation: firstRelease.generation, draft: { ...draft.draft, modelRef: 'staff-model', instructions: 'Use the new visitor instructions.' } } }))
    await result(await request(companyOrigin, manage + '/publish', { ...admin, body: { generation: revised.generation } }))
    const interrupted = 'Wait for the cloud process restart'
    const inFlight = { requestId: 'in-flight-trip', text: interrupted }
    await result(await request(cloud, path + '/prompt', { ...employee, body: inFlight }))
    const follow = (origin: string, cookie: string) => followSnapshot(origin, sessionId, cookie)
    await expect.poll(async () => JSON.stringify((await follow(cloud, employee.cookie)).assistantStream?.activeAttempt?.stream),
      { timeout: 10000 }).toContain('Uncommitted reply')
    await host.close('SIGKILL')
    host = await startCloudHost(workspace, companyOrigin)
    const restarted = host.origin
    const restored = await signIn(restarted, 'alice')
    expect(await history(restarted, restored)).toContain('with published travel guidance.')
    expect((await request(restarted, path + '/history', await signIn(restarted, 'bob'))).status).toBe(404)
    const view = await follow(restarted, restored.cookie)
    const submissions = (snapshot: typeof view) => snapshot.records.filter(({ event }) =>
      event.type === 'user/message' && JSON.stringify(event.data).includes(interrupted))
    expect(submissions(view)).toHaveLength(1)
    expect(view.records.findLast(({ event }) => event.type === 'turn/end')?.event.data).toMatchObject({ reason: { kind: 'interrupted' } })
    expect(view.assistantStream?.activeAttempt).toBeUndefined()
    await result(await request(restarted, path + '/prompt', { ...restored, body: inFlight }))

    const visitInfo = await result<{ version: number }>(await request(restarted, chat + '/me', { bearer: visitor.bearer }))
    const nextVisit = await result<{ version: number; bearer: string }>(await request(restarted, chat + '/start', { body: {} }), 201)
    expect([visitInfo.version, nextVisit.version]).toEqual([1, 2])
    const visitHistory = async (bearer: string) => JSON.stringify(await result(await request(restarted, chat + '/history', { bearer })))
    expect(await visitHistory(visitor.bearer)).toContain('Hello')
    expect(await visitHistory(nextVisit.bearer)).not.toContain('Hello')
    for (const [bearer, question, model] of [[visitor.bearer, 'First visitor after restart', 'company-v4'],
      [nextVisit.bearer, 'Second visitor after restart', 'staff-model']] as const) {
      await result(await request(restarted, chat + '/prompt', { bearer, body: { text: question, requestId: 'after-restart' } }))
      await expect.poll(() => seed?.calls.find(call => call.text.includes(question))?.model, { timeout: 10000 }).toBe(model)
    }
    expect(await visitHistory(nextVisit.bearer)).not.toContain('First visitor')

    await result(await request(companyOrigin, '/team/api/roles/' + seed.staff + '/knowledge-bases', { ...admin, body: { mode: 'none' } }))
    await result(await request(restarted, path + '/prompt', { ...restored, body: { text: 'Search for travel guidance again', requestId: 'withdrawn-knowledge' } }))
    type ResultEvent = { type: string; seq: number; data: { isError?: boolean; message?: { isError?: boolean } } }
    const laterEvents = async () => {
      const page = await result<{ records: { event: ResultEvent }[] }>(await request(restarted, path + '/history', restored))
      return page.records.map(row => row.event).filter(event => event.seq > view.cursor)
    }
    await expect.poll(async () => (await laterEvents()).some(row => row.type === 'tool/result' && (row.data.isError || row.data.message?.isError)),
      { timeout: 15000 }).toBe(true)
    expect(seed.knowledgeSearches).toBe(1)
    const afterRetry = await follow(restarted, restored.cookie)
    expect(submissions(afterRetry)).toHaveLength(1)
  } finally {
    try { await host?.close() } finally {
      try { await control?.close() } finally {
        try { await seed?.close() } finally { await rm(root, { recursive: true, force: true }) }
      }
    }
  }
}, 90000)

const liveWeKnora = process.env.DSH_CLOUD_E2E_WEKNORA_CONFIG

it.skipIf(!liveWeKnora)('reads the employee handbook and an isolated published FAQ from a live WeKnora space', async () => {
  const config = JSON.parse(await readFile(liveWeKnora!, 'utf8')) as Record<string, string>
  for (const key of ['origin', 'key', 'handbook', 'faq', 'query', 'employeeMarker', 'publicMarker']) {
    if (typeof config[key] !== 'string' || !config[key]?.trim()) throw new Error('WeKnora verification config requires ' + key)
  }
  const { origin, key, handbook, faq, query, employeeMarker, publicMarker } = config as {
    origin: string
    key: string
    handbook: string
    faq: string
    query: string
    employeeMarker: string
    publicMarker: string
  }
  expect(handbook).not.toBe(faq)
  expect(employeeMarker).not.toBe(publicMarker)
  const root = await mkdtemp(join(tmpdir(), 'dsh-company-live-knowledge-'))
  let seed: Awaited<ReturnType<typeof startControlPlane>> | undefined
  let control: Awaited<ReturnType<typeof startProfile>> | undefined
  let host: Awaited<ReturnType<typeof startCloudHost>> | undefined
  try {
    seed = await startControlPlane(root, { controlHome: join(root, 'company'), knowledgeProbe: { query, markers: [employeeMarker, publicMarker] } })
    control = await launchControl(root, seed, { origin, key })
    const company = control.origin
    const admin = await signIn(company, 'admin', true)
    await result(await request(company, '/team/api/knowledge-bases/sync', { ...admin, body: {} }))
    const [handbookRef, faqRef] = ['weknora:company:' + handbook, 'weknora:company:' + faq] as const
    for (const ref of [handbookRef, faqRef]) await result(await request(company, '/team/api/knowledge-bases/' + encodeURIComponent(ref),
      { ...admin, method: 'PATCH', body: { enabled: true } }))
    const app = await result<AgentApplication>(await request(company, '/team/api/agent-apps', { ...admin, body: { roleId: seed.staff,
      draft: { title: 'Public FAQ', instructions: 'Answer from the published product FAQ.', modelRef: 'company-v4',
        tools: ['knowledge_search'], skills: [], knowledgeRefs: [faqRef] } } }))
    await result(await request(company, '/team/api/agent-apps/' + app.appId + '/publish', { ...admin, body: { generation: app.generation } }))
    host = await startCloudHost(join(root, 'cloud'), company)
    const cloud = host.origin
    const employee = await signIn(cloud, 'alice')
    const { sessionId } = await result<{ sessionId: string }>(await request(cloud, '/cloud/api/sessions', { ...employee, body: {} }))
    const path = '/cloud/api/sessions/' + sessionId
    await result(await request(cloud, path + '/knowledge', { ...employee, body: { mode: 'selected', refs: [handbookRef] } }))
    const body = { text: 'Search for travel guidance', requestId: 'knowledge-proof' }
    await result(await request(cloud, path + '/prompt', { ...employee, body }))
    await expect.poll(async () => {
      const view = await followSnapshot(cloud, sessionId, employee.cookie)
      return view.records.some(({ event }) => event.type === 'assistant/message' && JSON.stringify(event.data).includes('Cloud reply ' + employeeMarker))
    }, { timeout: 20000 }).toBe(true)
    const chat = '/chatbox/api/' + app.appId
    const { bearer } = await result<{ bearer: string }>(await request(cloud, chat + '/start', { body: {} }), 201)
    await result(await request(cloud, chat + '/prompt', { bearer, body }))
    await expect.poll(async () => {
      const page = await result<{ events: { role?: string; text?: string }[] }>(await request(cloud, chat + '/history', { bearer }))
      return page.events.some(event => event.role === 'assistant' && event.text === 'Cloud reply ' + publicMarker)
    }, { timeout: 20000 }).toBe(true)
    expect(seed.calls.filter(call => call.model === 'company-v4').some(call => call.text.includes(employeeMarker))).toBe(false)
  } finally {
    try { await host?.close() } finally {
      try { await control?.close() } finally {
        try { await seed?.close() } finally { await rm(root, { recursive: true, force: true }) }
      }
    }
  }
}, 90000)
