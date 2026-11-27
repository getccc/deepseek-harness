/** Public application Chatbox routes with one browser bearer per visitor and conversation. */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionFollowFrame, SessionPage } from '@deepseek-ai/dsh-api-session-controller/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { isApplicationId } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { readTeamJson, sendTeamJson } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { CloudRefusal } from './authority.ts'
import type { VisitLogin } from './index.ts'
import type { Config } from './ingress.ts'
import { installVisitorPolicy, visitorPeer } from './policy.ts'
import { visitorFrame } from './visitor-events.ts'
import { fileAccess, withPromptFiles, serveFiles } from './files.ts'

/** Install the visitor API and the native Peer policy for its single conversation.
 * @param ctx - isolated public HTTP listener.
 * @param config - browser origin, server workspace root and operating limits.
 * @param origin - resolved public origin for visitor mutations.
 * @param failureOf - public HTTP refusal mapping shared with employee requests. */
export function installVisitors(
  ctx: Context, config: Config, origin: string, failureOf: (error: unknown) => CloudRefusal,
): void {
  ctx.effect(() => installVisitorPolicy(ctx), 'application visitor access')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/chatbox/api', auth: 'anonymous', handler: async (req, res) => {
    try { await handle(req, res) } catch (error) {
      const refusal = failureOf(error)
      if (!res.headersSent) sendTeamJson(res, refusal.status, { error: refusal.code })
      else if (!res.destroyed) res.destroy()
    }
  } }), 'application visitor API')

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', origin)
    const route = /^\/chatbox\/api\/([^/]+)\/(start|me|prompt|cancel|history|events|end|files(?:\/.*)?)$/u
    const [, app, action] = route.exec(url.pathname) ?? []
    if (!isApplicationId(app) || !action) throw new CloudRefusal(404, 'application-unavailable')
    const fileRoute = action === 'files' || action.startsWith('files/')
    const write = ['start', 'prompt', 'cancel', 'end'].includes(action) || (action === 'files' && req.method === 'POST')
    if (req.method !== (write ? 'POST' : 'GET')) throw new CloudRefusal(405, 'method-not-allowed')
    let body: Record<string, unknown> = {}
    if (write) {
      if (req.headers.origin !== origin) throw new CloudRefusal(403, 'origin-refused')
      if (!fileRoute) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new CloudRefusal(415, 'json-required')
        const parsed = await readTeamJson(req, config.maxBodyBytes)
        if (typeof parsed === 'string') throw new CloudRefusal(parsed === 'body too large' ? 413 : 400, 'invalid-request')
        body = parsed
      }
    }
    if (action === 'start') {
      if (body.ticket !== undefined && (typeof body.ticket !== 'string' || body.ticket.length > 256)) throw new CloudRefusal(400, 'invalid-request')
      const { bearer, login } = await ctx.cloudAccess.openVisit(app, body.ticket)
      const id = SessionId('session-' + randomUUID())
      try {
        const files = fileAccess(await ctx.cloudAccess.fileTools(login.accessToken))
        ctx.cloudAccess.sessions.reserveVisit(id, login.visit, login.loginKey)
        await ctx.cloudAccess.withLogin(login, () => ctx.sessionController.create({
          sessionId: id, cwd: join(config.workspaceRoot, id), agentPreset: 'cloud-application',
        }))
        ctx.cloudAccess.sessions.publish(id)
        const { definition, version, expiresAt } = login.visit
        sendTeamJson(res, 201, { bearer, title: definition.title, version, expiresAt, files })
      } catch (error) {
        ctx.cloudAccess.sessions.abandon(id)
        await ctx.cloudAccess.endVisit(login)
        throw error
      }
      return
    }
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(req.headers.authorization ?? '')?.[1]
    if (!bearer) throw new CloudRefusal(401, 'unauthenticated')
    const login = await ctx.cloudAccess.authenticateVisit(bearer, app)
    const stored = ctx.cloudAccess.sessions.visitSession(login.visit)
    if (!stored) throw new CloudRefusal(404, 'session-unavailable')
    const id = SessionId(stored)
    if (action === 'me') { sendTeamJson(res, 200, { title: login.visit.definition.title, version: login.visit.version,
      expiresAt: login.visit.expiresAt, files: fileAccess(await ctx.cloudAccess.fileTools(login.accessToken)) }); return }
    if (action === 'end') {
      await ctx.cloudAccess.endVisit(login)
      sendTeamJson(res, 200, { ended: true }); return
    }
    const peer = visitorPeer(ctx, login.visit)
    const lifetime = new AbortController()
    const stop = (): void => { lifetime.abort() }
    res.once('close', stop)
    try {
      if (fileRoute) {
        const access = fileAccess(await ctx.cloudAccess.fileTools(login.accessToken, lifetime.signal))
        await serveFiles(ctx, id, action, access, req, res, lifetime.signal); return
      }
      if (action === 'events') { await follow(res, id, login, bearer, peer, lifetime); return }
      const invoke = (method: string, request: Record<string, unknown>) => ctx.cloudAccess.withLogin(login, () =>
        ctx.typertGateway.invoke({ namespace: 'session', method, args: { request }, peer, signal: lifetime.signal }))
      if (action === 'cancel') { sendTeamJson(res, 200, await invoke('cancel', { sessionId: id })); return }
      if (action === 'history') {
        const cursor = url.searchParams.get('before')
        if (cursor !== null && (!/^\d+$/u.test(cursor) || !Number.isSafeInteger(Number(cursor)))) throw new CloudRefusal(400, 'invalid-cursor')
        const page = await invoke('page', { address: { kind: 'session', sessionId: id }, maxMessages: config.maxPageMessages,
          ...(cursor === null ? {} : { beforeSeq: Number(cursor) }) }) as SessionPage
        sendTeamJson(res, 200, { events: page.records.map(visitorFrame).filter(frame => frame?.type === 'message'),
          before: page.hasMore ? page.records[0]?.event.seq ?? null : null }); return
      }
      if (typeof body.text !== 'string' || !body.text.trim() || typeof body.requestId !== 'string' || !/^[\w-]{1,128}$/u.test(body.requestId)) {
        throw new CloudRefusal(400, 'invalid-request')
      }
      const access = fileAccess(body.fileIds === undefined ? [] : await ctx.cloudAccess.fileTools(login.accessToken, lifetime.signal))
      sendTeamJson(res, 200, await withPromptFiles(ctx, id, body, access, content => invoke('prompt', {
        sessionId: id, requestId: body.requestId, mode: 'queue', content,
      })))
    } finally {
      res.off('close', stop)
      stop()
      await peer.dispose()
    }
  }

  async function follow(
    res: ServerResponse, id: SessionId, login: VisitLogin, bearer: string, peer: PeerScope, lifetime: AbortController,
  ): Promise<void> {
    const { signal } = lifetime
    const stream = await ctx.typertGateway.stream({ namespace: 'session', method: 'follow', peer, signal,
      args: { request: { address: { kind: 'session', sessionId: id }, maxMessages: config.maxPageMessages, assistantStream: true } } })
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    let checking = false
    const timer = setInterval(() => {
      if (checking || signal.aborted) return
      checking = true
      void ctx.cloudAccess.authenticateVisit(bearer, login.visit.appId).catch(() => { lifetime.abort() })
        .finally(() => { checking = false })
    }, config.recheckIntervalMs)
    timer.unref()
    try {
      for await (const frame of stream) {
        if (signal.aborted) break
        const visible = visitorFrame(frame as SessionFollowFrame)
        if (visible && !res.write(JSON.stringify(visible) + '\n')) await once(res, 'drain', { signal })
      }
    } finally {
      clearInterval(timer)
      if (!res.destroyed) res.end()
    }
  }
}
