/** Control Plane service for released application Agents and their scoped visitor credentials. */
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Service, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import { RoleId } from '@deepseek-ai/dsh-access-control'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { hashToken, newSessionToken } from '@deepseek-ai/dsh-team-browser-session'
import { openApplications } from './schema.ts'
import { APPLICATION_TOKEN_PREFIX, ApplicationRefusal, isApplicationDefinition, isApplicationId, type AgentApplication,
  type ApplicationDefinition, type ApplicationId, type ApplicationVisit, type VisitorId } from './protocol.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Organization application releases and their current service identities. */
    agentApps: AgentApplications
  }
}

/** Operator limits for application publication and visitor admission. */
export interface Config {
  /** SQLite file containing this deployment's application records and grants. */
  path: string
  /** Longest SQLite lock wait in milliseconds. */
  busyTimeoutMs: number
  /** Lifetime of a public application visit in milliseconds. */
  visitorTtlMs: number
  /** Lifetime of preview tickets and visits in milliseconds. */
  previewTtlMs: number
  /** Maximum number of simultaneous unexpired visits per application. */
  maxActiveVisitsPerApp: number
}

function definition(encoded: string): ApplicationDefinition {
  const value: unknown = JSON.parse(encoded)
  if (!isApplicationDefinition(value)) throw new HarnessError('The stored application definition is invalid.', 'APPLICATION_DEFINITION_INVALID')
  return value
}

interface AppRow {
  id: ApplicationId
  org: string
  service: string
  role: string
  enabled: number
  generation: number
  draft_version: number
  draft: string
  published: number | null
}

/** Owns drafts, immutable version snapshots and the delegation of an application's current resource role. */
export default class AgentApplications extends Service {
  static inject = ['accountStore', 'accessControl']
  static Config: z<Config> = z.object({
    path: z.string().required(), busyTimeoutMs: z.natural().default(5000),
    visitorTtlMs: z.natural().min(1).default(8 * 60 * 60 * 1000),
    previewTtlMs: z.natural().min(1).default(10 * 60 * 1000),
    maxActiveVisitsPerApp: z.natural().min(1).default(10000),
  })
  private readonly db: DatabaseSync

  constructor(ctx: Context, private readonly options: Config) {
    super(ctx, 'agentApps')
    this.db = openApplications(options.path, options.busyTimeoutMs)
    ctx.effect(() => () => { this.db.close() }, 'application database')
    ctx.on('access-control/service-roles', (org, principal) => {
      const row = this.db.prepare('SELECT role FROM agent_app WHERE org=? AND service=? AND enabled=1').get(org, principal)
      return row ? [RoleId(String(row.role))] : undefined
    })
  }

  protected async [Service.init](): Promise<void> {
    for (const row of this.db.prepare('SELECT org, id, draft FROM agent_app').all()) {
      await this.registerApplication(OrgId(String(row.org)), String(row.id), definition(String(row.draft)).title)
    }
  }

  private registerApplication(org: OrgId, id: string, title: string) {
    return this.ctx.accessControl.registerResource({ orgId: org, type: 'agent_app', externalRef: id, displayName: title })
  }

  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = action()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private row(org: OrgId, id: ApplicationId, expected?: number): AppRow {
    const row = this.db.prepare('SELECT * FROM agent_app WHERE org=? AND id=?').get(org, id)
    if (!row) throw new ApplicationRefusal(404, 'application-unavailable')
    if (expected !== undefined && row.generation !== expected) throw new ApplicationRefusal(409, 'application-changed')
    return row as Record<keyof AppRow, string | number | null> as AppRow
  }

  private view(row: AppRow): AgentApplication {
    const versions = this.db.prepare('SELECT version FROM app_version WHERE app=? AND published=1 ORDER BY version DESC').all(row.id)
    return { appId: row.id, roleId: RoleId(row.role), serviceId: UserId(row.service), enabled: row.enabled === 1,
      generation: row.generation, draftVersion: row.draft_version, publishedVersion: row.published,
      draft: definition(row.draft), releases: versions.map(item => Number(item.version)) }
  }

  private async checkRole(org: OrgId, role: RoleId): Promise<void> {
    if (!(await this.ctx.accessControl.listRoles(org)).some(candidate => candidate.id === role)) {
      throw new ApplicationRefusal(400, 'application-role-unavailable')
    }
  }

