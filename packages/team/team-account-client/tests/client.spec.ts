/**
 * What this computer keeps, and what it does with it.
 *
 * The client is exercised against a real Control Plane composition rather than
 * a stubbed one: the calls it makes are only correct if the other side accepts
 * them, and the signatures it produces are only correct if a key it generated
 * itself verifies against a digest the Control Plane stored.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import type { OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import type { Audit } from '@deepseek-ai/dsh-audit'
import type { DeviceAuthorization, RefreshRotationResult } from '@deepseek-ai/dsh-device-authorization'
import { CredentialRefusedError } from '@deepseek-ai/dsh-device-authorization'
import TeamAccountClient, {
  ControlPlaneRefusedError,
  ControlPlaneUnreachableError,
  NotBoundError,
  ProtocolUnsupportedError,
  platformWord,
  type Config,
} from '../src/index.ts'
import { DEVICE_KEY_RECORD, TEAM_CREDENTIAL_RECORD, modifyCredential } from '../src/storage.ts'
import { PASSWORD, startAccountControlPlane } from './control-plane-fixture.ts'

let cp: Context
let runner: Context
let home: string
let client: TeamAccountClient
let auth: DeviceAuthorization
let orgId: OrgId
let alice: UserId

const CALLBACK = 'http://127.0.0.1:3080/team/callback'

/** Boot a Control Plane with the Runner-facing endpoints, on an OS-assigned port. */
async function bootControlPlane(codeTtlMs = 60_000, accessTokenTtlMs = 900_000): Promise<Context> {
  const fixture = await startAccountControlPlane(codeTtlMs, accessTokenTtlMs)
  orgId = fixture.orgId
  alice = fixture.alice
  return fixture.context
}

/** Boot a Runner holding its own credential store. */
async function bootRunner(controlPlane: Context, config: Partial<Config> = {}): Promise<Context> {
  const context = new Context()
  await context.plugin(LocalCredentials, {
    path: join(home, 'credentials.json'),
    dshHome: home,
    watch: false,
  }).await()
  await context.plugin(TeamAccountClient, {
    controlPlaneUrl: `http://127.0.0.1:${String(controlPlane.webServer.port)}`,
    callbackUri: CALLBACK,
    runnerVersion: '2.4.1',
    refreshLeadMs: 60_000,
    ...config,
  }).await()
  return context
}

/** Walk a whole binding, standing in for the member's confirmation. */
async function bind(): Promise<void> {
  const handle = await client.begin()
  const transactionId = new URL(handle.confirmUrl).pathname.split('/').pop() as string
  const issued = await auth.confirm(transactionId as never, {
    orgId, userId: alice, authenticationId: 'session:browser-session',
  })
  await client.complete(transactionId as never, issued.code)
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-account-client-'))
  cp = await bootControlPlane()
  runner = await bootRunner(cp)
  client = runner.get('teamAccountClient') as TeamAccountClient
  auth = cp.get('deviceAuthorization') as DeviceAuthorization
})

afterEach(async () => {
  await runner.fiber.dispose()
  await cp.fiber.dispose()
  await rm(home, { recursive: true, force: true })
})

