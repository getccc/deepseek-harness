// The assembled document browser uses the real Host Remote over an authorized fixture directory.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  Knowledge, KnowledgeDocRef, KnowledgeRef,
  type KnowledgeBaseEntry, type KnowledgeDocumentContent, type KnowledgeDocumentPage,
  type KnowledgeDocumentRequest, type KnowledgeDocumentsRequest, type KnowledgeSearchRequest, type KnowledgeSearchResult,
} from '@deepseek-ai/dsh-knowledge'
import { excelFixture } from '../../../packages/client/ui-sidebar-documentpreview/tests/excel-fixture.ts'
import { pdfFixture } from '../../../packages/client/ui-sidebar-documentpreview/tests/pdf-fixture.ts'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { saveFailureShot } from './support.ts'

const SLIDES = new URL('./fixtures/office/preview.ppt', import.meta.url)
const WORD = new URL('../../../packages/bundle/web-app/tests/fixtures/document-conversion.docx', import.meta.url)
const OVERLAY = fileURLToPath(new URL('./knowledge-panels.overlay.yml', import.meta.url))
const EXPECTED = new URL('./expected/knowledge-panels/documents.expected.md', import.meta.url)
const ANCHORS = [fileURLToPath(new URL('../../../packages/bundle/team/package.json', import.meta.url))]

const LINGANG = KnowledgeRef('weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266')
const NANCHANG = KnowledgeRef('weknora:prod:08f25606-8876-49cc-b509-70e84828db08')

/** Catalog, paged documents, and original files served by the test Control Plane. */
class FixtureKnowledge extends Knowledge {
  validOriginal = true

  catalog(): Promise<readonly KnowledgeBaseEntry[]> {
    return Promise.resolve([
      {
        ref: LINGANG, displayName: '临港智慧园区知识库', description: '园区运维、安防与应急预案', kind: 'document',
        documentCount: 190, createdAt: Date.parse('2026-09-01T06:59:39Z'),
      },
      // Older Control Planes omit the catalog count and creation time.
      { ref: NANCHANG, displayName: '南昌制造基地知识库', description: '', kind: 'document' },
    ])
  }

  folders(ref: KnowledgeRef): Promise<readonly string[]> {
    return Promise.resolve(ref === LINGANG
      ? ['运维资料', '运维资料/应急预案', '设备管理', '归档']
      : ['生产规范', ...Array.from({ length: 124 }, (_, index) => `归档资料${index + 1}`)])
  }

  documents(request: KnowledgeDocumentsRequest): Promise<KnowledgeDocumentPage> {
    const first = [
      { id: 'doc-1', path: '运维资料', title: '园区运维手册 v3', description: '园区一级、二级故障的响应时限、处置流程与值班交接要求，覆盖供配电、暖通与安防三类系统。', fileName: '园区运维手册v3.pdf', fileType: 'pdf', byteSize: 2_340_000, state: 'ready' as const, day: '2026-09-12T02:00:00Z' },
      { id: 'doc-3', path: '运维资料/应急预案', title: '2026 年度应急演练实施方案', description: '年度应急演练的组织分工、场景设计与评估标准，包含消防、电力中断、危化品泄漏三类场景。', fileName: '应急演练实施方案.md', fileType: 'md', byteSize: 12_400, state: 'ready' as const, day: '2026-09-10T02:00:00Z' },
      { id: 'doc-4', path: '设备管理', title: '门禁设备台账', description: '', fileName: '门禁设备台账.xlsx', fileType: 'xlsx', byteSize: 240_000, state: 'processing' as const, day: '2026-09-08T02:00:00Z' },
    ]
    // The Lingang base reports 190 documents at 20 a page, so the pager has
    // ten pages and folds a run of them; each page carries the same three rows
    // under its own ids.
    const rows = request.ref === LINGANG
      ? first.map(row => ({ ...row, id: `${row.id}-p${String(request.page ?? 1)}` }))
      : [{ id: 'doc-9', path: '生产规范', title: '产线交接规范', description: '南昌基地产线换班时的设备状态确认、异常记录与责任交接流程。', fileName: '产线交接规范.docx', fileType: 'docx', byteSize: 54_000, state: 'ready' as const, day: '2026-09-11T02:00:00Z' }]
    if (request.page === 2 && request.ref === LINGANG) {
      rows.push({ ...first[0]!, id: 'doc-5-p2', title: '培训课件', fileName: '培训课件.ppt', fileType: 'ppt' })
    }
    const folder = request.folder
    const matching = folder === undefined ? rows : rows.filter(row => row.path === folder.path &&
      (row.title.includes(folder.keyword ?? '') || row.fileName.includes(folder.keyword ?? '')))
    return Promise.resolve({
      ref: request.ref,
      documents: matching.map(row => ({
        docRef: KnowledgeDocRef(`${request.ref}/${row.id}`),
        ref: request.ref,
        title: row.title,
        description: row.description,
        fileName: row.fileName,
        fileType: row.fileType,
        byteSize: row.byteSize,
        state: row.state,
        updatedAt: Date.parse(row.day),
      })),
      page: request.page ?? 1,
      pageSize: 20,
      total: request.ref === LINGANG && folder === undefined ? 190 : matching.length,
    })
  }

