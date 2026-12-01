// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { WEBI_OVERLAY_IPC } from '../src/webi-ipc.ts'

const send = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn(), send } }))

it('dismisses WebI from the close button or a click that starts and ends outside the login card', async () => {
  document.body.innerHTML = '<main id="backdrop"><section><header id="site"></header><button id="close">×</button></section></main>'
  await import('../src/webi-overlay-preload.ts')
  window.dispatchEvent(new Event('DOMContentLoaded'))
  const backdrop = document.querySelector('main')!
  const header = document.querySelector('header')!
  const close = document.querySelector('button')!
  const press = (el: HTMLElement): void => { el.dispatchEvent(new Event('pointerdown', { bubbles: true })) }

  press(header); header.click()
  press(header); backdrop.click()
  press(backdrop); header.click()
  expect(send).not.toHaveBeenCalled()

  press(backdrop); backdrop.click()
  close.click()
  expect(send.mock.calls).toEqual([[WEBI_OVERLAY_IPC.dismiss], [WEBI_OVERLAY_IPC.dismiss]])
})
