/** The Runner-local account form and its navigation-only entry paths. */

import { request as httpRequest, type ServerResponse } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import * as connection from '@deepseek-ai/dsh-client-connection'
import * as login from '../src/index.ts'

interface Answer {
  readonly status: number
  readonly headers: Record<string, string | string[] | undefined>
  readonly body: string
}

let ctx: Context
let origin: string
let authenticated: boolean
let bound: boolean
let signIn: ReturnType<typeof vi.fn>
let signOut: ReturnType<typeof vi.fn>
let changePassword: ReturnType<typeof vi.fn>

/** Send one request with exactly the browser facts under test. */
function send(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${origin}${path}`, {
      method: init.method ?? 'GET',
      headers: init.headers ?? {},
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk) => { chunks.push(chunk as Buffer) })
      res.on('end', () => {
        resolve({
          status: res.statusCode as number,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', reject)
    if (init.body !== undefined) req.write(init.body)
    req.end()
  })
}

/** Mount the endpoints over a fresh server with the given plugin config. */
async function mount(config: Partial<login.Config>): Promise<void> {
  ctx = new Context()
  await ctx.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
  await ctx.plugin(connection).await()
  ctx.provide('teamAccountClient', {
    signIn,
    signOut,
    changePassword,
    state: () => Promise.resolve({
      bound,
      member: { loginName: 'alice', displayName: 'Alice' },
    }),
  })
  ctx.provide('browserSession', {
    isAuthenticated: () => authenticated,
    issueSession: async (_req: unknown, res: ServerResponse, destination: string) => {
      res.writeHead(200, { 'set-cookie': 'runner=session', 'content-type': 'text/html' })
      res.end(`<a href="${destination}">Continue</a>`)
      return true
    },
    endSession: (_req: unknown, res: ServerResponse, destination: string) => {
      authenticated = false
      res.writeHead(303, { location: destination, 'set-cookie': 'runner=; Max-Age=0; Path=/' })
      res.end()
      return true
    },
  })
  await ctx.plugin(login, login.Config(config as never)).await()
  origin = `http://127.0.0.1:${String(ctx.webServer.port)}`
}

beforeEach(async () => {
  authenticated = false
  bound = true
  signIn = vi.fn(() => Promise.resolve({ bound: true }))
  signOut = vi.fn(() => Promise.resolve())
  changePassword = vi.fn(() => Promise.resolve())
  await mount({ applicationPath: '/app' })
})

afterEach(async () => {
  await ctx.fiber.dispose()
})

describe('the local entry', () => {
  it('sends a locked browser to the local login page, never to the Control Plane', async () => {
    const opened = await send(login.OPEN_PATH)
    expect(opened.status).toBe(303)
    expect(opened.headers.location).toBe(login.LOGIN_PATH)

    const page = await send(login.LOGIN_PATH)
    expect(page.status).toBe(200)
    expect(page.body).toContain('action="/team/login"')
    expect(page.body).toContain('class="login-card"')
    expect(page.body).toContain('Personal and team workspace')
    expect(page.body).toMatch(/<span class="brand-mark" aria-hidden="true"><img src="data:image\/webp;base64,[^"]+" alt="" \/><\/span>/)
    expect(page.body).toContain('<span class="brand-name">WeWork</span>')
    expect(page.body).toContain('autocomplete="username"')
    expect(page.body).not.toContain('3095')
  })

  it('opens the application directly only for an authenticated local browser', async () => {
    authenticated = true
    const opened = await send(login.OPEN_PATH)
    expect(opened.status).toBe(303)
    expect(opened.headers.location).toBe('/app')
  })

  it('expires the browser cookie and explains why sign-in is required', async () => {
    authenticated = true
    bound = false
    const opened = await send(login.OPEN_PATH)
    expect(opened.status).toBe(303)
    expect(opened.headers['set-cookie']).toEqual(['runner=; Max-Age=0; Path=/'])
    expect(opened.headers.location).toBe(`${login.LOGIN_PATH}?session-expired=1`)
    const page = await send(opened.headers.location as string)
    expect(page.body).toContain('Your sign-in expired. Please sign in again.')
    expect(signOut).not.toHaveBeenCalled()
  })
})