  /** Create an unpublished application with a distinct, noninteractive service subject.
   * @param org - managing organization.
   * @param role - live resource role assigned by an authorized administrator.
   * @param draft - validated configuration for the first draft.
   * @returns the draft and its edit generation. */
  async create(org: OrgId, role: RoleId, draft: ApplicationDefinition): Promise<AgentApplication> {
    await this.checkRole(org, role)
    const id = 'app-' + randomUUID()
    if (!isApplicationId(id)) throw new Error('Invalid generated application identifier.')
    await this.registerApplication(org, id, draft.title)
    this.db.prepare('INSERT INTO agent_app VALUES (?, ?, ?, ?, 1, 1, 1, ?, NULL)')
      .run(id, org, 'urn:dsh:agent-app:' + id, role, JSON.stringify(draft))
    return this.view(this.row(org, id))
  }

  /** List the configurations visible to an organization administrator.
   * @param org - managing organization.
   * @returns applications ordered by creation. */
  list(org: OrgId): AgentApplication[] {
    return this.db.prepare('SELECT id FROM agent_app WHERE org=? ORDER BY rowid').all(org)
      .map(({ id }) => this.view(this.row(org, String(id) as ApplicationId)))
  }

  /** Replace a draft if its generation still matches the editor's copy.
   * @param org - managing organization.
   * @param id - application being edited.
   * @param expected - generation observed by the editor.
   * @param draft - complete replacement configuration.
   * @returns the updated application. */
  save(org: OrgId, id: ApplicationId, expected: number, draft: ApplicationDefinition): AgentApplication {
    return this.transaction(() => {
      this.row(org, id, expected)
      this.db.prepare('UPDATE agent_app SET generation=generation+1, draft_version=draft_version+1, draft=? WHERE id=?')
        .run(JSON.stringify(draft), id)
      return this.view(this.row(org, id))
    })
  }

  private snapshot(row: AppRow, publish: boolean): void {
    this.db.prepare(`INSERT INTO app_version VALUES (?, ?, ?, ?) ON CONFLICT(app, version)
      DO UPDATE SET published=MAX(published, excluded.published)`).run(row.id, row.draft_version, row.draft, Number(publish))
  }

  /** Publish a draft or point new visits at an earlier published version.
   * @param org - managing organization.
   * @param id - public application locator.
   * @param expected - editor's generation.
   * @param version - existing published version for rollback, omitted to publish the draft.
   * @returns the application and selected version. */
  publish(org: OrgId, id: ApplicationId, expected: number, version?: number): AgentApplication {
    return this.transaction(() => {
      const row = this.row(org, id, expected)
      if (version === undefined) this.snapshot(row, true)
      else if (!this.db.prepare('SELECT 1 FROM app_version WHERE app=? AND version=? AND published=1').get(id, version)) {
        throw new ApplicationRefusal(404, 'application-version-unavailable')
      }
      this.db.prepare('UPDATE agent_app SET published=?, generation=generation+1 WHERE id=?').run(version ?? row.draft_version, id)
      return this.view(this.row(org, id))
    })
  }

  /** Replace the current service role or suspend the application and revoke outstanding visits.
   * @param org - managing organization.
   * @param id - application to govern.
   * @param expected - administrator's generation.
   * @param role - role whose current grants govern every resource call.
   * @param enabled - whether visits may start or continue.
   * @returns the updated application. */
  async setAccess(org: OrgId, id: ApplicationId, expected: number, role: RoleId, enabled: boolean): Promise<AgentApplication> {
    await this.checkRole(org, role)
    const updated = this.transaction(() => {
      this.row(org, id, expected)
      this.db.prepare('UPDATE agent_app SET enabled=?, role=?, generation=generation+1 WHERE id=?').run(Number(enabled), role, id)
      if (!enabled) {
        this.db.prepare('DELETE FROM app_visit WHERE app=?').run(id)
        this.db.prepare('DELETE FROM app_preview WHERE app=?').run(id)
      }
      return this.view(this.row(org, id))
    })
    await this.ctx.accountStore.bumpPolicyRevision(org)
    return updated
  }

