import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry, { isModelInvocable, isUserInvocable } from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, expect, it, vi } from 'vitest'
import { decodeCatalog } from '../src/catalog.ts'
import * as WeOntology from '../src/index.ts'
import { queryCatalog, type Query } from '../src/query.ts'

const fixturePath = fileURLToPath(new URL('../../../../snapshots/session/weontology-catalog/workspace/ontology.json', import.meta.url))
const contexts: Context[] = []
const directories: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function runtime() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(ToolRuntime)
  ctx.tools.setRoot(new NativeToolRegistry())
  return ctx
}

async function mount(config: Partial<WeOntology.Config> = { snapshotPath: fixturePath }) {
  const ctx = await runtime()
  const fiber = await ctx.plugin(WeOntology, Object.assign(WeOntology.Config(), config))
  let callNumber = 0
  const call = (args: unknown, signal = new AbortController().signal) => executeToolFixture(ctx, {
    name: 'weontology', arguments: args, callId: ToolCallId(`weontology-${++callNumber}`), signal,
  })
  return { ctx, fiber, call }
}

async function data(call: Awaited<ReturnType<typeof mount>>['call'], args: unknown) {
  const result = await call(args)
  if (result.isError) throw new Error(result.error.message)
  return result.value
}

function failure(code: string, name = 'WeOntologyError') {
  return { isError: true, error: { info: { code, name } } }
}

it('lists models, asset card names, catalog counts, and paged object summaries', async () => {
  const { call } = await mount()
  expect(await data(call, { operation: 'designs', design: 'Customer returns' })).toMatchObject({
    total: 1, items: [{ id: 'returns', name: 'Returns', library: { kind: 'asset' } }],
  })
  expect(await data(call, { operation: 'designs', design: 'missing' })).toMatchObject({
    status: 'design_not_found', total: 0,
  })
  expect(await data(call, { operation: 'stats' })).toMatchObject({
    source: 'snapshot', generatedAt: '2026-01-30T12:00:00.000Z',
    items: [{ counts: { designs: 2, models: 1, assets: 1, objects: 2, relations: 1, attributes: 2 } }],
  })
  expect(await data(call, { operation: 'list', limit: 1 })).toMatchObject({
    total: 2, nextOffset: 1, items: [{ id: 'dispatch-parcel', attributeCount: 2 }],
  })
  expect(await data(call, { operation: 'list', limit: 1, offset: 1 })).toMatchObject({
    nextOffset: null, items: [{ id: 'return-parcel', description: '' }],
  })
  expect(await data(call, { operation: 'list', offset: 2 })).toMatchObject({ total: 2, nextOffset: null, items: [] })
})

it('returns ambiguous candidates and resolves design-scoped object details', async () => {
  const { call } = await mount()
  expect(await data(call, { operation: 'get', query: '包裹' })).toMatchObject({
    status: 'ambiguous_object', items: [{ design: { id: 'dispatch' } }, { design: { id: 'returns' } }],
  })
  expect(await data(call, { operation: 'get', query: ' PARCEL ', design: 'disp' })).toMatchObject({
    items: [{ id: 'dispatch-parcel', identityKey: ['trackingNumber'], actionCount: 1 }],
  })
  expect(await data(call, { operation: 'get', query: '包', design: 'returns' })).toMatchObject({
    items: [{ id: 'return-parcel', description: '' }],
  })
  expect(await data(call, { operation: 'get', query: ' 快件 ' })).toMatchObject({
    items: [{ id: 'dispatch-parcel' }],
  })
  expect(await data(call, { operation: 'get', query: 'dispatch-parcel', section: 'attributes' })).toMatchObject({
    items: [{ name: 'trackingNumber', type: 'string', required: true }, { name: 'weight', type: 'decimal' }],
  })
  expect(await data(call, { operation: 'get', query: 'dispatch-parcel', section: 'relations' })).toMatchObject({
    items: [{ source: '包裹', target: 'Route', cardinality: 'n:1' }, { source: 'Pickup', target: '包裹', cardinality: null }],
  })
  expect(await data(call, { operation: 'get', query: 'dispatch-parcel', section: 'actions' })).toMatchObject({
    items: [{ name: 'Schedule pickup', description: null }],
  })
  expect(await data(call, { operation: 'relations', design: 'dispatch' })).toMatchObject({
    items: [{ source: '包裹', target: 'Route', cardinality: 'n:1' }],
  })
  expect(await data(call, { operation: 'get', query: 'missing' })).toMatchObject({
    status: 'object_not_found', items: [],
  })
  for (const query of ['快件', 'Parcel', 'waiting', 'delivery']) {
    expect(await data(call, { operation: 'search', query })).toMatchObject({
      total: 1, items: [{ id: 'dispatch-parcel' }],
    })
  }
})