describe('the local account identity', () => {
  it('serves the bound member only to an authenticated local browser', async () => {
    const locked = await send(login.ACCOUNT_PATH)
    expect(locked.status).toBe(401)

    authenticated = true
    const account = await send(login.ACCOUNT_PATH)
    expect(account.status).toBe(200)
    expect(JSON.parse(account.body)).toEqual({ loginName: 'alice', displayName: 'Alice' })
  })

  it('reports binding availability to an authenticated browser without returning identity', async () => {
    const probe = () => send(login.ACCOUNT_PATH, { method: 'HEAD' })
    expect((await probe()).status).toBe(401)
    authenticated = true
    expect(await probe()).toMatchObject({ status: 204, body: '' })
    bound = false
    expect(await probe()).toMatchObject({ status: 401, body: '' })
  })
})

describe('the installed product version', () => {
  it('answers 404 when the deployment names no version, and only to an authenticated browser', async () => {
    expect((await send(login.PRODUCT_PATH)).status).toBe(401)
    authenticated = true
    expect((await send(login.PRODUCT_PATH)).status).toBe(404)
  })

  it('serves the version the deployment names', async () => {
    await ctx.fiber.dispose()
    await mount({ applicationPath: '/app', productVersion: '1.0.0' })
    authenticated = true
    const named = await send(login.PRODUCT_PATH)
    expect(named.status).toBe(200)
    expect(JSON.parse(named.body)).toEqual({ version: '1.0.0' })
    expect((await send(login.PRODUCT_PATH, { method: 'POST' })).status).toBe(405)
  })
})

describe('submitting the account form', () => {
  it('binds the Runner and issues the local browser session', async () => {
    const body = new URLSearchParams({ loginName: 'alice', secret: 'correct horse' }).toString()
    const landed = await send(login.LOGIN_PATH, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })

    expect(signIn).toHaveBeenCalledWith('alice', 'correct horse')
    expect(landed.status).toBe(200)
    expect(landed.headers['set-cookie']).toEqual(['runner=session'])
    // Marked as reached through a sign-in, which is what lands the member on
    // an empty conversation rather than in whatever the last one was reading.
    expect(landed.body).toContain(`href="/app?${login.SIGNED_IN_PARAM}=1"`)
  })

  it('marks only a sign-in, never an already-authenticated entry', async () => {
    // Opening the application again is not a sign-in: a member who walked away
    // and came back keeps the conversation they were reading.
    authenticated = true
    const opened = await send(login.OPEN_PATH)
    expect(opened.headers.location).toBe('/app')
  })

  it('uses one message for every account refusal', async () => {
    signIn.mockRejectedValue(new Error('unknown member'))
    const landed = await send(login.LOGIN_PATH, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ loginName: 'nobody', secret: 'wrong' }).toString(),
    })
    expect(landed.status).toBe(401)
    expect(landed.body).toContain('The account or password was not accepted.')
    expect(landed.body).not.toContain('unknown member')
  })

  it('refuses a form submitted by another origin', async () => {
    const landed = await send(login.LOGIN_PATH, {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ loginName: 'alice', secret: 'password' }).toString(),
    })
    expect(landed.status).toBe(403)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('accepts an opaque Origin only with same-origin Fetch Metadata', async () => {
    const body = new URLSearchParams({ loginName: 'alice', secret: 'correct horse' }).toString()
    const accepted = await send(login.LOGIN_PATH, {
      method: 'POST',
      headers: {
        origin: 'null',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    })
    expect(accepted.status).toBe(200)

    for (const headers of [
      { origin: 'null', 'sec-fetch-site': 'cross-site' },
      { origin: 'null' },
    ]) {
      signIn.mockClear()
      const refused = await send(login.LOGIN_PATH, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
        body,
      })
      expect(refused.status).toBe(403)
      expect(signIn).not.toHaveBeenCalled()
    }
  })
})