describe('binding', () => {
  it('signs in with the member account without navigating to the Control Plane', async () => {
    expect(await client.signIn('alice', PASSWORD)).toMatchObject({
      bound: true,
      member: { loginName: 'alice', displayName: 'Alice' },
    })
    expect(await client.state()).toMatchObject({
      member: { loginName: 'alice', displayName: 'Alice' },
    })
    expect((await auth.listDevices(orgId))[0]).toMatchObject({ ownerId: alice })
  })

  it('revokes the credential replaced by a later sign-in on this device', async () => {
    await client.signIn('alice', PASSWORD)
    const first = await client.accessToken()
    await client.signIn('alice', PASSWORD)

    expect(await auth.verifyAccessToken(first)).toBeUndefined()
    expect(await auth.verifyAccessToken(await client.accessToken())).toMatchObject({ principalId: alice })
  })

  it('keeps invalid account credentials reasonless', async () => {
    await expect(client.signIn('alice', 'wrong-password'))
      .rejects.toMatchObject({ name: 'ControlPlaneRefusedError', reason: 'unauthorized', status: 401 })
  })

  it('reports a Control Plane that never answered as unreachable rather than refused', async () => {
    const offline = await bootRunner(cp, { controlPlaneUrl: 'http://127.0.0.1:1' })
    const unreachable = offline.get('teamAccountClient') as TeamAccountClient
    const failure = await unreachable.signIn('alice', PASSWORD).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ControlPlaneUnreachableError)
    expect(failure).not.toBeInstanceOf(ControlPlaneRefusedError)
    await offline.fiber.dispose()
  })

  it('starts unbound, and knows it', async () => {
    expect(await client.state()).toEqual({ bound: false })
    await expect(client.accessToken()).rejects.toBeInstanceOf(NotBoundError)
  })

  it('completes a binding the Control Plane accepts', async () => {
    await bind()
    const state = await client.state()
    expect(state.bound).toBe(true)
    const [device] = await auth.listDevices(orgId)
    expect(state.deviceId).toBe(device?.id)
    expect(device).toMatchObject({ ownerId: alice, runnerVersion: '2.4.1' })
  })

  it('signs with a key it generated and never sent', async () => {
    await bind()
    const [device] = await auth.listDevices(orgId)
    const record = await runner.credentials.readRecord(DEVICE_KEY_RECORD)
    expect(record?.kind).toBe('grant')
    const payload = (record as { payload: { publicKey: string; privateKey: string } }).payload
    // The Control Plane holds the public half and nothing else; the private half
    // exists only in this computer's credential store.
    expect(device?.publicKey).toBe(payload.publicKey)
    expect(JSON.stringify(device)).not.toContain(payload.privateKey)
  })

  it('keeps the same device key across a restart', async () => {
    await bind()
    const first = await auth.listDevices(orgId)
    await runner.fiber.dispose()
    runner = await bootRunner(cp)
    client = runner.get('teamAccountClient') as TeamAccountClient
    await bind()
    const second = await auth.listDevices(orgId)
    expect(second).toHaveLength(1)
    expect(second[0]?.id).toBe(first[0]?.id)
  })

  it('refuses to complete a binding this process did not begin', async () => {
    await expect(client.complete('some-transaction' as never, 'a-code'))
      .rejects.toBeInstanceOf(NotBoundError)
  })

  it('reports the Control Plane refusal word rather than a message', async () => {
    const handle = await client.begin()
    const transactionId = new URL(handle.confirmUrl).pathname.split('/').pop() as string
    await auth.confirm(transactionId as never, { orgId, userId: alice, authenticationId: 'session:s' })
    await expect(client.complete(transactionId as never, 'a-code-nobody-issued'))
      .rejects.toMatchObject({ name: 'ControlPlaneRefusedError', reason: 'unknown', status: 403 })
  })
})

