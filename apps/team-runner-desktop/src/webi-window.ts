/** Native, sandboxed WebI consent and sign-in for the Team desktop. */
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { BrowserWindow, ipcMain, session, type IpcMainInvokeEvent } from 'electron'
import type { WebiCertificateCheck } from './webi-certificate.ts'
import { connectWebi, type WebiSignInWindow } from './webi-connection.ts'
import { RUNNER_ORIGIN, WEBI_CONNECT_IPC, type WebiConnectResult } from './webi-ipc.ts'

function signInWindow(parent: BrowserWindow, origin: string, cancel: () => void, certificate?: WebiCertificateCheck): WebiSignInWindow {
  const partition = session.fromPartition('webi-' + randomUUID(), { cache: false })
  if (certificate) partition.setCertificateVerifyProc((request, reply) => { reply(certificate(request)) })
  partition.setPermissionCheckHandler(() => false)
  partition.setPermissionRequestHandler((_contents, _permission, respond) => { respond(false) })
  partition.on('will-download', (event) => { event.preventDefault() })
  const view = new BrowserWindow({
    // A parented window on macOS retains its close control; a modal sheet hides the traffic lights.
    parent, modal: process.platform !== 'darwin', width: 820, height: 720, autoHideMenuBar: true, title: new URL(origin).host,
    webPreferences: { session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  })
  const contents = view.webContents
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.isComposing) {
      event.preventDefault()
      view.close()
    }
  })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-frame-navigate', (event) => { if (event.isMainFrame && URL.parse(event.url)?.protocol !== 'https:') event.preventDefault() })
  contents.on('will-redirect', (event) => { if (event.isMainFrame && URL.parse(event.url)?.protocol !== 'https:') event.preventDefault() })
  view.on('page-title-updated', (event) => { event.preventDefault() })
  contents.on('did-navigate', (_event, url) => { if (!view.isDestroyed()) view.setTitle(URL.parse(url)?.host ?? '') })
  let loadFailed = false
  contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) loadFailed = true
  })
  // WebI may redirect through its identity provider before the first navigation completes.
  void view.loadURL(certificate ? new URL('/login', origin).href : origin).catch(() => undefined)
  view.once('closed', cancel)
  return {
    atWebi: () => !view.isDestroyed() && URL.parse(contents.getURL())?.origin === origin,
    fetch: (url, init) => partition.fetch(url, init),
    async wait(signal) {
      if (loadFailed) throw new Error('WebI sign-in page did not load')
      await delay(750, undefined, { signal })
    },
    async dispose() {
      view.off('closed', cancel)
      if (!view.isDestroyed()) view.destroy()
      await partition.closeAllConnections()
      await partition.clearStorageData()
    },
  }
}

type ChildRequest = { type: 'wework:webi:authorize'; id: string; accountTag: string } | { type: 'wework:webi:cancel'; id: string }

function childRequest(input: unknown): ChildRequest | undefined {
  if (typeof input !== 'object' || input === null || !('id' in input) || !('type' in input)
    || typeof input.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(input.id)) return undefined
  if (input.type === 'wework:webi:cancel') return { type: input.type, id: input.id }
  if (input.type !== 'wework:webi:authorize' || !('accountTag' in input) || typeof input.accountTag !== 'string'
    || !/^"[\x21\x23-\x7e]{1,254}"$/u.test(input.accountTag)) return undefined
  return { type: input.type, id: input.id, accountTag: input.accountTag }
}

/** The owned Runner delivers browser requests through its private child-process channel. */
export type WebiChildReceiver = (value: unknown, reply: (message: { type: 'wework:webi:result'; id: string } & WebiConnectResult) => void) => void

/**
 * Receive employee-initiated connections from the main Runner window or its directly owned child.
 * @param currentWindow - main Runner window.
 * @param runnerLifetime - signal for the process serving this window, when that process is ready.
 * @param locale - language for connection failures.
 * @param revealRunner - reveal the Runner for a browser request, opening its entry if still on the shell startup page.
 * @returns the handler for messages from the current, ready Runner child.
 */
export function registerWebiConnection(
  currentWindow: () => BrowserWindow | undefined,
  runnerLifetime: () => AbortSignal | undefined,
  locale: () => 'zh' | 'en',
  revealRunner: (window: BrowserWindow) => Promise<void>,
): WebiChildReceiver {
  let active: { id: string | undefined; abort: AbortController; result: Promise<WebiConnectResult> } | undefined

  function start(id?: string, accountTag?: string): Promise<WebiConnectResult> {
    const parent = currentWindow()
    const child = runnerLifetime()
    if (!parent || parent.isDestroyed() || !child) {
      return Promise.resolve({ status: 'failed' })
    }
    if (active) return active.id === id ? active.result : Promise.resolve({
      status: 'failed', message: locale() === 'zh' ? '另一个 WebI 登录正在进行。' : 'Another WebI sign-in is already in progress.',
    })
    const page = new AbortController()
    const contents = parent.webContents
    const end = (): void => { page.abort() }
    const navigation = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
      if (details.isMainFrame && !details.isSameDocument) end()
    }
    contents.once('destroyed', end)
    contents.once('render-process-gone', end)
    const signal = AbortSignal.any([page.signal, child])
    const result = (async (): Promise<WebiConnectResult> => {
      if (id !== undefined) await revealRunner(parent)
      if (signal.aborted) return { status: 'cancelled' }
      if (URL.parse(contents.getURL())?.origin !== RUNNER_ORIGIN) return { status: 'failed' }
      contents.on('did-start-navigation', navigation)
      return connectWebi({
        ...accountTag === undefined ? {} : { expectedAccountTag: accountTag },
        runnerFetch: (url, init) => contents.session.fetch(url, init),
        open: (origin, cancel, certificate) => signInWindow(parent, origin, cancel, certificate),
        signal, locale: locale(),
      })
    })().catch((): WebiConnectResult => ({ status: 'failed' })).finally(() => {
      contents.off('did-start-navigation', navigation)
      contents.off('destroyed', end)
      contents.off('render-process-gone', end)
      active = undefined
    })
    active = { id, abort: page, result }
    return result
  }

  ipcMain.handle(WEBI_CONNECT_IPC, (event: IpcMainInvokeEvent): Promise<WebiConnectResult> | WebiConnectResult => {
    const parent = currentWindow()
    const frame = event.senderFrame
    if (!parent || parent.isDestroyed() || !frame || parent.webContents !== event.sender
      || frame !== parent.webContents.mainFrame || URL.parse(frame.url)?.origin !== RUNNER_ORIGIN) return { status: 'failed' }
    return start()
  })
  return (value, reply) => {
    const request = childRequest(value)
    if (!request) return
    if (request.type === 'wework:webi:cancel') {
      if (active?.id === request.id) active.abort.abort()
    } else if (active?.id !== request.id) {
      void start(request.id, request.accountTag).then((outcome) => {
        reply({ type: 'wework:webi:result', id: request.id, ...outcome })
      })
    }
  }
}
