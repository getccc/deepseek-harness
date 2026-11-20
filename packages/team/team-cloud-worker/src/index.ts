/** Session-owned cloud attachments and isolated document jobs. */
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { runContainer, type ContainerLimits } from './container.ts'
import { FileLedger } from './ledger.ts'
import { CloudFileError, fileName, type CloudFile, type CloudFileId, type DocumentAction } from './protocol.ts'
import { installFileTools } from './tools.ts'


/** A bounded stream and its authorized download metadata. */
export interface CloudDownload {
  name: string
  bytes: number
  data: AsyncIterable<Uint8Array>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Resolves the initiating Session's current governed tool permissions. */
    cloudFilePolicy: CloudFilePolicy
    /** Session-authorized files and document execution in the dedicated cloud profile. */
    cloudFiles: CloudFiles
  }
}

/** Current document tool grants for a hosted employee or an application visitor. */
export interface CloudFilePolicy {
  /** Recheck the current principal's effective file tools before use.
   * @param session - conversation whose resource credential authorizes the operation.
   * @param signal - cancellation of the current request.
   * @returns permitted document tool names. */
  allowed(session: SessionId, signal: AbortSignal): Promise<readonly string[]>
}

/** Worker deployment, storage quotas and limits for concurrent operations. */
export interface Config extends ContainerLimits {
  /** SQLite path for Session-scoped file registrations. */
  databasePath: string
  /** Longest SQLite lock wait in milliseconds. */
  busyTimeoutMs: number
  /** Maximum combined attachment bytes registered in one Session. */
  maxSessionBytes: number
  /** Maximum file registrations in one Session. */
  maxFiles: number
  /** Maximum concurrent container tasks on this Host. */
  maxParallelJobs: number
  /** Maximum simultaneous file writes on this Host. */
  maxParallelUploads: number
  /** Maximum number of selected input files for one task. */
  maxInputFiles: number
  /** Maximum combined input bytes sent to one container. */
  maxInputBytes: number
  /** Maximum text characters returned from one extraction page. */
  maxTextChars: number
}

/** Defaults accepted by the cloud Worker profile. */
const Config: z<Config> = z.object({
  databasePath: z.string().required(), busyTimeoutMs: z.natural().default(1000),
  image: z.string().default('dsh-cloud-worker:1'), timeoutMs: z.natural().min(1).default(60000),
  cleanupTimeoutMs: z.natural().min(1).default(10000), memoryMiB: z.natural().min(1).default(512),
  scratchMiB: z.natural().min(1).default(128), cpu: z.number().min(0.01).default(1),
  pids: z.natural().min(1).default(96), maxFileBytes: z.natural().min(1).default(16777216),
  maxSessionBytes: z.natural().min(1).default(134217728), maxFiles: z.natural().min(1).default(128),
  maxParallelJobs: z.natural().min(1).default(4), maxParallelUploads: z.natural().min(1).default(16),
  maxInputFiles: z.natural().min(1).default(8), maxInputBytes: z.natural().min(1).default(33554432),
  maxTextChars: z.natural().min(1).default(12000),
})

async function* bounded(source: AsyncIterable<Uint8Array>, limit: number, declared: number | undefined, signal: AbortSignal) {
  let count = 0
  for await (const chunk of source) {
    signal.throwIfAborted()
    count += chunk.byteLength
    if (count > limit) throw new CloudFileError(413, 'file-too-large', 'The file exceeds the available conversation storage.')
    yield chunk
  }
  signal.throwIfAborted()
  if (declared !== undefined && count !== declared) throw new CloudFileError(400, 'file-size-mismatch', 'The upload was incomplete.')
}

/** Provides scoped file metadata, attachment storage, reads and isolated execution. */
export class CloudFiles extends Service {
  static Config = Config
  static inject = ['attachments', 'tools', 'agents', 'cloudFilePolicy']
  private readonly ledger: FileLedger
  private readonly stopping = new AbortController()
  private readonly jobs = new Map<SessionId, Promise<Buffer>>()
  private readonly writes = new Map<string, { session: SessionId; bytes: number; promise: Promise<CloudFile> }>()