  documentContent(request: KnowledgeDocumentRequest): Promise<KnowledgeDocumentContent> {
    // The manual is a PDF and the drill plan a Markdown file, each served as
    // its original bytes the way a Control Plane serves a file under its bound.
    if (request.docRef.includes('/doc-1-')) {
      return Promise.resolve({
        kind: 'bytes', docRef: request.docRef, fileName: '园区运维手册v3.pdf', contentType: 'application/pdf', bytes: pdfFixture(),
      })
    }
    if (request.docRef.includes('/doc-5-')) {
      return readFile(SLIDES).then(bytes => ({
        kind: 'bytes', docRef: request.docRef, fileName: '培训课件.ppt', contentType: 'application/vnd.ms-powerpoint', bytes,
      }))
    }
    if (request.docRef.includes('/doc-4-')) {
      return excelFixture().then(bytes => ({
        kind: 'bytes', docRef: request.docRef, fileName: '门禁设备台账.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes,
      }))
    }
    if (request.docRef === `${NANCHANG}/doc-9`) {
      const fileName = '产线交接规范.docx'
      if (request.maxBytes === 0) {
        return Promise.resolve({ kind: 'text', docRef: request.docRef, fileName, text: 'Office preview ready', truncated: false })
      }
      if (!this.validOriginal) {
        return Promise.resolve({ kind: 'bytes', docRef: request.docRef, fileName, contentType: 'application/octet-stream', bytes: new Uint8Array([0, 1, 2, 3]) })
      }
      return readFile(WORD).then(bytes => ({
        kind: 'bytes', docRef: request.docRef, fileName, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes,
      }))
    }
    return Promise.resolve({
      kind: 'bytes',
      docRef: request.docRef,
      fileName: '应急演练实施方案.md',
      contentType: 'text/markdown; charset=utf-8',
      bytes: new TextEncoder().encode('# 2026 年度应急演练实施方案\n\n演练覆盖消防、电力中断、危化品泄漏三类场景。\n\n> 每季度至少组织一次综合演练。\n'),
    })
  }

  async search(request: KnowledgeSearchRequest): Promise<KnowledgeSearchResult> {
    expect(request.scope).toEqual({ mode: 'selected', refs: [LINGANG] })
    return {
      query: request.query,
      searched: (await this.catalog()).filter(base => base.ref === LINGANG),
      passages: [{
        ref: LINGANG, docRef: KnowledgeDocRef(`${LINGANG}/doc-3-p1`), title: '2026 年度应急演练实施方案',
        text: '每季度至少组织一次综合演练。', truncated: false, score: 0.95,
      }],
      truncated: false,
    }
  }
}

