/** Public employee browser routes on the cloud-only HTTP listener. */
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type { SessionListValue } from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-title'
import { csrfMatches, csrfToken, readCookie } from '@deepseek-ai/dsh-team-browser-session'
import { readTeamJson, sendTeamJson } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import { CloudFileError } from '@deepseek-ai/dsh-team-cloud-worker/protocol'
import { fileAccess, serveFiles, withPromptFiles } from './files.ts'
import { CloudRefusal, deploymentOrigin } from './authority.ts'
import type { CloudLogin } from './index.ts'
import { installMemberPolicy, memberPeer } from './policy.ts'
import { installFollow } from './stream.ts'
import { installChatbox, installWeb } from './static.ts'
import { installVisitors } from './visitor.ts'

/** Stable Cordis plugin name. */
export const name = 'team-cloud-ingress'
/** The listener is isolated from the native Host's owner browser admission. */
export const inject = ['webServer', 'cloudAccess', 'cloudFiles', 'fileUploads', 'sessions', 'sessionController', 'remoteAccess', 'typertGateway', 'connection']

/** Cloud browser admission and ingress limits. */
export interface Config {
  /** Employee-facing origin used to validate browser writes and subscriptions. */
  publicOrigin?: string
  /** Absolute path containing the cloud Host's per-Session workspaces. */
  workspaceRoot: string
  /** Maximum size in bytes of an incoming JSON request. */
  maxBodyBytes: number
  /** Maximum messages in an opening snapshot or history page. */
  maxPageMessages: number
  /** Interval in milliseconds between live-stream authorization checks. */
  recheckIntervalMs: number
}

/** Deployment choices for the exact public origin and each server-owned workspace. */
export const Config: z<Config> = z.object({
  publicOrigin: z.string(), workspaceRoot: z.string().required(),
  maxBodyBytes: z.natural().min(1).default(65536), maxPageMessages: z.natural().min(1).default(100),
  recheckIntervalMs: z.natural().min(1).default(15000),
})

const PREFIX = '/cloud/api'
const COOKIE = 'dsh_cloud_session'
const SESSION_PATH = /^\/sessions\/(session-[a-f0-9-]{36})\/(prompt|cancel|history|knowledge)$/u

function cookieHeader(token: string, maxAge: number, origin: string): string {
  return `${COOKIE}=${token}; Path=/cloud/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}`
    + (origin.startsWith('https:') ? '; Secure' : '')
}

/** Translate input failure into a browser-visible status while keeping internal values private.
 * @param error - request or Host operation failure.
 * @returns the public status and stable refusal code. */
export function publicFailure(error: unknown): CloudRefusal {
  if (error instanceof CloudRefusal) return error
  if (error instanceof CloudFileError) return new CloudRefusal(error.status, error.code)
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'remote-access/denied' || code === 'session/not-found') return new CloudRefusal(404, 'session-unavailable')
  if (code === 'knowledge/not-available') return new CloudRefusal(403, 'knowledge-unavailable')
  if (code === 'gateway/bad-request' || code === 'knowledge/empty-selection') return new CloudRefusal(400, 'invalid-request')
  return new CloudRefusal(503, 'cloud-service-unavailable')
}

async function parseBody(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw new CloudRefusal(415, 'json-required')
  const body = await readTeamJson(req, limit)
  if (typeof body === 'string') throw new CloudRefusal(body === 'body too large' ? 413 : 400, 'invalid-request')
  return body
}

/** Install the bounded browser API and its authenticated native Session stream.
 * @param ctx - Context whose isolated web server is exposed to employees.
 * @param config - origin, limit and workspace choices. */
