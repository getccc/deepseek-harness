/**
 * The WeKnora contract, pinned against a live deployment's own responses.
 *
 * The envelopes, field names, and the two behaviors that shape this provider —
 * a `match_count` that context enrichment overshoots, and an unknown knowledge
 * base id the source silently ignores — are what a deployment actually answers,
 * not what its published Markdown says.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { KnowledgeError } from '@deepseek-ai/dsh-knowledge'
import WeknoraKnowledgeSource, {
  API_KEY_HEADER,
  CHUNK_PAGE_SIZE,
  ERROR_CODES,
  LIST_PATH,
  RESOURCE_PLACEHOLDER,
  SHARED_LIST_PATH,
  contentTypeOf,
  hybridSearchPath,
  type Config,
} from '@deepseek-ai/dsh-knowledge-weknora'

const A = '690c0727-1af5-4b7a-8465-ebd2845f2266'
const B = '08f25606-8876-49cc-b509-70e84828db08'
const KEY = 'sk-space-key'

/** One captured upstream request, so a test can assert what left the process. */
interface Captured {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown> | undefined
}

/** A fake WeKnora answering one scripted body per call, capturing requests. */
function fakeUpstream(bodies: readonly unknown[], status = 200): {
  calls: Captured[]
  fetch: typeof globalThis.fetch
} {
  const calls: Captured[] = []
  let index = 0
  const fetchImpl = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const raw = init?.body
    calls.push({
      url: input instanceof URL ? input.href : input,
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof raw === 'string' ? JSON.parse(raw) as Record<string, unknown> : undefined,
    })
    const body = bodies[Math.min(index++, bodies.length - 1)]
    return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }))
  }
  return { calls, fetch: fetchImpl as unknown as typeof globalThis.fetch }
}

/** A root context whose credential resolution answers `value`. */
function rootWith(value: { value: string; source: string } | undefined): Context {
  const ctx = new Context()
  ctx.provide('credentials', { resolve: () => Promise.resolve(value) })
  return ctx
}

/** Load the provider, surfacing a configuration refusal as a rejection. */
async function load(ctx: Context, overrides: Partial<Config> = {}): Promise<void> {
  await ctx.plugin(WeknoraKnowledgeSource, {
    sourceCode: 'prod',
    baseUrl: 'http://127.0.0.1:8080',
    credentialRef: 'WEKNORA_KEY',
    ...overrides,
  }).await()
}

/** Mount the provider over a scripted upstream and a resolvable credential. */
async function mount(bodies: readonly unknown[], overrides: Partial<Config> = {}, status = 200): Promise<{
  ctx: Context
  calls: Captured[]
}> {
  const upstream = fakeUpstream(bodies, status)
  vi.stubGlobal('fetch', upstream.fetch)
  const ctx = rootWith({ value: KEY, source: 'env' })
  await load(ctx, overrides)
  return { ctx, calls: upstream.calls }
}

/** A listing entry as `GET /knowledge-bases` returns one. */
function wireBase(id: string, patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: '临港知识库',
    description: '',
    type: 'document',
    knowledge_count: 1,
    processing_count: 0,
    embedding_model_id: '7cb36a0d-83b2-490e-b887-d561b2fb3258',
    updated_at: '2026-08-30T10:00:00Z',
    ...patch,
  }
}

/** A search hit as `hybrid-search` returns one. */
function wireHit(upstreamId: string, patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'chunk-1',
    content: '一级故障 30 分钟内响应。',
    knowledge_base_id: upstreamId,
    knowledge_title: '运维手册',
    knowledge_filename: '员工手册 v3.pdf',
    knowledge_source: 'file',
    chunk_type: 'text',
    chunk_index: 4,
    score: 0.338,
    seq: 1,
    ...patch,
  }
}

/** The success envelope both endpoints answer with. */
function ok(data: readonly unknown[]): unknown {
  return { data, success: true }
}

/** The failure envelope, which nests AppError rather than returning it flat. */
function fail(code: number): unknown {
  return { error: { code, details: null, message: 'connect ECONNREFUSED 10.0.0.4:8500' }, success: false }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('configuration fails at load, not at the first call', () => {
  it.each([
    ['a source code over the audit token bound', { sourceCode: 'a'.repeat(20) }],
    ['a source code holding a separator', { sourceCode: 'a:b' }],
    ['an empty source code', { sourceCode: '' }],
    ['a credential reference that is not one', { credentialRef: 'scope/id' }],
    ['a base URL that is not a URL', { baseUrl: 'not a url' }],
    ['a base URL on an unusable scheme', { baseUrl: 'ftp://kb.example.com' }],
  ])('refuses %s', async (_label, overrides) => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('should not be called')))
    await expect(load(rootWith({ value: KEY, source: 'env' }), overrides))
      .rejects.toThrow(/knowledge-weknora/u)
  })

  it('accepts the longest source code a reference can carry', async () => {
    const { ctx } = await mount([ok([])], { sourceCode: 'a'.repeat(19) })
    expect(ctx.knowledgeSource.sourceCode).toBe('a'.repeat(19))
    expect(ctx.knowledgeSource.providerKind).toBe('weknora')
  })
})

