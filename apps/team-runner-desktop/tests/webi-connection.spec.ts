import { describe, expect, it, vi } from 'vitest'
import * as certificates from '../src/webi-certificate.ts'
import { connectWebi } from '../src/webi-connection.ts'
import { RUNNER_ORIGIN } from '../src/webi-ipc.ts'

const origin = 'https://webi.example.test'
const employee = 'reader@example.test'
const local = RUNNER_ORIGIN + '/api/wework-webi/connection'
const personalTokens = origin + '/api/v1/user/me/personal-access-tokens'
const uuid = 'd08e5540-fecd-41f5-96b3-3f4350a008b5'
const ok = (results: object): Response => Response.json({ status: 'ok', results })

function fixture(options: {
  email?: string
  origin?: string
  tlsServerName?: string
  connected?: boolean
  cancel?: boolean
  expectedAccountTag?: string
  shortExpiry?: boolean
  denied?: boolean
  reject?: number
  unknown?: boolean
  failIssue?: boolean
  wait?: boolean
  uuidInGrant?: boolean
} = {}) {
  const received: string[] = []
  let description = ''
  let attempts = 0
  const site = options.origin ?? origin
  const tokenUrl = site + '/api/v1/user/me/personal-access-tokens'
  const disposed = vi.fn(async () => undefined)
  const localRequest = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(local)
    expect(init.redirect).toBe('error')
    expect(init.credentials).toBe('include')
    expect(new Headers(init.headers).get('origin')).toBe(RUNNER_ORIGIN)
    if (init.method !== 'POST') {
      return Response.json({ origin: site, tlsServerName: options.tlsServerName, email: employee, connected: options.connected ?? false }, { headers: { etag: '"employee-device"' } })
    }
    if (typeof init.body !== 'string') throw new Error('Expected JSON')
    const body = JSON.parse(init.body) as { token: string; expiresAt: string }
    expect(body.token).toBe('issued-personal-token')
    if (options.shortExpiry) {
      expect(Date.parse(body.expiresAt)).toBeLessThan(Date.now() + 2 * 86400000)
    } else {
      expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now() + 29 * 86400000)
    }
    expect(new Headers(init.headers).get('if-match')).toBe('"employee-device"')
    if (options.unknown) throw new Error('disconnected')
    return Response.json({ connected: true }, { status: options.reject ?? 200 })
  })
  const open = vi.fn((_url: string, cancel: () => void) => {
    if (options.cancel) cancel()
    return {
      atWebi: () => true,
      fetch: async (url: string, init: RequestInit) => {
        received.push((init.method ?? 'GET') + ' ' + url)
        expect(init.redirect).toBe('error')
        if (url === site + '/api/v1/user') {
          if (options.wait && attempts++ === 0) return new Response(null, { status: 401 })
          return ok({ email: options.email ?? employee, isActive: true })
        }
        if (init.method === 'DELETE' && url === tokenUrl + '/' + uuid) return new Response(null, { status: 204 })
        expect(url).toBe(tokenUrl)
        if (!init.method) return ok([{ uuid, description }])
        expect(init.method).toBe('POST')
        if (typeof init.body !== 'string') throw new Error('Expected JSON')
        description = (JSON.parse(init.body) as { description: string }).description
        if (options.failIssue) throw new Error('could not confirm issuance')
        if (options.denied) return new Response(null, { status: 403 })
        if (options.shortExpiry) return ok({ token: 'issued-personal-token', expiresAt: new Date(Date.now() + 86400000).toISOString() })
        return ok({ token: 'issued-personal-token', ...options.uuidInGrant ? { uuid } : {} })
      },
      wait: async () => undefined,
      dispose: disposed,
    }
  })
  const run = () => connectWebi({ ...options.expectedAccountTag === undefined ? {} : { expectedAccountTag: options.expectedAccountTag }, runnerFetch: localRequest, open, signal: new AbortController().signal, locale: 'en' })
  return { run, localRequest, open, disposed, received }
}