  /** Mint a single-use test ticket for the exact draft the editor sees.
   * @param org - managing organization.
   * @param id - application to test.
   * @param expected - generation seen in the editor.
   * @returns the one-time ticket and its absolute expiration. */
  preview(org: OrgId, id: ApplicationId, expected: number): { ticket: string; expiresAt: number } {
    return this.transaction(() => {
      const row = this.row(org, id, expected)
      if (!row.enabled) throw new ApplicationRefusal(403, 'application-suspended')
      this.snapshot(row, false)
      const ticket = newSessionToken()
      const expiresAt = Date.now() + this.options.previewTtlMs
      this.db.prepare('DELETE FROM app_preview WHERE expires<=?').run(Date.now())
      this.db.prepare('INSERT INTO app_preview VALUES (?, ?, ?, ?)').run(hashToken(ticket), id, row.draft_version, expiresAt)
      return { ticket, expiresAt }
    })
  }

  /** Start a visitor conversation against the current publication or a single-use preview.
   * @param org - configured organization of the calling deployment.
   * @param id - public application locator.
   * @param ticket - administrator-issued ticket when testing a draft.
   * @returns the server-only delegation and pinned visit. */
  open(org: OrgId, id: ApplicationId, ticket?: string): { visit: ApplicationVisit; accessToken: string } {
    return this.transaction(() => {
      const row = this.row(org, id)
      if (!row.enabled) throw new ApplicationRefusal(404, 'application-unavailable')
      const now = Date.now()
      let version = row.published
      if (ticket !== undefined) {
        const claimed = this.db.prepare('DELETE FROM app_preview WHERE digest=? AND app=? AND expires>? RETURNING version')
          .get(hashToken(ticket), id, now)
        if (!claimed) throw new ApplicationRefusal(403, 'preview-unavailable')
        version = Number(claimed.version)
      }
      if (version === null) throw new ApplicationRefusal(404, 'application-unavailable')
      this.db.prepare('DELETE FROM app_visit WHERE app=? AND expires<=?').run(id, now)
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM app_visit WHERE app=?').get(id)
      if (Number(count?.count) >= this.options.maxActiveVisitsPerApp) throw new ApplicationRefusal(429, 'application-capacity')
      const accessToken = APPLICATION_TOKEN_PREFIX + newSessionToken()
      const expires = now + (ticket === undefined ? this.options.visitorTtlMs : this.options.previewTtlMs)
      this.db.prepare('INSERT INTO app_visit VALUES (?, ?, ?, ?, ?, ?)').run(hashToken(accessToken), randomUUID(), id, version, Number(ticket !== undefined), expires)
      const visit = this.resolve(accessToken)
      if (!visit) throw new HarnessError('The application visit could not be initialized.', 'APPLICATION_VISIT_INVALID')
      return { visit, accessToken }
    })
  }

  /** Resolve an unexpired visitor whose application is still enabled.
   * @param token - private delegation presented by the cloud Host.
   * @returns the visitor and pinned runtime configuration, or undefined after revocation. */
  resolve(token: string): ApplicationVisit | undefined {
    if (!token.startsWith(APPLICATION_TOKEN_PREFIX)) return undefined
    const row = this.db.prepare(`SELECT v.visitor, v.version, v.preview, v.expires, a.org, a.id, a.service, s.definition
      FROM app_visit v JOIN agent_app a ON a.id=v.app JOIN app_version s ON s.app=v.app AND s.version=v.version
      WHERE v.digest=? AND v.expires>? AND a.enabled=1`).get(hashToken(token), Date.now())
    if (!row || !isApplicationId(row.id)) return undefined
    return { kind: 'visitor', orgId: OrgId(String(row.org)), appId: row.id, visitorId: String(row.visitor) as VisitorId,
      principalId: UserId(String(row.service)), version: Number(row.version), preview: row.preview === 1,
      expiresAt: Number(row.expires), definition: definition(String(row.definition)) }
  }

  /** Revoke a single visitor without affecting other conversations for the same service identity.
   * @param token - delegation belonging to the departing visitor. */
  end(token: string): void {
    this.db.prepare('DELETE FROM app_visit WHERE digest=?').run(hashToken(token))
  }
}