it('fits the complete UTF-8 result exactly and leaves a usable next page', async () => {
  const catalog = decodeCatalog(await readFile(fixturePath, 'utf8'))
  const input: Query = { operation: 'list', source: 'snapshot', design: '', query: '', section: 'overview', offset: 0, limit: 2 }
  const once = queryCatalog(catalog, { ...input, limit: 1 }, 4096)
  const bytes = Buffer.byteLength(JSON.stringify(once))
  expect(queryCatalog(catalog, input, bytes)).toEqual(once)
  expect(once).toMatchObject({ total: 2, nextOffset: 1 })
  expect(() => queryCatalog(catalog, input, bytes - 1)).toThrow(expect.objectContaining({ code: 'WEONTOLOGY_RESULT_TOO_LARGE' }))
  expect(() => queryCatalog(catalog, input, 1)).toThrow(expect.objectContaining({ code: 'WEONTOLOGY_RESULT_TOO_LARGE' }))
})

it('rejects invalid or unconfigured calls and unregisters on plugin disposal', async () => {
  const { ctx, fiber, call } = await mount()
  for (const args of [
    { operation: 'write' },
    { operation: 'search', query: ' ' },
    { operation: 'designs', section: 'relations' },
    { operation: 'list', offset: -1 },
    { operation: 'list', limit: 101 },
  ]) {
    expect(await call(args)).toMatchObject(failure('INVALID_ARGS', 'ToolArgsError'))
  }
  expect(await call({ operation: 'stats', source: 'live' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNCONFIGURED'))
  const tool = ctx.tools.get('weontology')
  expect(tool?.isConcurrencySafe?.({ operation: 'stats' })).toBe(true)
  expect(tool?.presentCall?.({ operation: 'stats' })).toMatchObject({ card: 'generic', title: 'WeOntology', kind: 'read' })
  await fiber.dispose()
  expect(ctx.tools.get('weontology')).toBeUndefined()
})

it('offers /weontology for explicit user invocation while the plugin is active', async () => {
  const { ctx, fiber } = await mount()
  const [skill] = (await ctx.skills.list()).filter(isUserInvocable)
  expect(skill?.name).toBe('weontology')
  expect((await ctx.skills.list()).filter(isModelInvocable)).toEqual([])
  expect((await ctx.skills.get('weontology'))?.content).toContain('用户未附问题时查目录统计')
  await fiber.dispose()
  expect(await ctx.skills.get('weontology')).toBeUndefined()
})

it('queries Studio 1.1 mappings and sidecars and declines an unrecognized engine', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-weontology-studio-'))
  directories.push(dir)
  const snapshotPath = join(dir, 'ontology.json')
  const original = decodeCatalog(await readFile(fixturePath, 'utf8'))
  const documents = {
    'ontology.json': {
      ...original,
      schemaVersion: '1.1',
      designs: original.designs.map(({ library, ...design }) => ({ ...design, page: library, objects: [], relations: [] })),
      datasources: { items: [{
        id: 'dispatch-db', name: 'Dispatch', type: 'postgres', tableCount: 1, connEnv: 'PRIVATE_VARIABLE',
        tables: [{ name: 'packages', columns: [{ name: 'trackingNumber' }] }],
      }] },
      library: { items: [{ name: 'Logistics', classes: [] }] },
    },
    'library.json': { items: [{ name: 'Logistics', classes: [{ name: 'Parcel' }] }] },
    'semantic.json': { items: [{ ontology: { name: 'Dispatch' }, gaps: [{ message: 'Missing delivery date' }] }] },
    'playbook.json': { items: [{ ontology: { name: 'Dispatch' }, documents: [{ title: 'Dispatch note' }] }] },
    'live.json': { items: [{ ontology: { name: 'Dispatch' }, checks: [{ title: 'Required identifiers' }] }] },
  }
  await Promise.all(Object.entries(documents).map(([file, document]) => writeFile(join(dir, file), JSON.stringify(document))))
  await writeFile(join(dir, 'engine.js'), 'throw new Error("unrecognized answer engine")')
  const { call } = await mount({ snapshotPath })
  expect(await data(call, { operation: 'designs', design: 'Customer returns' })).toMatchObject({
    total: 1, items: [{ id: 'returns', library: { kind: 'asset' } }],
  })
  expect(JSON.stringify(await data(call, { operation: 'inspect', resource: 'data_sources' }))).not.toContain('PRIVATE_VARIABLE')
  expect(await data(call, { operation: 'inspect', resource: 'tables', query: 'trackingNumber' })).toMatchObject({
    total: 1, items: [{ dataSource: 'Dispatch', name: 'packages' }],
  })
  expect(await data(call, { operation: 'inspect', resource: 'classes', design: 'Logistics' })).toMatchObject({
    total: 1, items: [{ ontology: 'Logistics', name: 'Parcel' }],
  })
  for (const [resource, section] of [['semantic', 'gaps'], ['playbook', 'documents'], ['observations', 'checks']]) {
    expect(await data(call, { operation: 'inspect', resource, design: 'Dispatch' })).toMatchObject({
      total: 1, items: [{ design: 'Dispatch', section }],
    })
  }
  expect(await call({ operation: 'ask', query: 'What is a parcel?' })).toMatchObject(failure('WEONTOLOGY_CATALOG_INVALID'))
})

it('rejects invalid configured locations during plugin activation', async () => {
  for (const config of [
    {},
    { snapshotPath: 'relative.json' },
    { snapshotPath: fixturePath, designId: 'dispatch' },
    { endpoint: 'https://studio.example', answerEnginePath: 'relative.js' },
    { endpoint: 'file:///catalog.json' },
    { endpoint: 'http://studio.example/?token=example' },
  ]) {
    const ctx = await runtime()
    await expect(Promise.resolve().then(async () => await ctx.plugin(WeOntology, Object.assign(WeOntology.Config(), config))))
      .rejects.toMatchObject({ code: 'WEONTOLOGY_CONFIG_INVALID' })
  }
})

it('uses a separately installed answer engine in a profile with only a Studio endpoint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-weontology-live-engine-'))
  directories.push(dir)
  const answerEnginePath = join(dir, 'studio-engine.js')
  await writeFile(answerEnginePath, 'throw new Error("unrecognized answer engine")')
  const catalog = {
    kind: 'weontology-ontology-catalog',
    schemaVersion: '1.1',
    generatedAt: '2026-01-30T12:00:00.000Z',
    scope: { type: 'library' },
    designs: [],
  }
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json({ live: { generatedAt: catalog.generatedAt } }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const { call, ctx } = await mount({ endpoint: 'https://studio.example', answerEnginePath })
  expect((await ctx.skills.get('weontology'))?.content).toContain('查询 Studio 实时数据')
  expect(await call({ operation: 'stats', source: 'snapshot' })).toMatchObject(failure('INVALID_ARGS', 'ToolArgsError'))
  expect(fetch).not.toHaveBeenCalled()
  expect(await data(call, { operation: 'stats' })).toMatchObject({ source: 'live', total: 1 })
  expect(await call({ operation: 'ask', query: 'What is a parcel?' })).toMatchObject(failure('WEONTOLOGY_CATALOG_INVALID'))
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
})