describe('holding the credential', () => {
  it('reports an upgrade on the first refresh without signing in again', async () => {
    const binding = await client.signIn('alice', PASSWORD)
    const first = await client.accessToken()
    const claims = await auth.verifyAccessToken(first)
    expect.assert(claims)
    await runner.fiber.dispose()
    runner = await bootRunner(cp, { runnerVersion: '2.5.0' })
    client = runner.teamAccountClient

    const now = vi.spyOn(Date, 'now').mockReturnValue(claims.expiresAt - 60_001)
    try {
      expect(await client.accessToken()).toBe(first)
      expect(await auth.listDevices(orgId)).toMatchObject([{ id: binding.deviceId, runnerVersion: '2.4.1' }])
      now.mockReturnValue(claims.expiresAt - 60_000)
      expect(await client.accessToken()).not.toBe(first)
      expect(await auth.listDevices(orgId)).toMatchObject([{
        id: binding.deviceId, runnerVersion: '2.5.0', lastSeenAt: Date.now(),
      }])
    } finally {
      now.mockRestore()
    }
  })

  it('serves the stored access token while it has time left', async () => {
    await bind()
    const first = await client.accessToken()
    expect(await client.accessToken()).toBe(first)
    expect(await auth.verifyAccessToken(first)).toMatchObject({ orgId, principalId: alice })
  })

  it('refreshes before the token can lose its own race', async () => {
    // A lead longer than the token's life means every read refreshes, which is
    // what a Runner does when it wakes to a token about to lapse.
    runner = await bootRunner(cp, { refreshLeadMs: 3_600_000 })
    client = runner.get('teamAccountClient') as TeamAccountClient
    await client.signIn('alice', PASSWORD)
    const first = await client.accessToken()
    const second = await client.accessToken()
    expect(second).not.toBe(first)
    expect(await auth.verifyAccessToken(second)).toMatchObject({ orgId })
    expect(await client.state()).toMatchObject({
      member: { loginName: 'alice', displayName: 'Alice' },
    })
  })

  it('shares one refresh between callers that wake to the same lapsing token', async () => {
    // The model catalog and the knowledge search both ask for a token when the
    // browser reconnects. Each exchange spends the refresh token it presents,
    // and the Control Plane reads a second presentation of a spent token as a
    // replay that revokes the family, so the two must share one exchange.
    runner = await bootRunner(cp, { refreshLeadMs: 3_600_000 })
    client = runner.get('teamAccountClient') as TeamAccountClient
    await bind()
    const tokens = await Promise.all([client.accessToken(), client.accessToken(), client.accessToken()])
    expect(new Set(tokens).size).toBe(1)
    expect(await auth.verifyAccessToken(tokens[0])).toMatchObject({ orgId })
    // The family is still alive: the next wake exchanges the rotated token.
    const later = await client.accessToken()
    expect(later).not.toBe(tokens[0])
    expect(await auth.verifyAccessToken(later)).toMatchObject({ orgId })
  })

  it.each([
    ['a lost response', () => { throw new Error('lost committing response') }],
    ['an invalid expiry', (reply: RefreshRotationResult) => ({ ...reply, refreshExpiresAt: NaN })],
    ['a missing access token', (reply: RefreshRotationResult) => ({ ...reply, accessToken: '' })],
  ] as const)('recovers a committed rotation after %s', async (_name, interrupt) => {
    client.config.refreshLeadMs = 3_600_000
    const binding = await client.signIn('alice', PASSWORD)
    const rotate = auth.rotateRefresh.bind(auth)
    const exchanges = vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async request => interrupt(await rotate(request)))

    const token = await client.accessToken()
    expect(await auth.verifyAccessToken(token)).toMatchObject({ deviceId: binding.deviceId, principalId: alice })
    expect(await client.state()).toEqual(binding)
    expect(exchanges).toHaveBeenCalledTimes(3)
    expect(exchanges.mock.calls[0]).toEqual(exchanges.mock.calls[1])
  })

  it('resumes a saved rotation after restarting when the final credential write failed', async () => {
    client.config.refreshLeadMs = 3_600_000
    const binding = await client.signIn('alice', PASSWORD)
    const rotate = auth.rotateRefresh.bind(auth)
    const writes = vi.spyOn(runner.credentials, 'modifyRecord')
    vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async (request) => {
      const result = await rotate(request)
      writes.mockRejectedValueOnce(new Error('credential store unavailable'))
      return result
    })

    await expect(client.accessToken()).rejects.toThrow('credential store unavailable')
    await runner.fiber.dispose()
    runner = await bootRunner(cp, { refreshLeadMs: 3_600_000 })
    client = runner.get('teamAccountClient') as TeamAccountClient

    expect(await auth.verifyAccessToken(await client.accessToken())).toMatchObject({ principalId: alice })
    expect(await client.state()).toEqual(binding)
  })

  it('keeps the current credential when the proposed successor cannot be saved', async () => {
    await client.signIn('alice', PASSWORD)
    const token = await client.accessToken()
    client.config.refreshLeadMs = 3_600_000
    const write = runner.credentials.modifyRecord.bind(runner.credentials)
    const exchange = vi.spyOn(auth, 'rotateRefresh')
    vi.spyOn(runner.credentials, 'modifyRecord').mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('could not save the successor'))

    await expect(client.accessToken()).rejects.toThrow('could not save the successor')
    expect(exchange).not.toHaveBeenCalled()
    expect(await auth.verifyAccessToken(token)).toMatchObject({ principalId: alice })
    expect(await auth.verifyAccessToken(await client.accessToken())).toMatchObject({ principalId: alice })
  })

  it('shares a staged successor across Runners using the same credential store', async () => {
    client.config.refreshLeadMs = 3_600_000
    await client.signIn('alice', PASSWORD)
    const other = await bootRunner(cp, { refreshLeadMs: 3_600_000 })
    const rotate = auth.rotateRefresh.bind(auth)
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const exchanges = vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async (request) => {
      entered.resolve(undefined)
      await release.promise
      return rotate(request)
    })
    const first = client.accessToken()
    try {
      await Promise.race([entered.promise, first])
      const second = await other.teamAccountClient.accessToken()
      release.resolve(undefined)
      expect(await first).toBe(second)
      expect(await auth.verifyAccessToken(second)).toMatchObject({ principalId: alice })
      expect(exchanges).toHaveBeenCalledTimes(2)
      expect(exchanges.mock.calls[0]).toEqual(exchanges.mock.calls[1])
    } finally {
      release.resolve(undefined)
      await Promise.allSettled([first, other.fiber.dispose()])
    }
  })

  it('keeps a late access token for a successor already installed by another Runner', async () => {
    client.config.refreshLeadMs = 3_600_000
    await client.signIn('alice', PASSWORD)
    const other = await bootRunner(cp, { refreshLeadMs: 3_600_000 })
    const rotate = auth.rotateRefresh.bind(auth)
    const firstCommitted = Promise.withResolvers<undefined>()
    const secondStarted = Promise.withResolvers<undefined>()
    const releaseFirst = Promise.withResolvers<undefined>()
    const releaseSecond = Promise.withResolvers<undefined>()
    vi.spyOn(auth, 'rotateRefresh')
      .mockImplementationOnce(async (request) => {
        const issued = await rotate(request)
        firstCommitted.resolve(undefined)
        await releaseFirst.promise
        return issued
      })
      .mockImplementationOnce(rotate)
      .mockImplementationOnce(async (request) => {
        secondStarted.resolve(undefined)
        await releaseSecond.promise
        return rotate(request)
      })
    const first = client.accessToken()
    let second: Promise<string> | undefined
    try {
      await Promise.race([firstCommitted.promise, first])
      second = other.teamAccountClient.accessToken()
      await Promise.race([secondStarted.promise, second])
      releaseFirst.resolve(undefined)
      expect(await auth.verifyAccessToken(await first)).toMatchObject({ principalId: alice })
      releaseSecond.resolve(undefined)
      expect(await auth.verifyAccessToken(await second)).toMatchObject({ principalId: alice })
    } finally {
      releaseFirst.resolve(undefined)
      releaseSecond.resolve(undefined)
      await Promise.allSettled([first, second])
      await other.fiber.dispose()
    }
  })

  it('rechecks the credential on disk before starting a refresh from a stale cache', async () => {
    await client.signIn('alice', PASSWORD)
    await modifyCredential(runner.credentials, current => current && { ...current, accessExpiresAt: 0 })
    const other = await bootRunner(cp)
    try {
      const exchange = vi.spyOn(auth, 'rotateRefresh')
      expect(await other.teamAccountClient.accessToken()).toBe(await client.accessToken())
      expect(exchange).toHaveBeenCalledTimes(1)

      client.config.refreshLeadMs = 3_600_000
      await other.teamAccountClient.signOut()
      await expect(client.accessToken()).rejects.toBeInstanceOf(NotBoundError)
      expect(exchange).toHaveBeenCalledTimes(1)
    } finally {
      await other.fiber.dispose()
    }
  })

  it('leaves sign-out in effect when a refresh response arrives late', async () => {
    client.config.refreshLeadMs = 3_600_000
    await client.signIn('alice', PASSWORD)
    const rotate = auth.rotateRefresh.bind(auth)
    const committed = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async (request) => {
      const result = await rotate(request)
      committed.resolve(undefined)
      await release.promise
      return result
    })
    const refresh = client.accessToken()
    try {
      await Promise.race([committed.promise, refresh])
      await client.signOut()
      release.resolve(undefined)
      await expect(refresh).rejects.toBeInstanceOf(NotBoundError)
      expect(await runner.credentials.readRecord(TEAM_CREDENTIAL_RECORD)).toBeUndefined()
    } finally {
      release.resolve(undefined)
      await Promise.allSettled([refresh])
    }
  })

  it('drops a revoked credential as soon as its cached access token is refused', async () => {
    await bind()
    const token = await client.accessToken()
    const [device] = await auth.listDevices(orgId)
    await auth.revokeDevice(device?.id as never)
    await expect(client.accessToken(token)).rejects.toMatchObject({ reason: 'revoked' })
    expect(await client.state()).toEqual({ bound: false })
    expect(await runner.credentials.readRecord(TEAM_CREDENTIAL_RECORD)).toEqual({ kind: 'grant', payload: null })
    await expect(client.accessToken()).rejects.toBeInstanceOf(NotBoundError)
  })

  it.each(['unknown', 'expired', 'reused', 'signature-mismatch'] as const)(
    'clears a credential when the refresh protocol returns %s', async (reason) => {
      client.config.refreshLeadMs = 3_600_000
      await bind()
      vi.spyOn(auth, 'rotateRefresh').mockRejectedValueOnce(new CredentialRefusedError(reason))
      await expect(client.accessToken()).rejects.toMatchObject({ reason })
      expect(await client.state()).toEqual({ bound: false })
    },
  )

  it('refreshes a refused access token while the device credential is still valid', async () => {
    const binding = await client.signIn('alice', PASSWORD)
    const previous = await client.accessToken()
    const cached = client.accessToken()
    const refreshed = client.accessToken(previous)
    expect(await cached).toBe(previous)
    const token = await refreshed
    expect(token).not.toBe(previous)
    expect(await auth.verifyAccessToken(token)).toMatchObject({ principalId: alice })
    expect(await client.state()).toEqual(binding)
  })

  it('keeps the binding when the refresh response is unavailable or has another refusal', async () => {
    client.config.refreshLeadMs = 3_600_000
    const binding = await client.signIn('alice', PASSWORD)
    vi.spyOn(auth, 'rotateRefresh').mockRejectedValueOnce(new CredentialRefusedError('binding-mismatch'))
      .mockRejectedValue(new Error('temporarily unavailable'))
    await expect(client.accessToken()).rejects.toMatchObject({ reason: 'binding-mismatch' })
    await expect(client.accessToken()).rejects.toMatchObject({ status: 500 })
    expect(await client.state()).toEqual(binding)
  })

  it('keeps the new sign-in when the previous binding receives a late refusal', async () => {
    client.config.refreshLeadMs = 3_600_000
    await client.signIn('alice', PASSWORD)
    const rotate = auth.rotateRefresh.bind(auth)
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    vi.spyOn(auth, 'rotateRefresh').mockImplementationOnce(async (request) => {
      entered.resolve(undefined)
      await release.promise
      return rotate(request)
    })
    const refresh = client.accessToken()
    try {
      await Promise.race([entered.promise, refresh])
      const newer = await client.signIn('alice', PASSWORD)
      release.resolve(undefined)
      await expect(refresh).rejects.toMatchObject({ reason: 'revoked' })
      expect(await client.state()).toEqual(newer)
    } finally {
      release.resolve(undefined)
      await Promise.allSettled([refresh])
    }
  })

  it('forgets the credential on sign-out and keeps the device key', async () => {
    await bind()
    await client.signOut()
    expect(await client.state()).toEqual({ bound: false })
    await expect(client.accessToken()).rejects.toBeInstanceOf(NotBoundError)
    expect(await runner.credentials.readRecord(TEAM_CREDENTIAL_RECORD)).toBeUndefined()
    // The computer is still the same computer: binding again reuses its key.
    expect(await runner.credentials.readRecord(DEVICE_KEY_RECORD)).toBeDefined()
  })
})

