/** Organization member credentials issued to the separately authenticated cloud Host. */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Service, type Context } from '@deepseek-ai/cordis'
import { CLOUD_FILE_ACTIONS } from '@deepseek-ai/dsh-access-control'
import type {} from '@deepseek-ai/dsh-account-auth'
import type { OrgId } from '@deepseek-ai/dsh-account-store'
import type {} from '@deepseek-ai/dsh-audit'
import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { hashToken, newSessionToken } from '@deepseek-ai/dsh-team-browser-session'
import { ApplicationRefusal, isApplicationId } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import type {} from '@deepseek-ai/dsh-team-agent-apps'
import { CLOUD_FILE_TOOLS_PATH, CLOUD_LOGIN_PATH, CLOUD_LOGOUT_PATH, CLOUD_SERVICE_HEADER, CLOUD_SESSION_PATH, CLOUD_VISIT_PATH,
  CLOUD_VISIT_SESSION_PATH, CLOUD_VISIT_END_PATH, type CloudMember } from './cloud-protocol.ts'
import { bearerToken, json, readJson } from './http.ts'
import { CLOUD_MEMBER_PREFIX } from './resource-token.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Member credential verification on a cloud-enabled Control Plane. */
    cloudAuthorization: CloudAuthorization
  }
}

/** Cloud Host access and lifetime configured by the Control Plane operator. */
export interface CloudAuthorizationConfig {
  /** Credential reference shared with the separately deployed cloud Host. */
  serviceCredentialRef: string
  /** Absolute lifetime of a member login in milliseconds. */
  sessionTtlMs: number
}

interface Options extends CloudAuthorizationConfig {
  organizationId: OrgId
  maxRequestBodyBytes: number
}

// The administration console looks up bare SHA-256 digests in this same store.
function memberTokenKey(token: string): string {
  return 'cloud-member:' + hashToken(token)
}

function sameSecret(left: string, right: string): boolean {
  return timingSafeEqual(createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest())
}

/** Issues and resolves revocable cloud member credentials within one organization. */
export class CloudAuthorization extends Service {
  static inject = ['webServer', 'credentials', 'accountAuth', 'accountStore', 'audit']

  constructor(ctx: Context, private readonly options: Options) {
    super(ctx, 'cloudAuthorization')
    if (!isCredentialRefName(options.serviceCredentialRef)) {
      throw new HarnessError('Configure a credential reference for the cloud Host.', 'CLOUD_SERVICE_CREDENTIAL_INVALID')
    }
  }

  protected async [Service.init](): Promise<void> {
    await this.serviceSecret()
    this.route(CLOUD_FILE_TOOLS_PATH, 'GET', async (req, res) => {
      const token = bearerToken(req)
      if (!token) { json(res, 401, { error: 'unauthenticated' }); return }
      const member = await this.member(token)
      const visit = member ? undefined : this.ctx.get('agentApps')?.resolve(token)
      const subject = member ?? visit
      if (!subject || subject.orgId !== this.options.organizationId) { json(res, 401, { error: 'unauthenticated' }); return }
      const access = this.ctx.get('accessControl')
      if (!access) { json(res, 503, { error: 'authorization-unavailable' }); return }
      const tools = []
      for (const [tool, action] of Object.entries(CLOUD_FILE_ACTIONS)) {
        if (visit && !visit.definition.tools.includes(tool)) continue
        const decision = await access.authorize({ orgId: subject.orgId, principalId: subject.principalId,
          resourceType: 'cloud_tool', resourceId: subject.orgId, action })
        if (decision.allowed) tools.push(tool)
      }
      json(res, 200, { tools })
    })
    this.route(CLOUD_LOGIN_PATH, 'POST', (req, res) => this.login(req, res))
    this.route(CLOUD_SESSION_PATH, 'GET', async (req, res) => {
      const token = bearerToken(req)
      const member = token === undefined ? undefined : await this.member(token)
      if (member === undefined) json(res, 401, { error: 'unauthenticated' })
      else json(res, 200, { member })
    })
    this.route(CLOUD_LOGOUT_PATH, 'POST', async (req, res) => {
      const token = bearerToken(req)
      if (token !== undefined) await this.ctx.accountStore.revokeBrowserSession(memberTokenKey(token))
      json(res, 200, { ok: true })
    })
    this.route(CLOUD_VISIT_PATH, 'POST', async (req, res) => {
      const apps = this.ctx.get('agentApps')
      if (!apps) { json(res, 404, { error: 'application-unavailable' }); return }
      const body = await readJson(req, this.options.maxRequestBodyBytes)
      if (typeof body === 'string' || !isApplicationId(body.appId)
        || (body.ticket !== undefined && (typeof body.ticket !== 'string' || body.ticket.length > 256))) {
        json(res, 400, { error: 'invalid-request' }); return
      }
      try {
        const visit = apps.open(this.options.organizationId, body.appId, body.ticket)
        json(res, 200, visit)
      } catch (error) {
        if (!(error instanceof ApplicationRefusal)) throw error
        json(res, error.status, { error: error.code })
      }
    })
    this.route(CLOUD_VISIT_SESSION_PATH, 'GET', (req, res) => {
      const token = bearerToken(req)
      const visit = token ? this.ctx.get('agentApps')?.resolve(token) : undefined
      if (!visit || visit.orgId !== this.options.organizationId) json(res, 401, { error: 'unauthenticated' })
      else json(res, 200, { visit })
    })
    this.route(CLOUD_VISIT_END_PATH, 'POST', (req, res) => {
      const token = bearerToken(req)
      const apps = this.ctx.get('agentApps')
      if (token && apps?.resolve(token)?.orgId === this.options.organizationId) apps.end(token)
      json(res, 200, { ok: true })
    })
  }

