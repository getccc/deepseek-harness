/** Team identity, model access, and the recorded conversation after an interrupted refresh. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed, onTestFinished, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { MODEL_CATALOG_PATH } from '@deepseek-ai/dsh-model-gateway-http'
import type {} from '@deepseek-ai/dsh-team-account-client'
import type {} from '@deepseek-ai/dsh-tool-web'
import { PASSWORD, startAccountControlPlane } from '../../../packages/team/team-account-client/tests/control-plane-fixture.ts'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { saveFailureShot, writeComposerDraft } from './support.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const OVERLAY = fileURLToPath(new URL('./team-conversation.overlay.yml', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/team-conversation/ui.expected.md', import.meta.url))
const MODEL = { modelRef: 'fixture-model', displayName: 'Fixture model', inputModalities: ['text'] }
const MODE = webSnapshotMode()

describe('Team conversation layout', () => {
  let scaffold: WebScaffold | undefined
  let browser: Browser | undefined
  let page: Page | undefined
  let agent: Agent | undefined
  let controlPlane: Awaited<ReturnType<typeof startAccountControlPlane>> | undefined
  let overlayDir: string | undefined
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()

  beforeAll(async () => {
    const overlays = [OVERLAY]
    if (MODE !== 'record') {
      controlPlane = await startAccountControlPlane()
      const { context, origin, alice } = controlPlane
      context.effect(() => context.webServer.register({
        kind: 'exact', path: MODEL_CATALOG_PATH, auth: 'anonymous',
        handler: async (request, response) => {
          const token = request.headers.authorization?.replace(/^Bearer /u, '') ?? ''
          const member = await context.deviceAuthorization.verifyAccessToken(token)
          if (member?.principalId !== alice) { response.writeHead(401).end(); return }
          response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [MODEL] }))
        },
      }))
      overlayDir = await mkdtemp(join(tmpdir(), 'dsh-team-refresh-web-'))
      const accountOverlay = join(overlayDir, 'account.yml')
      await writeFile(accountOverlay, JSON.stringify([
        { id: 'team-account-client', config: {
          controlPlaneUrl: origin, callbackUri: `${origin}/team/callback`, runnerVersion: '0.2.1-rc.2', refreshLeadMs: 3_600_000,
        } },
        { id: 'team-local-login', config: { applicationPath: '/', maxRequestBodyBytes: 16_384, locale: 'zh-CN', productVersion: '1.3.8' } },
        { insert: [{
          id: 'llm-http-transport', name: '@deepseek-ai/dsh-llm-http-transport-team', config: { controlPlaneUrl: origin },
        }] },
      ]))
      overlays.push(accountOverlay)
    }
    scaffold = await launchWebScaffold({
      replayFixture: join(ROOT, 'snapshots/web/chat-preset/session.v3.jsonl'),
      paceMs: 20,
      // Browser submissions add RPC and time-zone fields absent from the Host-authored recording.
      compareReplaySession: false,
      extraOverlayPath: overlays,
      extraInstallAnchors: [join(ROOT, 'packages/bundle/team/package.json')],
    })
    // Hold the real loop before its first request so the empty process seat is deterministic.
    scaffold.ctx.on('agent/pre-step', async ({ agent: subject }, next) => {
      agent = subject
      entered.resolve(undefined)
      await release.promise
      return next()
    })
    browser = await chromium.launch()
    page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1500, height: 940 } })
    await page.route('**/team/account', route => route.fulfill({
      json: { loginName: 'layout-member', displayName: 'Layout Member' },
    }))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]')
    const work = page.getByRole('button', { name: '新建工作任务', exact: true }).last()
    const chat = page.getByRole('button', { name: '新建对话', exact: true })
    expect((await work.boundingBox())!.y).toBeLessThan((await chat.boundingBox())!.y)
    await page.getByRole('navigation', { name: '全局面板' })
      .getByRole('button', { name: '定时任务', exact: true }).waitFor()
    await page.getByRole('button', { name: '新建对话', exact: true }).click()
    await writeComposerDraft(page, page.locator('[data-composer-input]').first(),
      'Reply exactly CHAT_PRESET_REQUEST_OK and stop.')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await entered.promise
    await vi.waitFor(() => {
      expect(agent!.session.snapshotEvents().filter(event => event.type === 'web/access').map(event => event.data))
        .toEqual([{ enabled: true }])
    })
    await page.locator('[data-slot="conversation.chat.assistant-identity"] > [data-status="running"]').waitFor()
  })

  afterAll(async () => {
    release.resolve(undefined)
    const failures: unknown[] = []
    await page?.close().catch((error: unknown) => failures.push(error))
    await browser?.close().catch((error: unknown) => failures.push(error))
    await scaffold?.close().catch((error: unknown) => failures.push(error))
    await Promise.resolve(controlPlane?.context.fiber.dispose()).catch((error: unknown) => failures.push(error))
    if (overlayDir !== undefined) {
      await rm(overlayDir, { recursive: true, force: true }).catch((error: unknown) => failures.push(error))
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Team conversation teardown failed')
  })

  it('shows WeWork, aligns the panel list, and opens Plugins on desktop and mobile', async () => {
    const view = await browser!.newPage({ locale: 'zh-CN', viewport: { width: 1500, height: 940 } })
    onTestFinished(() => view.close())
    onTestFailed(() => saveFailureShot(view, 'team-sidebar-navigation'))
    await view.route('**/team/account', route => route.fulfill({
      json: { loginName: 'layout-member', displayName: 'Layout Member' },
    }))
    for (const width of [1500, 390]) {
      await view.setViewportSize({ width, height: 940 })
      await view.goto(scaffold!.authenticatedUrl, { waitUntil: 'load' })
      if (width === 390) await view.getByRole('button', { name: '打开侧边栏', exact: true }).click()
      await view.getByText('WeWork', { exact: true }).waitFor()
      const chat = view.getByRole('button', { name: '新建对话', exact: true })
      const panels = view.getByRole('navigation', { name: '全局面板' })
      const tasks = panels.getByRole('button', { name: '定时任务', exact: true })
      await expect.poll(async () => {
        const [chatBox, tasksBox] = await Promise.all([chat.boundingBox(), tasks.boundingBox()])
        if (chatBox === null || tasksBox === null) return null
        return {
          visible: tasksBox.x >= 0 && tasksBox.x + tasksBox.width <= width,
          aligned: tasksBox.x === chatBox.x,
          gap: tasksBox.y - chatBox.y - chatBox.height,
        }
      }).toEqual({ visible: true, aligned: true, gap: 2 })
      await panels.getByRole('button', { name: '插件空间', exact: true }).click()
      await view.getByRole('heading', { name: '插件空间', exact: true }).waitFor()
    }
  })

  it('keeps the opening identity above the running status on wide and narrow screens', async () => {
    const view = page!
    onTestFailed(() => saveFailureShot(view, 'team-conversation-layout'))
    for (const width of [1500, 390]) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await view.setViewportSize({ width, height: 940 })
        await view.emulateMedia({ colorScheme })
        const bounds = await view.locator('[data-slot="conversation.chat.assistant-identity"] > [data-status="running"]')
          .evaluate((identity) => {
            const seat = identity.closest('[data-chat-flow-key]')!
            const status = document.querySelector('[data-chat-running]')!
            const rect = identity.getBoundingClientRect()
            const row = seat.getBoundingClientRect()
            return {
              identityHeight: rect.height, seatHeight: row.height,
              identityBottom: rect.bottom, followingTop: status.getBoundingClientRect().top,
              pageWidth: document.documentElement.scrollWidth, viewport: window.innerWidth,
            }
          })
        expect(bounds.identityHeight).toBeGreaterThan(0)
        expect(bounds.seatHeight).toBeGreaterThanOrEqual(bounds.identityHeight)
        expect(bounds.followingTop).toBeGreaterThanOrEqual(bounds.identityBottom)
        expect(bounds.pageWidth).toBeLessThanOrEqual(bounds.viewport)
      }
    }
    await view.setViewportSize({ width: 1500, height: 940 })
    await view.emulateMedia({ colorScheme: 'light' })

    if (controlPlane !== undefined) {
      const account = scaffold!.ctx.teamAccountClient
      const binding = await account.signIn('alice', PASSWORD)
      const auth = controlPlane.context.deviceAuthorization
      const rotate = auth.rotateRefresh.bind(auth)
      const requests = vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async (request) => {
        await rotate(request)
        throw new Error('lost committing response')
      })
      onTestFinished(() => { requests.mockRestore() })
      expect(await scaffold!.ctx.llmHttpTransport.listModels()).toEqual([
        { id: MODEL.modelRef, name: MODEL.displayName, inputModalities: MODEL.inputModalities },
      ])
      expect(await account.state()).toEqual(binding)
      expect(requests).toHaveBeenCalledTimes(3)
    }
    release.resolve(undefined)
    await agent!.whenIdle()
    const request = agent!.session.snapshotEvents().find(event => event.type === 'request/header')
    expect(request?.data.header.tools?.map(tool => tool.name).sort()).toEqual(['web_fetch', 'web_search'])
    await view.getByText('CHAT_PRESET_REQUEST_OK', { exact: true }).waitFor()
    expect(await view.getByRole('button', { name: /联网/u }).count()).toBe(0)
    const panels = await captureStableAria(view, '[data-sidebar-scrollport] > nav', scaffold!.workspaceCwd)
    const conversation = await captureStableAria(view, '[class*="centerCol"]', scaffold!.workspaceCwd)
    await compareOrRefreshGolden(EXPECTED, `${panels}\n${conversation}`, MODE)

    if (controlPlane !== undefined) {
      const host = scaffold!
      const account = host.ctx.teamAccountClient
      const binding = await account.state()
      const family = binding.familyId!
      account.config.refreshLeadMs = 60_000
      await view.unroute('**/team/account')
      await controlPlane.context.deviceAuthorization.revokeFamily(family)
      await Promise.all([
        view.waitForURL('**/team/login?session-expired=1'),
        expect(host.ctx.llmHttpTransport.listModels()).rejects.toThrow('model catalog answered HTTP 401'),
      ])
      expect(await view.getByRole('alert').textContent()).toBe('登录已失效，请重新登录')
      expect(await view.getByLabel('账户', { exact: true }).evaluate(input => input === document.activeElement)).toBe(true)
      expect((await view.request.get(new URL('/team/account', host.baseUrl).href)).status()).toBe(401)

      await view.getByLabel('账户', { exact: true }).fill('alice')
      await view.getByLabel('密码', { exact: true }).fill(PASSWORD)
      await view.getByRole('button', { name: '登录', exact: true }).click()
      await view.getByRole('button', { name: '新建对话', exact: true }).waitFor()
      expect(await account.state()).toMatchObject({ bound: true, member: { loginName: 'alice' } })
      expect((await account.state()).familyId).not.toBe(family)
    }
  })

  it.skipIf(MODE === 'record')('shows the installed version once under Version and updates in WeWork Desktop', async () => {
    const view = await browser!.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 820 } })
    onTestFinished(() => view.close())
    onTestFailed(() => saveFailureShot(view, 'team-desktop-settings'))
    await view.addInitScript(() => { Object.defineProperty(globalThis, 'dshTeamDesktop', { value: { protocolVersion: 1 } }) })
    await view.goto(new URL('/team/login', scaffold!.baseUrl).href)
    await view.getByLabel('账户', { exact: true }).fill('alice')
    await view.getByLabel('密码', { exact: true }).fill(PASSWORD)
    await view.getByRole('button', { name: '登录', exact: true }).click()
    await view.getByRole('button', { name: /^账户菜单:/u }).click()
    await view.getByRole('menuitem', { name: '设置', exact: true }).click()
    const dialog = view.getByRole('dialog', { name: '设置', exact: true })
    const version = '当前版本：1.3.8'
    await dialog.getByText(version, { exact: true }).waitFor()
    const updates = dialog.getByRole('region', { name: '版本与更新', exact: true })
    expect(await updates.getByText(version, { exact: true }).count()).toBe(1)
    expect(await dialog.getByText(/^当前版本：/u).count()).toBe(1)
    expect(await dialog.getByRole('button', { name: '远程连接', exact: true }).count()).toBe(0)
  })
})