describe('changing the password', () => {
  const NEXT = 'Another-Horse-Battery-2'

  it('replaces the password and keeps this device bound', async () => {
    await client.signIn('alice', PASSWORD)
    await client.changePassword(PASSWORD, NEXT)

    expect((await cp.accountAuth.authenticate(orgId, 'alice', NEXT)).ok).toBe(true)
    expect((await cp.accountAuth.authenticate(orgId, 'alice', PASSWORD)).ok).toBe(false)
    // The credential that asked for the change still works.
    expect(await auth.verifyAccessToken(await client.accessToken())).toMatchObject({ orgId })
    const [record] = await (cp.get('audit') as Audit).query({ orgId, action: 'member.password.change' })
    expect(record).toMatchObject({ outcome: 'allowed', principalId: alice })
  })

  it('signs the member out of their other devices', async () => {
    await client.signIn('alice', PASSWORD)
    const otherHome = await mkdtemp(join(tmpdir(), 'dsh-account-client-other-'))
    const mine = home
    home = otherHome
    const other = await bootRunner(cp)
    home = mine
    try {
      const otherClient = other.get('teamAccountClient') as TeamAccountClient
      await otherClient.signIn('alice', PASSWORD)
      const otherToken = await otherClient.accessToken()

      await client.changePassword(PASSWORD, NEXT)

      expect(await auth.verifyAccessToken(otherToken)).toBeUndefined()
      expect(await auth.verifyAccessToken(await client.accessToken())).toBeDefined()
    } finally {
      await other.fiber.dispose()
      await rm(otherHome, { recursive: true, force: true })
    }
  })

  it('refuses a wrong current password and leaves the password alone', async () => {
    await client.signIn('alice', PASSWORD)
    await expect(client.changePassword('Wrong-Horse-Battery-9', NEXT)).rejects.toMatchObject({
      reason: 'current-secret-incorrect', status: 403,
    })
    expect((await cp.accountAuth.authenticate(orgId, 'alice', PASSWORD)).ok).toBe(true)
    const [record] = await (cp.get('audit') as Audit).query({ orgId, action: 'member.password.change' })
    expect(record).toMatchObject({ outcome: 'denied', reason: 'invalid-credentials' })
  })

  it('carries the rules of a password the deployment refuses', async () => {
    await client.signIn('alice', PASSWORD)
    const refusal = await client.changePassword(PASSWORD, 'short').catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(ControlPlaneRefusedError)
    expect(refusal).toMatchObject({
      reason: 'weak-secret',
      status: 400,
      policy: { minLength: 8, requiredClasses: ['uppercase', 'lowercase', 'digit'] },
    })
    expect((await cp.accountAuth.authenticate(orgId, 'alice', PASSWORD)).ok).toBe(true)
  })

  it('refuses to set the password it already is', async () => {
    await client.signIn('alice', PASSWORD)
    await expect(client.changePassword(PASSWORD, PASSWORD)).rejects.toMatchObject({
      reason: 'secret-unchanged', status: 400,
    })
  })

  it('needs a credential on this computer', async () => {
    await expect(client.changePassword(PASSWORD, NEXT)).rejects.toBeInstanceOf(NotBoundError)
  })

  it('is refused for a device the Control Plane has revoked, while its token has not lapsed', async () => {
    await client.signIn('alice', PASSWORD)
    const [device] = await auth.listDevices(orgId)
    await auth.revokeDevice(device?.id as never)
    await expect(client.changePassword(PASSWORD, NEXT)).rejects.toMatchObject({ reason: 'unauthorized', status: 401 })
    expect((await cp.accountAuth.authenticate(orgId, 'alice', PASSWORD)).ok).toBe(true)
  })
})

