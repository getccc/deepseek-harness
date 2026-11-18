/** Loopback Control Plane for Runner credential exchanges. */
import { Context } from '@deepseek-ai/cordis'
import PasswordAccountAuth from '@deepseek-ai/dsh-account-auth-password'
import SqliteAccountStore from '@deepseek-ai/dsh-account-store-sqlite'
import SqliteAudit from '@deepseek-ai/dsh-audit-sqlite'
import SqliteDeviceAuthorization from '@deepseek-ai/dsh-device-authorization-sqlite'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import * as endpoints from '@deepseek-ai/dsh-team-control-plane-http'

export const PASSWORD = 'Correct-Horse-Battery-1'

/** Start the device endpoints with one test member and fresh SQLite stores. */
export async function startAccountControlPlane(codeTtlMs = 60_000, accessTokenTtlMs = 900_000) {
  const context = new Context()
  try {
    await context.plugin(HttpServer, { host: '127.0.0.1', port: 0 }).await()
    await context.plugin(SqliteAccountStore, { path: ':memory:' }).await()
    await context.plugin(PasswordAccountAuth, {
      minSecretLength: 8, requiredClasses: ['uppercase', 'lowercase', 'digit'],
      maxFailedAttempts: 5, lockDurationMs: 60_000,
      cost: 2, blockSize: 8, parallelization: 1,
    }).await()
    await context.plugin(SqliteAudit, { path: ':memory:', maxQueryRows: 100 }).await()
    await context.plugin(SqliteDeviceAuthorization, {
      path: ':memory:',
      transactionTtlMs: 300_000,
      codeTtlMs,
      accessTokenTtlMs,
      refreshTokenTtlMs: 2_592_000_000,
    }).await()
    const orgId = (await context.accountStore.createOrganization('Acme')).id
    const alice = (await context.accountStore.createUser({ orgId, loginName: 'alice', displayName: 'Alice' })).id
    await context.accountAuth.setSecret(alice, PASSWORD)
    await context.plugin(endpoints, {
      organizationId: orgId, pathPrefix: endpoints.DEVICE_PATH_PREFIX, maxRequestBodyBytes: 16_384,
    }).await()
    return { context, orgId, alice, origin: `http://127.0.0.1:${String(context.webServer.port)}` }
  } catch (error) {
    await context.fiber.dispose()
    throw error
  }
}
