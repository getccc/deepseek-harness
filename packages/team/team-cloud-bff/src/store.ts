/** Durable cloud Session ownership. The native Session log owns messages and titles. */
import { mkdirSync, openSync, closeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { CloudMember } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import { isApplicationDefinition, type ApplicationDefinition, type ApplicationVisit } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { HarnessError } from '@deepseek-ai/dsh-error'

const APPLICATION_ID = 0x4453484b
const SCHEMA_VERSION = 2

/** An address in the private credential provider and the principal authorized to use it. */
export interface CloudBinding {
  readonly orgId: string
  readonly principalId: string
  readonly loginKey: string
  readonly application?: {
    readonly appId: string
    readonly visitorId: string
    readonly version: number
    readonly definition: ApplicationDefinition
  }
}

/** One cloud Host's ownership and delegation index. */
export class CloudSessions {
  private readonly db: DatabaseSync

  constructor(path: string, busyTimeoutMs: number) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      closeSync(openSync(path, 'a', 0o600))
    }
    const { DatabaseSync: Database } = process.getBuiltinModule('node:sqlite')
    this.db = new Database(path, { timeout: busyTimeoutMs })
    try {
      this.db.exec('BEGIN IMMEDIATE')
      const app = this.db.prepare('PRAGMA application_id').get()?.application_id
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      const empty = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get() === undefined
      if (!((app === 0 && version === 0 && empty) || (app === APPLICATION_ID && (version === 1 || version === SCHEMA_VERSION)))) {
        throw new HarnessError('Use a compatible cloud Session database.', 'CLOUD_SESSION_SCHEMA')
      }
      if (empty) this.db.exec(`
        CREATE TABLE cloud_session (
          session_id TEXT PRIMARY KEY, org_id TEXT NOT NULL, principal_id TEXT NOT NULL,
          login_key TEXT NOT NULL, ready INTEGER NOT NULL CHECK (ready IN (0, 1))
        ) STRICT;
        CREATE INDEX cloud_session_member ON cloud_session(org_id, principal_id, ready);
        PRAGMA application_id = ${APPLICATION_ID};
      `)
      if (version !== SCHEMA_VERSION) this.db.exec(`
        ALTER TABLE cloud_session ADD COLUMN app_id TEXT;
        ALTER TABLE cloud_session ADD COLUMN visitor_id TEXT;
        ALTER TABLE cloud_session ADD COLUMN version INTEGER;
        ALTER TABLE cloud_session ADD COLUMN definition TEXT;
        CREATE UNIQUE INDEX cloud_session_visit ON cloud_session(org_id, app_id, visitor_id) WHERE app_id IS NOT NULL;
        PRAGMA user_version = ${SCHEMA_VERSION};
      `)
      this.db.exec('COMMIT; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  /** Release the database handle when the Host unloads. */
  close(): void { this.db.close() }

  /**
   * Reserve a server-minted Session identity before creating its Agent.
   * @param id - new identity, never taken from a browser request.
   * @param member - authenticated owner.
   * @param loginKey - private login reference permitted to delegate its authority.
   */
  reserve(id: SessionId, member: CloudMember, loginKey: string): void {
    this.db.prepare('INSERT INTO cloud_session(session_id, org_id, principal_id, login_key, ready) VALUES (?, ?, ?, ?, 0)')
      .run(id, member.orgId, member.principalId, loginKey)
  }

  /** Bind one visitor to exactly one cloud conversation and an immutable application version.
   * @param id - server-generated native Session identity.
   * @param visit - assertion from the configured Control Plane.
   * @param loginKey - private handle for the resource delegation. */
  reserveVisit(id: SessionId, visit: ApplicationVisit, loginKey: string): void {
    this.db.prepare(`INSERT INTO cloud_session(session_id, org_id, principal_id, login_key, ready, app_id, visitor_id, version, definition)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`).run(id, visit.orgId, visit.principalId, loginKey,
      visit.appId, visit.visitorId, visit.version, JSON.stringify(visit.definition))
  }

  /** Resolve the sole published Session of an authenticated visitor.
   * @param visit - trusted visitor identity from a grant or Remote Peer.
   * @returns its Session identity if it is ready. */
  visitSession(visit: Pick<ApplicationVisit, 'orgId' | 'appId' | 'visitorId' | 'version'>): string | undefined {
    const row = this.db.prepare('SELECT session_id FROM cloud_session WHERE ready=1 AND org_id=? AND app_id=? AND visitor_id=? AND version=?')
      .get(visit.orgId, visit.appId, visit.visitorId, visit.version)
    return row ? String(row.session_id) : undefined
  }

  /** Publish a successfully initialized Session.
   * @param id - identity reserved by the creator. */
  publish(id: SessionId): void {
    if (this.db.prepare('UPDATE cloud_session SET ready = 1 WHERE session_id = ? AND ready = 0').run(id).changes !== 1) {
      throw new HarnessError('Cloud Session creation lost its reservation.', 'CLOUD_SESSION_RESERVATION_LOST')
    }
  }

  /** Discard an unpublished reservation after failed creation.
   * @param id - reserved identity. */
  abandon(id: SessionId): void {
    this.db.prepare('DELETE FROM cloud_session WHERE session_id = ? AND ready = 0').run(id)
  }

  /** List only the requesting owner's published identities.
   * @param member - verified owner.
   * @returns Session ids published for this organization and account. */
  owned(member: Pick<CloudMember, 'orgId' | 'principalId'>): Set<string> {
    const rows = this.db.prepare('SELECT session_id FROM cloud_session WHERE org_id = ? AND principal_id = ? AND app_id IS NULL AND ready = 1')
      .all(member.orgId, member.principalId)
    return new Set(rows.map(row => String(row.session_id)))
  }

  /** Check ownership without replacing the credential of a running turn.
   * @param id - requested Session identity.
   * @param member - authenticated reader.
   * @returns whether the reader owns this published Session. */
  owns(id: SessionId, member: CloudMember): boolean {
    return this.db.prepare('SELECT 1 FROM cloud_session WHERE session_id = ? AND org_id = ? AND principal_id = ? AND app_id IS NULL AND ready = 1')
      .get(id, member.orgId, member.principalId) !== undefined
  }

  /** Resolve the initiating Agent's credential reference, including during initialization.
   * @param id - actual initiating Agent's Session.
   * @returns the owner and private login reference, when bound. */
  binding(id: SessionId): CloudBinding | undefined {
    const row = this.db.prepare('SELECT org_id, principal_id, login_key, app_id, visitor_id, version, definition FROM cloud_session WHERE session_id = ?').get(id)
    if (!row) return undefined
    const common = { orgId: String(row.org_id), principalId: String(row.principal_id), loginKey: String(row.login_key) }
    if (row.app_id === null) return common
    const definition: unknown = JSON.parse(String(row.definition))
    if (!isApplicationDefinition(definition)) throw new HarnessError('Invalid pinned application version.', 'CLOUD_APPLICATION_INVALID')
    return { ...common, application: {
      appId: String(row.app_id), visitorId: String(row.visitor_id), version: Number(row.version), definition,
    } }
  }

  /** Rebind a published Session to the current login of the same owner.
   * @param id - requested Session.
   * @param member - verified member.
   * @param loginKey - this login's private credential reference.
   * @returns whether the member owns the published Session. */
  admit(id: SessionId, member: CloudMember, loginKey: string): boolean {
    return this.db.prepare('UPDATE cloud_session SET login_key = ? WHERE session_id = ? AND org_id = ? AND principal_id = ? AND app_id IS NULL AND ready = 1')
      .run(loginKey, id, member.orgId, member.principalId).changes === 1
  }
}