describe('the platform it reports', () => {
  it('names the three families the device word list governs', () => {
    expect(platformWord('darwin')).toBe('darwin')
    expect(platformWord('win32')).toBe('win32')
    expect(platformWord('linux')).toBe('linux')
    // A Runner on anything else reports as the family nearest to it, because an
    // administrator reads this next to a device rather than switching on it.
    expect(platformWord('freebsd')).toBe('linux')
  })
})

describe('a store someone edited by hand', () => {
  it('reads a record of another kind at the credential key as not bound', async () => {
    await bind()
    await runner.credentials.modifyRecord(TEAM_CREDENTIAL_RECORD, () =>
      Promise.resolve({ kind: 'api-key', key: 'someone-put-this-here' }))
    expect(await client.state()).toEqual({ bound: false })
    await expect(client.accessToken()).rejects.toBeInstanceOf(NotBoundError)
  })
})

describe('a refusal this Runner cannot read', () => {
  it('reports it as unknown rather than inventing a reason', async () => {
    const bare = new Context()
    await bare.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    bare.webServer.register({
      kind: 'prefix',
      path: '/team/device',
      auth: 'anonymous',
      handler: (_req, res) => {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ retryAfter: 30 }))
      },
    })
    const lonely = await bootRunner(bare)
    await expect((lonely.get('teamAccountClient') as TeamAccountClient).begin())
      .rejects.toMatchObject({ reason: 'unknown', status: 503 })
    await expect((lonely.get('teamAccountClient') as TeamAccountClient).begin())
      .rejects.toBeInstanceOf(ControlPlaneRefusedError)
    await lonely.fiber.dispose()
    await bare.fiber.dispose()
  })
})