describe('changing the password', () => {
  const body = JSON.stringify({ currentSecret: 'old-Secret-1', newSecret: 'new-Secret-2' })
  const submit = (
    init: { headers?: Record<string, string>; body?: string; method?: string } = {},
  ) => send(login.PASSWORD_PATH, {
    method: init.method ?? 'POST',
    headers: { origin, 'content-type': 'application/json', ...init.headers },
    body: init.body ?? body,
  })
  /** A Control Plane refusal as the account client reports it. */
  const refused = (reason: string, status: number, policy?: object) =>
    Object.assign(new Error(`control plane refused: ${reason}`), {
      name: 'ControlPlaneRefusedError', reason, status, policy,
    })

  it('hands both passwords to the Control Plane for an authenticated browser', async () => {
    authenticated = true
    const answer = await submit()
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.body)).toEqual({ changed: true })
    expect(changePassword).toHaveBeenCalledWith('old-Secret-1', 'new-Secret-2')
    expect(answer.headers['cache-control']).toBe('no-store')
  })

  it('refuses a locked browser, another origin, and any method but POST', async () => {
    expect((await submit()).status).toBe(401)
    authenticated = true
    expect((await submit({ headers: { origin: 'https://attacker.example' } })).status).toBe(403)
    expect((await submit({ method: 'GET', body: '' })).status).toBe(405)
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('refuses a body without both passwords', async () => {
    authenticated = true
    for (const bad of ['not json', '[1]', '{}', JSON.stringify({ currentSecret: 'a' }),
      JSON.stringify({ currentSecret: '', newSecret: 'b' }), JSON.stringify({ currentSecret: 'a', newSecret: 2 })]) {
      const answer = await submit({ body: bad })
      expect(answer.status, bad).toBe(400)
      expect(JSON.parse(answer.body)).toEqual({ error: 'malformed' })
    }
    expect((await submit({ body: JSON.stringify({ currentSecret: 'a'.repeat(20_000), newSecret: 'b' }) })).status)
      .toBe(400)
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('passes on the Control Plane words a member can act on', async () => {
    authenticated = true
    const cases: [Error, number, unknown][] = [
      [refused('current-secret-incorrect', 403), 403, { error: 'current-secret-incorrect' }],
      [refused('secret-unchanged', 400), 400, { error: 'secret-unchanged' }],
      [refused('weak-secret', 400, { minLength: 8, requiredClasses: ['digit'] }), 400,
        { error: 'weak-secret', policy: { minLength: 8, requiredClasses: ['digit'] } }],
      [refused('weak-secret', 400), 400, { error: 'weak-secret' }],
    ]
    for (const [error, status, expected] of cases) {
      changePassword.mockRejectedValueOnce(error)
      const answer = await submit()
      expect(answer.status).toBe(status)
      expect(JSON.parse(answer.body)).toEqual(expected)
    }
  })

  it('says a Control Plane that predates the endpoint cannot do this', async () => {
    authenticated = true
    changePassword.mockRejectedValueOnce(refused('unknown', 404))
    const answer = await submit()
    expect(answer.status).toBe(501)
    expect(JSON.parse(answer.body)).toEqual({ error: 'unsupported' })
  })

  it('reads every other refusal as an expired sign-in', async () => {
    authenticated = true
    for (const error of [refused('unauthorized', 401), refused('revoked', 403), refused('unknown', 500),
      Object.assign(new Error('unbound'), { name: 'NotBoundError' })]) {
      changePassword.mockRejectedValueOnce(error)
      const answer = await submit()
      expect(answer.status).toBe(401)
      expect(JSON.parse(answer.body)).toEqual({ error: 'unauthorized' })
    }
  })

  it('tells an unreachable Control Plane and an outdated Runner apart', async () => {
    authenticated = true
    changePassword.mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'ControlPlaneUnreachableError' }))
    expect((await submit()).status).toBe(502)
    changePassword.mockRejectedValueOnce(Object.assign(new Error('old'), { name: 'ProtocolUnsupportedError' }))
    expect((await submit()).status).toBe(426)
  })

  it('says nothing about a failure that is not a Control Plane answer', async () => {
    authenticated = true
    changePassword.mockRejectedValueOnce(new Error('disk on fire'))
    const answer = await submit()
    expect(answer.status).toBe(500)
    expect(JSON.parse(answer.body)).toEqual({ error: 'internal' })
  })
})

describe('signing out', () => {
  it('forgets the team credential, clears the local session, and returns to sign-in', async () => {
    authenticated = true
    const landed = await send(login.LOGOUT_PATH)
    expect(signOut).toHaveBeenCalledOnce()
    expect(landed.status).toBe(303)
    expect(landed.headers.location).toBe(login.LOGIN_PATH)
    expect(landed.headers['set-cookie']).toEqual(['runner=; Max-Age=0; Path=/'])
  })

  it('does not clear the process credential for an unauthenticated navigation', async () => {
    const landed = await send(login.LOGOUT_PATH)
    expect(signOut).not.toHaveBeenCalled()
    expect(landed.status).toBe(303)
    expect(landed.headers.location).toBe(login.LOGIN_PATH)
  })
})