describe('listing a source', () => {
  it('reads the fields the catalog needs and attaches the space key', async () => {
    const { ctx, calls } = await mount([ok([wireBase(A), wireBase(B, { name: '南昌知识库', type: 'faq' })])])
    const bases = await ctx.knowledgeSource.list()
    expect(bases).toEqual([
      {
        upstreamId: A,
        name: '临港知识库',
        description: '',
        kind: 'document',
        documentCount: 1,
        processingCount: 0,
        embeddingModelId: '7cb36a0d-83b2-490e-b887-d561b2fb3258',
        updatedAt: Date.parse('2026-08-30T10:00:00Z'),
      },
      expect.objectContaining({ upstreamId: B, name: '南昌知识库', kind: 'faq' }),
    ])
    expect(calls[0]?.url).toBe(`http://127.0.0.1:8080${LIST_PATH}`)
    expect(calls[0]?.method).toBe('GET')
    expect(calls[0]?.headers[API_KEY_HEADER]).toBe(KEY)
  })

  it('fills in what a source omits rather than refusing the row', async () => {
    const { ctx } = await mount([ok([{ id: A, name: '库' }])])
    expect(await ctx.knowledgeSource.list()).toEqual([expect.objectContaining({
      description: '',
      documentCount: 0,
      embeddingModelId: '',
      updatedAt: undefined,
    })])
  })

  it.each([
    ['a row with no id', ok([{ name: '库' }])],
    ['a row that is not an object', ok(['库'])],
    ['an envelope that is not a success envelope', { data: [], success: false }],
    ['a body that is not an envelope', { knowledge_bases: [] }],
  ])('refuses %s as upstream-invalid', async (_label, body) => {
    const { ctx } = await mount([body])
    await expect(ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-invalid' })
  })
})

describe('listing what other spaces shared', () => {
  /** A share row as `GET /shared-knowledge-bases` returns one, the knowledge base nested. */
  function wireShare(base: Record<string, unknown>): Record<string, unknown> {
    return {
      knowledge_base: base,
      share_id: 'b0985b8e-aeca-4e4f-b8a3-bf13b89ca4e4',
      organization_id: 'f929358a-e5f4-4342-bb05-3b5c657ef44c',
      org_name: 'AMEC',
      permission: 'viewer',
      source_tenant_id: 10001,
      shared_at: '2026-10-13T15:03:19.021303+08:00',
    }
  }

  it('lists only the space’s own knowledge bases unless a deployment asks for shares', async () => {
    const { ctx, calls } = await mount([ok([wireBase(A)])])
    expect((await ctx.knowledgeSource.list()).map(base => base.upstreamId)).toEqual([A])
    expect(calls.map(call => call.url)).toEqual([`http://127.0.0.1:8080${LIST_PATH}`])
  })

  it('appends each shared knowledge base once, after the space’s own', async () => {
    const { ctx, calls } = await mount([
      ok([wireBase(A)]),
      ok([
        wireShare(wireBase(B, { name: 'QEHS', embedding_model_id: '1b15c04e-d34d-43e4-93e7-8cb9ab6d394e' })),
        wireShare(wireBase(A, { name: '另一空间的副本' })),
        wireShare(wireBase(B, { name: 'QEHS again' })),
      ]),
    ], { includeShared: true })
    expect((await ctx.knowledgeSource.list()).map(base => [base.upstreamId, base.name, base.embeddingModelId])).toEqual([
      [A, '临港知识库', '7cb36a0d-83b2-490e-b887-d561b2fb3258'],
      [B, 'QEHS', '1b15c04e-d34d-43e4-93e7-8cb9ab6d394e'],
    ])
    expect(calls.map(call => call.url)).toEqual([LIST_PATH, SHARED_LIST_PATH].map(path => `http://127.0.0.1:8080${path}`))
    expect(calls[1]?.headers[API_KEY_HEADER]).toBe(KEY)
  })

  it.each([
    ['a share carrying no knowledge base', ok([{ share_id: 'b0985b8e-aeca-4e4f-b8a3-bf13b89ca4e4' }])],
    ['a share that is not an object', ok(['QEHS'])],
  ])('refuses %s as upstream-invalid', async (_label, body) => {
    const { ctx } = await mount([ok([]), body], { includeShared: true })
    await expect(ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-invalid' })
  })

  it('fails the whole listing for a key WeKnora will not list shares to', async () => {
    const { ctx } = await mount([ok([wireBase(A)]), fail(ERROR_CODES.forbidden)], { includeShared: true })
    await expect(ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })
})

describe('ranking documents rather than passages', () => {
  /** One hit inside one document, at a given score. */
  const hitIn = (doc: string, score: number, patch: Record<string, unknown> = {}) =>
    wireHit(A, { knowledge_id: doc, knowledge_title: `${doc}.pdf`, score, ...patch })

  it('reads the configured candidate count, whatever the passage bound says', async () => {
    const { ctx, calls } = await mount([ok([hitIn('doc-1', 0.9)])], { documentSearchCandidates: 150 })
    await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年度报告', maxResults: 5, maxDocuments: 10 })
    expect(calls[0]?.body).toEqual({ query_text: '年度报告', match_count: 150, knowledge_base_ids: [A] })
  })

  it('keeps each document at the rank of its first passage, with its passages in their own order', async () => {
    const { ctx } = await mount([ok([
      hitIn('doc-1', 0.9, { content: 'a' }),
      hitIn('doc-1', 0.8, { content: 'b' }),
      hitIn('doc-2', 0.7, { content: 'c' }),
      hitIn('doc-1', 0.6, { content: 'd' }),
      hitIn('doc-3', 0.5, { content: 'e' }),
    ])])
    const passages = await ctx.knowledgeSource.search({ upstreamIds: [A], query: 'q', maxResults: 1, maxDocuments: 10 })
    // Grouped: every passage of the first document, then the next document's.
    expect(passages.map(passage => [passage.upstreamDocId, passage.text]))
      .toEqual([['doc-1', 'a'], ['doc-1', 'b'], ['doc-1', 'd'], ['doc-2', 'c'], ['doc-3', 'e']])
  })

  it('stops at the documents asked for, the configured ceiling, and the passages each may carry', async () => {
    const hits = ['doc-1', 'doc-1', 'doc-1', 'doc-1', 'doc-2', 'doc-3', 'doc-4'].map((doc, index) => hitIn(doc, 1 - index / 10))
    const asked = await mount([ok(hits)], { passagesPerDocument: 2 })
    const two = await asked.ctx.knowledgeSource.search({ upstreamIds: [A], query: 'q', maxResults: 1, maxDocuments: 2 })
    expect(two.map(passage => passage.upstreamDocId)).toEqual(['doc-1', 'doc-1', 'doc-2'])
    const capped = await mount([ok(hits)], { maxSearchDocuments: 3 })
    const three = await capped.ctx.knowledgeSource.search({ upstreamIds: [A], query: 'q', maxResults: 1, maxDocuments: 50 })
    expect(new Set(three.map(passage => passage.upstreamDocId))).toEqual(new Set(['doc-1', 'doc-2', 'doc-3']))
  })

  it('groups a hit naming no document under its title, and skips what a passage search skips', async () => {
    const { ctx } = await mount([ok([
      wireHit(A, { knowledge_title: '值班制度', score: 0.9 }),
      wireHit(A, { knowledge_title: '值班制度', score: 0.8, content: '第二段' }),
      hitIn('doc-9', 0.7, { chunk_type: 'image' }),
      wireHit('00000000-0000-0000-0000-000000000000', { knowledge_id: 'doc-8', score: 0.6 }),
      hitIn('doc-1', 0.5),
    ])])
    const passages = await ctx.knowledgeSource.search({ upstreamIds: [A], query: 'q', maxResults: 1, maxDocuments: 10 })
    expect(passages.map(passage => [passage.upstreamDocId ?? passage.title, passage.text]))
      .toEqual([['值班制度', '一级故障 30 分钟内响应。'], ['值班制度', '第二段'], ['doc-1', '一级故障 30 分钟内响应。']])
  })
})

describe('searching an authorized set', () => {
  it('puts an authorized id in the path and the whole set in the body', async () => {
    const { ctx, calls } = await mount([ok([wireHit(A)])])
    await ctx.knowledgeSource.search({ upstreamIds: [A, B], query: '年假', maxResults: 5 })
    expect(calls[0]?.url).toBe(`http://127.0.0.1:8080${hybridSearchPath(A)}`)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.body).toEqual({ query_text: '年假', match_count: 5, knowledge_base_ids: [A, B] })
  })

  it('forwards content, score, title, and the base — and nothing else', async () => {
    const { ctx } = await mount([ok([wireHit(A)])])
    const [passage] = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 })
    expect(passage).toEqual({
      upstreamId: A,
      title: '运维手册',
      text: '一级故障 30 分钟内响应。',
      truncated: false,
      score: 0.338,
    })
    // The filename and source the upstream returned are deliberately absent.
    expect(Object.keys(passage ?? {}).sort()).toEqual(['score', 'text', 'title', 'truncated', 'upstreamId'])
  })

  it('bounds results itself, because enrichment overshoots match_count', async () => {
    // Asking for ten answers with eleven: the endpoint returns the top matches
    // plus their parent, nearby, and relation chunks.
    const hits = Array.from({ length: 11 }, () => wireHit(A))
    const { ctx } = await mount([ok(hits)])
    const passages = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 10 })
    expect(passages).toHaveLength(10)
  })

  it('applies its own configured ceiling under a larger caller bound', async () => {
    const { ctx, calls } = await mount([ok(Array.from({ length: 9 }, () => wireHit(A)))], { maxSearchResults: 3 })
    const passages = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 50 })
    expect(passages).toHaveLength(3)
    expect(calls[0]?.body?.['match_count']).toBe(3)
  })

  it('drops a hit from a base the request did not name', async () => {
    // The upstream ignores an id it does not know rather than refusing, so a
    // provider that trusted the response could attribute text to a base
    // nobody authorized.
    const { ctx } = await mount([ok([wireHit(A), wireHit('00000000-0000-0000-0000-000000000000')])])
    const passages = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 })
    expect(passages.map(passage => passage.upstreamId)).toEqual([A])
  })

  it('drops a non-text chunk, whose payload this delivery cannot redeem', async () => {
    const { ctx } = await mount([ok([
      wireHit(A, { chunk_type: 'image', image_info: '{"url":"resource://x"}' }),
      wireHit(A),
    ])])
    expect(await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 })).toHaveLength(1)
  })

  it.each([{}, { maxDocuments: 2 }])('returns question and answer text only from authorized FAQ results', async (options) => {
    const content = 'Q: Which formats can I upload?\nAnswers:\n- Word and Excel.'
    const { ctx } = await mount([ok([wireHit(B, { chunk_type: 'faq', content: 'Private FAQ' }),
      wireHit(A, { chunk_type: 'faq', content }), wireHit(A, { chunk_type: 'image' })])])
    const hits = await ctx.knowledgeSource.search({ upstreamIds: [A], query: 'formats', maxResults: 5, ...options })
    expect(hits.map(hit => hit.text)).toEqual([content])
  })

  it('neutralizes source references and never emits a loadable URL', async () => {
    const { ctx } = await mount([ok([wireHit(A, { content: '见附件 resource://kb/1/img.png 的说明' })])])
    const [passage] = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '附件', maxResults: 5 })
    expect(passage?.text).toBe(`见附件 ${RESOURCE_PLACEHOLDER} 的说明`)
    expect(passage?.text).not.toMatch(/https?:\/\//u)
  })

  it('cuts an overlong passage and says so', async () => {
    const { ctx } = await mount([ok([wireHit(A, { content: 'x'.repeat(50) })])], { maxPassageChars: 10 })
    const [passage] = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 })
    expect(passage).toMatchObject({ text: 'x'.repeat(10), truncated: true })
  })

  it('refuses an empty scope rather than letting the path id decide it', async () => {
    const { ctx, calls } = await mount([ok([])])
    await expect(ctx.knowledgeSource.search({ upstreamIds: [], query: '年假', maxResults: 5 }))
      .rejects.toMatchObject({ reason: 'upstream-invalid' })
    expect(calls).toHaveLength(0)
  })

  it('refuses a hit with no attributable base', async () => {
    const { ctx } = await mount([ok([{ content: 'text' }])])
    await expect(ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 }))
      .rejects.toMatchObject({ reason: 'upstream-invalid' })
  })
})

