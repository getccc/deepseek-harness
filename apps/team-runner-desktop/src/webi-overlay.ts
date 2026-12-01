/** Desktop-owned WebI sign-in controls above the Runner and around the isolated website. */
import { fileURLToPath } from 'node:url'
import { WebContentsView, type BrowserWindow } from 'electron'
import { WEBI_OVERLAY_IPC } from './webi-ipc.ts'

const maxWidth = 900
const maxHeight = 720
const margin = 24
const header = 48
const inset = 4

function backdropPage(locale: 'zh' | 'en'): string {
  const title = locale === 'zh' ? '登录 WebI' : 'Sign in to WebI'
  const close = locale === 'zh' ? '关闭 WebI 登录' : 'Close WebI sign-in'
  const html = `<!doctype html><html lang="${locale}"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>${title}</title><style>
      :root { color-scheme: light dark; font: 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      * { box-sizing: border-box; }
      body { margin: 0; background: transparent; }
      #backdrop { position: fixed; inset: 0; display: grid; place-items: center; background: rgb(0 0 0 / 25%); }
      section { width: min(${maxWidth}px, calc(100% - ${margin * 2}px)); height: min(${maxHeight}px, calc(100% - ${margin * 2}px));
        border-radius: 16px; box-shadow: 0 12px 48px rgb(0 0 0 / 22%); background: Canvas; color: CanvasText; }
      header { height: ${header}px; padding: 0 10px 0 18px; display: flex; align-items: center; gap: 12px; }
      h1 { margin: 0; font-size: 15px; font-weight: 600; white-space: nowrap; }
      #site { color: GrayText; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      button { margin-inline-start: auto; flex: none; width: 34px; height: 34px; display: grid; place-items: center;
        border: 0; border-radius: 8px; background: transparent; color: CanvasText; cursor: pointer;
        font: 24px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      button:hover { background: color-mix(in srgb, CanvasText 8%, transparent); }
      button:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
    </style><body><main id="backdrop">
      <section role="dialog" aria-modal="true" aria-labelledby="title">
        <header><h1 id="title">${title}</h1><span id="site"></span>
          <button type="button" id="close" title="${close}" aria-label="${close}">×</button></header>
      </section></main></body></html>`
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

/**
 * Cover the Runner with a dismissible backdrop. The website owns a separate view below the trusted address and close button.
 * @param parent - Runner window to cover.
 * @param site - the sign-in website in its private session.
 * @param origin - WebI address displayed before its first navigation.
 * @param locale - language of the title and close control.
 * @param cancel - abort the active authorization.
 * @param fail - report an unavailable sign-in surface to the authorization request.
 * @returns removal of both views and the parent input handlers.
 */
export function showWebiOverlay(parent: BrowserWindow, site: WebContentsView, origin: string, locale: 'zh' | 'en',
  cancel: () => void, fail: () => void): () => void {
  const frame = new WebContentsView({ webPreferences: {
    preload: fileURLToPath(new URL('./webi-overlay-preload.cjs', import.meta.url)),
    sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, transparent: true,
  } })
  const chrome = frame.webContents
  const page = site.webContents
  const owner = parent.webContents
  let attached = true
  let loaded = false
  let host = new URL(origin).host
  const resize = (): void => {
    const { width, height } = parent.getContentBounds()
    const w = Math.max(0, Math.min(maxWidth, width - 2 * margin))
    const h = Math.max(0, Math.min(maxHeight, height - 2 * margin))
    frame.setBounds({ x: 0, y: 0, width, height })
    site.setBounds({ x: Math.floor((width - w) / 2) + inset, y: Math.floor((height - h) / 2) + header,
      width: Math.max(0, w - 2 * inset), height: Math.max(0, h - header - inset) })
  }
  const detach = (): void => {
    if (!attached) return
    attached = false
    parent.off('resize', resize)
    parent.off('hide', dismiss)
    parent.off('closed', dismiss)
    owner.off('before-input-event', backgroundInput)
    if (!parent.isDestroyed()) {
      parent.contentView.removeChildView(site)
      parent.contentView.removeChildView(frame)
      if (parent.isFocused() && !owner.isDestroyed()) owner.focus()
    }
  }
  function dismiss(): void { if (attached) { detach(); cancel() } }
  const escape = (event: Electron.Event, input: Electron.Input): void => {
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.isComposing) { event.preventDefault(); dismiss() }
  }
  function backgroundInput(event: Electron.Event, input: Electron.Input): void {
    event.preventDefault()
    if (input.key === 'Escape') escape(event, input)
    else if (!page.isDestroyed()) page.focus()
  }
  const unavailable = (): void => { if (attached) { detach(); fail() } }
  const publishHost = (): void => { if (attached && loaded) chrome.send(WEBI_OVERLAY_IPC.host, host) }
  page.on('did-navigate', (_event, address) => { host = URL.parse(address)?.host ?? ''; publishHost() })
  chrome.once('did-finish-load', () => { loaded = true; publishHost() })
  chrome.on('will-navigate', (event) => { event.preventDefault() })
  chrome.setWindowOpenHandler(() => ({ action: 'deny' }))
  chrome.ipc.on(WEBI_OVERLAY_IPC.dismiss, dismiss)
  chrome.on('before-input-event', escape)
  page.on('before-input-event', escape)
  chrome.once('preload-error', unavailable)
  chrome.once('render-process-gone', unavailable)
  page.once('render-process-gone', unavailable)
  frame.setBackgroundColor('#00000000')
  site.setBorderRadius(12)
  parent.contentView.addChildView(frame)
  parent.contentView.addChildView(site)
  resize()
  parent.on('resize', resize)
  parent.once('hide', dismiss)
  parent.once('closed', dismiss)
  owner.prependListener('before-input-event', backgroundInput)
  if (parent.isFocused()) page.focus()
  void chrome.loadURL(backdropPage(locale)).catch(unavailable)
  return () => {
    detach()
    if (!chrome.isDestroyed()) chrome.close({ waitForBeforeUnload: false })
    if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false })
  }
}
