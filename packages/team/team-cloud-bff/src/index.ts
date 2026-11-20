/** Session-bound cloud credentials and governed model and knowledge providers. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-knowledge'
import { BUILT_IN_PROVIDER } from '@deepseek-ai/dsh-llm-deepseek'
import { isApplicationVisit, type ApplicationId, type ApplicationVisit } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import TeamKnowledge from '@deepseek-ai/dsh-knowledge-team'
import { TeamLlmHttpTransport, type Config as TransportConfig } from '@deepseek-ai/dsh-llm-http-transport-team'
import { controlPlaneConfigFields, type TeamResourceCredentials } from '@deepseek-ai/dsh-team-account-client'
import { newSessionToken } from '@deepseek-ai/dsh-team-browser-session'
import { isCloudMember, type CloudMember } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import { CloudAuthority, CloudRefusal, type Delegation } from './authority.ts'
import { CloudSessions } from './store.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-team-cloud-worker'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Authenticated cloud browser requests and Session-owned resource credentials. */
    cloudAccess: CloudAccess
  }
}

/** Deployment choices for a single cloud Session writer. */
export interface Config extends TransportConfig {
  /** Name of the deployment credential accepted by the Control Plane. */
  serviceCredentialRef: string
  /** Durable Session ownership index, separate from the native event log. */
  databasePath: string
  /** Maximum SQLite lock wait, in milliseconds. */
  busyTimeoutMs: number
  /** Maximum time for an identity or authorization HTTP request to the Control Plane. */
  authorityTimeoutMs: number
}

/** Configuration validated by the profile loader before the cloud Host binds. */
export const Config: z<Config> = z.object({
  ...controlPlaneConfigFields, serviceCredentialRef: z.string().required(), databasePath: z.string().required(),
  busyTimeoutMs: z.natural().default(1000), authorityTimeoutMs: z.natural().min(1).default(15000),
})

/** The opaque browser cookie maps to this private login. */
export interface CloudLogin extends Delegation {
  readonly loginKey: string
}

/** Private credential binding for one public visitor. */
export interface VisitLogin {
  readonly visit: ApplicationVisit
  readonly loginKey: string
  readonly accessToken: string
}

function keyOf(cookie: string): string {
  return 'login-' + createHash('sha256').update(cookie).digest('hex')
}