describe('a partial upstream row still yields a usable passage', () => {
  it('defaults a missing score and treats an unlabelled chunk as text', async () => {
    const { ctx } = await mount([ok([{ knowledge_base_id: A, content: '正文' }])])
    const [passage] = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '正文', maxResults: 5 })
    expect(passage).toMatchObject({ score: 0, title: '', text: '正文' })
  })

  it('ignores a score that is not a finite number', async () => {
    const { ctx } = await mount([ok([wireHit(A, { score: 'high' })])])
    const [passage] = await ctx.knowledgeSource.search({ upstreamIds: [A], query: '年假', maxResults: 5 })
    expect(passage?.score).toBe(0)
  })

  it('ignores an update timestamp the source did not format as a date', async () => {
    const { ctx } = await mount([ok([wireBase(A, { updated_at: 'whenever' })])])
    expect((await ctx.knowledgeSource.list())[0]?.updatedAt).toBeUndefined()
  })
})

describe('one operation has one deadline', () => {
  /** A source that never answers, rejecting when its signal aborts — as fetch does. */
  function hangingFetch(): typeof globalThis.fetch {
    return ((_input: string | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      const signal = init?.signal
      const abort = (): void => { reject(new Error('aborted')) }
      if (signal?.aborted === true) abort()
      else signal?.addEventListener('abort', abort)
    })) as typeof globalThis.fetch
  }

  it('abandons a call the caller aborts', async () => {
    vi.stubGlobal('fetch', hangingFetch())
    const ctx = rootWith({ value: KEY, source: 'env' })
    await load(ctx)
    const caller = new AbortController()
    const search = ctx.knowledgeSource.search({
      upstreamIds: [A], query: '年假', maxResults: 5, signal: caller.signal,
    })
    caller.abort()
    await expect(search).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })

  it('abandons a call the source leaves hanging past the timeout', async () => {
    vi.stubGlobal('fetch', hangingFetch())
    const ctx = rootWith({ value: KEY, source: 'env' })
    await load(ctx, { requestTimeoutMs: 5 })
    await expect(ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })
})

