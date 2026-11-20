/** Private SQLite storage for publications, one-use previews and revocable visitor grants. */
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'

const APPLICATION_ID = 0x4453484c
const SCHEMA_VERSION = 1

/** Open or initialize the application's own database.
 * @param path - private database file or in-memory fixture.
 * @param timeout - maximum SQLite busy wait in milliseconds.
 * @returns a compatible, fully initialized connection owned by the caller. */
export function openApplications(path: string, timeout: number): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    closeSync(openSync(path, 'a', 0o600))
  }
  const { DatabaseSync: Database } = process.getBuiltinModule('node:sqlite')
  const db = new Database(path, { timeout })
  try {
    db.exec('PRAGMA foreign_keys = ON; BEGIN IMMEDIATE')
    const app = db.prepare('PRAGMA application_id').get()?.application_id
    const schema = db.prepare('PRAGMA user_version').get()?.user_version
    if (app === 0 && schema === 0 && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").get()) {
      db.exec(`
        CREATE TABLE agent_app (
          id TEXT PRIMARY KEY, org TEXT NOT NULL, service TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
          enabled INTEGER NOT NULL, generation INTEGER NOT NULL, draft_version INTEGER NOT NULL,
          draft TEXT NOT NULL, published INTEGER
        ) STRICT;
        CREATE INDEX apps_by_org ON agent_app(org);
        CREATE TABLE app_version (
          app TEXT NOT NULL REFERENCES agent_app(id), version INTEGER NOT NULL, definition TEXT NOT NULL,
          published INTEGER NOT NULL, PRIMARY KEY(app, version)
        ) STRICT;
        CREATE TABLE app_preview (
          digest TEXT PRIMARY KEY, app TEXT NOT NULL, version INTEGER NOT NULL, expires INTEGER NOT NULL,
          FOREIGN KEY(app, version) REFERENCES app_version(app, version)
        ) STRICT;
        CREATE TABLE app_visit (
          digest TEXT PRIMARY KEY, visitor TEXT NOT NULL UNIQUE, app TEXT NOT NULL, version INTEGER NOT NULL,
          preview INTEGER NOT NULL, expires INTEGER NOT NULL,
          FOREIGN KEY(app, version) REFERENCES app_version(app, version)
        ) STRICT;
        CREATE INDEX visits_by_app ON app_visit(app, expires);
        CREATE INDEX previews_by_expiry ON app_preview(expires);
        PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION};
      `)
    } else if (app !== APPLICATION_ID || schema !== SCHEMA_VERSION) {
      throw new HarnessError('Use a compatible application Agent database.', 'APPLICATION_DATABASE_INCOMPATIBLE')
    }
    db.exec('COMMIT; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
