/** WebSocket carrier for one authorized native Session follow stream. */
import { STATUS_CODES } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import { WebSocket, WebSocketServer } from 'ws'
import { SessionId } from '@deepseek-ai/dsh-session'
import { readCookie } from '@deepseek-ai/dsh-team-browser-session'
import { memberPeer } from './policy.ts'
import { CloudRefusal } from './authority.ts'
import type { CloudLogin } from './index.ts'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-api-gateway'

interface FollowOptions {
  readonly origin: string
  readonly cookie: string
  readonly maxMessages: number
  readonly recheckIntervalMs: number
}

function reject(socket: Duplex, status: number): void {
  if (!socket.destroyed) socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** Open the same snapshot and live events used by the native Web client for a single owned cloud Session.
 * @param ctx - isolated cloud HTTP listener and runtime services.
 * @param options - allowed Web origin, cookie and stream limits. */
export function installFollow(ctx: Context, options: FollowOptions): void {
  const server = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false })
  ctx.effect(() => () => {
    for (const ws of server.clients) ws.terminate()
    server.close()
  }, 'cloud follow sockets')
  ctx.effect(() => ctx.webServer.registerUpgrade({
    path: '/cloud/api/follow',
    auth: 'anonymous',
    handler: async (req, socket, head) => {
      if (req.headers.origin !== options.origin) { reject(socket, 403); return }
      const cookie = readCookie(req, options.cookie)
      if (!cookie) { reject(socket, 401); return }
      const raw = new URL(req.url ?? '/', options.origin).searchParams.get('sessionId')
      if (!raw || !/^session-[a-f0-9-]{36}$/u.test(raw)) { reject(socket, 400); return }
      const id = SessionId(raw)
      let login: CloudLogin
      try {
        login = await ctx.cloudAccess.authenticate(cookie)
        if (!ctx.cloudAccess.sessions.owns(id, login.member)) { reject(socket, 404); return }
      } catch (error) {
        reject(socket, error instanceof CloudRefusal ? error.status : 503); return
      }
      if (socket.destroyed) return
      server.handleUpgrade(req, socket, head, (ws) => { void serve(ws, id, cookie, login).catch(() => { ws.terminate() }) })
    },
  }), 'cloud member Session follow')

  async function serve(ws: WebSocket, id: SessionId, cookie: string, login: CloudLogin): Promise<void> {
    const lifetime = new AbortController()
    const peer = memberPeer(ctx, login.member)
    const stop = (): void => { lifetime.abort() }
    ws.once('close', stop)
    ws.once('error', stop)
    ws.on('message', () => { ws.close(1008, 'read-only stream') })
    let rechecking = false
    const timer = setInterval(() => {
      if (rechecking) return
      rechecking = true
      void ctx.cloudAccess.authenticate(cookie).catch(() => {
        stop()
        ws.close(1008, 'session unavailable')
      }).finally(() => { rechecking = false })
    }, options.recheckIntervalMs)
    timer.unref()
    try {
      const frames = await ctx.typertGateway.stream({
        namespace: 'session', method: 'follow', args: { request: {
          address: { kind: 'session', sessionId: id }, maxMessages: options.maxMessages, assistantStream: true,
        } }, peer, signal: lifetime.signal,
      })
      for await (const frame of frames) {
        if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) break
        await new Promise<void>((resolve, rejectSend) => {
          ws.send(JSON.stringify(frame), (error) => {
            if (error) rejectSend(error)
            else resolve()
          })
        })
      }
      if (ws.readyState === WebSocket.OPEN) ws.close(1000)
    } finally {
      clearInterval(timer)
      stop()
      await peer.dispose()
    }
  }
}