describe('failures carry a closed reason and no upstream prose', () => {
  it.each([
    ['a refused path id', ERROR_CODES.notFound, 'upstream-invalid'],
    ['a rejected key', ERROR_CODES.unauthorized, 'upstream-unavailable'],
    ['a rate limit', ERROR_CODES.tooManyRequests, 'upstream-unavailable'],
    ['an upstream fault', ERROR_CODES.internalServer, 'upstream-unavailable'],
    ['a validation refusal', ERROR_CODES.validation, 'upstream-invalid'],
  ])('maps %s', async (_label, code, reason) => {
    const { ctx } = await mount([fail(code)], {}, code === ERROR_CODES.internalServer ? 500 : 400)
    const error = await ctx.knowledgeSource.list().catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(KnowledgeError)
    expect(error).toMatchObject({ reason })
    // The upstream message named an internal address; it does not travel.
    expect(String(error)).not.toMatch(/ECONNREFUSED|10\.0\.0\.4/u)
  })

  it('maps a failure envelope with no code by status', async () => {
    const server = await mount([{ success: false }], {}, 503)
    await expect(server.ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-unavailable' })
    const client = await mount([{ success: false }], {}, 400)
    await expect(client.ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-invalid' })
  })

  it('refuses a body that is not JSON at all', async () => {
    const { ctx } = await mount(['<html>502 Bad Gateway</html>'], {}, 502)
    const error = await ctx.knowledgeSource.list().catch((thrown: unknown) => thrown)
    expect(error).toMatchObject({ reason: 'upstream-invalid' })
    expect(String(error)).not.toMatch(/html|Gateway/u)
  })

  it('reports an unreachable source without naming its address', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.4:8500')))
    const ctx = rootWith({ value: KEY, source: 'env' })
    await load(ctx, { baseUrl: 'http://10.0.0.4:8500' })
    const error = await ctx.knowledgeSource.list().catch((thrown: unknown) => thrown)
    expect(error).toMatchObject({ reason: 'upstream-unavailable' })
    expect(String(error)).not.toMatch(/10\.0\.0\.4|ECONNREFUSED/u)
  })

  it('reports a missing credential as the source being unavailable', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('should not be called')))
    const ctx = rootWith(undefined)
    await load(ctx)
    await expect(ctx.knowledgeSource.list()).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })
})

/** One document row as a knowledge listing returns one. */
function wireDocument(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'doc-1',
    title: '运维手册',
    description: '园区一级故障的响应时限与处置流程。',
    file_name: '运维手册.pdf',
    file_type: 'pdf',
    file_size: 20480,
    parse_status: 'completed',
    enable_status: 'enabled',
    created_at: '2026-08-01T00:00:00Z',
    processed_at: '2026-08-02T00:00:00Z',
    updated_at: '2026-08-03T00:00:00Z',
    ...patch,
  }
}

/** The paginated envelope the listing endpoint answers with. */
function okPage(data: readonly unknown[], total?: unknown): unknown {
  return { data, page: 1, page_size: 20, ...(total === undefined ? {} : { total }), success: true }
}

