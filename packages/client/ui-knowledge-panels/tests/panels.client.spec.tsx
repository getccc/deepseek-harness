// @vitest-environment jsdom
/** Directory navigation, pagination, and document preview interactions. */
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  KnowledgeChoice, KnowledgeDocumentContentView, KnowledgeDocumentView, KnowledgeDocumentsView, KnowledgeSearchView,
} from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { DocumentViewOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { DocumentPreview, type DocumentPreviewProps } from '../src/client/DocumentPreview.tsx'
import { KnowledgeBasesGlyph } from '../src/client/Glyphs.tsx'
import { KnowledgeBasesPanel, type KnowledgeBasesPanelProps } from '../src/client/KnowledgeBasesPanel.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const REF_A = 'weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266'
const REF_B = 'weknora:prod:08f25606-8876-49cc-b509-70e84828db08'

// The framework-injected t seat, stubbed over the zh dictionary.
const t = makeTranslate(zh) as KnowledgeBasesPanelProps['t']

/** The directory returned for this member. */
const BASES: readonly KnowledgeChoice[] = [
  { knowledgeRef: REF_A, displayName: '临港知识库', description: '现场运维资料', documentCount: 7, createdAt: 1756857600000 },
  { knowledgeRef: REF_B, displayName: '南昌知识库', description: '', documentCount: 0 },
]

/** One document as the controller answers it. */
function document(patch: Partial<KnowledgeDocumentView> = {}): KnowledgeDocumentView {
  return {
    docRef: `${REF_A}/doc-1`,
    knowledgeRef: REF_A,
    title: '运维手册',
    description: '园区设备的检修与保养',
    fileName: '运维手册.pdf',
    fileType: 'pdf',
    byteSize: 20480,
    state: 'ready',
    updatedAt: 1756857600000,
    ...patch,
  }
}

/** One page as the controller answers it. */
function documentPage(patch: Partial<KnowledgeDocumentsView> = {}): KnowledgeDocumentsView {
  return { knowledgeRef: REF_A, documents: [document()], page: 1, pageSize: 20, total: 1, ...patch }
}

/** One text answer, which is what a scripted content read serves by default. */
function textContent(patch: Partial<Extract<KnowledgeDocumentContentView, { kind: 'text' }>> = {}): KnowledgeDocumentContentView {
  return {
    kind: 'text',
    docRef: `${REF_A}/doc-1`,
    fileName: '运维手册.pdf',
    text: '一级故障 30 分钟内响应。',
    truncated: false,
    ...patch,
  }
}

/** A view chain with no renderer registered: every document is the owner's to draw. */
const unclaimed = ((_key: string, _owner: unknown, opts?: { fallback?: ReactNode }) => opts?.fallback) as DocumentPreviewProps['renderSlotChain']

/** Render the knowledge-base list over scripted faces. */
function renderBases(
  directory: () => Promise<readonly KnowledgeChoice[]>,
  documents: (knowledgeRef: string, page: number) => Promise<KnowledgeDocumentsView> = () => Promise.resolve(documentPage()),
  content: KnowledgeBasesPanelProps['content'] = () => Promise.resolve(textContent()),
  renderSlotChain: DocumentPreviewProps['renderSlotChain'] = unclaimed,
  search: KnowledgeBasesPanelProps['search'] = (_ref, query) => Promise.resolve({ query, searched: BASES, passages: [], truncated: false }),
  folderReads: Pick<KnowledgeBasesPanelProps, 'folders' | 'folderDocuments'> = {
    folders: () => Promise.resolve([]), folderDocuments: () => Promise.resolve(documentPage()),
  },
  parsedText?: KnowledgeBasesPanelProps['parsedText'],
) {
  const listed = vi.fn(documents)
  const read = vi.fn(content)
  const props = {
    directory, ...folderReads, parsedText, documents: listed, content: read, search, t,
    renderFactorySlot: (_name: string, input: Omit<DocumentPreviewProps, 'renderSlotChain' | 't'>) =>
      <DocumentPreview {...input} renderSlotChain={renderSlotChain} t={t} />,
  } as KnowledgeBasesPanelProps
  return { documents: listed, content: read, view: render(<KnowledgeBasesPanel {...props} />) }
}

/** Switch knowledge bases in the directory. */
async function choose(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name }))
}

/** The number on the page button the pager marks as open. */
function currentPage(): string | null {
  // `window.document`: this file's `document` is the fixture builder above.
  return window.document.querySelector('[aria-current="page"]')?.textContent ?? null
}

/** The two ways a pending directory read finishes, held for a test to fire late. */
interface Settle {
  resolve: (rows: readonly KnowledgeChoice[]) => void
  reject: (reason: Error) => void
}

/** The same, for a pending content read. */
interface ContentSettle {
  resolve: (content: KnowledgeDocumentContentView) => void
  reject: (reason: Error) => void
}

/** The same, for a pending document listing. */
interface PageSettle {
  resolve: (page: KnowledgeDocumentsView) => void
  reject: (reason: Error) => void
}

