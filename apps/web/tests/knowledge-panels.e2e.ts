// The assembled document browser uses the real Host Remote over an authorized fixture directory.
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  Knowledge, KnowledgeDocRef, KnowledgeRef,
  type KnowledgeBaseEntry, type KnowledgeDocumentContent, type KnowledgeDocumentPage,
  type KnowledgeDocumentRequest, type KnowledgeDocumentsRequest,
} from '@deepseek-ai/dsh-knowledge'
import { pdfFixture } from '../../../packages/client/ui-sidebar-documentpreview/tests/pdf-fixture.ts'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { saveFailureShot } from './support.ts'

const OVERLAY = fileURLToPath(new URL('./knowledge-panels.overlay.yml', import.meta.url))
const ANCHORS = [fileURLToPath(new URL('../../../packages/bundle/team/package.json', import.meta.url))]

const LINGANG = KnowledgeRef('weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266')
const NANCHANG = KnowledgeRef('weknora:prod:08f25606-8876-49cc-b509-70e84828db08')

/** Catalog, paged documents, and original files served by the test Control Plane. */
class FixtureKnowledge extends Knowledge {
  catalog(): Promise<readonly KnowledgeBaseEntry[]> {
    return Promise.resolve([
      {
        ref: LINGANG, displayName: '临港智慧园区知识库', description: '园区运维、安防与应急预案', kind: 'document',
        documentCount: 3, createdAt: Date.parse('2026-09-01T06:59:39Z'),
      },
      // No count and no creation time: what a Control Plane older than those
      // fields answers, and the card has to leave its footer out.
      { ref: NANCHANG, displayName: '南昌制造基地知识库', description: '', kind: 'document' },
    ])
  }