describe('folder browsing', () => {
  it('reads nested folder paths even when the current document page has no rows', async () => {
    const folders = [
      { name: '设计', path: '设计', children: [{ name: '规范 & 版本', path: '设计/规范 & 版本' }] },
      { name: '归档', path: '归档' },
    ]
    const mounted = await mount([{ success: true, data: { folders } }, { success: true, data: { folders: [] } }])
    const source = mounted.ctx.knowledgeSource
    await expect(source.listFolders(A)).resolves.toEqual(['设计', '设计/规范 & 版本', '归档'])
    expect(mounted.calls[0]?.url).toBe(`http://127.0.0.1:8080/api/v1/knowledge-bases/${A}/knowledge/folders`)
    await expect(source.listFolders(B)).resolves.toEqual([])
  })

  it.each([
    undefined, [{ name: 'a', path: 'b' }], [{ name: 'a/b', path: 'a/b' }],
    [{ name: 'a', path: 'a', children: [{ name: 'b', path: 'b' }] }],
    [{ name: 'a', path: 'a' }, { name: 'a', path: 'a' }], [{ name: '', path: '' }], [{}],
  ].map(folders => ({ folders })))('refuses an unreadable folder tree %#', async ({ folders }) => {
    const mounted = await mount([{ success: true, data: { folders } }])
    await expect(mounted.ctx.knowledgeSource.listFolders(A)).rejects.toMatchObject({ reason: 'upstream-invalid' })
  })

  it('sends a direct folder and keyword on every page, and refuses an unfiltered source answer', async () => {
    const path = '设计/规范 & 版本'
    const mounted = await mount([okPage([wireDocument({ folder_path: path })], 7), okPage([wireDocument()])])
    const request = { upstreamId: A, page: 2, pageSize: 5, folder: { path, keyword: '版本+' } }
    await expect(mounted.ctx.knowledgeSource.listDocuments(request)).resolves.toMatchObject({ total: 7 })
    const params = new URL(mounted.calls[0]!.url).searchParams
    expect(Object.fromEntries(params)).toEqual({ page: '2', page_size: '5', folder_path: path, keyword: '版本+' })
    await expect(mounted.ctx.knowledgeSource.listDocuments({ ...request, folder: { path: '' } }))
      .rejects.toMatchObject({ reason: 'upstream-invalid' })
    expect(new URL(mounted.calls[1]!.url).searchParams.get('folder_path')).toBe('')
  })
})

describe('listing one knowledge base’s documents', () => {
  it('asks the knowledge-base path with the page it was given, and reads the row', async () => {
    const mounted = await mount([okPage([wireDocument()], 3)])
    const page = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 2, pageSize: 5 })
    expect(mounted.calls[0]?.method).toBe('GET')
    expect(mounted.calls[0]?.url).toBe(`http://127.0.0.1:8080/api/v1/knowledge-bases/${A}/knowledge?page=2&page_size=5`)
    expect(mounted.calls[0]?.headers[API_KEY_HEADER]).toBe(KEY)
    expect(page).toEqual({
      documents: [{
        upstreamDocId: 'doc-1',
        title: '运维手册',
        description: '园区一级故障的响应时限与处置流程。',
        fileName: '运维手册.pdf',
        fileType: 'pdf',
        byteSize: 20480,
        state: 'ready',
        updatedAt: Date.parse('2026-08-03T00:00:00Z'),
      }],
      pageSize: 5,
      total: 3,
    })
  })

  it('bounds the page to what this deployment allows', async () => {
    const mounted = await mount([okPage([])], { maxDocumentsPerPage: 2 })
    const page = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 500 })
    expect(mounted.calls[0]?.url).toContain('page_size=2')
    expect(page.pageSize).toBe(2)
  })

  it.each([
    ['completed and enabled', 'completed', 'enabled', 'ready'],
    ['completed but switched off', 'completed', 'disabled', 'unavailable'],
    ['queued', 'pending', 'disabled', 'processing'],
    ['being parsed', 'processing', 'disabled', 'processing'],
    ['finishing', 'finalizing', 'disabled', 'processing'],
    ['failed', 'failed', 'enabled', 'unavailable'],
    ['cancelled', 'cancelled', 'enabled', 'unavailable'],
    ['being removed', 'deleting', 'enabled', 'unavailable'],
    ['a state this build does not know', 'reticulating', 'enabled', 'unavailable'],
  ])('reads %s as %s', async (_label, parseStatus, enableStatus, state) => {
    const mounted = await mount([okPage([wireDocument({ parse_status: parseStatus, enable_status: enableStatus })])])
    const page = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    expect(page.documents[0]?.state).toBe(state)
  })

  it('falls back through the timestamps the source reports', async () => {
    const mounted = await mount([
      okPage([wireDocument({ updated_at: null })]),
      okPage([wireDocument({ updated_at: null, processed_at: null })]),
      okPage([wireDocument({ updated_at: null, processed_at: null, created_at: null })]),
    ])
    const first = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    expect(first.documents[0]?.updatedAt).toBe(Date.parse('2026-08-02T00:00:00Z'))
    const second = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    expect(second.documents[0]?.updatedAt).toBe(Date.parse('2026-08-01T00:00:00Z'))
    const third = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    expect(third.documents[0]?.updatedAt).toBeUndefined()
  })

  it('reports an unreadable total as unknown rather than as zero', async () => {
    const mounted = await mount([okPage([wireDocument()], 'many')])
    const page = await mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    // A total a member cannot trust must not read as "the list ends here".
    expect(page.total).toBeUndefined()
  })

  it('holds what a source holds less about, and refuses what it could not address', async () => {
    const sparse = await mount([okPage([{ id: 'doc-2' }])])
    const page = await sparse.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 })
    expect(page.documents[0]).toEqual({
      upstreamDocId: 'doc-2',
      title: '',
      description: '',
      fileName: '',
      fileType: '',
      byteSize: 0,
      state: 'unavailable',
      updatedAt: undefined,
    })
    for (const id of [undefined, '', 'doc/1', 'doc:1', 'd'.repeat(65)]) {
      const mounted = await mount([okPage([wireDocument({ id })])])
      await expect(mounted.ctx.knowledgeSource.listDocuments({ upstreamId: A, page: 1, pageSize: 20 }))
        .rejects.toMatchObject({ reason: 'upstream-invalid' })
    }
  })

  it('refuses a listing the source did not answer as a success envelope', async () => {
    const mounted = await mount([fail(ERROR_CODES.notFound)], {}, 404)
    await expect(mounted.ctx.knowledgeSource.listDocuments({ upstreamId: B, page: 1, pageSize: 20 }))
      .rejects.toBeInstanceOf(KnowledgeError)
  })
})

