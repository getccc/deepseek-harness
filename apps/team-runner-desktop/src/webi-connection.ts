/** The native sign-in protocol between the authenticated Runner and an employee's WebI session. */
import { randomUUID } from 'node:crypto'
import { isWebiIpIdentity, verifyWebiPeer, type WebiCertificateCheck } from './webi-certificate.ts'
import { RUNNER_ORIGIN, type WebiConnectResult } from './webi-ipc.ts'

const connectionUrl = new URL('/api/wework-webi/connection', RUNNER_ORIGIN).href
const personalTokens = '/api/v1/user/me/personal-access-tokens'
const tokenLifetime = 30 * 24 * 60 * 60 * 1000

type JsonObject = Record<string, unknown>
type Fetch = (url: string, init: RequestInit) => Promise<Response>

const publicCopy = {
  en: {
    different: 'Sign in to the same WeWork account in this browser and in the desktop application before connecting WebI.',
    unavailable: 'The WebI connection is unavailable. Check that you are signed in to WeWork and the plugin is enabled.',
    certificate: 'WeWork could not verify WebI at its IP address. Ask the WebI administrator to check the address and its HTTPS certificate.',
    identity: 'The signed-in WebI account must be active and match your WeWork email.',
    denied: 'WebI did not allow a personal token for this account. Check your WebI sign-in and ask the administrator whether personal tokens are enabled.',
    issue: 'WebI could not confirm creation of the personal token. Check your personal tokens in WebI before trying again.',
    refused: 'WeWork did not accept the connection. Check your account and the WebI organization.',
    cleanup: 'WeWork did not accept the connection. Revoke the new WeWork token in WebI settings.',
    unknown: 'WeWork could not confirm the connection. Check its status and your personal tokens in WebI before reconnecting.',
    timeout: 'WebI sign-in timed out. Open the connection again to continue.',
  },
  zh: {
    different: '请在此浏览器和桌面应用登录同一 WeWork 账号，再连接 WebI。',
    unavailable: 'WebI 连接不可用。请确认你已登录 WeWork 并已启用插件。',
    certificate: 'WeWork 无法验证此 IP 地址上的 WebI 服务。请联系 WebI 管理员核对地址和 HTTPS 证书。',
    identity: '请使用与 WeWork 企业邮箱一致且已启用的 WebI 账号。',
    denied: 'WebI 未允许此账号创建个人令牌。请检查 WebI 登录状态，并联系管理员确认个人令牌可用。',
    issue: 'WebI 未确认个人令牌的创建结果。请先在 WebI 的个人令牌设置中核查，再重新连接。',
    refused: 'WeWork 未接受此次连接。请检查登录账号与 WebI 所属组织。',
    cleanup: 'WeWork 未接受此次连接。请在 WebI 的个人令牌设置中撤销本次创建的 WeWork 令牌。',
    unknown: 'WeWork 未确认连接结果。请先检查连接状态和 WebI 的个人令牌，再重新连接。',
    timeout: 'WebI 登录已超时。请重新打开连接。',
  },
} as const

type Failure = keyof typeof publicCopy.en
class ConnectionFailure extends Error {
  constructor(readonly reason: Failure, options?: ErrorOptions) { super(reason, options) }
}

function object(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function json(response: Response): Promise<JsonObject> {
  const value: unknown = await response.json()
  if (!object(value)) throw new Error('Invalid response')
  return value
}

async function results(response: Response): Promise<JsonObject> {
  const body = await json(response)
  if (!response.ok || body['status'] !== 'ok' || !object(body['results'])) throw new Error('Invalid WebI response')
  return body['results']
}

interface Connection {
  origin: string
  tlsServerName?: string
  email: string
  etag: string
  connected: boolean
}

/** The window keeps its first-party session alive until the Runner accepts or refuses the credential. */
export interface WebiSignInWindow {
  /** Whether the top-level document is currently on the configured WebI origin. */
  atWebi(): boolean
  /** Requests use only the temporary partition associated with this window. */
  fetch: Fetch
  /** Wait for another opportunity to check login after navigation or a short delay. */
  wait(signal: AbortSignal): Promise<void>
  /** Release the window and its temporary storage after the attempt. */
  dispose(): Promise<void>
}

/** Main-process owners of the authenticated Runner and the WebI sign-in window. */
export interface WebiConnectionOptions {
  readonly expectedAccountTag?: string
  readonly runnerFetch: Fetch
  readonly open: (origin: string, cancel: () => void, certificate?: WebiCertificateCheck) => WebiSignInWindow
  readonly signal: AbortSignal
  readonly locale: 'en' | 'zh'
}

const runnerHeaders = { origin: RUNNER_ORIGIN, accept: 'application/json' }
const privateRequest = { redirect: 'error', cache: 'no-store', credentials: 'include' } as const

async function connection(fetcher: Fetch, signal: AbortSignal, browserRequest: boolean): Promise<Connection> {
  const res = await fetcher(connectionUrl, { ...privateRequest, headers: runnerHeaders, signal })
  if (!res.ok) throw new ConnectionFailure(browserRequest && (res.status === 401 || res.status === 403) ? 'different' : 'unavailable')
  const body = await json(res)
  const origin = typeof body['origin'] === 'string' ? URL.parse(body['origin']) : null
  const etag = res.headers.get('etag')
  const email = body['email']
  if (!origin || origin.protocol !== 'https:' || origin.origin !== body['origin']
    || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/u.test(email)
    || typeof body['connected'] !== 'boolean' || etag === null || !/^"[\x21\x23-\x7e]+"$/u.test(etag)) {
    throw new ConnectionFailure('unavailable')
  }
  const name = body['tlsServerName']
  if (name !== undefined && !isWebiIpIdentity(origin, name)) throw new ConnectionFailure('certificate')
  return { origin: origin.origin, ...name === undefined ? {} : { tlsServerName: name },
    email: email.trim().toLowerCase(), etag, connected: body['connected'] }
}

async function waitForAccount(window: WebiSignInWindow, target: Connection, signal: AbortSignal): Promise<void> {
  while (true) {
    signal.throwIfAborted()
    if (window.atWebi()) {
      const res = await window.fetch(new URL('/api/v1/user', target.origin).href, { ...privateRequest, signal })
      if (res.status !== 401 && res.status !== 403) {
        const user = await results(res)
        if (user['isActive'] !== true || typeof user['email'] !== 'string' || user['email'].trim().toLowerCase() !== target.email) {
          throw new ConnectionFailure('identity')
        }
        return
      }
    }
    await window.wait(signal)
  }
}

async function revoke(window: WebiSignInWindow, target: Connection, uuid: unknown, description: string): Promise<void> {
  const url = new URL(personalTokens, target.origin)
  const options = { ...privateRequest, signal: AbortSignal.timeout(5000) }
  let id = uuid
  if (typeof id !== 'string') {
    // Some WebI versions return only the token on creation. Its unique description identifies it in the employee's list.
    const list = await window.fetch(url.href, options)
    const body = await json(list)
    if (!list.ok || body['status'] !== 'ok' || !Array.isArray(body['results'])) throw new Error('Token list unavailable')
    const matches = body['results'].filter((item: unknown): item is JsonObject => object(item) && item['description'] === description)
    if (matches.length !== 1) throw new Error('Cannot identify the issued token')
    id = matches[0]?.['uuid']
  }
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id)) throw new Error('Invalid token ID')
  const res = await window.fetch(url.href + '/' + id, { ...options, method: 'DELETE' })
  if (!res.ok) throw new Error('Token revocation failed')
}