export function apply(ctx: Context, config: Config): void {
  const origin = deploymentOrigin(config.publicOrigin ?? ctx.webServer.getOrigin())
  if (!isAbsolute(config.workspaceRoot)) throw new TypeError('The cloud workspace root must be absolute.')
  ctx.effect(() => installWeb(ctx), 'cloud member Web')
  ctx.effect(() => installChatbox(ctx), 'application Chatbox')
  ctx.effect(() => installMemberPolicy(ctx), 'cloud member Remote policy')
  installVisitors(ctx, config, origin, publicFailure)
  installFollow(ctx, { origin, cookie: COOKIE, maxMessages: config.maxPageMessages, recheckIntervalMs: config.recheckIntervalMs })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: PREFIX, auth: 'anonymous', handler: async (req, res) => {
    try {
      await handle(req, res)
    } catch (error) {
      const refusal = publicFailure(error)
      if (refusal.status >= 500) ctx.logger('team-cloud-bff').warn('Cloud operation failed (%s, %s)', error instanceof Error ? error.name : 'unknown',
        error instanceof Error ? error.stack?.split('\n')[1]?.trim() : refusal.code)
      if (!res.destroyed && !res.headersSent) sendTeamJson(res, refusal.status, { error: refusal.code })
    }
  } }), 'cloud browser API')
  console.log('dsh team-cloud-agent: ' + origin + '/cloud/')

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', origin)
    const path = url.pathname.slice(PREFIX.length)
    const write = req.method === 'POST'
    if (req.method !== 'GET' && !write) throw new CloudRefusal(405, 'method-not-allowed')
    if (write && req.headers.origin !== origin) throw new CloudRefusal(403, 'origin-refused')
    if (path === '/login' && write) {
      const body = await parseBody(req, config.maxBodyBytes)
      if (typeof body.loginName !== 'string' || typeof body.password !== 'string') throw new CloudRefusal(400, 'invalid-request')
      const { cookie, login } = await ctx.cloudAccess.login(body.loginName, body.password)
      res.setHeader('set-cookie', cookieHeader(cookie, (login.member.expiresAt - Date.now()) / 1000, origin))
      const files = fileAccess(await ctx.cloudAccess.fileTools(login.accessToken))
      sendTeamJson(res, 200, { member: login.member, csrf: csrfToken(cookie), files })
      return
    }
    const cookie = readCookie(req, COOKIE)
    if (!cookie) throw new CloudRefusal(401, 'unauthenticated')
    if (write && !csrfMatches(cookie, String(req.headers['x-dsh-csrf'] ?? ''))) throw new CloudRefusal(403, 'csrf-refused')
    if (path === '/logout' && write) {
      await ctx.cloudAccess.logout(cookie)
      res.setHeader('set-cookie', cookieHeader('', 0, origin))
      sendTeamJson(res, 200, { ok: true }); return
    }
    const login = await ctx.cloudAccess.authenticate(cookie)
    if (path === '/me' && !write) { sendTeamJson(res, 200, { member: login.member, csrf: csrfToken(cookie),
      files: fileAccess(await ctx.cloudAccess.fileTools(login.accessToken)) }); return }
    const controller = new AbortController()
    const disconnected = (): void => { controller.abort() }
    res.once('close', disconnected)
    try {
      const file = /^\/sessions\/(session-[a-f0-9-]{36})\/(files(?:\/.*)?)$/u.exec(path)
      if (file?.[1] && file[2]) {
        const id = SessionId(file[1])
        if (!ctx.cloudAccess.sessions.owns(id, login.member)) throw new CloudRefusal(404, 'session-unavailable')
        const access = fileAccess(await ctx.cloudAccess.fileTools(login.accessToken, controller.signal))
        await serveFiles(ctx, id, file[2], access, req, res, controller.signal); return
      }
      const result = await ctx.cloudAccess.withLogin(login, () => dispatch(req, url, path, write, login, controller.signal))
      if (!res.destroyed) sendTeamJson(res, 200, result)
    } finally {
      res.off('close', disconnected)
    }
  }

  async function dispatch(
    req: IncomingMessage, url: URL, path: string, write: boolean, login: CloudLogin, signal: AbortSignal,
  ): Promise<unknown> {
    const sessions = ctx.cloudAccess.sessions
    if (write && path === '/sessions') {
      const id = SessionId('session-' + randomUUID())
      sessions.reserve(id, login.member, login.loginKey)
      try {
        const created = await ctx.sessionController.create({ sessionId: id, cwd: join(config.workspaceRoot, id), agentPreset: 'cloud-employee' })
        if (created.sessionId !== id) throw new CloudRefusal(503, 'session-unavailable')
        sessions.publish(id)
        return { sessionId: id }
      } catch (error) {
        sessions.abandon(id)
        throw error
      }
    }
    const peer = memberPeer(ctx, login.member)
    const invoke = (namespace: string, method: string, args: Record<string, unknown>): Promise<unknown> =>
      ctx.typertGateway.invoke({ namespace, method, args, peer, signal })
    try {
      if (!write && path === '/sessions') {
        const list = await invoke('session', 'list', { _request: {} }) as SessionListValue
        return { items: list.items.map(({ sessionId, updatedAt, running, projections }) => ({
          sessionId, updatedAt, running, title: projections?.values.title,
        })) }
      }
      if (!write && path === '/knowledge') return await invoke('knowledge', 'directory', {})
      const match = SESSION_PATH.exec(path)
      if (!match?.[1]) throw new CloudRefusal(404, 'route-unavailable')
      const id = SessionId(match[1])
      if (!sessions.owns(id, login.member)) throw new CloudRefusal(404, 'session-unavailable')
      const action = match[2]
      if (!write && action === 'history') {
        const request: Record<string, unknown> = { address: { kind: 'session', sessionId: id }, maxMessages: config.maxPageMessages }
        for (const field of ['throughSeq', 'beforeSeq']) {
          const raw = url.searchParams.get(field)
          if (raw === null) continue
          if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) throw new CloudRefusal(400, 'invalid-cursor')
          request[field] = Number(raw)
        }
        return await invoke('session', 'page', { request })
      }
      if (!write || action === 'history') throw new CloudRefusal(405, 'method-not-allowed')
      if (action === 'cancel') return await invoke('session', 'cancel', { request: { sessionId: id } })
      const body = await parseBody(req, config.maxBodyBytes)
      if (action === 'knowledge') {
        if (body.mode !== 'all' && body.mode !== 'off' && body.mode !== 'selected') throw new CloudRefusal(400, 'invalid-request')
        if (body.mode === 'selected' && (!Array.isArray(body.refs) || !body.refs.every(ref => typeof ref === 'string'))) {
          throw new CloudRefusal(400, 'invalid-request')
        }
        const resolved = await ctx.sessionController.resolveAgent(id)
        if ('error' in resolved) throw resolved.error
        return await invoke('knowledge', 'choose', { sessionId: id, mode: body.mode,
          ...(body.mode === 'selected' ? { knowledgeRefs: body.refs } : {}) })
      }
      if (typeof body.requestId !== 'string' || !/^[\w-]{1,128}$/u.test(body.requestId)
        || typeof body.text !== 'string' || !body.text.trim()) throw new CloudRefusal(400, 'invalid-request')
      if (!sessions.admit(id, login.member, login.loginKey)) throw new CloudRefusal(404, 'session-unavailable')
      const access = fileAccess(body.fileIds === undefined ? [] : await ctx.cloudAccess.fileTools(login.accessToken, signal))
      return await withPromptFiles(ctx, id, body, access, content => invoke('session', 'prompt', {
        request: { sessionId: id, requestId: body.requestId, mode: 'queue', content },
      }))
    } finally {
      await peer.dispose()
    }
  }
}