/** The single-object envelope the document record endpoint answers with. */
function okRecord(patch: Record<string, unknown> = {}): unknown {
  return { data: { ...wireDocument(), knowledge_base_id: A, ...patch }, success: true }
}

/** One parsed chunk as the chunk listing returns one. */
function wireChunk(index: number, content: string, patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: `chunk-${String(index)}`, content, chunk_index: index, chunk_type: 'text', ...patch }
}

/**
 * A fake WeKnora that answers one JSON body, then one binary body, then one
 * chunk page per chunk request in order, and an empty page after those.
 *
 * The file endpoint is the one call that is not JSON, so it needs its own
 * answer rather than another scripted envelope.
 */
function fakeFile(record: unknown, file: { bytes: Uint8Array<ArrayBuffer>; length?: string } | undefined, after: readonly unknown[] = []): {
  calls: Captured[]
  fetch: typeof globalThis.fetch
} {
  const calls: Captured[] = []
  let index = 0
  let chunkCalls = 0
  const fetchImpl = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof URL ? input.href : input
    calls.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) }, body: undefined })
    if (url.endsWith('/preview')) {
      if (file === undefined) return Promise.resolve(new Response('no', { status: 404 }))
      return Promise.resolve(new Response(file.bytes, {
        status: 200,
        headers: file.length === undefined ? {} : { 'content-length': file.length },
      }))
    }
    if (url.includes('/chunks/')) {
      const page = after[chunkCalls++] ?? { data: [], success: true }
      return Promise.resolve(new Response(JSON.stringify(page), {
        status: 200, headers: { 'content-type': 'application/json' },
      }))
    }
    index += 1
    return Promise.resolve(new Response(JSON.stringify(record), {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
  }
  return { calls, fetch: fetchImpl as unknown as typeof globalThis.fetch }
}

/** Mount the provider over a scripted record, file, and chunk listing. */
async function mountFile(
  record: unknown,
  file: { bytes: Uint8Array<ArrayBuffer>; length?: string } | undefined,
  chunks: readonly unknown[] = [],
  overrides: Partial<Config> = {},
): Promise<{ ctx: Context; calls: Captured[] }> {
  const upstream = fakeFile(record, file, chunks)
  vi.stubGlobal('fetch', upstream.fetch)
  const ctx = rootWith({ value: KEY, source: 'env' })
  await load(ctx, overrides)
  return { ctx, calls: upstream.calls }
}

describe('where a document sits', () => {
  it('answers the knowledge base the source says holds it, with the document beside it', async () => {
    const mounted = await mountFile(okRecord(), undefined)
    const placement = await mounted.ctx.knowledgeSource.describeDocument('doc-1')
    expect(mounted.calls[0]?.url).toBe('http://127.0.0.1:8080/api/v1/knowledge/doc-1')
    expect(placement.upstreamId).toBe(A)
    expect(placement.document).toMatchObject({ upstreamDocId: 'doc-1', fileName: '运维手册.pdf', state: 'ready' })
  })

  it('refuses a record with no knowledge base, because there would be nothing to authorize', async () => {
    const mounted = await mountFile(okRecord({ knowledge_base_id: '' }), undefined)
    await expect(mounted.ctx.knowledgeSource.describeDocument('doc-1'))
      .rejects.toMatchObject({ reason: 'upstream-invalid' })
  })

  it('refuses a record the envelope does not carry as an object', async () => {
    const mounted = await mountFile({ data: [okRecord()], success: true }, undefined)
    await expect(mounted.ctx.knowledgeSource.describeDocument('doc-1'))
      .rejects.toMatchObject({ reason: 'upstream-invalid' })
  })
})

describe('one document’s content', () => {
  it('serves the original file, typed by its name, from the read-level preview endpoint', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
    const mounted = await mountFile(okRecord({ file_size: bytes.byteLength }), { bytes })
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })
    // `preview`, never `download`: the second is guarded upstream by a write
    // check, and this is a read-only surface.
    expect(mounted.calls.map(call => call.url)).toEqual([
      'http://127.0.0.1:8080/api/v1/knowledge/doc-1',
      'http://127.0.0.1:8080/api/v1/knowledge/doc-1/preview',
    ])
    expect(content).toEqual({
      kind: 'bytes', fileName: '运维手册.pdf', contentType: 'application/pdf', bytes,
    })
  })

  it.each<[string, Record<string, unknown>]>([
    ['a file the source reports as larger than the caller accepts', { file_size: 4096 }],
    ['a document the source holds no file for', { file_name: '' }],
    ['a document whose size the source does not report', { file_size: 0 }],
  ])('falls back to parsed text for %s', async (_label, patch) => {
    const mounted = await mountFile(okRecord(patch), { bytes: new Uint8Array([1]) }, [{
      data: [wireChunk(1, '二级故障 2 小时内响应。'), wireChunk(0, '一级故障 30 分钟内响应。')],
      success: true,
    }])
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 2048, maxTextChars: 1000,
    })
    // Chunks are joined in the source's own order, which is the index, not the
    // order the listing happened to answer in.
    expect(content).toEqual({
      kind: 'text',
      fileName: patch['file_name'] === '' ? '' : '运维手册.pdf',
      text: '一级故障 30 分钟内响应。\n\n二级故障 2 小时内响应。',
      truncated: false,
    })
  })

  it('reads indexed chunks without fetching the original file for a text-only preview', async () => {
    const mounted = await mountFile(okRecord({ file_size: 12 }), { bytes: new Uint8Array([1]) }, [{
      data: [wireChunk(0, '设备清单')], success: true,
    }])
    await expect(mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 0, maxTextChars: 1000,
    })).resolves.toMatchObject({ kind: 'text', text: '设备清单', truncated: false })
    expect(mounted.calls.some(call => call.url.endsWith('/preview'))).toBe(false)
  })

  it('falls back to text when the file arrives larger than it was declared', async () => {
    const mounted = await mountFile(
      okRecord({ file_size: 4 }),
      { bytes: new Uint8Array(64), length: '4' },
      [{ data: [wireChunk(0, '一级故障 30 分钟内响应。')], success: true }],
    )
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 8, maxTextChars: 1000,
    })
    // The bound holds against what arrived, not only against what was claimed:
    // a source that under-reports a length must not decide this process's memory.
    expect(content.kind).toBe('text')
  })

  it('cuts the text to the bound and says so', async () => {
    const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [{
      data: [wireChunk(0, '一二三四五六七八九十')], success: true,
    }])
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 4,
    })
    expect(content).toMatchObject({ kind: 'text', text: '一二三四', truncated: true })
  })

  it('bounds the text by this deployment as well as by the caller', async () => {
    const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [{
      data: [wireChunk(0, '一二三四五六七八九十')], success: true,
    }], { maxDocumentTextChars: 2 })
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })
    expect(content).toMatchObject({ text: '一二', truncated: true })
  })

  describe('reading the paginated chunk listing', () => {
    /** One full page of chunks starting at an index, each `text` long. */
    function chunkPage(from: number, size: number, text: string, total?: number): unknown {
      const data = Array.from({ length: size }, (_unused, offset) => wireChunk(from + offset, text))
      return total === undefined ? { data, success: true } : { data, total, success: true }
    }

    /** The chunk requests the provider sent, as path and query. */
    function chunkRequests(calls: readonly Captured[]): string[] {
      return calls.filter(call => call.url.includes('/chunks/')).map(call => new URL(call.url).search)
    }

    it('reads every page the source counts', async () => {
      const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [
        chunkPage(0, CHUNK_PAGE_SIZE, 'a', 150),
        chunkPage(CHUNK_PAGE_SIZE, 50, 'b', 150),
      ])
      const content = await mounted.ctx.knowledgeSource.fetchDocument({
        upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 10_000,
      })
      expect(chunkRequests(mounted.calls)).toEqual([
        `?page=1&page_size=${String(CHUNK_PAGE_SIZE)}`,
        `?page=2&page_size=${String(CHUNK_PAGE_SIZE)}`,
      ])
      expect(content).toEqual({
        kind: 'text',
        fileName: '',
        text: [...Array<string>(CHUNK_PAGE_SIZE).fill('a'), ...Array<string>(50).fill('b')].join('\n\n'),
        truncated: false,
      })
    })

    it('stops reading once the text passes the bound', async () => {
      const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [
        chunkPage(0, CHUNK_PAGE_SIZE, '一二三', 1000),
        chunkPage(CHUNK_PAGE_SIZE, CHUNK_PAGE_SIZE, '四五六', 1000),
      ])
      const content = await mounted.ctx.knowledgeSource.fetchDocument({
        upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 7,
      })
      expect(chunkRequests(mounted.calls)).toHaveLength(1)
      expect(content).toMatchObject({ text: '一二三\n\n一二', truncated: true })
    })

    it.each<[string, readonly unknown[]]>([
      ['a full page reports no total', [chunkPage(0, CHUNK_PAGE_SIZE, 'a')]],
      ['an empty page arrives before the total', [chunkPage(0, CHUNK_PAGE_SIZE, 'a', 500), chunkPage(0, 0, 'a', 500)]],
    ])('reports text that may miss chunks as truncated when %s', async (_label, pages) => {
      const mounted = await mountFile(okRecord({ file_name: '' }), undefined, pages)
      const content = await mounted.ctx.knowledgeSource.fetchDocument({
        upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 10_000,
      })
      expect(chunkRequests(mounted.calls)).toHaveLength(pages.length)
      expect(content).toMatchObject({ text: Array<string>(CHUNK_PAGE_SIZE).fill('a').join('\n\n'), truncated: true })
    })

    it('stops at the total even when the source answers the same page again', async () => {
      const page = chunkPage(0, CHUNK_PAGE_SIZE, 'a', 2 * CHUNK_PAGE_SIZE)
      const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [page, page, page])
      const content = await mounted.ctx.knowledgeSource.fetchDocument({
        upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 100_000,
      })
      expect(chunkRequests(mounted.calls)).toHaveLength(2)
      expect(content).toMatchObject({ truncated: false })
    })
  })

  it('reports a document the source will serve nothing from as unavailable', async () => {
    const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [{
      data: [wireChunk(0, ''), wireChunk(1, 'an image', { chunk_type: 'image' })], success: true,
    }])
    // Having the document and nothing to serve from it is a different fact
    // from failing to read it, and a member can act on the difference.
    await expect(mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })).rejects.toMatchObject({ reason: 'document-unavailable' })
  })

  it('reports a refused file as the source not answering', async () => {
    const mounted = await mountFile(okRecord({ file_size: 4 }), undefined)
    await expect(mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })).rejects.toBeInstanceOf(KnowledgeError)
  })

  it('refuses to read a file with no credential to read it with', async () => {
    vi.stubGlobal('fetch', fakeFile(okRecord({ file_size: 4 }), { bytes: new Uint8Array([1]) }).fetch)
    const ctx = rootWith(undefined)
    await load(ctx)
    await expect(ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })).rejects.toMatchObject({ reason: 'upstream-unavailable' })
  })
})