describe('web e2e: knowledge panels', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: OVERLAY, extraInstallAnchors: ANCHORS })
    await scaffold.ctx.plugin(FixtureKnowledge).await()
    browser = await chromium.launch()
    page = await browser.newPage({
      viewport: { width: 1500, height: 940 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 180_000)

  afterAll(async () => {
    await page?.close()
    await browser?.close()
    await scaffold?.close()
  })

  it('browses spaces, their folders and the documents inside each folder', async () => {
    onTestFailed(async () => { await saveFailureShot(page, 'knowledge-panels-browse') })
    const panels = page.getByRole('navigation', { name: '全局面板' })
    await panels.getByRole('button', { name: '知识库检索', exact: true }).click()
    const region = page.getByRole('region', { name: '知识库检索', exact: true })
    await region.getByRole('heading', { name: '知识库检索', level: 1 }).waitFor()
    expect(await panels.getByRole('button', { name: '知识检索', exact: true }).count()).toBe(0)
    await panels.getByRole('button', { name: '更多', exact: true }).click()
    const more = page.getByRole('menu')
    await more.waitFor()
    expect(await more.getByRole('menuitem', { name: '知识检索', exact: true }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await more.waitFor({ state: 'hidden' })
    const directory = region.getByRole('navigation', { name: '团队知识空间' })
    await directory.getByRole('button', { name: '临港智慧园区知识库' }).waitFor()
    await directory.getByRole('button', { name: '南昌制造基地知识库' }).waitFor()
    await region.getByRole('heading', { name: '临港智慧园区知识库' }).waitFor()
    await region.getByText('创建于 2026-09-01').waitFor()
    const table = region.getByRole('table', { name: '文档列表' })
    await table.getByText('解析中').waitFor()
    expect(await table.getByText('可检索', { exact: true }).count()).toBe(2)
    const folders = region.getByRole('navigation', { name: '文件夹' })
    await folders.getByRole('button', { name: '运维资料/应急预案' }).waitFor()
    const desktopDirectory = (await directory.boundingBox())!
    const desktopFolders = (await folders.boundingBox())!
    expect(desktopFolders.x).toBeGreaterThanOrEqual(desktopDirectory.x + desktopDirectory.width)
    expect((await table.boundingBox())!.x).toBeGreaterThanOrEqual(desktopFolders.x + desktopFolders.width)
    await compareOrRefreshGolden(fileURLToPath(EXPECTED), await region.ariaSnapshot(), webSnapshotMode())
    const baseEdge = region.getByRole('separator', { name: '调整知识库宽度' })
    const folderEdge = region.getByRole('separator', { name: '调整文件夹宽度' })
    const sharedEdge = region.getByRole('separator', { name: '调整知识库和文件夹宽度' })
    async function dragColumn(handle: Locator, distance: number) {
      const box = (await handle.boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + distance, y, { steps: 6 })
      await page.mouse.up()
    }
    expect(await sharedEdge.isVisible()).toBe(false)
    await dragColumn(baseEdge, 76)
    const wider = (await directory.boundingBox())!.width
    expect(wider).toBeGreaterThan(desktopDirectory.width + 70)
    expect((await folders.boundingBox())!.width).toBeCloseTo(desktopFolders.width, 0)
    await dragColumn(folderEdge, 72)
    expect((await folders.boundingBox())!.width).toBeGreaterThan(desktopFolders.width + 65)
    expect((await directory.boundingBox())!.width).toBe(wider)
    await folderEdge.press('End')
    expect((await table.boundingBox())!.width).toBeGreaterThan(320)
    await folderEdge.dblclick()
    await baseEdge.dblclick()
    expect(await directory.boundingBox()).toEqual(desktopDirectory)
    expect(await folders.boundingBox()).toEqual(desktopFolders)
    const summary = region.locator('tbody details').first()
    await summary.locator('summary').click()
    expect(await summary.getAttribute('open')).not.toBeNull()
    await summary.locator('summary').press('Enter')
    expect(await summary.getAttribute('open')).toBeNull()
    const pager = page.getByRole('navigation', { name: '文档分页' })
    await pager.getByText('共 190 篇').waitFor()
    expect(await pager.getByRole('button', { name: '上一页' }).isDisabled()).toBe(true)
    expect(await pager.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current')).toBe('page')
    await pager.getByRole('button', { name: '第 10 页' }).click()
    await expect.poll(async () => await pager.getByRole('button', { name: '第 10 页' }).getAttribute('aria-current')).toBe('page')
    expect(await pager.getByRole('button', { name: '下一页' }).isDisabled()).toBe(true)
    await pager.getByRole('button', { name: '第 1 页' }).click()
    await expect.poll(async () => await pager.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current')).toBe('page')

    await baseEdge.press('ArrowRight')
    await folderEdge.press('ArrowRight')
    const baseWidth = (await directory.boundingBox())!.width
    const folderWidth = (await folders.boundingBox())!.width
    // A document opens in the pane beside the list, drawn by the renderer
    // registered for its kind: Markdown as a document, a PDF as its pages.
    await page.getByRole('button', { name: /2026 年度应急演练实施方案/u }).click()
    const plan = page.getByRole('tabpanel', { name: '2026 年度应急演练实施方案' })
    const markdown = plan.locator('[data-document-markdown]')
    await markdown.getByRole('heading', { name: '2026 年度应急演练实施方案' }).waitFor({ timeout: 15_000 })
    await markdown.locator('blockquote', { hasText: '每季度至少组织一次综合演练。' }).waitFor()
    await plan.getByRole('button', { name: '复制内容' }).waitFor()
    await plan.getByRole('button', { name: '下载原文件' }).waitFor()

    await page.getByRole('button', { name: /园区运维手册 v3/u }).click()
    const manual = page.getByRole('tabpanel', { name: '园区运维手册 v3' })
    await manual.getByRole('img', { name: 'PDF 第 1 页', exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
    expect(await manual.locator('[data-pdf-page]').count()).toBe(2)
    // The reader owns the full width and the bottom edge of the pane.
    const panelBox = (await manual.boundingBox())!
    const frameBox = (await manual.locator('[data-document-zoom-frame]').boundingBox())!
    expect(panelBox.y + panelBox.height - (frameBox.y + frameBox.height)).toBeLessThanOrEqual(1)
    expect(panelBox.width - frameBox.width).toBeLessThanOrEqual(2)
    await page.mouse.move(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height - 8)
    const zoomControls = manual.locator('[data-document-zoom-visible]')
    await zoomControls.waitFor()
    await expect.poll(async () => {
      const controlsBox = (await zoomControls.boundingBox())!
      return controlsBox.y + controlsBox.height
    }).toBeLessThanOrEqual(panelBox.y + panelBox.height)
    expect(await manual.getByRole('button', { name: '复制内容' }).count()).toBe(0)

    await table.getByRole('button', { name: '门禁设备台账' }).click()
    const workbook = page.getByRole('tabpanel', { name: '门禁设备台账' })
    const excel = workbook.locator('[data-excel-preview]')
    await excel.locator('.luckysheet-sheets-item-name').getByText('季度预算', { exact: true }).waitFor()
    await excel.locator('.luckysheet-sheets-item-name').getByText('公式与格式', { exact: true }).click()
    await excel.locator('.fortune-sheet-overlay').click({ position: { x: 140, y: 30 } })
    await expect.poll(() => excel.locator('.fortune-fx-input').innerText()).toBe('46281')
    const pane = page.getByRole('complementary', { name: '文档预览' })
    const divider = page.getByRole('separator', { name: '调整预览宽度' })
    const edge = (await divider.boundingBox())!
    const start = (await pane.boundingBox())!
    await page.mouse.move(edge.x + edge.width / 2, edge.y + 100)
    await page.mouse.down()
    await page.mouse.move(edge.x - 80, edge.y + 100, { steps: 6 })
    await page.mouse.up()
    expect((await pane.boundingBox())!.width).toBeGreaterThan(start.width + 60)
    await table.getByRole('button', { name: '园区运维手册 v3' }).click()
    await manual.waitFor()
    expect(await pane.getByRole('tab').count()).toBe(3)
    await pane.getByRole('tab', { name: '门禁设备台账' }).click()
    await pane.getByRole('button', { name: '全屏', exact: true }).click()
    expect(await pane.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
    await page.keyboard.press('Escape')
    await divider.waitFor()
    await sharedEdge.press('ArrowLeft')
    const sharedWidth = (await directory.boundingBox())!.width
    await pane.getByRole('button', { name: '收起预览' }).click()
    expect((await directory.boundingBox())!.width).toBe(baseWidth)
    expect((await folders.boundingBox())!.width).toBe(folderWidth)
    await page.getByRole('button', { name: /展开预览/u }).click()
    expect((await directory.boundingBox())!.width).toBe(sharedWidth)
    await sharedEdge.dblclick()
    expect(await excel.locator('.fortune-fx-input').innerText()).toBe('46281')
    for (const title of ['门禁设备台账', '园区运维手册 v3', '2026 年度应急演练实施方案']) {
      await pane.getByRole('button', { name: '关闭 ' + title }).click()
    }
    await workbook.waitFor({ state: 'hidden' })
    await baseEdge.dblclick()
    await folderEdge.dblclick()

    await pager.getByRole('button', { name: '第 2 页' }).click()
    await table.getByRole('button', { name: '培训课件' }).click()
    await pane.getByRole('img', { name: 'PDF 第 1 页', exact: true }).waitFor({ timeout: 30_000 })
    await pane.getByRole('tab', { name: '培训课件' }).press('Delete')
    await pager.getByRole('button', { name: '第 1 页' }).click()
    const query = region.getByRole('searchbox', { name: '标题或内容' })
    await query.fill('综合演练')
    await query.press('Enter')
    const matches = region.getByRole('table', { name: '匹配片段' })
    await matches.getByText('每季度至少组织一次综合演练。').waitFor()
    await matches.getByRole('button', { name: '2026 年度应急演练实施方案' }).click()
    await plan.getByRole('heading', { name: '2026 年度应急演练实施方案', level: 1 }).waitFor()
    await page.keyboard.press('Escape')
    await plan.waitFor({ state: 'hidden' })
    await region.getByRole('button', { name: '返回文档列表' }).click()
    await table.waitFor()

    await folders.getByRole('button', { name: '运维资料', exact: true }).click()
    await table.getByRole('button', { name: '园区运维手册 v3' }).waitFor()
    await pager.getByText('共 1 篇').waitFor()
    expect(await table.getByRole('row').count()).toBe(2)
    await folders.getByRole('button', { name: '运维资料/应急预案' }).click()
    await table.getByRole('button', { name: '2026 年度应急演练实施方案' }).waitFor()
    expect(await table.getByRole('button', { name: '园区运维手册 v3' }).count()).toBe(0)
    await compareOrRefreshGolden(fileURLToPath(new URL('folder.expected.md', EXPECTED)), await region.ariaSnapshot(), webSnapshotMode())
    const folderQuery = region.getByRole('searchbox', { name: '标题或文件名' })
    await folderQuery.fill('门禁')
    await folderQuery.press('Enter')
    await region.getByText('没有找到匹配的内容').waitFor()
    await folders.getByRole('button', { name: '归档' }).click()
    await region.getByText('这个文件夹里没有文档').waitFor()
    await folders.getByRole('button', { name: '运维资料', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await table.getByRole('button', { name: '园区运维手册 v3' }).waitFor()
    const compactDirectory = (await directory.boundingBox())!
    const compactFolders = (await folders.boundingBox())!
    expect((await table.boundingBox())!.y).toBeGreaterThanOrEqual(Math.max(
      compactDirectory.y + compactDirectory.height, compactFolders.y + compactFolders.height,
    ))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    expect(await baseEdge.isVisible()).toBe(false)
    expect(await folderEdge.isVisible()).toBe(false)
    await dragColumn(sharedEdge, -34)
    expect((await directory.boundingBox())!.width).toBeLessThan(compactDirectory.width - 30)
    expect((await folders.boundingBox())!.width).toBeGreaterThan(compactFolders.width + 30)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    const clipped = directory.getByRole('button', { name: '临港智慧园区知识库' })
    expect(await clipped.getAttribute('title')).toBe('临港智慧园区知识库')
    expect(await clipped.locator('span').last().evaluate(element =>
      element.scrollWidth > element.clientWidth && getComputedStyle(element).textOverflow === 'ellipsis',
    )).toBe(true)
    await sharedEdge.dblclick()
    expect((await directory.boundingBox())!.width).toBe(compactDirectory.width)
    const filter = directory.getByRole('searchbox', { name: '搜索知识库' })
    await filter.fill('制造')
    expect(await directory.getByRole('button', { name: '临港智慧园区知识库' }).count()).toBe(0)
    await directory.getByRole('button', { name: '南昌制造基地知识库' }).click()
    await folders.getByRole('button', { name: '生产规范' }).waitFor()
    expect(await folders.getByRole('button', { name: '运维资料' }).count()).toBe(0)
    expect(await folders.getByRole('button', { name: '全部文档' }).getAttribute('aria-current')).toBe('true')
    await folders.getByRole('button', { name: '生产规范' }).click()
    await pager.getByText('共 1 篇').waitFor()
    await table.getByRole('button', { name: '产线交接规范' }).click()
    const word = page.getByRole('tabpanel', { name: '产线交接规范' })
    await word.getByRole('img', { name: 'PDF 第 1 页', exact: true }).waitFor({ timeout: 30_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await word.getByText('Office preview ready').waitFor()
    // Long folder lists must scroll inside the directory after the preview collapses.
    for (const width of [390, 1280, 1920]) {
      await page.setViewportSize({ width, height: 820 })
      await pane.getByRole('button', { name: '收起预览' }).click()
      const restore = region.getByRole('button', { name: /展开预览/u })
      await restore.waitFor()
      const list = folders.getByRole('list')
      expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
      for (const item of [restore, directory, folders, table.getByRole('button', { name: '产线交接规范' }), pager]) {
        const box = (await item.boundingBox())!
        expect(box.height).toBeGreaterThan(0)
        expect(box.y).toBeGreaterThanOrEqual(0)
        expect(box.y + box.height).toBeLessThanOrEqual(820)
      }
      await restore.click()
      await word.getByRole('img', { name: 'PDF 第 1 页', exact: true }).waitFor()
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const downloading = page.waitForEvent('download')
    await word.getByRole('button', { name: '下载原文件' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toBe('产线交接规范.docx')
    expect(await readFile(await download.path())).toEqual(await readFile(WORD))
    await compareOrRefreshGolden(fileURLToPath(new URL('word-document.expected.md', EXPECTED)), await word.ariaSnapshot(), webSnapshotMode())
    await page.keyboard.press('Escape')
    await word.waitFor({ state: 'hidden' })
    expect(await folders.getByRole('button', { name: '生产规范' }).getAttribute('aria-current')).toBe('true')

    // A corrupt original still has an independent source-text preview.
    const fixture = scaffold.ctx.knowledge
    if (!(fixture instanceof FixtureKnowledge)) throw new Error('Missing knowledge fixture')
    fixture.validOriginal = false
    await table.getByRole('button', { name: '产线交接规范' }).click()
    await word.getByRole('button', { name: '复制内容' }).waitFor()
    await compareOrRefreshGolden(fileURLToPath(new URL('parsed-document.expected.md', EXPECTED)), await word.ariaSnapshot(), webSnapshotMode())
    await page.keyboard.press('Escape')
    await word.waitFor({ state: 'hidden' })
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 120_000)
})
