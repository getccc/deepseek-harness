/**
 * The Team Runner's local member sign-in and application-entry endpoints.
 *
 * A member types the organization account and password only into the loopback
 * Runner. The Runner authenticates against the Control Plane over its configured
 * origin, binds its device key, and unlocks this browser locally. No member
 * navigation to the administration origin is part of the flow.
 * @module @deepseek-ai/dsh-team-local-login
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-team-account-client'
import { LOGIN_LOCALES, loginPage, pageCopy, problemPage, type LoginLocale } from './pages.ts'
import {
  ACCOUNT_PATH, LOGIN_PATH, LOGOUT_PATH, OPEN_PATH, PASSWORD_PATH, PRODUCT_PATH, SESSION_EXPIRED_PARAM, SIGNED_IN_PARAM,
} from './paths.ts'

export {
  ACCOUNT_PATH, LOGIN_PATH, LOGOUT_PATH, OPEN_PATH, PASSWORD_PATH, PRODUCT_PATH, SIGNED_IN_PARAM,
} from './paths.ts'

/** Stable Cordis plugin name. */
export const name = 'team-local-login'
/** Services required before the endpoints may register. */
export const inject = ['webServer', 'teamAccountClient', 'browserSession']

/** Plugin config: where a completed sign-in lands and how much form data is accepted. */
export interface Config {
  /** Same-origin application path opened after sign-in. */
  applicationPath: string
  /** Largest form body accepted, in bytes. */
  maxRequestBodyBytes: number
  /** Locale used before the client application loads. */
  locale?: LoginLocale
  /**
   * Release version of the installed product, shown in Settings in place of
   * the client build's DSH version. An installer knows it and writes it in;
   * absent, Settings keeps the DSH version.
   */
  productVersion?: string
}

/** Plugin config schema. */
export const Config: z<Config> = z.object({
  applicationPath: z.string().default('/'),
  maxRequestBodyBytes: z.natural().min(1).default(16 * 1024),
  locale: z.union(LOGIN_LOCALES).default('en-US'),
  productVersion: z.string().min(1),
})

/** Write one response that must not be cached or leak a referring address. */
function html(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'no-referrer',
  })
  res.end(body)
}

/** Write a private same-origin JSON response. */
function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'referrer-policy': 'no-referrer',
  })
  res.end(JSON.stringify(body))
}

/** Whether this request is a top-level browser navigation. */
function isTopLevelNavigation(req: IncomingMessage): boolean {
  const mode = req.headers['sec-fetch-mode']
  const dest = req.headers['sec-fetch-dest']
  if (mode === undefined && dest === undefined) return req.method === 'GET'
  return req.method === 'GET' && mode === 'navigate' && dest === 'document'
}

/**
 * Whether a form submission came from the same local origin it targets.
 *
 * The login response's `Referrer-Policy: no-referrer` makes browsers serialize
 * the form's Origin as `null`. Fetch Metadata must independently classify that
 * opaque navigation as same-origin; a cross-site page cannot set that header.
 */
function isSameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  const host = req.headers.host
  if (host === undefined) return false
  if (origin === 'null') return req.headers['sec-fetch-site'] === 'same-origin'
  if (typeof origin !== 'string') return false
  try {
    const parsed = new URL(origin)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host === host
  } catch {
    return false
  }
}

/** Read a bounded URL-encoded form. */
async function readForm(req: IncomingMessage, limit: number): Promise<URLSearchParams | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.byteLength
    if (size > limit) return undefined
    chunks.push(buffer)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

/** Read a bounded JSON object body, or undefined when it is too large or not an object. */
async function readJsonObject(req: IncomingMessage, limit: number): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.byteLength
    if (size > limit) return undefined
    chunks.push(buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    // Unparsable JSON is answered like any other body this endpoint cannot use.
    return undefined
  }
}

/**
 * Answer a failed password change in words the client can localize.
 *
 * The Control Plane's own refusal words pass through for the cases the member
 * can act on; every other refusal reads as an expired sign-in, and anything
 * that is not a Control Plane answer is this Runner's problem, which says nothing more.
 */
function passwordFailure(res: ServerResponse, error: unknown): void {
  const name = error instanceof Error ? error.name : ''
  if (name === 'ControlPlaneUnreachableError') {
    json(res, 502, { error: 'unreachable' })
    return
  }
  if (name === 'ProtocolUnsupportedError') {
    json(res, 426, { error: 'update-required' })
    return
  }
  if (name === 'NotBoundError') {
    json(res, 401, { error: 'unauthorized' })
    return
  }
  if (name === 'ControlPlaneRefusedError') {
    const refusal = error as Error & { reason: string; status: number; policy?: unknown }
    if (refusal.reason === 'current-secret-incorrect') {
      json(res, 403, { error: 'current-secret-incorrect' })
    } else if (refusal.reason === 'secret-unchanged') {
      json(res, 400, { error: 'secret-unchanged' })
    } else if (refusal.reason === 'weak-secret') {
      json(res, 400, {
        error: 'weak-secret',
        ...(refusal.policy === undefined ? {} : { policy: refusal.policy }),
      })
    } else if (refusal.reason === 'unknown' && refusal.status === 404) {
      // A Control Plane build that predates the endpoint.
      json(res, 501, { error: 'unsupported' })
    } else {
      json(res, 401, { error: 'unauthorized' })
    }
    return
  }
  json(res, 500, { error: 'internal' })
}

/**
 * Where a member lands the moment they sign in.
 * @param destination - the configured application path.
 * @returns that path, marked as reached through a sign-in.
 */
function signedInDestination(destination: string): string {
  return `${destination}${destination.includes('?') ? '&' : '?'}${SIGNED_IN_PARAM}=1`
}

