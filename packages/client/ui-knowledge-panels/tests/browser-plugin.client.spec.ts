/** Registration, localization and document reads on the knowledge directory panel. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { KnowledgeBasesPanel } from '../src/client/KnowledgeBasesPanel.tsx'
import type { KnowledgeBasesInjected } from '../src/client/index.ts'
import { BASES_PANEL, apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

const REF_A = 'weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266'

/** One knowledge call, as the Remote received it. */
type Recorded =
  | { call: 'directory' }
  | { call: 'folders'; knowledgeRef: string }
  | { call: 'folderDocuments'; knowledgeRef: string; path: string; page: number; keyword: string }
  | { call: 'documents'; knowledgeRef: string; page?: number }
  | { call: 'documentContent' | 'documentText'; docRef: string }
  | { call: 'search'; query: string; mode: string; refs: string[] }

/** Boot the plugin over a scripted knowledge Remote. */
async function bench(declareSeats = true) {
  const ctx = new Context()
  const recorded: Recorded[] = []
  let refusal: string | undefined
  const answer = (value: unknown) => refusal === undefined
    ? Promise.resolve({ ok: true as const, value })
    : Promise.resolve({ ok: false as const, error: { code: 'knowledge/unavailable', message: refusal, details: {} } })
  const knowledge = {
    directory: () => {
      recorded.push({ call: 'directory' })
      return answer([{ knowledgeRef: REF_A, displayName: '临港知识库', description: '现场运维资料' }])
    },
    folders: (knowledgeRef: string) => {
      recorded.push({ call: 'folders', knowledgeRef })
      return answer(['运维资料'])
    },
    folderDocuments: (knowledgeRef: string, path: string, page: number, keyword: string) => {
      recorded.push({ call: 'folderDocuments', knowledgeRef, path, page, keyword })
      return answer({ knowledgeRef, documents: [], page, pageSize: 20, total: 0 })
    },
    documents: (knowledgeRef: string, page?: number) => {
      recorded.push({ call: 'documents', knowledgeRef, ...(page === undefined ? {} : { page }) })
      return answer({ knowledgeRef, documents: [], page: page ?? 1, pageSize: 20, total: 0 })
    },
    search: (query: string, mode: string, refs: string[]) => {
      recorded.push({ call: 'search', query, mode, refs })
      return answer({ query, searched: [], passages: [], truncated: false })
    },
    documentText: (docRef: string) => {
      recorded.push({ call: 'documentText', docRef })
      return answer({ text: '交接流程', truncated: false })
    },
    documentContent: (docRef: string) => {
      recorded.push({ call: 'documentContent', docRef })
      return answer({ kind: 'text', docRef, fileName: '运维手册.pdf', text: '一级故障 30 分钟内响应。', truncated: false })
    },
  }
  ctx.provide('remote', { knowledge })
  ctx.provide('remote.knowledge', knowledge)
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  if (declareSeats) {
    slots.register({
      name: 'root',
      children: {
        'sidebar.panellist': { kind: 'list', scope: 'root' },
        'main': { kind: 'keyed', scope: 'root' },
      },
    } as never, () => null)
  }
  ctx.provide('locale', new LocaleRuntime(ctx))
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return {
    ctx, fiber, slots, recorded,
    refuseNext: (message: string | undefined) => { refusal = message },
  }
}

/** Read the document browser’s registered Remote operations. */
function faceOf(b: Awaited<ReturnType<typeof bench>>): KnowledgeBasesInjected {
  const entry = b.slots.entries('main').find(candidate => candidate.options.key === BASES_PANEL)
  return (entry?.inject as () => KnowledgeBasesInjected & Record<string, unknown>)()
}

