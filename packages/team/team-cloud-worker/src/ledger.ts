/** Durable Session-to-attachment associations. Storage digests stay inside the Host. */
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { AttachmentId, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { CloudFileError, fileId, type CloudFile, type CloudFileId } from './protocol.ts'

const APPLICATION_ID = 0x4453484d
const SCHEMA_VERSION = 1

type Row = { id: string; name: string; bytes: number; origin: CloudFile['origin']; attachment: string }
const publicFile = (row: Row): CloudFile => ({ fileId: fileId(row.id), name: row.name, bytes: row.bytes, origin: row.origin })

/** The cloud file catalog for one durable Host. */
export class FileLedger {
  private readonly db: DatabaseSync

  constructor(path: string, timeout: number) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      closeSync(openSync(path, 'a', 0o600))
    }
    const { DatabaseSync: Database } = process.getBuiltinModule('node:sqlite')
    this.db = new Database(path, { timeout })
    try {
      this.db.exec('BEGIN IMMEDIATE')
      const app = this.db.prepare('PRAGMA application_id').get()?.application_id
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      if (app === 0 && version === 0 && !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").get()) {
        this.db.exec(
          'CREATE TABLE file(id TEXT PRIMARY KEY, session TEXT NOT NULL, operation TEXT NOT NULL, ' +
          'attachment TEXT NOT NULL, name TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes >= 0), ' +
          "origin TEXT NOT NULL CHECK(origin IN ('upload','generated')), UNIQUE(session,operation)) STRICT;" +
          'CREATE INDEX session_files ON file(session);' +
          `PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION}`,
        )
      } else if (app !== APPLICATION_ID || version !== SCHEMA_VERSION) {
        throw new CloudFileError(503, 'files-database-incompatible', 'Configure a compatible cloud file database.')
      }
      this.db.exec('COMMIT; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  /** Close the catalog after its owning Host stops. */
  close(): void { this.db.close() }

  /** Enumerate files in arrival order.
   * @param session - authorized Session.
   * @returns file handles and display metadata.
   */
  list(session: SessionId): CloudFile[] {
    const rows = this.db.prepare('SELECT * FROM file WHERE session=? ORDER BY rowid').all(session) as Row[]
    return rows.map(publicFile)
  }

  /** Read current storage use for admission.
   * @param session - authorized Session.
   * @returns committed file count and bytes.
   */
  usage(session: SessionId): { count: number; bytes: number } {
    return this.db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(bytes),0) AS bytes FROM file WHERE session=?').get(session) as { count: number; bytes: number }
  }

  /** Find an already accepted operation, including after a restart.
   * @param session - authorized Session.
   * @param key - scoped idempotency key.
   * @returns the accepted file when present.
   */
  accepted(session: SessionId, key: string): CloudFile | undefined {
    const row = this.db.prepare('SELECT * FROM file WHERE session=? AND operation=?').get(session, key) as Row | undefined
    return row && publicFile(row)
  }

  /** Resolve file content only within one Session.
   * @param session - authorized Session.
   * @param id - previously issued file handle.
   * @returns the durable content-store reference.
   */
  resolve(session: SessionId, id: CloudFileId): FileAttachmentRef {
    const row = this.db.prepare('SELECT * FROM file WHERE session=? AND id=?').get(session, id) as Row | undefined
    if (!row) throw new CloudFileError(404, 'file-unavailable', 'This file is unavailable in this conversation.')
    return { attachmentId: AttachmentId(row.attachment), name: row.name, bytes: row.bytes }
  }

  /** Look up a model-visible execution address using only this Session's registered files.
   * @param session - initiating Agent's Session.
   * @param value - either a listed public file ID or a native attachment address.
   * @returns the Session-local public handle.
   */
  input(session: SessionId, value: string): CloudFileId {
    if (!value.startsWith('/session-files/')) return fileId(value)
    const match = /^\/session-files\/([a-f0-9]{64})\/([^/]+)$/u.exec(value)
    if (match?.[1] && match[2]) {
      let name: string
      try { name = decodeURIComponent(match[2]) } catch { throw new CloudFileError(400, 'invalid-file-name', 'Use the file address from this conversation.') }
      const row = this.db.prepare('SELECT id FROM file WHERE session=? AND attachment=? AND name=? ORDER BY rowid LIMIT 1')
        .get(session, 'sha256:' + match[1], name)
      if (row) return fileId(row.id)
    }
    throw new CloudFileError(404, 'file-unavailable', 'This file is unavailable in this conversation.')
  }

  /** Publish a stored attachment under a fresh opaque file handle.
   * @param session - authorized Session.
   * @param key - unique upload or tool operation.
   * @param origin - upload or worker result.
   * @param ref - committed native attachment.
   * @returns public metadata.
   */
  add(session: SessionId, key: string, origin: CloudFile['origin'], ref: FileAttachmentRef): CloudFile {
    const id = fileId('file-' + randomUUID())
    this.db.prepare('INSERT INTO file (id,session,operation,attachment,name,bytes,origin) VALUES (?,?,?,?,?,?,?)')
      .run(id, session, key, ref.attachmentId, ref.name, ref.bytes, origin)
    return { fileId: id, name: ref.name, bytes: ref.bytes, origin }
  }
}