  constructor(ctx: Context, readonly config: Config) {
    super(ctx, 'cloudFiles')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9./:@_-]*$/u.test(config.image) || config.maxFileBytes > config.maxSessionBytes) {
      throw new CloudFileError(503, 'worker-config-invalid', 'Configure a local image reference and compatible storage limits.')
    }
    this.ledger = new FileLedger(config.databasePath, config.busyTimeoutMs)
    ctx.on('llm/file-read-path', ref => '/session-files/' + ref.attachmentId.slice('sha256:'.length) + '/' + encodeURIComponent(ref.name))
    ctx.effect(() => async () => {
      this.stopping.abort()
      await Promise.allSettled([...this.jobs.values(), ...Array.from(this.writes.values(), w => w.promise)])
      this.ledger.close()
    }, 'cloud file operations')
    installFileTools(ctx, this)
  }

  /** List only the authorized Session's files.
   * @param session - Session resolved from the authenticated request or the initiating Agent.
   * @returns public metadata in arrival order.
   */
  list(session: SessionId): CloudFile[] { return this.ledger.list(session) }

  /** Resolve a file within the authorized Session.
   * @param session - authorized Session.
   * @param id - scoped public handle.
   * @returns its private native attachment reference.
   */
  resolve(session: SessionId, id: CloudFileId): FileAttachmentRef { return this.ledger.resolve(session, id) }

  /** Resolve either file identifier supplied to a model tool.
   * @param session - initiating Agent's Session.
   * @param value - a listed file ID or a native projected attachment address.
   * @returns the Session-local file ID.
   */
  input(session: SessionId, value: string): CloudFileId { return this.ledger.input(session, value) }

  /** Read an authorized attachment as a verified stream.
   * @param session - authorized Session.
   * @param id - scoped public handle.
   * @param signal - receiver cancellation.
   * @returns display name, byte length and content.
   */
  download(session: SessionId, id: CloudFileId, signal: AbortSignal): CloudDownload {
    const ref = this.resolve(session, id)
    return { name: ref.name, bytes: ref.bytes, data: this.ctx.attachments.readFileStream(ref, signal) }
  }

  /** Admit one bounded upload. Retrying a committed or in-flight upload returns the original file.
   * @param session - authorized Session.
   * @param key - browser-generated submission identifier.
   * @param name - decoded display filename.
   * @param data - raw HTTP body.
   * @param declared - content length when advertised.
   * @param signal - receiver cancellation.
   * @returns the committed public file.
   */
  async upload(
    session: SessionId, key: string, name: string, data: AsyncIterable<Uint8Array>, declared: number | undefined, signal: AbortSignal,
  ): Promise<CloudFile> {
    if (!/^[\w-]{1,128}$/u.test(key)) throw new CloudFileError(400, 'invalid-upload-id', 'Supply a valid upload identifier.')
    const safe = fileName(name)
    if (declared !== undefined && (!Number.isSafeInteger(declared) || declared < 0 || declared > this.config.maxFileBytes)) {
      throw new CloudFileError(413, 'file-too-large', 'The file exceeds the upload limit.')
    }
    return this.write(session, 'upload:' + key, 'upload', declared, async (limit) => {
      const lifetime = AbortSignal.any([signal, this.stopping.signal])
      return this.ctx.attachments.saveFileStream({ name: safe, data: bounded(data, limit, declared, lifetime), signal: lifetime })
    })
  }

  /** Run a file-producing task and publish its result in the initiating Session.
   * @param session - initiating Agent's Session.
   * @param key - durable tool call identifier.
   * @param action - file operation.
   * @param ids - input handles from the same Session.
   * @param signal - Agent turn cancellation.
   * @returns the deliverable's public handle.
   */
  async generate(
    session: SessionId, key: string, action: DocumentAction, ids: readonly CloudFileId[], signal: AbortSignal,
  ): Promise<CloudFile> {
    fileName(action.name)
    return this.write(session, 'tool:' + key, 'generated', undefined, async (limit) => {
      const data = await this.run(session, action, ids, limit, signal)
      signal.throwIfAborted()
      return this.ctx.attachments.saveFile({ data, name: action.name })
    })
  }

  /** Extract a page of text from an attached document inside the Worker.
   * @param session - initiating Session.
   * @param id - one attached text, PDF or Office file.
   * @param offset - starting Unicode character offset.
   * @param signal - turn cancellation.
   * @returns text and the next offset if more text exists.
   */
  async extract(
    session: SessionId, id: CloudFileId, offset: number, signal: AbortSignal,
  ): Promise<{ text: string; nextOffset: number | null }> {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new CloudFileError(400, 'invalid-file-offset', 'Use a nonnegative character offset.')
    const limit = this.config.maxTextChars
    const data = await this.run(session, { operation: 'extract', name: randomUUID() + '.txt', offset, limit }, [id], this.config.maxFileBytes, signal)
    const chars = Array.from(data.toString('utf8'))
    return { text: chars.slice(0, limit).join(''), nextOffset: chars.length > limit ? offset + limit : null }
  }

  /** Resolve safe browser preview content or render an Office document to PDF inside the Worker.
   * @param session - authorized Session.
   * @param id - scoped file handle.
   * @param signal - browser cancellation.
   * @returns safe response media type, name, size and bytes.
   */
  async preview(session: SessionId, id: CloudFileId, signal: AbortSignal): Promise<CloudDownload & { mediaType: string }> {
    const ref = this.resolve(session, id)
    const ext = extname(ref.name).toLowerCase()
    if (['.txt', '.csv', '.md', '.json', '.tsv', '.log', '.pdf'].includes(ext)) {
      return { ...this.download(session, id, signal), mediaType: ext === '.pdf' ? 'application/pdf' : 'text/plain; charset=utf-8' }
    }
    if (!['.docx', '.pptx', '.xlsx'].includes(ext)) throw new CloudFileError(415, 'preview-unavailable', 'Download this file to open its format.')
    const data = await this.run(session, { operation: 'preview', name: randomUUID() + '.pdf' }, [id], this.config.maxFileBytes, signal)
    if (data.subarray(0, 5).toString() !== '%PDF-') throw new CloudFileError(422, 'invalid-worker-output', 'The document preview was not a PDF.')
    return { name: ref.name + '.pdf', bytes: data.length, mediaType: 'application/pdf', data: Readable.from([data]) }
  }

  private async write(session: SessionId, key: string, origin: CloudFile['origin'], declared: number | undefined,
    store: (limit: number) => Promise<FileAttachmentRef>): Promise<CloudFile> {
    this.stopping.signal.throwIfAborted()
    const accepted = this.ledger.accepted(session, key)
    if (accepted) return accepted
    const slot = session + '/' + key
    const pending = this.writes.get(slot)
    if (pending) return pending.promise
    if (this.writes.size >= this.config.maxParallelUploads) throw new CloudFileError(429, 'file-service-busy', 'Retry after another file operation finishes.')
    const usage = this.ledger.usage(session)
    for (const write of this.writes.values()) {
      if (write.session === session) { usage.count++; usage.bytes += write.bytes }
    }
    const available = Math.min(this.config.maxFileBytes, this.config.maxSessionBytes - usage.bytes)
    const reserved = declared ?? available
    if (usage.count >= this.config.maxFiles || reserved > available || (declared === undefined && !available)) {
      throw new CloudFileError(413, 'session-file-limit', 'The conversation has reached its file limit.')
    }
    const promise = Promise.resolve().then(() => store(reserved)).then(ref => this.ledger.add(session, key, origin, ref))
    this.writes.set(slot, { session, bytes: reserved, promise })
    try { return await promise } finally { this.writes.delete(slot) }
  }

  private async run(
    session: SessionId, action: DocumentAction, ids: readonly CloudFileId[], maxFileBytes: number, signal: AbortSignal,
  ): Promise<Buffer> {
    if (this.jobs.has(session) || this.jobs.size >= this.config.maxParallelJobs) {
      throw new CloudFileError(429, 'document-worker-busy', 'Retry after the current document task finishes.')
    }
    if (ids.length > this.config.maxInputFiles || new Set(ids).size !== ids.length) {
      throw new CloudFileError(400, 'invalid-input-files', 'Choose distinct files within the task limit.')
    }
    const refs = ids.map(id => this.resolve(session, id))
    const names = refs.map(ref => ref.name)
    if (new Set(names).size !== names.length || names.includes(action.name)) {
      throw new CloudFileError(400, 'duplicate-file-name', 'Use distinct input and output filenames.')
    }
    if (refs.reduce((total, ref) => total + ref.bytes, 0) > this.config.maxInputBytes) {
      throw new CloudFileError(413, 'task-input-limit', 'Select fewer or smaller files for this task.')
    }
    const lifetime = AbortSignal.any([signal, this.stopping.signal])
    const promise = (async () => {
      const inputs = []
      for (const ref of refs) {
        const chunks: Uint8Array[] = []
        for await (const chunk of this.ctx.attachments.readFileStream(ref, lifetime)) chunks.push(chunk)
        inputs.push({ name: ref.name, data: Buffer.concat(chunks).toString('base64') })
      }
      return runContainer({ ...this.config, maxFileBytes }, action, inputs, lifetime)
    })()
    this.jobs.set(session, promise)
    try { return await promise } finally { this.jobs.delete(session) }
  }
}

export default CloudFiles