describe('ui-knowledge-panels browser apply', () => {
  it('declares every service it binds', () => {
    expect(inject).toEqual(['locale', 'remote', 'remote.knowledge', 'slots'])
  })

  it('node-half apply is an intentional no-op', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('waits until the sidebar and the layout declare their seats', async () => {
    const b = await bench(false)
    expect(b.ctx.slots.entries('sidebar.panellist')).toHaveLength(0)
    b.ctx.slots.register({
      name: 'root',
      children: {
        'sidebar.panellist': { kind: 'list', scope: 'root' },
        'main': { kind: 'keyed', scope: 'root' },
      },
    } as never, () => null)
    await Promise.resolve()
    expect(b.ctx.slots.entries('sidebar.panellist')).toHaveLength(1)
    await b.fiber.dispose()
  })

  it('registers only the knowledge directory and follows the active locale', async () => {
    const b = await bench()
    const rows = b.slots.entries('sidebar.panellist')
    expect(rows.map(row => row.options.id)).toEqual([BASES_PANEL])
    const label = rows[0]!.options.label as () => string
    expect(label()).toBe('Knowledge base search')
    b.ctx.locale.setLocale('zh')
    expect(label()).toBe('知识库检索')
    const main = b.slots.entries('main')
    expect(main.map(entry => entry.options.key)).toEqual([BASES_PANEL])
    expect(main.map(entry => entry.component)).toEqual([KnowledgeBasesPanel])
    await b.fiber.dispose()
    expect(b.slots.entries('sidebar.panellist')).toHaveLength(0)
    expect(b.slots.entries('main')).toHaveLength(0)
  })

  it('declares the document view chain, so a renderer waiting for it joins and leaves with the panel', async () => {
    const b = await bench()
    b.ctx.slots.inject('document.view', () => b.ctx.slots.register({ name: 'document.view', select: () => null }, () => null))
    expect(b.slots.entries('document.view')).toHaveLength(1)
    await b.fiber.dispose()
    expect(b.slots.entries('document.view')).toHaveLength(0)
  })

  it('reads a space’s folders and a page within a named folder through the Remote', async () => {
    const b = await bench()
    const face = faceOf(b)
    await expect(face.folders(REF_A)).resolves.toEqual(['运维资料'])
    await expect(face.folderDocuments(REF_A, '运维资料', 2, '手册')).resolves.toMatchObject({ page: 2 })
    expect(b.recorded).toEqual([
      { call: 'folders', knowledgeRef: REF_A },
      { call: 'folderDocuments', knowledgeRef: REF_A, path: '运维资料', page: 2, keyword: '手册' },
    ])
    await b.fiber.dispose()
  })

  it('reads the directory through the Remote and folds a refusal into a rejection', async () => {
    const b = await bench()
    const face = faceOf(b)
    await expect(face.directory()).resolves.toEqual([
      { knowledgeRef: REF_A, displayName: '临港知识库', description: '现场运维资料' },
    ])
    b.refuseNext('private knowledge could not be read')
    await expect(face.directory()).rejects.toThrow('private knowledge could not be read (knowledge/unavailable)')
    await b.fiber.dispose()
  })

  it('lists one knowledge base\u2019s documents, and folds a refusal into a rejection', async () => {
    const b = await bench()
    const face = faceOf(b)
    await expect(face.documents(REF_A, 2)).resolves.toMatchObject({ knowledgeRef: REF_A, page: 2 })
    expect(b.recorded).toEqual([{ call: 'documents', knowledgeRef: REF_A, page: 2 }])
    b.refuseNext('that knowledge base is not available to this member')
    await expect(face.documents(REF_A, 1))
      .rejects.toThrow('that knowledge base is not available to this member (knowledge/unavailable)')
    await b.fiber.dispose()
  })

  it('scopes each submitted search to the active base and reports refusals', async () => {
    const b = await bench()
    const face = faceOf(b)
    await expect(face.search(REF_A, '消防')).resolves.toMatchObject({ query: '消防' })
    expect(b.recorded).toEqual([{ call: 'search', query: '消防', mode: 'selected', refs: [REF_A] }])
    b.refuseNext('access changed')
    await expect(face.search(REF_A, '消防')).rejects.toThrow('access changed (knowledge/unavailable)')
    await b.fiber.dispose()
  })

  it('reads one document\u2019s content through the Remote', async () => {
    const b = await bench()
    const face = faceOf(b)
    await expect(face.content(`${REF_A}/doc-1`, new AbortController().signal)).resolves.toMatchObject({ kind: 'text' })
    await expect(face.parsedText!(`${REF_A}/doc-1`)).resolves.toEqual({ text: '交接流程', truncated: false })
    expect(b.recorded).toEqual([
      { call: 'documentContent', docRef: `${REF_A}/doc-1` }, { call: 'documentText', docRef: `${REF_A}/doc-1` },
    ])
    b.refuseNext('that document is not available')
    await expect(face.content(`${REF_A}/doc-1`, new AbortController().signal))
      .rejects.toThrow('that document is not available (knowledge/unavailable)')
    await b.fiber.dispose()
  })
})
