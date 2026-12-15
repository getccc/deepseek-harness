/** The work composer sends format choices through the Team Remote without changing the draft. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot } from './support.ts'

it('selects, switches and clears office formats above a work draft', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./office-composer.overlay.yml', import.meta.url)),
    extraInstallAnchors: ['office/tool-office', 'api/office-controller', 'client/ui-office']
      .map(dir => fileURLToPath(new URL(`../../../packages/${dir}/package.json`, import.meta.url))),
  })
  onTestFinished(() => scaffold.close())
  const choices: unknown[] = []
  scaffold.ctx.on('session/event', (_session, event) => {
    if (event.type === 'office/kind') choices.push(event.data)
  })
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  onTestFailed(async () => { await saveFailureShot(page, 'office-composer') })
  const consoleLog = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const group = page.getByRole('group', { name: '办公交付物' })
  await group.waitFor()
  const buttons = group.getByRole('button')
  expect(await buttons.allTextContents()).toEqual(['创作文档', '制作PPT', '输出Excel', '可视化数据'])
  const card = page.locator('[data-composer-card]')
  const draft = card.locator('[data-composer-input]')
  await draft.fill('汇总月报')
  const pressed = group.getByRole('button', { pressed: true })
  expect(await pressed.count()).toBe(0)
  await group.getByRole('button', { name: '创作文档' }).click()
  await expect.poll(() => pressed.allTextContents()).toEqual(['创作文档'])
  await page.setViewportSize({ width: 390, height: 820 })
  const box = await group.boundingBox()
  const workspace = await page.getByRole('button', { name: '选择工作区', exact: true }).boundingBox()
  const input = await card.boundingBox()
  expect(box && workspace && box.y + box.height <= workspace.y).toBe(true)
  expect(workspace && input && workspace.y + workspace.height <= input.y).toBe(true)
  expect(await group.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await group.getByRole('button', { name: '输出Excel' }).press('Enter')
  await expect.poll(() => pressed.allTextContents()).toEqual(['输出Excel'])
  await pressed.click()
  await expect.poll(() => pressed.count()).toBe(0)
  expect(choices).toEqual([
    { version: 1, kind: 'word' },
    { version: 1, kind: 'excel' },
    { version: 1, kind: 'none' },
  ])
  expect(await draft.innerText()).toContain('汇总月报')
  expect(consoleLog.pageErrors).toEqual([])
}, 120_000)
