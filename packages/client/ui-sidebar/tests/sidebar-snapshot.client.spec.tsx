// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
/**
 * Local DOM snapshots of the sidebar shell through the real assembly path:
 * SlotTestRuntime mounts the package apply on its own fiber, the auto frame
 * supplies the layout's owner share at the render site, and the snapshot
 * captures exactly the 'sidebar' slot's output (CSS-module class names
 * folded to their semantic locals by the runtime's serializer). The child
 * holes (sidebar.workspaces / sidebar.recent / sidebar.settings) have no
 * registrant here, so the snapshots pin the shell chrome itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sidebar/client'

// The service reads its initial locale from the browser; these specs assert
// the shipped Chinese copy, so they state the browser they assume.
usePinnedBrowserLanguages('zh-CN')

afterEach(() => {
  cleanup()
})

/**
 * Boot the package over the slot test runtime. The default bench stays on
 * the service's default locale (zh — the fallback chain's base), pinning
 * what an untouched client shows; `locale: 'en'` pins the en copy instead.
 * The installed face backs the entry's standard `t` seat either way.
 */
async function bench(options: { locale?: 'en' } = {}) {
  const runtime = await SlotTestRuntime.create()
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
  runtime.ctx.provide('layout', { toggleSidebar: vi.fn() })
  runtime.ctx.provide('uiWorkspace', { startSession: vi.fn(), startChat: vi.fn() } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.register('common', { zh: commonZh, en: commonEn })
  if (options.locale === 'en') locale.setLocale('en')
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({ 'sidebar': { kind: 'single', scope: 'root' } })
  await runtime.mount({ inject: [...inject], apply })
  return { runtime, locale }
}

describe('sidebar shell snapshots', () => {
  it('renders the expanded column in the default locale (zh, no setLocale)', async () => {
    const { runtime } = await bench()
    const slot = runtime.renderSlot('sidebar', { drawer: false, animating: false, collapsed: false, width: 300 })
    // Wordmark + work row both start a work Session; the chat row starts a chat.
    expect(slot.view.getAllByRole('button', { name: '新建工作任务' })).toHaveLength(2)
    expect(slot.view.getByRole('button', { name: '新建对话' }).textContent).toBe('新对话')
    expect(slot.container).toMatchSnapshot()
    await runtime.dispose()
  })

  it('renders the expanded column (wordmark, entry rows, empty holes)', async () => {
    const { runtime } = await bench({ locale: 'en' })
    const slot = runtime.renderSlot('sidebar', { drawer: false, animating: false, collapsed: false, width: 300 })
    // Wordmark + work row both start a work Session; the chat row starts a chat.
    expect(slot.view.getAllByRole('button', { name: 'New work task' })).toHaveLength(2)
    expect(slot.view.getByRole('button', { name: 'New chat' }).textContent).toBe('New chat')
    expect(slot.container).toMatchSnapshot()
    await runtime.dispose()
  })

  it('renders New work task through the unoccupied session-action slot', async () => {
    const { runtime } = await bench({ locale: 'en' })
    const slot = runtime.renderSlot('sidebar', { collapsed: false, width: 300, drawer: false, animating: false })
    const layer = slot.container.querySelector('[data-slot="sidebar.session.action"]')
    expect(layer?.children).toHaveLength(1)
    expect(layer?.firstElementChild?.getAttribute('aria-label')).toBe('New work task')
    expect(layer?.firstElementChild?.tagName).toBe('BUTTON')
    await runtime.dispose()
  })

  it('renders the collapsed rail after the crossfade settles, in place', async () => {
    const { runtime } = await bench({ locale: 'en' })
    const slot = runtime.renderSlot('sidebar', { drawer: false, animating: false, collapsed: false, width: 300 })
    const shell = slot.container.firstElementChild
    slot.update({ drawer: false, animating: false, collapsed: true, width: 56 })
    // The wide content (wordmark shortcut) unmounts at the 150ms settle;
    // only the rail's icon rows remain, one per entry.
    await waitFor(() => {
      expect(slot.view.getAllByRole('button', { name: 'New work task' })).toHaveLength(1)
    })
    expect(slot.view.getByRole('button', { name: 'New chat' }).textContent).toBe('')
    expect(slot.container).toMatchSnapshot()
    // Same tree position: the owner flip re-rendered the shell in place.
    expect(slot.container.firstElementChild).toBe(shell)
    await runtime.dispose()
  })

  it('a locale switch refreshes mounted copy without re-registration', async () => {
    const { runtime, locale } = await bench()
    const slot = runtime.renderSlot('sidebar', { drawer: false, animating: false, collapsed: false, width: 300 })
    expect(slot.view.getAllByRole('button', { name: '新建工作任务' })).toHaveLength(2)
    expect(slot.view.getByRole('button', { name: '新建对话' })).toBeTruthy()
    // Same fiber, same registration: setLocale alone re-renders the outlet.
    act(() => { locale.setLocale('en') })
    expect(slot.view.getAllByRole('button', { name: 'New work task' })).toHaveLength(2)
    expect(slot.view.getByRole('button', { name: 'New chat' })).toBeTruthy()
    expect(slot.view.queryByRole('button', { name: '新建工作任务' })).toBeNull()
    await runtime.dispose()
  })

  it('renders Windows caption controls in expanded and collapsed states', async () => {
    document.documentElement.setAttribute('data-windows-titlebar', '')
    const { runtime } = await bench({ locale: 'en' })
    try {
      const slot = runtime.renderSlot('sidebar', { drawer: false, animating: false, collapsed: false, width: 300 })
      expect(slot.container).toMatchSnapshot('windows expanded')
      slot.update({ drawer: false, animating: false, collapsed: true, width: 0 })
      // The collapsed Windows rail keeps its toggle; the two start entries ride
      // the panel list, which the titlebar stylesheet hides at this width.
      expect(slot.view.getAllByRole('button', { name: 'Open sidebar' })).toHaveLength(1)
      expect(slot.view.getAllByRole('button', { name: 'New chat' })).toHaveLength(1)
      expect(slot.view.getAllByRole('button', { name: 'New work task' })).toHaveLength(1)
      expect(slot.container).toMatchSnapshot('windows collapsed')
    } finally {
      await runtime.dispose()
      document.documentElement.removeAttribute('data-windows-titlebar')
    }
  })
})