it('uses live observations by default and dates the snapshot used during an outage', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-weontology-fallback-'))
  directories.push(dir)
  const snapshotPath = join(dir, 'ontology.json')
  const snapshotTime = '2026-01-30T12:00:00.000Z'
  const liveTime = '2026-01-31T13:00:00.000Z'
  const catalog = {
    kind: 'weontology-ontology-catalog',
    schemaVersion: '1.1',
    generatedAt: snapshotTime,
    scope: { type: 'library' },
    designs: [],
  }
  await writeFile(snapshotPath, JSON.stringify(catalog))
  await writeFile(join(dir, 'live.json'), JSON.stringify({
    generatedAt: snapshotTime,
    items: [{ ontology: { name: 'Dispatch' }, checks: [{ title: 'Stored check' }] }],
  }))
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ ...catalog, generatedAt: liveTime }))
    .mockResolvedValueOnce(Response.json({
      live: {
        generatedAt: liveTime,
        items: [{ ontology: { name: 'Dispatch' }, checks: [{ title: 'Fresh check' }] }],
      },
    }))
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json({ stale: true }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const settings = { endpoint: 'https://studio.example', snapshotPath }
  const { call } = await mount(settings)
  const input = { operation: 'inspect', resource: 'observations' }
  expect(await data(call, { ...input, source: 'snapshot' })).toMatchObject({ source: 'snapshot', dataAsOf: snapshotTime })
  expect(fetch).not.toHaveBeenCalled()
  expect(await data(call, input)).toMatchObject({ source: 'live', dataAsOf: liveTime, total: 1 })
  expect(await data(call, input)).toMatchObject({
    source: 'snapshot', dataAsOf: snapshotTime, fallback: 'studio_unavailable',
    items: [{ record: { title: 'Stored check' } }],
  })
  expect(await call({ ...input, source: 'live' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
  expect(await call(input)).toMatchObject(failure('WEONTOLOGY_SOURCE_REJECTED'))
  const scoped = await mount({ ...settings, designId: 'dispatch' })
  expect(await scoped.call(input)).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
})

it('reports local file failures and rereads a replaced export without writing it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-weontology-'))
  directories.push(dir)
  const path = join(dir, 'ontology.json')
  const { call } = await mount({ snapshotPath: path })
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
  await writeFile(path, '{')
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_CATALOG_INVALID'))
  await writeFile(path, '{}')
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_CATALOG_INVALID'))
  await writeFile(path, 'null')
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_CATALOG_INVALID'))
  const exported = await readFile(fixturePath)
  await writeFile(path, exported)
  expect(await data(call, { operation: 'stats' })).toMatchObject({ source: 'snapshot', total: 1 })
  expect(await readFile(path)).toEqual(exported)
  const invalidPath = await mount({ snapshotPath: dir })
  expect(await invalidPath.call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
  const small = await mount({ snapshotPath: path, maxCatalogBytes: exported.length - 1 })
  expect(await small.call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_CATALOG_TOO_LARGE'))
})

it('returns design details when library metadata is unavailable', async () => {
  const original = decodeCatalog(await readFile(fixturePath, 'utf8'))
  const catalog = {
    ...original,
    designs: original.designs.map(design => ({ ...design, library: null })),
  }
  const page = queryCatalog(catalog, {
    operation: 'designs', source: 'live', design: 'Dispa', query: '', section: 'overview', offset: 0, limit: 1,
  }, 4096)
  expect(page.items).toMatchObject([{ id: 'dispatch', library: null }])
})

it('uses configured live scope and authentication and surfaces server errors without using the snapshot', async () => {
  const exported = await readFile(fixturePath, 'utf8')
  vi.stubEnv('DSH_WEONTOLOGY_TEST_TOKEN', 'fixture-token')
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(exported))
    .mockResolvedValueOnce(new Response('internal server detail', { status: 401 }))
    .mockResolvedValueOnce(new Response('private server detail', { status: 503 }))
  const { call } = await mount({
    snapshotPath: fixturePath,
    endpoint: 'http://studio.example/base/',
    designId: 'dispatch/1',
    tokenEnv: 'DSH_WEONTOLOGY_TEST_TOKEN',
  })
  expect(await data(call, { operation: 'stats' })).toMatchObject({ source: 'snapshot' })
  expect(fetch).not.toHaveBeenCalled()
  expect(await data(call, { operation: 'stats', source: 'live' })).toMatchObject({ source: 'live' })
  expect(fetch).toHaveBeenCalledWith(new URL('http://studio.example/base/api/ontology-skill/summary?design=dispatch%2F1'), expect.objectContaining({
    headers: new Headers({ accept: 'application/json', 'x-auth-token': 'fixture-token' }),
    redirect: 'error',
  }))
  for (const status of [401, 503]) {
    const result = await call({ operation: 'stats', source: 'live' })
    expect(result).toMatchObject(failure(status === 401 ? 'WEONTOLOGY_SOURCE_REJECTED' : 'WEONTOLOGY_SOURCE_UNAVAILABLE'))
    if (!result.isError) throw new Error('Expected a Studio HTTP error')
    expect(result.error.message).toContain(`HTTP ${status}`)
    expect(JSON.stringify(result)).not.toMatch(/server detail|fixture-token/)
  }
})

it('bounds the live body and propagates cancellation and timeout to retrieval', async () => {
  const abort = new AbortController()
  const cancelled = new DOMException('Retrieval aborted', 'AbortError')
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('1234'))
    .mockRejectedValueOnce(new TypeError('network unavailable'))
    .mockImplementationOnce(() => {
      abort.abort(cancelled)
      return Promise.reject(cancelled)
    })
    .mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) throw new Error('No retrieval signal')
      if (signal.aborted) {
        reject(cancelled)
        return
      }
      signal.addEventListener('abort', () => { reject(cancelled) }, { once: true })
    }))
  const { call } = await mount({ endpoint: 'http://studio.example', maxCatalogBytes: 3, timeoutMs: 20 })
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_CATALOG_TOO_LARGE'))
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_SOURCE_UNAVAILABLE'))
  expect(await call({ operation: 'stats' }, abort.signal)).toMatchObject(failure('ABORTED', 'AbortError'))
  expect(await call({ operation: 'stats' })).toMatchObject(failure('WEONTOLOGY_SOURCE_TIMEOUT'))
  expect(await call({ operation: 'stats' }, abort.signal)).toMatchObject(failure('ABORTED_BEFORE_DISPATCH', 'AbortError'))
})