  documents(request: KnowledgeDocumentsRequest): Promise<KnowledgeDocumentPage> {
    const first = [
      { id: 'doc-1', title: '园区运维手册 v3', description: '园区一级、二级故障的响应时限、处置流程与值班交接要求，覆盖供配电、暖通与安防三类系统。', fileName: '园区运维手册v3.pdf', fileType: 'pdf', byteSize: 2_340_000, state: 'ready' as const, day: '2026-09-12T02:00:00Z' },
      { id: 'doc-3', title: '2026 年度应急演练实施方案', description: '年度应急演练的组织分工、场景设计与评估标准，包含消防、电力中断、危化品泄漏三类场景。', fileName: '应急演练实施方案.md', fileType: 'md', byteSize: 12_400, state: 'ready' as const, day: '2026-09-10T02:00:00Z' },
      { id: 'doc-4', title: '门禁设备台账', description: '', fileName: '门禁设备台账.xlsx', fileType: 'xlsx', byteSize: 240_000, state: 'processing' as const, day: '2026-09-08T02:00:00Z' },
    ]
    // The Lingang base reports 190 documents at 20 a page, so the pager has
    // ten pages and folds a run of them; each page carries the same three rows
    // under its own ids.
    const rows = request.ref === LINGANG
      ? first.map(row => ({ ...row, id: `${row.id}-p${String(request.page ?? 1)}` }))
      : [{ id: 'doc-9', title: '产线交接规范', description: '南昌基地产线换班时的设备状态确认、异常记录与责任交接流程。', fileName: '产线交接规范.docx', fileType: 'docx', byteSize: 54_000, state: 'ready' as const, day: '2026-09-11T02:00:00Z' }]
    return Promise.resolve({
      ref: request.ref,
      documents: rows.map(row => ({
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
      total: request.ref === LINGANG ? 190 : rows.length,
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
    return Promise.resolve({
      kind: 'bytes',
      docRef: request.docRef,
      fileName: '应急演练实施方案.md',
      contentType: 'text/markdown; charset=utf-8',
      bytes: new TextEncoder().encode('# 2026 年度应急演练实施方案\n\n演练覆盖消防、电力中断、危化品泄漏三类场景。\n\n> 每季度至少组织一次综合演练。\n'),
    })
  }

  search(): Promise<never> {
    throw new Error('Document browsing requested a ranked search')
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

  it('lists the authorized knowledge bases, the documents in one, and one document', async () => {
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
    await page.getByText('临港智慧园区知识库').waitFor({ timeout: 15_000 })
    await page.getByText('南昌制造基地知识库').waitFor()
    await page.getByText('你有权限的知识库，点击卡片查看其中的文档').waitFor()
    await page.getByText('3 篇文档').waitFor()
    await page.getByText('创建于 2026-09-01').waitFor()

    await page.getByRole('button', { name: /临港智慧园区知识库/u }).click()
    await page.getByText('园区运维手册 v3').waitFor({ timeout: 15_000 })
    // What a member acts on: a state only when it is not the ordinary one, the
    // size, and how far the list goes — all read from the answer.
    await page.getByText('解析中').waitFor()
    expect(await page.getByText('可检索').count()).toBe(0)
    const pager = page.getByRole('navigation', { name: '文档分页' })
    await pager.getByText('共 190 篇').waitFor()
    expect(await pager.getByRole('button', { name: '上一页' }).isDisabled()).toBe(true)
    expect(await pager.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current')).toBe('page')
    await pager.getByRole('button', { name: '第 10 页' }).click()
    await expect.poll(async () => await pager.getByRole('button', { name: '第 10 页' }).getAttribute('aria-current')).toBe('page')
    expect(await pager.getByRole('button', { name: '下一页' }).isDisabled()).toBe(true)
    await pager.getByRole('button', { name: '第 1 页' }).click()
    await expect.poll(async () => await pager.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current')).toBe('page')

    // A document opens in the drawer beside the list, drawn by the renderer
    // registered for its kind: Markdown as a document, a PDF as its pages.
    await page.getByRole('button', { name: /2026 年度应急演练实施方案/u }).click()
    const drawer = page.getByRole('dialog', { name: '2026 年度应急演练实施方案' })
    const markdown = drawer.locator('[data-document-markdown]')
    await markdown.getByRole('heading', { name: '2026 年度应急演练实施方案' }).waitFor({ timeout: 15_000 })
    await markdown.locator('blockquote', { hasText: '每季度至少组织一次综合演练。' }).waitFor()
    await drawer.getByRole('button', { name: '复制内容' }).waitFor()
    await drawer.getByRole('button', { name: '下载原文件' }).waitFor()
    // The drawer leaves once its exit has played.
    await drawer.getByRole('button', { name: '关闭' }).click()
    await expect.poll(async () => await page.getByRole('dialog').count()).toBe(0)

    await page.getByRole('button', { name: /园区运维手册 v3/u }).click()
    const manual = page.getByRole('dialog', { name: '园区运维手册 v3' })
    await manual.getByRole('img', { name: 'PDF 第 1 页', exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
    expect(await manual.locator('[data-pdf-page]').count()).toBe(2)
    // The pages scroll inside the zoom viewport, which fills the sheet down to
    // the drawer's bottom inset, so its controls surface there, in view.
    const drawerBox = (await manual.boundingBox())!
    const frameBox = (await manual.locator('[data-document-zoom-frame]').boundingBox())!
    expect(drawerBox.y + drawerBox.height - (frameBox.y + frameBox.height)).toBeLessThanOrEqual(48)
    await page.mouse.move(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height - 8)
    const zoomControls = manual.locator('[data-document-zoom-visible]')
    await zoomControls.waitFor()
    const controlsBox = (await zoomControls.boundingBox())!
    expect(controlsBox.y + controlsBox.height).toBeLessThanOrEqual(drawerBox.y + drawerBox.height)
    expect(await manual.getByRole('button', { name: '复制内容' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(async () => await page.getByRole('dialog').count()).toBe(0)

    const breadcrumb = region.getByRole('navigation', { name: '当前位置' })
    await breadcrumb.getByRole('button', { name: '知识库检索', exact: true }).click()
    await page.getByText('你有权限的知识库，点击卡片查看其中的文档').waitFor()
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 120_000)
})