describe('an answer that is not JSON', () => {
  it('reads as a refusal with no word, as from a Control Plane that predates the endpoint', async () => {
    const bare = new Context()
    await bare.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    bare.webServer.register({
      kind: 'prefix',
      path: '/team/device',
      auth: 'anonymous',
      handler: (_req, res) => {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
      },
    })
    const lonely = await bootRunner(bare)
    await expect((lonely.get('teamAccountClient') as TeamAccountClient).begin())
      .rejects.toMatchObject({ reason: 'unknown', status: 404 })
    await lonely.fiber.dispose()
    await bare.fiber.dispose()
  })
})

describe('a Control Plane that speaks another protocol', () => {
  it('reports the range rather than retrying a request that will never be accepted', async () => {
    const older = new Context()
    await older.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    older.webServer.register({
      kind: 'prefix',
      path: '/team/device',
      auth: 'anonymous',
      handler: (_req, res) => {
        res.writeHead(426, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'refused', reason: 'protocol-unsupported', minimum: 4, current: 7 }))
      },
    })
    const runner = await bootRunner(older)
    const client = runner.get('teamAccountClient') as TeamAccountClient
    await expect(client.begin()).rejects.toBeInstanceOf(ProtocolUnsupportedError)
    await expect(client.begin()).rejects.toMatchObject({ minimum: 4, current: 7 })
    // Distinct from an ordinary refusal, because it is the one an update fixes.
    await expect(client.begin()).rejects.not.toBeInstanceOf(ControlPlaneRefusedError)
    await runner.fiber.dispose()
    await older.fiber.dispose()
  })

  it('falls back to its own version when the answer carries no range', async () => {
    const terse = new Context()
    await terse.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    terse.webServer.register({
      kind: 'prefix',
      path: '/team/device',
      auth: 'anonymous',
      handler: (_req, res) => {
        res.writeHead(426, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'refused' }))
      },
    })
    const runner = await bootRunner(terse)
    await expect((runner.get('teamAccountClient') as TeamAccountClient).begin())
      .rejects.toMatchObject({ name: 'ProtocolUnsupportedError' })
    await runner.fiber.dispose()
    await terse.fiber.dispose()
  })
})