/** Keeps browser cookies distinct from upstream bearers and binds every resource call to its Session. */
export class CloudAccess extends Service implements TeamResourceCredentials {
  static inject = ['agents', 'credentials', 'tools', 'systemPrompt']
  /** Durable ownership and release bindings for employee and visitor Sessions. */
  readonly sessions: CloudSessions
  private readonly authority: CloudAuthority
  private readonly requests = new AsyncLocalStorage<{ readonly accessToken: string }>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'cloudAccess')
    this.authority = new CloudAuthority(ctx, config.controlPlaneUrl, config.serviceCredentialRef,
      config.authorityTimeoutMs, config.controlPlaneCa)
    this.sessions = new CloudSessions(config.databasePath, config.busyTimeoutMs)
    ctx.effect(() => () => { this.sessions.close() }, 'cloud Session database')
    ctx.effect(() => () => { this.requests.disable() }, 'cloud request credentials')
    ctx.on('agent/created', ({ agent, source }) => {
      const pinned = this.sessions.binding(agent.id)?.application
      if (!pinned) return
      const { definition } = pinned
      agent.ctx.effect(() => agent.ctx.tools.restrict({ allow: [...definition.tools] }), 'published application tools')
      const instructions = [definition.instructions, ...definition.skills.map(skill => skill.name + '\n' + skill.instructions)].join('\n\n')
      agent.ctx.effect(() => agent.ctx.systemPrompt.section({ name: 'published-application',
        order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'), text: instructions, interpolate: false }), 'published application instructions')
      if (source === 'startup' || agent.model.current()?.model !== definition.modelRef) {
        agent.model.select({ provider: BUILT_IN_PROVIDER, model: definition.modelRef })
      }
      if (source === 'startup' && definition.tools.includes('knowledge_search') && definition.knowledgeRefs.length) {
        agent.session.append('knowledge/scope', { version: 1, mode: 'all' })
      }
    }, { global: true })
  }

  protected async [Service.init](): Promise<void> { await this.authority.secret() }

  /** Create a separate opaque browser cookie after a successful organization login.
   * @param loginName - member account.
   * @param password - submitted password.
   * @returns the new cookie and member assertion. */
  async login(loginName: string, password: string): Promise<{ cookie: string; login: CloudLogin }> {
    const grant = await this.authority.login(loginName, password)
    const cookie = newSessionToken()
    const loginKey = keyOf(cookie)
    await this.ctx.credentials.modifyRecord(credentialKey('team-cloud-bff', loginKey), () => Promise.resolve({ kind: 'grant', payload: grant }))
    return { cookie, login: { ...grant, loginKey } }
  }

  /** Validate a browser login against the Control Plane for this operation.
   * @param cookie - opaque value presented by the browser.
   * @returns the current member and its server-only delegation. */
  async authenticate(cookie: string): Promise<CloudLogin> {
    const loginKey = keyOf(cookie)
    const login = await this.stored(loginKey)
    let member: CloudMember
    try {
      member = await this.authority.member(login.accessToken)
    } catch (error) {
      if (error instanceof CloudRefusal && error.status === 401) {
        await this.ctx.credentials.deleteRecord(credentialKey('team-cloud-bff', loginKey))
      }
      throw error
    }
    if (member.orgId !== login.member.orgId || member.principalId !== login.member.principalId) {
      throw new CloudRefusal(401, 'unauthenticated')
    }
    return { ...login, member, loginKey }
  }

  /** End the login at the gateway and remove the cloud Host's copy.
   * @param cookie - browser session being withdrawn. */
  async logout(cookie: string): Promise<void> {
    const key = keyOf(cookie)
    let login: Delegation
    try {
      login = await this.stored(key)
    } catch (error) {
      if (error instanceof CloudRefusal && error.status === 401) return
      throw error
    }
    await this.authority.logout(login.accessToken)
    await this.ctx.credentials.deleteRecord(credentialKey('team-cloud-bff', key))
  }

  /** Supply the verified requesting member to admission-time catalog reads.
   * @param login - result of this request's authentication.
   * @param operation - Session operation initiated by the member.
   * @returns the operation result. */
  withLogin<T>(login: CloudLogin | VisitLogin, operation: () => T): T { return this.requests.run(login, operation) }

  /** Obtain and privately store a visit for a newly opened Chatbox.
   * @param appId - public locator.
   * @param ticket - single-use test ticket, if previewing.
   * @returns a browser-only bearer and its private login. */
  async openVisit(appId: ApplicationId, ticket?: string): Promise<{ bearer: string; login: VisitLogin }> {
    const grant = await this.authority.openVisit(appId, ticket)
    const bearer = newSessionToken()
    const loginKey = 'visit-' + keyOf(bearer)
    try {
      await this.ctx.credentials.modifyRecord(credentialKey('team-cloud-bff', loginKey), () => Promise.resolve({ kind: 'grant', payload: grant }))
    } catch (error) {
      await this.authority.endVisit(grant.accessToken)
      throw error
    }
    return { bearer, login: { ...grant, loginKey } }
  }

  /** Validate the browser bearer against its application and the live Control Plane.
   * @param bearer - browser's opaque Chatbox grant.
   * @param appId - public application being addressed.
   * @returns the isolated visitor and private credential. */
  async authenticateVisit(bearer: string, appId: ApplicationId): Promise<VisitLogin> {
    const login = await this.storedVisit('visit-' + keyOf(bearer))
    if (login.visit.appId !== appId) throw new CloudRefusal(404, 'application-unavailable')
    const fresh = await this.authority.visit(login.accessToken)
    if (fresh.orgId !== login.visit.orgId || fresh.appId !== appId || fresh.visitorId !== login.visit.visitorId
      || fresh.version !== login.visit.version) throw new CloudRefusal(401, 'unauthenticated')
    return { ...login, visit: fresh }
  }

  /** Revoke an ended visit and erase its server-side credential.
   * @param login - the verified visitor login. */
  async endVisit(login: VisitLogin): Promise<void> {
    await this.authority.endVisit(login.accessToken)
    await this.ctx.credentials.deleteRecord(credentialKey('team-cloud-bff', login.loginKey))
  }

  private async storedVisit(loginKey: string): Promise<VisitLogin> {
    const key = credentialKey('team-cloud-bff', loginKey)
    const record = await this.ctx.credentials.readRecord(key)
    if (!record) throw new CloudRefusal(401, 'unauthenticated')
    if (record.kind !== 'grant' || typeof record.payload !== 'object' || record.payload === null) throw new CloudRefusal(503, 'invalid-login-record')
    const value = record.payload as Record<string, unknown>
    if (!isApplicationVisit(value.visit) || typeof value.accessToken !== 'string' || !value.accessToken) throw new CloudRefusal(503, 'invalid-login-record')
    if (value.visit.expiresAt <= Date.now()) {
      await this.ctx.credentials.deleteRecord(key)
      throw new CloudRefusal(401, 'unauthenticated')
    }
    return { visit: value.visit, accessToken: value.accessToken, loginKey }
  }

  /** Resolve a resource bearer for the actual initiating Agent, or the authenticated admission request.
   * @returns the credential bound to this Session or request. */
  async accessToken(): Promise<string> {
    const agent = this.ctx.agents.currentInitiator()
    if (agent === undefined) {
      const request = this.requests.getStore()
      if (request === undefined) throw new CloudRefusal(401, 'unauthenticated')
      return request.accessToken
    }
    return this.sessionToken(agent.id)
  }

  /** Look up the file capabilities of the current human or application grant.
   * @param token - verified delegation retained on the server.
   * @param signal - cancellation of the calling request or Agent step.
   * @returns the currently allowed document operations.
   */
  fileTools(token: string, signal?: AbortSignal): Promise<readonly string[]> { return this.authority.fileTools(token, signal) }

  /** Resolve the private delegation for a specific authorized cloud Session.
   * @param session - native Session under which a tool is preparing or running.
   * @returns private credential used to ask the Control Plane.
   */
  async sessionToken(session: SessionId): Promise<string> {
    const binding = this.sessions.binding(session)
    if (binding === undefined) throw new CloudRefusal(403, 'session-unavailable')
    if (binding.application) {
      const login = await this.storedVisit(binding.loginKey)
      const app = binding.application
      if (login.visit.orgId !== binding.orgId || login.visit.principalId !== binding.principalId || login.visit.appId !== app.appId
        || login.visit.visitorId !== app.visitorId || login.visit.version !== app.version) throw new CloudRefusal(403, 'session-unavailable')
      return login.accessToken
    }
    const login = await this.stored(binding.loginKey)
    if (login.member.orgId !== binding.orgId || login.member.principalId !== binding.principalId) {
      throw new CloudRefusal(403, 'session-unavailable')
    }
    return login.accessToken
  }

  private async stored(key: string): Promise<Delegation> {
    const record = await this.ctx.credentials.readRecord(credentialKey('team-cloud-bff', key))
    if (!record) throw new CloudRefusal(401, 'unauthenticated')
    if (record.kind !== 'grant' || typeof record.payload !== 'object' || record.payload === null) {
      throw new CloudRefusal(503, 'invalid-login-record')
    }
    const data = record.payload as Record<string, unknown>
    if (!isCloudMember(data.member) || typeof data.accessToken !== 'string' || !data.accessToken) {
      throw new CloudRefusal(503, 'invalid-login-record')
    }
    if (data.member.expiresAt <= Date.now()) {
      await this.ctx.credentials.deleteRecord(credentialKey('team-cloud-bff', key))
      throw new CloudRefusal(401, 'unauthenticated')
    }
    return { member: data.member, accessToken: data.accessToken }
  }
}

class CloudModels extends TeamLlmHttpTransport {
  static override inject = ['cloudAccess']
  constructor(ctx: Context, config: TransportConfig) { super(ctx, config, ctx.cloudAccess) }
}

class FilePolicy extends Service {
  static inject = ['cloudAccess']
  constructor(ctx: Context) { super(ctx, 'cloudFilePolicy') }
  async allowed(session: SessionId, signal: AbortSignal): Promise<readonly string[]> {
    signal.throwIfAborted()
    return this.ctx.cloudAccess.fileTools(await this.ctx.cloudAccess.sessionToken(session), signal)
  }
}

class CloudKnowledge extends TeamKnowledge {
  static override inject = ['cloudAccess']
  constructor(ctx: Context, config: TransportConfig) { super(ctx, config, ctx.cloudAccess) }
}

/** Stable Cordis plugin name. */
export const name = 'team-cloud-bff'

/** Mount the same resource transports as the Team Runner with per-Session credentials.
 * @param ctx - cloud runtime Context.
 * @param config - fixed organization Control Plane and storage choices. */
export function apply(ctx: Context, config: Config): void {
  ctx.plugin(CloudAccess, config)
  ctx.plugin(FilePolicy)
  ctx.plugin(CloudModels, config)
  ctx.plugin(CloudKnowledge, config)
}
