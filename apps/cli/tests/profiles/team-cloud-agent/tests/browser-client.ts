/** Public browser requests used by the cloud integration and Session replay clients. */
import { expect } from 'vitest'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import type { SessionFollowFrame } from '@deepseek-ai/dsh-api-session-controller/types'
import { testSecret } from './control-plane.ts'

export async function request(origin: string, path: string, options: {
  body?: object
  method?: string
  cookie?: string
  csrf?: string
  bearer?: string
} = {}) {
  return fetch(origin + path, { method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: { origin, ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.cookie ? { cookie: options.cookie } : {}), ...(options.csrf ? { 'x-dsh-csrf': options.csrf } : {}),
      ...(options.bearer ? { authorization: 'Bearer ' + options.bearer } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}) })
}

export async function result<T>(response: Response, status = 200): Promise<T> {
  const body: unknown = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(status)
  return body as T
}
export async function signIn(origin: string, person: string, admin = false) {
  const r = await request(origin, admin ? '/team/api/session' : '/cloud/api/login',
    { body: admin ? { loginName: person, secret: testSecret } : { loginName: person, password: testSecret } })
  const cookie = r.headers.getSetCookie()[0]?.split(';')[0]
  const { csrf } = await result<{ csrf: string }>(r)
  if (!cookie) throw new Error('Missing session cookie.')
  return { cookie, csrf }
}

/** Read the first employee follow frame using a fresh browser connection. */
export async function followSnapshot(origin: string, sessionId: string, cookie: string): Promise<Extract<SessionFollowFrame, { type: 'snapshot' }>> {
  const url = new URL('/cloud/api/follow', origin)
  url.protocol = 'ws:'
  url.searchParams.set('sessionId', sessionId)
  const socket = new WebSocket(url, { headers: { cookie, origin } })
  try {
    const message: unknown[] = await once(socket, 'message', { signal: AbortSignal.timeout(10000) })
    const frame = JSON.parse(String(message[0])) as SessionFollowFrame
    if (frame.type !== 'snapshot') throw new Error('Expected the native opening snapshot.')
    return frame
  } finally { socket.terminate() }
}