describe('the employee-initiated WebI connection', () => {
  it('opens the verified IP and requests the employee identity and grant on that same origin', async () => {
    const ip = 'https://192.0.2.53'
    const check: certificates.WebiCertificateCheck = () => -2
    const verify = vi.spyOn(certificates, 'verifyWebiPeer').mockResolvedValueOnce(check)
    try {
      const f = fixture({ origin: ip, tlsServerName: 'webi.example.test' })
      expect(await f.run()).toEqual({ status: 'connected' })
      expect(verify).toHaveBeenCalledWith(new URL(ip), 'webi.example.test', expect.any(AbortSignal))
      expect(f.open).toHaveBeenCalledWith(ip, expect.any(Function), check)
      expect(f.received).toEqual(['GET ' + ip + '/api/v1/user', 'POST ' + ip + '/api/v1/user/me/personal-access-tokens'])
      verify.mockRejectedValueOnce(new Error('TLS verification failed'))
      const refused = fixture({ origin: ip, tlsServerName: 'webi.example.test' })
      const outcome = await refused.run()
      expect(outcome.status).toBe('failed')
      expect(outcome.message).toContain('certificate')
      expect(refused.open).not.toHaveBeenCalled()
      expect(refused.localRequest).toHaveBeenCalledOnce()
    } finally {
      verify.mockRestore()
    }
  })
  it.each([[origin, 'webi.example.test'], ['https://192.0.2.53', '*.example.test']])('rejects an invalid IP login identity before opening %s', async (site, name) => {
    const f = fixture({ origin: site, tlsServerName: name })
    expect(await f.run()).toMatchObject({ status: 'failed' })
    expect(f.open).not.toHaveBeenCalled()
  })
  it('waits for WebI sign-in, then sends one personal token to the initiating Runner session', async () => {
    const f = fixture({ wait: true })
    expect(await f.run()).toEqual({ status: 'connected' })
    expect(f.received).toEqual(['GET ' + origin + '/api/v1/user', 'GET ' + origin + '/api/v1/user', 'POST ' + personalTokens])
    expect(f.localRequest).toHaveBeenCalledTimes(2)
    expect(f.disposed).toHaveBeenCalledOnce()
  })
  it('leaves an existing binding in place, and closing sign-in cancels before requesting a grant', async () => {
    const existing = fixture({ connected: true })
    expect(await existing.run()).toEqual({ status: 'connected' })
    expect(existing.open).not.toHaveBeenCalled()
    const cancelled = fixture({ cancel: true })
    expect(await cancelled.run()).toEqual({ status: 'cancelled' })
    expect(cancelled.received).toEqual([])
    expect(cancelled.disposed).toHaveBeenCalledOnce()
  })
  it('requires the requesting browser and the desktop to use the same WeWork device family', async () => {
    const blocked = fixture({ expectedAccountTag: '"another-device"' })
    expect((await blocked.run()).status).toBe('failed')
    expect(blocked.open).not.toHaveBeenCalled()
    const same = fixture({ expectedAccountTag: '"employee-device"' })
    expect(await same.run()).toEqual({ status: 'connected' })
  })
  it('commits the earlier expiry supplied by WebI', async () => {
    const f = fixture({ shortExpiry: true })
    expect(await f.run()).toEqual({ status: 'connected' })
  })
  it('reports a refused grant without exposing upstream content', async () => {
    const f = fixture({ denied: true })
    const outcome = await f.run()
    expect(outcome.status).toBe('failed')
    expect(outcome.message).toContain('did not allow')
    expect(f.localRequest).toHaveBeenCalledOnce()
  })
  it.each(['http://webi.example.test', origin + '/other', 'https://person@webi.example.test'])('refuses an invalid origin before prompting (%s)', async (address) => {
    const f = fixture({ origin: address })
    expect(await f.run()).toMatchObject({ status: 'failed' })
    expect(f.open).not.toHaveBeenCalled()
  })
  it('ends a different employee’s sign-in before requesting access', async () => {
    const f = fixture({ email: 'other@example.test' })
    expect(await f.run()).toMatchObject({ status: 'failed' })
    expect(f.received).toEqual(['GET ' + origin + '/api/v1/user'])
    expect(f.localRequest).toHaveBeenCalledOnce()
  })
  it.each([false, true])('revokes only the new personal token when the Runner refuses the grant (creation returns UUID: %s)', async (uuidInGrant) => {
    const f = fixture({ reject: 412, uuidInGrant })
    expect(await f.run()).toMatchObject({ status: 'failed' })
    expect(f.received.at(-1)).toBe('DELETE ' + personalTokens + '/' + uuid)
    expect(f.disposed).toHaveBeenCalledOnce()
  })
  it.each([{ unknown: true }, { reject: 503 }, { failIssue: true }])('preserves an unknown write outcome without another write (%o)', async (options) => {
    const f = fixture(options)
    const outcome = await f.run()
    expect(outcome.status).toBe('failed')
    expect(outcome.message).toContain('confirm')
    expect(f.received).toEqual(['GET ' + origin + '/api/v1/user', 'POST ' + personalTokens])
  })
})