async function authorize(window: WebiSignInWindow, target: Connection, fetcher: Fetch, signal: AbortSignal): Promise<void> {
  await waitForAccount(window, target, signal)
  signal.throwIfAborted()
  const requestedExpiry = new Date(Date.now() + tokenLifetime).toISOString()
  const description = 'WeWork WebI ' + randomUUID()
  const issued = await window.fetch(new URL(personalTokens, target.origin).href, {
    ...privateRequest, signal, method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ description, expiresAt: requestedExpiry, autoGenerated: false }),
  }).catch(() => { throw new ConnectionFailure('issue') })
  if (issued.status === 401 || issued.status === 403) throw new ConnectionFailure('denied')
  const grant = await results(issued).catch(() => { throw new ConnectionFailure('issue') })
  const expires = grant['expiresAt']
  const expiry = expires === undefined ? Date.parse(requestedExpiry) : typeof expires === 'string' ? Date.parse(expires) : NaN
  if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new ConnectionFailure('issue')
  const expiresAt = new Date(Math.min(expiry, Date.parse(requestedExpiry))).toISOString()
  const token = grant['token']
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,4096}$/u.test(token)) throw new ConnectionFailure('issue')
  let refusal: Failure = 'refused'
  if (!signal.aborted) {
    const accepted = await fetcher(connectionUrl, {
      ...privateRequest, signal, method: 'POST',
      headers: { ...runnerHeaders, 'content-type': 'application/json', 'if-match': target.etag },
      body: JSON.stringify({ token, expiresAt }),
    }).catch(() => { throw new ConnectionFailure('unknown') })
    if (accepted.ok) {
      const stored = await json(accepted).catch(() => { throw new ConnectionFailure('unknown') })
      if (stored['connected'] !== true) throw new ConnectionFailure('unknown')
      return
    }
    if (accepted.status < 400 || accepted.status >= 500) throw new ConnectionFailure('unknown')
  }
  try { await revoke(window, target, grant['uuid'], description) }
  catch { refusal = 'cleanup' }
  throw new ConnectionFailure(refusal)
}

/**
 * Obtain one WebI grant on explicit consent. A lost write response is reported without repeating the write.
 * @param options - authenticated transport and the native window lifetime.
 * @returns the renderer-safe outcome.
 */
export async function connectWebi(options: WebiConnectionOptions): Promise<WebiConnectResult> {
  const closed = new AbortController()
  const deadline = AbortSignal.timeout(10 * 60_000)
  const signal = AbortSignal.any([options.signal, closed.signal, deadline])
  let window: WebiSignInWindow | undefined
  try {
    const target = await connection(options.runnerFetch, signal, options.expectedAccountTag !== undefined)
    if (options.expectedAccountTag !== undefined && target.etag !== options.expectedAccountTag) {
      throw new ConnectionFailure('different')
    }
    if (target.connected) return { status: 'connected' }
    signal.throwIfAborted()
    const certificate = target.tlsServerName === undefined ? undefined
      : await verifyWebiPeer(new URL(target.origin), target.tlsServerName, signal).catch((cause: unknown) => {
        signal.throwIfAborted()
        throw new ConnectionFailure('certificate', { cause })
      })
    signal.throwIfAborted()
    window = options.open(target.origin, () => { closed.abort() }, certificate)
    await authorize(window, target, options.runnerFetch, signal)
    return { status: 'connected' }
  } catch (error) {
    if (!(error instanceof ConnectionFailure) && signal.aborted && !deadline.aborted) return { status: 'cancelled' }
    const reason = error instanceof ConnectionFailure ? error.reason : deadline.aborted ? 'timeout' : 'unavailable'
    return { status: 'failed', message: publicCopy[options.locale][reason] }
  } finally {
    await window?.dispose()
  }
}