/** Let a settled promise reach the component that is no longer mounted. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

describe('the knowledge-base list', () => {
  it('moves the shared divider only with its captured primary pointer', async () => {
    renderBases(() => Promise.resolve(BASES))
    await screen.findByRole('button', { name: '临港知识库' })
    const edge = screen.getByRole('separator', { name: '调整知识库和文件夹宽度' })
    const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 220 }
    const captured = new Set<number>()
    edge.setPointerCapture = (id) => { captured.add(id) }
    edge.hasPointerCapture = id => captured.has(id)
    fireEvent.pointerDown(edge, pointer)
    expect(captured.size).toBe(0)
    Object.defineProperty(edge.parentElement, 'clientWidth', { value: 400 })
    fireEvent.pointerDown(edge, { ...pointer, button: 2 })
    fireEvent.pointerDown(edge, { ...pointer, isPrimary: false })
    expect(captured.size).toBe(0)
    fireEvent.pointerDown(edge, pointer)
    fireEvent.pointerMove(edge, { pointerId: 2, clientX: 100 })
    expect(edge.getAttribute('aria-valuenow')).toBe('50')
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 260 })
    expect(edge.getAttribute('aria-valuenow')).toBe('60')
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 0 })
    expect(edge.getAttribute('aria-valuenow')).toBe('36')
    fireEvent.doubleClick(edge)
    expect(edge.getAttribute('aria-valuenow')).toBe('50')
    expect(fireEvent.keyDown(edge, { key: 'Tab' })).toBe(true)
  })

  it('reserves space for documents and keeps column widths while switching bases', async () => {
    const panel = renderBases(() => Promise.resolve(BASES))
    const first = await screen.findByRole('button', { name: '临港知识库' })
    expect(first.getAttribute('title')).toBe('临港知识库')
    const bases = screen.getByRole('separator', { name: '调整知识库宽度' })
    const folders = screen.getByRole('separator', { name: '调整文件夹宽度' })
    fireEvent.keyDown(bases, { key: 'ArrowRight' })
    fireEvent.keyDown(folders, { key: 'End' })
    expect(folders.getAttribute('aria-valuenow')).toBe('38')
    fireEvent.keyDown(bases, { key: 'ArrowRight' })
    expect(bases.getAttribute('aria-valuenow')).toBe('20')
    expect(panel.documents).toHaveBeenCalledTimes(1)
    await choose('南昌知识库')
    expect(screen.getByRole('separator', { name: '调整文件夹宽度' }).getAttribute('aria-valuenow')).toBe('38')
    fireEvent.keyDown(folders, { key: 'Home' })
    fireEvent.keyDown(folders, { key: 'ArrowLeft' })
    expect(folders.getAttribute('aria-valuenow')).toBe('16')
    fireEvent.doubleClick(bases)
    fireEvent.doubleClick(folders)
    expect(bases.getAttribute('aria-valuenow')).toBe('18')
    expect(folders.getAttribute('aria-valuenow')).toBe('18')
  })

  it('says it is reading, then names every authorized knowledge base', async () => {
    renderBases(() => Promise.resolve(BASES))
    expect(screen.getByRole('status', { name: '正在读取知识库' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: '临港知识库' })).toBeTruthy()
    expect(screen.getByText('现场运维资料')).toBeTruthy()
    // A knowledge base whose upstream carries no description shows none.
    expect(screen.getByText('南昌知识库')).toBeTruthy()
    // What the Control Plane recorded about each knowledge base: its document
    // count and the day the source created it.
    expect(screen.getByText('7 篇文档')).toBeTruthy()
    expect(screen.getByText('创建于 2025-09-03')).toBeTruthy()
    expect(screen.getByRole('button', { name: '临港知识库' }).getAttribute('aria-current')).toBe('true')
  })

  it('omits unreported catalog counts and creation dates', async () => {
    renderBases(() => Promise.resolve([{ knowledgeRef: REF_B, displayName: '南昌知识库', description: '' }]))
    expect(await screen.findByRole('button', { name: '南昌知识库' })).toBeTruthy()
    expect(screen.queryByText(/篇文档/u)).toBeNull()
    expect(screen.queryByText(/创建于/u)).toBeNull()
  })

  it('tells a member with no access apart from one whose directory was refused', async () => {
    const empty = renderBases(() => Promise.resolve([]))
    expect(await screen.findByText('当前没有你可以访问的知识库')).toBeTruthy()
    empty.view.unmount()
    renderBases(() => Promise.reject(new Error('unreachable')))
    expect(await screen.findByText('知识库读取失败')).toBeTruthy()
  })

  it('reads again when a failed read is retried', async () => {
    let attempts = 0
    const directory = vi.fn(() => {
      attempts += 1
      return attempts === 1 ? Promise.reject(new Error('unreachable')) : Promise.resolve(BASES)
    })
    renderBases(directory)
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    expect(await screen.findByRole('button', { name: '临港知识库' })).toBeTruthy()
    expect(directory).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['answers', (settle: Settle) => { settle.resolve(BASES) }],
    ['is refused', (settle: Settle) => { settle.reject(new Error('unreachable')) }],
  ])('ignores a directory that %s after the panel is gone', async (_label, finish) => {
    const settle = {} as Settle
    const bases = renderBases(() => new Promise((resolve, reject) => {
      settle.resolve = resolve
      settle.reject = reject
    }))
    bases.view.unmount()
    finish(settle)
    await settled()
    expect(screen.queryByText('临港知识库')).toBeNull()
    expect(screen.queryByText('知识库读取失败')).toBeNull()
  })
})

describe('the navigation row', () => {
  it('draws the knowledge glyph at the requested size', () => {
    const props = { size: 18 } as Parameters<typeof KnowledgeBasesGlyph>[0]
    const bases = render(<KnowledgeBasesGlyph {...props} />)
    expect(bases.container.querySelector('svg')?.getAttribute('width')).toBe('18')
  })
})

describe('browsing folders in the selected space', () => {
  it('uses the full path on every folder page and resets both filter and page on navigation', async () => {
    const folders = vi.fn<KnowledgeBasesPanelProps['folders']>(ref => Promise.resolve(
      ref === REF_A ? ['产品', '产品/规范', '研发', '研发/规范'] : ['产线'],
    ))
    const folderDocuments = vi.fn<KnowledgeBasesPanelProps['folderDocuments']>((_ref, path, page, keyword) =>
      Promise.resolve(documentPage({
        page, pageSize: 1, total: keyword === '' ? 4 : 0,
        documents: keyword === '' ? [document({ title: `${path} 第${String(page)}册` })] : [],
      })))
    const panel = renderBases(() => Promise.resolve(BASES), undefined, undefined, undefined, undefined, { folders, folderDocuments })
    await choose('产品/规范')
    await choose('下一页')
    expect(await screen.findByRole('button', { name: '产品/规范 第2册' })).toBeTruthy()
    const query = screen.getByRole('searchbox', { name: '标题或文件名' })
    fireEvent.change(query, { target: { value: '找不到' } })
    await choose('搜索')
    expect(await screen.findByText('没有找到匹配的内容')).toBeTruthy()
    expect(folderDocuments).toHaveBeenLastCalledWith(REF_A, '产品/规范', 1, '找不到')
    fireEvent.change(query, { target: { value: '' } })
    expect(await screen.findByRole('button', { name: '产品/规范 第1册' })).toBeTruthy()
    const filter = screen.getByRole('searchbox', { name: '搜索文件夹' })
    fireEvent.change(filter, { target: { value: '规范' } })
    const nav = within(screen.getByRole('navigation', { name: '文件夹' }))
    expect(nav.getByText('研发/规范')).toBeTruthy()
    expect(nav.queryByRole('button', { name: '产品' })).toBeNull()
    await choose('研发/规范')
    expect(await screen.findByRole('button', { name: '研发/规范 第1册' })).toBeTruthy()
    fireEvent.change(filter, { target: { value: '其他' } })
    expect(nav.getByText('没有匹配的文件夹')).toBeTruthy()
    await choose('全部文档')
    expect(await screen.findByRole('searchbox', { name: '标题或内容' })).toBeTruthy()
    await choose('南昌知识库')
    expect(await screen.findByRole('button', { name: '产线' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '研发/规范' })).toBeNull()
    expect(folders.mock.calls).toEqual([[REF_A], [REF_B]])
    expect(panel.documents).toHaveBeenLastCalledWith(REF_B, 1)
  })

  it('keeps all documents available while retrying a failed tree and while a folder is empty', async () => {
    const folders = vi.fn<KnowledgeBasesPanelProps['folders']>()
      .mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(['归档'])
    const folderDocuments = vi.fn<KnowledgeBasesPanelProps['folderDocuments']>()
      .mockResolvedValue(documentPage({ documents: [], total: 0 }))
    renderBases(() => Promise.resolve(BASES), undefined, undefined, undefined, undefined, { folders, folderDocuments })
    expect(await screen.findByText('文件夹读取失败')).toBeTruthy()
    expect(screen.getByRole('button', { name: '运维手册' })).toBeTruthy()
    await choose('重试')
    await choose('归档')
    expect(await screen.findByText('这个文件夹里没有文档')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '运维手册' })).toBeNull()
  })

  it('ignores a late folder directory and a late page after switching spaces', async () => {
    const tree = Promise.withResolvers<readonly string[]>()
    const page = Promise.withResolvers<KnowledgeDocumentsView>()
    const folders = vi.fn<KnowledgeBasesPanelProps['folders']>().mockResolvedValueOnce(['档案'])
      .mockReturnValueOnce(tree.promise).mockResolvedValueOnce(['新目录'])
    renderBases(() => Promise.resolve(BASES), undefined, undefined, undefined, undefined, {
      folders, folderDocuments: () => page.promise,
    })
    await choose('档案')
    await choose('南昌知识库')
    await choose('临港知识库')
    tree.resolve(['旧空间目录'])
    page.resolve(documentPage({ documents: [document({ title: '旧目录文档' })] }))
    await screen.findByRole('button', { name: '新目录' })
    expect(screen.queryByRole('button', { name: '旧空间目录' })).toBeNull()
    expect(screen.queryByRole('button', { name: '旧目录文档' })).toBeNull()
  })
})

describe('the documents in one knowledge base', () => {
  it('opens the first authorized base and shows its document metadata together', async () => {
    const bases = renderBases(() => Promise.resolve(BASES))
    const table = await screen.findByRole('table', { name: '文档列表' })
    expect(bases.documents).toHaveBeenCalledExactlyOnceWith(REF_A, 1)
    const row = within(table).getByRole('row', { name: /^运维手册/u })
    for (const value of ['运维手册', '可检索', '园区设备的检修与保养', 'pdf', '20KB', '2025-09-03']) {
      expect(within(row).getByText(value)).toBeTruthy()
    }
    expect(screen.getByText('共 1 篇')).toBeTruthy()
    expect(currentPage()).toBe('1')
  })

  it('filters the directory by name or description without changing the active base', async () => {
    const bases = renderBases(() => Promise.resolve(BASES))
    const filter = await screen.findByRole('searchbox', { name: '搜索知识库' })
    const directory = within(screen.getByRole('navigation', { name: '团队知识空间' }))
    fireEvent.change(filter, { target: { value: '现场运维' } })
    expect(directory.getByRole('button', { name: '临港知识库' })).toBeTruthy()
    expect(directory.queryByRole('button', { name: '南昌知识库' })).toBeNull()
    fireEvent.change(filter, { target: { value: '北岸' } })
    expect(directory.getByText('没有匹配的知识库')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '临港知识库' })).toBeTruthy()
    expect(bases.documents).toHaveBeenCalledTimes(1)
    fireEvent.change(filter, { target: { value: '南昌' } })
    await choose('南昌知识库')
    expect(await screen.findByRole('heading', { name: '南昌知识库' })).toBeTruthy()
    expect(bases.documents).toHaveBeenLastCalledWith(REF_B, 1)
  })

  it('leaves missing attachment and date fields empty and names a document without a title or file', async () => {
    const { updatedAt: _omitted, ...row } = document({ title: '', description: '', fileName: '', fileType: '', byteSize: 0 })
    renderBases(() => Promise.resolve(BASES), () => Promise.resolve(documentPage({ documents: [row] })))
    expect(await screen.findByRole('button', { name: '未命名文档' })).toBeTruthy()
    expect(screen.getAllByText('—')).toHaveLength(3)
  })

  it('names a document by its file name when the source holds no title', async () => {
    const bases = renderBases(
      () => Promise.resolve(BASES),
      () => Promise.resolve(documentPage({ documents: [document({ title: '', fileType: '', byteSize: 0 })] })),
    )
    expect(await screen.findByRole('button', { name: '运维手册.pdf' })).toBeTruthy()
    expect(bases.documents).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['processing', '解析中'],
    ['unavailable', '不可检索'],
  ])('says a %s document is not searchable yet', async (state, label) => {
    renderBases(
      () => Promise.resolve(BASES),
      () => Promise.resolve(documentPage({ documents: [document({ state: state as KnowledgeDocumentView['state'] })] })),
    )
    expect(await screen.findByText(label)).toBeTruthy()
  })

  it('tells an empty knowledge base apart from a listing it could not read', async () => {
    const empty = renderBases(
      () => Promise.resolve(BASES),
      () => Promise.resolve(documentPage({ documents: [], total: 0 })),
    )
    expect(await screen.findByText('这个知识库里还没有文档')).toBeTruthy()
    empty.view.unmount()
    renderBases(() => Promise.resolve(BASES), () => Promise.reject(new Error('refused')))
    expect(await screen.findByText('文档列表读取失败')).toBeTruthy()
  })

  it('pages forward while there is more, and back from where it got to', async () => {
    const bases = renderBases(
      () => Promise.resolve(BASES),
      (_ref, page) => Promise.resolve(documentPage({ page, pageSize: 1, total: 3 })),
    )
    await screen.findByRole('button', { name: '第 1 页' })
    expect(screen.getByRole('button', { name: '上一页' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() => { expect(currentPage()).toBe('2') })
    expect(bases.documents).toHaveBeenLastCalledWith(REF_A, 2)
    fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    await waitFor(() => { expect(bases.documents).toHaveBeenLastCalledWith(REF_A, 1) })
    // A page is also reached by its number, and the one already open is not
    // asked for again.
    await waitFor(() => { expect(currentPage()).toBe('1') })
    fireEvent.click(screen.getByRole('button', { name: '第 3 页' }))
    await waitFor(() => { expect(bases.documents).toHaveBeenLastCalledWith(REF_A, 3) })
    await waitFor(() => { expect(currentPage()).toBe('3') })
    const asked = bases.documents.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '第 3 页' }))
    expect(bases.documents.mock.calls.length).toBe(asked)
  })

  it('stops paging at the end the total names', async () => {
    renderBases(
      () => Promise.resolve(BASES),
      (_ref, page) => Promise.resolve(documentPage({ page, pageSize: 2, total: 2 })),
    )
    await screen.findByRole('button', { name: '第 1 页' })
    expect(screen.getByRole('button', { name: '下一页' }).hasAttribute('disabled')).toBe(true)
  })

  it('offers another page on a full one when the source reports no total', async () => {
    renderBases(
      () => Promise.resolve(BASES),
      (_ref, page) => Promise.resolve({
        knowledgeRef: REF_A,
        documents: [document(), document({ docRef: `${REF_A}/doc-2` })],
        page,
        pageSize: 2,
      }),
    )
    await screen.findByRole('button', { name: '第 1 页' })
    // A full page with no total is the one case where "there may be more" is
    // the honest answer; neither the count nor any page past this one is named.
    expect(screen.queryByText(/共 .* 篇/u)).toBeNull()
    expect(screen.getAllByRole('button', { name: /^第 \d+ 页$/u })).toHaveLength(1)
    expect(screen.getByRole('button', { name: '下一页' }).hasAttribute('disabled')).toBe(false)
  })

  it('can return from an empty final page when the source supplies no total', async () => {
    renderBases(() => Promise.resolve(BASES), (knowledgeRef, page) => Promise.resolve({
      knowledgeRef, page, pageSize: 1, documents: page === 1 ? [document()] : [],
    }))
    fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
    expect(await screen.findByText('这一页没有文档')).toBeTruthy()
    expect(screen.getByRole('button', { name: '下一页' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    expect(await screen.findByRole('button', { name: '运维手册' })).toBeTruthy()
  })

  it('starts the new knowledge base at its first page', async () => {
    const bases = renderBases(
      () => Promise.resolve(BASES),
      (_ref, page) => Promise.resolve(documentPage({ page, pageSize: 1, total: 9 })),
    )
    await screen.findByRole('button', { name: '第 1 页' })
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() => { expect(bases.documents).toHaveBeenLastCalledWith(REF_A, 2) })
    await choose('南昌知识库')
    await waitFor(() => { expect(bases.documents).toHaveBeenLastCalledWith(REF_B, 1) })
  })

  it.each([
    ['answers', (settle: PageSettle) => { settle.resolve(documentPage()) }],
    ['is refused', (settle: PageSettle) => { settle.reject(new Error('too late')) }],
  ])('ignores a listing that %s after the panel is gone', async (_label, finish) => {
    const settle = {} as PageSettle
    const bases = renderBases(
      () => Promise.resolve(BASES),
      () => new Promise((resolve, reject) => {
        settle.resolve = resolve
        settle.reject = reject
      }),
    )
    await screen.findByRole('status', { name: '正在读取文档' })
    bases.view.unmount()
    finish(settle)
    await settled()
    expect(screen.queryByText('运维手册')).toBeNull()
    expect(screen.queryByText('文档列表读取失败')).toBeNull()
  })
})

describe('searching the selected knowledge base', () => {
  async function submit(query: string): Promise<void> {
    const field = await screen.findByRole('searchbox', { name: '标题或内容' })
    fireEvent.change(field, { target: { value: query } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
  }

  it('groups ranked passages by document and opens the result even when it is outside the listed page', async () => {
    const source = { knowledgeRef: REF_A, knowledgeName: '临港知识库', title: '应急预案', truncated: false, score: 1 }
    const hit = { ...source, docRef: `${REF_A}/other`, text: '消防演练' }
    const search = vi.fn((_ref: string, query: string) => Promise.resolve({
      query, searched: BASES, truncated: true, passages: [
        hit, { ...hit, text: '演练要求', truncated: true }, { ...source, title: '', text: '外部资料' },
      ],
    }))
    const bases = renderBases(() => Promise.resolve(BASES), undefined, undefined, undefined, search)
    await submit('  演练  ')
    expect(search).toHaveBeenCalledExactlyOnceWith(REF_A, '演练')
    const matches = within(await screen.findByRole('table', { name: '匹配片段' }))
    expect(matches.getAllByRole('row')).toHaveLength(3)
    expect(matches.getByText('演练要求…')).toBeTruthy()
    expect(matches.getByText('未命名文档')).toBeTruthy()
    expect(matches.queryByRole('button', { name: '未命名文档' })).toBeNull()
    expect(screen.getByText('仅显示排名靠前的匹配片段')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: '文档分页' })).toBeNull()
    fireEvent.click(matches.getByRole('button', { name: '应急预案' }))
    expect(await screen.findByRole('tabpanel', { name: '应急预案' })).toBeTruthy()
    expect(bases.content).toHaveBeenCalledExactlyOnceWith(hit.docRef, expect.any(AbortSignal))
  })

  it('retries a failed query, distinguishes no matches, and returns to the previous page', async () => {
    const search = vi.fn<KnowledgeBasesPanelProps['search']>()
      .mockRejectedValueOnce(new Error('unreachable')).mockResolvedValue({ query: '演练', passages: [], searched: BASES, truncated: false })
    renderBases(() => Promise.resolve(BASES), (_ref, page) => Promise.resolve(documentPage({ page, pageSize: 1, total: 3 })),
      undefined, undefined, search)
    fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
    await waitFor(() => { expect(currentPage()).toBe('2') })
    await submit('演练')
    expect((await screen.findByRole('alert')).textContent).toBe('文档检索失败')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('没有找到匹配的内容')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回文档列表' }))
    await waitFor(() => { expect(currentPage()).toBe('2') })
  })

  it('discards pending searches on a cleared field or a change of base', async () => {
    const first = Promise.withResolvers<KnowledgeSearchView>()
    const second = Promise.withResolvers<KnowledgeSearchView>()
    const search = vi.fn<KnowledgeBasesPanelProps['search']>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    renderBases(() => Promise.resolve(BASES), undefined, undefined, undefined, search)
    await submit('应急')
    expect(screen.getByRole('status', { name: '正在检索文档' })).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: '标题或内容' }), { target: { value: '' } })
    expect(await screen.findByRole('table', { name: '文档列表' })).toBeTruthy()
    first.resolve({ query: '应急', searched: [], passages: [], truncated: false })
    await submit('应急')
    await choose('南昌知识库')
    second.resolve({ query: '应急', searched: [], passages: [], truncated: false })
    expect(await screen.findByRole('heading', { name: '南昌知识库' })).toBeTruthy()
    expect(screen.queryByText('没有找到匹配的内容')).toBeNull()
    expect(screen.getByRole('searchbox', { name: '标题或内容' })).toHaveProperty('value', '')
  })
})

describe('document preview tabs', () => {
  /** Open the first document. */
  async function open(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: '运维手册' }))
  }

  /** Every document the view chain was offered, in order. */
  const offered: DocumentViewOwnerProps[] = []

  /** A view chain whose one renderer claims Markdown text and PDF bytes, and passes on everything else. */
  const chain = ((_key: 'document.view', owner: DocumentViewOwnerProps, opts?: { fallback?: ReactNode }) => {
    offered.push(owner)
    const { fileName, content } = owner
    if (content.kind === 'text' && fileName.endsWith('.md')) return <div data-testid="rendered">{`markdown: ${content.text}`}</div>
    if (content.kind === 'bytes' && fileName.endsWith('.pdf')) return <div data-testid="rendered">{`pdf: ${String(content.data.length)} bytes`}</div>
    return opts?.fallback
  }) as DocumentPreviewProps['renderSlotChain']

  /** A byte answer for the first document. */
  function bytesContent(fileName: string, contentType: string, base64 = 'AQID'): Extract<KnowledgeDocumentContentView, { kind: 'bytes' }> {
    return { kind: 'bytes', docRef: `${REF_A}/doc-1`, fileName, contentType, base64 }
  }

  /** Object URLs the drawer created and revoked, over a stubbed URL factory. */
  function objectUrls() {
    const created: string[] = []
    const revoked: string[] = []
    const url = globalThis.URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown }
    url.createObjectURL = (blob: Blob) => {
      const href = `blob:${String(created.length)}#${blob.type}`
      created.push(href)
      return href
    }
    url.revokeObjectURL = (href: string) => { revoked.push(href) }
    onTestFinished(() => {
      delete url.createObjectURL
      delete url.revokeObjectURL
    })
    return { created, revoked }
  }

  beforeEach(() => { offered.length = 0 })

  it('asks for nothing until a document is opened', async () => {
    const bases = renderBases(() => Promise.resolve(BASES))
    expect(await screen.findByText('运维手册')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(bases.content).not.toHaveBeenCalled()
  })

  it('keeps the directory usable and reuses a tab across folder and space navigation', async () => {
    const bases = renderBases(() => Promise.resolve(BASES))
    await open()
    await screen.findByText('一级故障 30 分钟内响应。')
    await open()
    expect(screen.getAllByRole('tab')).toHaveLength(1)
    expect(bases.content).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '收起预览' }))
    expect(screen.queryByRole('tabpanel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /展开预览/u }))
    expect(bases.content).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '关闭 运维手册' }))
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('switches and closes independently by document reference, including equal titles', async () => {
    const bases = renderBases(() => Promise.resolve(BASES), () => Promise.resolve(documentPage({
      documents: [document(), document({ docRef: `${REF_A}/doc-2` })],
    })))
    const buttons = await screen.findAllByRole('button', { name: '运维手册' })
    fireEvent.click(buttons[0]!)
    fireEvent.click(buttons[1]!)
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    fireEvent.keyDown(tabs[1]!, { key: 'ArrowLeft' })
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tabs[0]!, { key: 'Delete' })
    expect(bases.content.mock.calls[0]![1].aborted).toBe(true)
    expect(bases.content.mock.calls[1]![1].aborted).toBe(false)
    fireEvent.keyDown(screen.getByRole('tab'), { key: 'Escape' })
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('resizes by keyboard and restores the split before closing the active tab', async () => {
    renderBases(() => Promise.resolve(BASES))
    await open()
    const divider = screen.getByRole('separator', { name: '调整预览宽度' })
    fireEvent.keyDown(divider, { key: 'ArrowRight' })
    expect(divider.getAttribute('aria-valuenow')).toBe('48')
    fireEvent.doubleClick(divider)
    expect(divider.getAttribute('aria-valuenow')).toBe('46')
    fireEvent.click(screen.getByRole('button', { name: '全屏' }))
    expect(screen.queryByRole('separator', { name: '调整预览宽度' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('tab'), { key: 'Escape' })
    expect(screen.getByRole('separator', { name: '调整预览宽度' })).toBeTruthy()
    expect(screen.getByRole('tabpanel')).toBeTruthy()
  })

  it('draws parsed text itself, says when it was cut, and offers no file to save', async () => {
    const bases = renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(textContent({ truncated: true })),
      chain,
    )
    await open()
    await waitFor(() => { expect(bases.content).toHaveBeenCalledWith(`${REF_A}/doc-1`, expect.any(AbortSignal)) })
    expect(await screen.findByText('一级故障 30 分钟内响应。')).toBeTruthy()
    expect(screen.getByText('文档较长，这里只显示解析出的前一部分文本')).toBeTruthy()
    // A PDF's parsed text is not the PDF: no renderer claims it.
    expect(offered.at(-1)).toEqual({ fileName: '运维手册.pdf', content: { kind: 'text', text: '一级故障 30 分钟内响应。' } })
    expect(screen.queryByTestId('rendered')).toBeNull()
    expect(screen.getByRole('button', { name: '复制内容' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '下载原文件' })).toBeNull()
  })

  it('offers a Markdown file served as bytes to its renderer as text, and keeps the file to save', async () => {
    objectUrls()
    renderBases(
      () => Promise.resolve(BASES), undefined,
      // "# 标题" in base64, so the decode path is what is being read here.
      () => Promise.resolve(bytesContent('说明.md', 'text/markdown; charset=utf-8', 'IyDmoIfpopg=')),
      chain,
    )
    await open()
    expect((await screen.findByTestId('rendered')).textContent).toBe('markdown: # 标题')
    expect(screen.getByRole('button', { name: '复制内容' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy()
  })

  it('draws a text file no renderer claims as it was served', async () => {
    objectUrls()
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('说明.txt', 'text/plain; charset=utf-8', 'IyDmoIfpopg=')),
      chain,
    )
    await open()
    expect(await screen.findByText('# 标题')).toBeTruthy()
    expect(screen.queryByTestId('rendered')).toBeNull()
  })

  it('offers a PDF to its renderer as the complete file', async () => {
    const urls = objectUrls()
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('运维手册.pdf', 'application/pdf')),
      chain,
    )
    await open()
    expect((await screen.findByTestId('rendered')).textContent).toBe('pdf: 3 bytes')
    expect(offered.at(-1)).toEqual({ fileName: '运维手册.pdf', content: { kind: 'bytes', data: new Uint8Array([1, 2, 3]) } })
    // A file with no text has nothing to copy, but is still a file to save.
    expect(screen.queryByRole('button', { name: '复制内容' })).toBeNull()
    expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy()
    expect(urls.created).toEqual(['blob:0#application/pdf'])
  })

  it('offers Word pages to the PDF viewer while keeping the original file for download', async () => {
    const urls = objectUrls()
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve({ ...bytesContent('报告.doc', 'application/msword'), previewPdf: 'BAUG' }),
      chain,
    )
    await open()
    await screen.findByTestId('rendered')
    expect(offered.at(-1)).toEqual({ fileName: '报告.doc.pdf', content: { kind: 'bytes', data: new Uint8Array([4, 5, 6]) } })
    expect(urls.created).toEqual(['blob:0#application/msword'])
  })

  it('shows the recorded citation on failure and locates it in the converted Word file after retry', async () => {
    const urls = objectUrls()
    const content = vi.fn<DocumentPreviewProps['content']>().mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue({ ...bytesContent('报告.doc', 'application/msword'), previewPdf: 'BAUG' })
    render(<DocumentPreview title="报告.doc" docRef={`${REF_A}/doc-1`} content={content} t={t}
      citation={{ quote: 'Example', excerpt: <span>Recorded passage</span> }} renderSlotChain={chain} />)
    expect(await screen.findByText('Recorded passage')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重新读取文件' }))
    await screen.findByTestId('rendered')
    expect(offered.at(-1)).toMatchObject({ fileName: '报告.doc.pdf', highlight: 'Example' })
    expect(urls.created).toEqual(['blob:0#application/msword'])
    expect(screen.queryByText('Recorded passage')).toBeNull()
  })

  it('draws an image itself from an object URL, and revokes it with the drawer', async () => {
    const urls = objectUrls()
    const bases = renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('图.png', 'image/png')),
      chain,
    )
    await open()
    expect((await screen.findByRole('img', { name: '图.png' })).getAttribute('src')).toBe(urls.created[0])
    // The URL goes away with the drawer: one that outlived it would keep the
    // file readable from a page that is no longer showing it.
    bases.view.unmount()
    expect(urls.revoked).toEqual(urls.created)
  })

  it('says a file nothing can draw cannot be shown here, and still offers the file', async () => {
    objectUrls()
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('报告.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
      chain,
    )
    await open()
    expect(await screen.findByText('这里还不能显示这种文件，可以下载后查看')).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy()
  })

  it('shows and copies the extracted text of an unclaimed file while keeping its original download', async () => {
    objectUrls()
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    onTestFinished(() => { Reflect.deleteProperty(navigator, 'clipboard') })
    const parsed = vi.fn(async () => ({ text: '设备清单与交接流程', truncated: true }))
    renderBases(() => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('报告.docx', 'application/octet-stream')), chain, undefined, undefined, parsed)
    await open()
    expect(await screen.findByText('设备清单与交接流程')).toBeTruthy()
    expect(screen.getByText('文档较长，这里只显示解析出的前一部分文本')).toBeTruthy()
    expect(parsed).toHaveBeenCalledExactlyOnceWith(`${REF_A}/doc-1`)
    fireEvent.click(await screen.findByRole('button', { name: '复制内容' }))
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith('设备清单与交接流程') })
    expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy()
  })

  it('can retry extracted text and keep the download when the source has no text', async () => {
    objectUrls()
    const parsed = vi.fn<NonNullable<KnowledgeBasesPanelProps['parsedText']>>()
      .mockRejectedValueOnce(new Error('temporary')).mockResolvedValueOnce(null)
    renderBases(() => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('报告.docx', 'application/octet-stream')), chain, undefined, undefined, parsed)
    await open()
    await screen.findByText('解析正文读取失败，可重试或下载原文件')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('这份文档暂无解析正文，可下载原文件查看')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '复制内容' })).toBeNull()
    expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy()
    expect(parsed).toHaveBeenCalledTimes(2)
  })

  it('saves the served file under its own name', async () => {
    const urls = objectUrls()
    const saved: { href: string; download: string }[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ href: this.getAttribute('href') ?? '', download: this.download })
    })
    onTestFinished(() => { click.mockRestore() })
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.resolve(bytesContent('运维手册.pdf', 'application/pdf')),
      chain,
    )
    await open()
    fireEvent.click(await screen.findByRole('button', { name: '下载原文件' }))
    expect(saved).toEqual([{ href: urls.created[0], download: '运维手册.pdf' }])
  })

  it('copies the text, says so for a moment, and says nothing when the host refuses', async () => {
    const accepted: string[] = []
    let refuse = false
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          if (refuse) return Promise.reject(new Error('denied'))
          accepted.push(text)
          return Promise.resolve()
        },
      },
    })
    onTestFinished(() => { Reflect.deleteProperty(navigator, 'clipboard') })
    renderBases(() => Promise.resolve(BASES))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: '复制内容' }))
    expect(await screen.findByRole('button', { name: '已复制' })).toBeTruthy()
    expect(accepted).toEqual(['一级故障 30 分钟内响应。'])
    expect(await screen.findByRole('button', { name: '复制内容' }, { timeout: 2000 })).toBeTruthy()
    refuse = true
    fireEvent.click(screen.getByRole('button', { name: '复制内容' }))
    await settled()
    expect(screen.queryByRole('button', { name: '已复制' })).toBeNull()
  })

  it('reports a read it could not complete, and offers only to close', async () => {
    renderBases(
      () => Promise.resolve(BASES), undefined,
      () => Promise.reject(new Error('refused')),
    )
    await open()
    expect(await screen.findByText('文档内容读取失败')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '复制内容' })).toBeNull()
    expect(screen.queryByRole('button', { name: '下载原文件' })).toBeNull()
  })

  it('keeps the open document when another knowledge base is opened', async () => {
    renderBases(() => Promise.resolve(BASES))
    await open()
    await screen.findByText('一级故障 30 分钟内响应。')
    await choose('南昌知识库')
    expect(screen.getByRole('tabpanel')).toBeTruthy()
  })

  it.each([
    ['answers', (settle: ContentSettle) => { settle.resolve(textContent()) }],
    ['is refused', (settle: ContentSettle) => { settle.reject(new Error('too late')) }],
  ])('ignores a read that %s after the drawer is gone', async (_label, finish) => {
    const settle = {} as ContentSettle
    const bases = renderBases(
      () => Promise.resolve(BASES), undefined,
      () => new Promise((resolve, reject) => {
        settle.resolve = resolve
        settle.reject = reject
      }),
    )
    await open()
    bases.view.unmount()
    expect(bases.content.mock.calls[0]![1].aborted).toBe(true)
    finish(settle)
    await settled()
    expect(screen.queryByText('一级故障 30 分钟内响应。')).toBeNull()
    expect(screen.queryByText('文档内容读取失败')).toBeNull()
  })
})