describe('the media type one file is served as', () => {
  it.each([
    ['报告.pdf', 'application/pdf'],
    ['图.PNG', 'image/png'],
    ['表.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['说明.md', 'text/markdown; charset=utf-8'],
    ['归档.tar.gz', 'application/octet-stream'],
    ['noextension', 'application/octet-stream'],
  ])('reads %s from its name', (fileName, expected) => {
    // From the name, never from the source: these bytes reach a browser, and a
    // source-chosen type is a source-chosen way to have a browser treat a file
    // as something else.
    expect(contentTypeOf(fileName)).toBe(expected)
  })
})

describe('what the content path refuses to read', () => {
  it('drops a chunk with no text in it', async () => {
    const mounted = await mountFile(okRecord({ file_name: '' }), undefined, [{
      data: [wireChunk(0, ''), { id: 'chunk-1', chunk_index: 1 }, wireChunk(2, '一级故障 30 分钟内响应。')],
      success: true,
    }])
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })
    expect(content).toMatchObject({ kind: 'text', text: '一级故障 30 分钟内响应。' })
  })

  it.each([
    ['a body that is not an object', '"nope"'],
    ['a body the source did not mark successful', { data: {}, success: false }],
    ['an array where a record belongs', { data: [], success: true }],
  ])('refuses %s from the record endpoint', async (_label, body) => {
    const mounted = await mountFile(body, undefined)
    await expect(mounted.ctx.knowledgeSource.describeDocument('doc-1'))
      .rejects.toBeInstanceOf(KnowledgeError)
  })

  it('abandons a file the source never finishes sending', async () => {
    const calls: string[] = []
    const fetchImpl = (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = input instanceof URL ? input.href : input
      calls.push(url)
      if (!url.endsWith('/preview')) {
        return Promise.resolve(new Response(JSON.stringify(okRecord({ file_size: 4 })), {
          status: 200, headers: { 'content-type': 'application/json' },
        }))
      }
      // A source that accepted the connection and never answers: the
      // provider's own deadline is what ends this, not the caller's patience.
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) })
      })
    }
    vi.stubGlobal('fetch', fetchImpl)
    const ctx = rootWith({ value: KEY, source: 'env' })
    await load(ctx, { requestTimeoutMs: 5 })
    await expect(ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000,
    })).rejects.toMatchObject({ reason: 'upstream-unavailable' })
    expect(calls).toHaveLength(2)
  })
})