  /**
   * Resolve the active member for each cloud request or resource operation.
   * @param token - opaque member credential.
   * @returns the current organization, account and expiration, or undefined after refusal.
   */
  async member(token: string): Promise<CloudMember | undefined> {
    if (!token.startsWith(CLOUD_MEMBER_PREFIX)) return undefined
    const session = await this.ctx.accountStore.resolveBrowserSession(memberTokenKey(token))
    if (session === undefined || session.orgId !== this.options.organizationId) return undefined
    const user = await this.ctx.accountStore.getUser(session.userId)
    if (user === undefined || user.orgId !== session.orgId || user.status !== 'active' || user.mustChangePassword) return undefined
    return { kind: 'member', orgId: user.orgId, principalId: user.id, displayName: user.displayName, expiresAt: session.expiresAt }
  }

  private async serviceSecret(): Promise<string> {
    const secret = await this.ctx.credentials.resolve(credentialRef(this.options.serviceCredentialRef))
    if (!secret?.value) throw new HarnessError('Set the configured cloud Host credential.', 'CLOUD_SERVICE_CREDENTIAL_MISSING')
    return secret.value
  }

  private route(path: string, method: string, action: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): void {
    this.ctx.effect(() => this.ctx.webServer.register({ kind: 'exact', path, auth: 'anonymous', handler: async (req, res) => {
      if (req.method !== method) { json(res, 405, { error: 'method-not-allowed' }); return }
      const supplied = req.headers[CLOUD_SERVICE_HEADER]
      if (typeof supplied !== 'string' || !sameSecret(supplied, await this.serviceSecret())) {
        json(res, 401, { error: 'cloud-host-refused' }); return
      }
      await action(req, res)
    } }), 'cloud-authorization: ' + path)
  }

  private async login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, this.options.maxRequestBodyBytes)
    if (typeof body === 'string' || typeof body.loginName !== 'string' || typeof body.secret !== 'string') {
      json(res, 400, { error: 'malformed' }); return
    }
    const orgId = this.options.organizationId
    const outcome = await this.ctx.accountAuth.authenticate(orgId, body.loginName, body.secret)
    if (!outcome.ok) {
      await this.ctx.audit.record({ orgId, action: 'member.login', outcome: 'denied', reason: 'invalid-credentials', metadata: { authMethod: 'password' } })
      json(res, 401, { error: 'unauthenticated' }); return
    }
    if (outcome.mustChangePassword) { json(res, 403, { error: 'password-change-required' }); return }
    const user = await this.ctx.accountStore.getUser(outcome.userId)
    if (!user || user.orgId !== orgId || user.status !== 'active') { json(res, 401, { error: 'unauthenticated' }); return }
    const accessToken = CLOUD_MEMBER_PREFIX + newSessionToken()
    const expiresAt = Date.now() + this.options.sessionTtlMs
    await this.ctx.accountStore.createBrowserSession(user.id, memberTokenKey(accessToken), expiresAt)
    await this.ctx.audit.record({ orgId, principalId: user.id, action: 'member.login', outcome: 'allowed', metadata: { authMethod: 'password' } })
    const member: CloudMember = { kind: 'member', orgId, principalId: user.id, displayName: user.displayName, expiresAt }
    json(res, 200, { accessToken, member })
  }
}