/**
 * Register the Runner-local sign-in endpoints.
 * @param ctx - Host context carrying the web server, team account, and browser session.
 * @param config - resolved plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const destination = config.applicationPath
  const copy = pageCopy(config.locale ?? 'en-US')

  const login: WebRoute = {
    kind: 'exact',
    path: LOGIN_PATH,
    auth: 'trusted-host',
    handler: async (req, res) => {
      if (req.method === 'GET') {
        const url = new URL(req.url ?? LOGIN_PATH, 'http://dsh.invalid')
        const notice = url.searchParams.get(SESSION_EXPIRED_PARAM) === '1' ? copy.sessionExpired : undefined
        html(res, 200, loginPage(copy, notice))
        return
      }
      if (req.method !== 'POST') {
        html(res, 405, problemPage(copy, copy.formOnly))
        return
      }
      if (!isSameOrigin(req)) {
        html(res, 403, problemPage(copy, copy.differentOrigin))
        return
      }
      const form = await readForm(req, config.maxRequestBodyBytes)
      const loginName = form?.get('loginName') ?? ''
      const secret = form?.get('secret') ?? ''
      if (form === undefined || loginName.length === 0 || secret.length === 0) {
        html(res, 400, loginPage(copy, copy.enterBoth))
        return
      }
      try {
        await ctx.teamAccountClient.signIn(loginName, secret)
      } catch (error) {
        if (error instanceof Error && error.name === 'ProtocolUnsupportedError') {
          html(res, 426, loginPage(copy, copy.updateRequired))
          return
        }
        html(res, 401, loginPage(copy, copy.credentialsRefused))
        return
      }
      if (!await ctx.browserSession.issueSession(req, res, signedInDestination(destination))) {
        html(res, 400, problemPage(copy, copy.sessionFailed))
      }
    },
  }

  const open: WebRoute = {
    kind: 'exact',
    path: OPEN_PATH,
    auth: 'trusted-host',
    handler: async (req, res) => {
      if (!isTopLevelNavigation(req)) {
        html(res, 405, problemPage(copy, copy.navigationOnly))
        return
      }
      if (ctx.browserSession.isAuthenticated(req)) {
        if (!(await ctx.teamAccountClient.state()).bound) {
          ctx.browserSession.endSession(req, res, `${LOGIN_PATH}?${SESSION_EXPIRED_PARAM}=1`)
          return
        }
        res.writeHead(303, { 'cache-control': 'no-store', location: destination, 'referrer-policy': 'no-referrer' })
        res.end()
        return
      }
      res.writeHead(303, { 'cache-control': 'no-store', location: LOGIN_PATH, 'referrer-policy': 'no-referrer' })
      res.end()
    },
  }

  const logout: WebRoute = {
    kind: 'exact',
    path: LOGOUT_PATH,
    auth: 'trusted-host',
    handler: async (req, res) => {
      if (!isTopLevelNavigation(req)) {
        html(res, 405, problemPage(copy, copy.navigationOnly))
        return
      }
      if (!ctx.browserSession.isAuthenticated(req)) {
        res.writeHead(303, { 'cache-control': 'no-store', location: LOGIN_PATH, 'referrer-policy': 'no-referrer' })
        res.end()
        return
      }
      await ctx.teamAccountClient.signOut()
      ctx.browserSession.endSession(req, res, LOGIN_PATH)
    },
  }

  const account: WebRoute = {
    kind: 'exact',
    path: ACCOUNT_PATH,
    auth: 'trusted-host',
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'method not allowed' })
        return
      }
      if (!ctx.browserSession.isAuthenticated(req)) {
        json(res, 401, { error: 'unauthorized' })
        return
      }
      const state = await ctx.teamAccountClient.state()
      if (req.method === 'HEAD') {
        res.writeHead(state.bound ? 204 : 401, { 'cache-control': 'no-store' }).end()
        return
      }
      if (!state.bound || state.member === undefined) {
        json(res, 404, { error: 'account unavailable' })
        return
      }
      json(res, 200, state.member)
    },
  }

  const password: WebRoute = {
    kind: 'exact',
    path: PASSWORD_PATH,
    auth: 'trusted-host',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        json(res, 405, { error: 'method not allowed' })
        return
      }
      if (!ctx.browserSession.isAuthenticated(req)) {
        json(res, 401, { error: 'unauthorized' })
        return
      }
      if (!isSameOrigin(req)) {
        json(res, 403, { error: 'different-origin' })
        return
      }
      const body = await readJsonObject(req, config.maxRequestBodyBytes)
      const currentSecret = body?.currentSecret
      const newSecret = body?.newSecret
      if (typeof currentSecret !== 'string' || currentSecret.length === 0
        || typeof newSecret !== 'string' || newSecret.length === 0) {
        json(res, 400, { error: 'malformed' })
        return
      }
      try {
        await ctx.teamAccountClient.changePassword(currentSecret, newSecret)
      } catch (error) {
        passwordFailure(res, error)
        return
      }
      json(res, 200, { changed: true })
    },
  }

  const product: WebRoute = {
    kind: 'exact',
    path: PRODUCT_PATH,
    auth: 'trusted-host',
    handler: (req, res) => {
      if (req.method !== 'GET') {
        json(res, 405, { error: 'method not allowed' })
        return
      }
      if (!ctx.browserSession.isAuthenticated(req)) {
        json(res, 401, { error: 'unauthorized' })
        return
      }
      if (config.productVersion === undefined) {
        json(res, 404, { error: 'product version unavailable' })
        return
      }
      json(res, 200, { version: config.productVersion })
    },
  }

  for (const route of [login, open, logout, account, password, product]) {
    ctx.effect(() => ctx.webServer.register(route), `team-local-login: ${route.path}`)
  }
}