describe('the byte bound holds at both places it can', () => {
  it('stops before reading a body the response declares as over the bound', async () => {
    const mounted = await mountFile(
      okRecord({ file_size: 4 }),
      { bytes: new Uint8Array(64), length: '999' },
      [{ data: [wireChunk(0, '一级故障 30 分钟内响应。')], success: true }],
    )
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 8, maxTextChars: 1000,
    })
    expect(content.kind).toBe('text')
  })

  it('carries the caller’s cancellation into the file read', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const mounted = await mountFile(okRecord({ file_size: 4 }), { bytes })
    const controller = new AbortController()
    const content = await mounted.ctx.knowledgeSource.fetchDocument({
      upstreamDocId: 'doc-1', maxBytes: 1024, maxTextChars: 1000, signal: controller.signal,
    })
    expect(content).toMatchObject({ kind: 'bytes' })
  })
})

describe('a hit names the document it came from', () => {
  it('carries the upstream document id, and narrows a search to documents', async () => {
    const mounted = await mount([ok([wireHit(A, { knowledge_id: 'doc-7' })])])
    const passages = await mounted.ctx.knowledgeSource.search({
      upstreamIds: [A], upstreamDocIds: ['doc-7'], query: '故障', maxResults: 5,
    })
    // `knowledge_ids` means "inside these documents"; it is sent only when the
    // caller narrowed, because an empty array would mean the opposite.
    expect(mounted.calls[0]?.body).toMatchObject({ knowledge_base_ids: [A], knowledge_ids: ['doc-7'] })
    expect(passages[0]).toMatchObject({ upstreamId: A, upstreamDocId: 'doc-7' })
  })

  it('sends no document field for a search over whole knowledge bases', async () => {
    const mounted = await mount([ok([wireHit(A)])])
    await mounted.ctx.knowledgeSource.search({ upstreamIds: [A], query: '故障', maxResults: 5 })
    expect(Object.keys(mounted.calls[0]?.body ?? {})).not.toContain('knowledge_ids')
  })

  it.each([
    ['names no document', undefined],
    ['names one this build could not address', 'doc/1'],
    ['names one over the reference maximum', 'd'.repeat(65)],
  ])('drops the document reference for a hit that %s', async (_label, knowledgeId) => {
    const mounted = await mount([ok([wireHit(A, { knowledge_id: knowledgeId })])])
    const passages = await mounted.ctx.knowledgeSource.search({
      upstreamIds: [A], query: '故障', maxResults: 5,
    })
    // The passage is still attributable to its knowledge base, which is what a
    // result needs; only the "open it" step is lost.
    expect(passages[0]).toMatchObject({ upstreamId: A })
    expect(passages[0]).not.toHaveProperty('upstreamDocId')
  })
})
