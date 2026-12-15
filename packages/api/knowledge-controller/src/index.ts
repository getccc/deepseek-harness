/**
 * Team Remote for authorized knowledge bases, document previews, ranked retrieval,
 * and the knowledge scope recorded for a Session. The Host provider owns the
 * device token and checks access on each request.
 * @module @deepseek-ai/dsh-api-knowledge-controller
 */

import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { OfficeKitError, OfficeSourceKey } from '@deepseek-ai/dsh-office-kit'
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import {
  isKnowledgeDocRef,
  isKnowledgeRef,
  KnowledgeDocRef,
  KnowledgeRef,
  KnowledgeError,
  parseKnowledgeDocRef,
  foldKnowledgeScope,
  type KnowledgeDocumentsRequest,
  type KnowledgeScope,
  type KnowledgeScopeSelection,
} from '@deepseek-ai/dsh-knowledge'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type {
  KnowledgeChoice, KnowledgeDocumentChoice, KnowledgeDocumentContentView, KnowledgeDocumentsView, KnowledgeDocumentTextView,
  KnowledgeScopeView, KnowledgeSearchView,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A `selected` choice named no knowledge base. */
    'knowledge/empty-selection': {}
    /** The reference is not a knowledge base this member may use. */
    'knowledge/not-available': { readonly knowledgeRef: string }
    /** Private knowledge could not be read from the Control Plane. */
    'knowledge/unavailable': { readonly reason: string }
    /** The addressed Session is not open in this process. */
    'knowledge/session-not-open': {}
  }
}

const sessionRequestSchema = z.object({ sessionId: z.string().min(1) })

const chooseRequestSchema = z.object({
  sessionId: z.string().min(1),
  mode: z.union([z.literal('off'), z.literal('all'), z.literal('selected')]),
  knowledgeRefs: z.array(z.string()).optional(),
})

/**
 * The most characters of a document title a Session records.
 *
 * A title reaches the prompt, so it is bounded where it is recorded rather
 * than trusted at whatever length a source gave it.
 */
const MAX_DOCUMENT_TITLE_CHARS = 200

const chooseDocumentsRequestSchema = z.object({
  sessionId: z.string().min(1),
  documents: z.array(z.object({ docRef: z.string().min(1), title: z.string() })).min(1),
})

const baseRequestSchema = z.object({ knowledgeRef: z.string().min(1) })

const pageNumber = z.number().int().min(1)

const documentsRequestSchema = baseRequestSchema.extend({
  page: pageNumber.optional(),
})

const folderDocumentsRequestSchema = baseRequestSchema.extend({
  page: pageNumber,
  path: z.string(),
  keyword: z.string(),
})

// Every request names its subject and nothing else. How much may come back is
// the gateway's and the provider's to decide, and a second opinion here would
// refuse requests the Control Plane would serve.
const documentRequestSchema = z.object({
  docRef: z.string().min(1),
})

const searchRequestSchema = z.object({
  query: z.string().min(1),
  mode: z.union([z.literal('all'), z.literal('selected')]),
  knowledgeRefs: z.array(z.string()).optional(),
})

/** Splits a title into the characters a reader sees, so a cut never lands inside one. */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * A document title as a Session records it: one line, at most
 * {@link MAX_DOCUMENT_TITLE_CHARS} characters as a reader counts them.
 * @param title - the title the browser showed.
 * @returns the title with every run of whitespace folded to one space and the excess cut.
 */
function titleOf(title: string): string {
  const line = title.replace(/\s+/gu, ' ').trim()
  return Array.from(GRAPHEMES.segment(line), part => part.segment).slice(0, MAX_DOCUMENT_TITLE_CHARS).join('')
}

/**
 * Read one request, refusing what no call could act on.
 *
 * A malformed request is the caller's mistake and answers `bad-request`; it
 * never becomes an authorization outcome, which is the Control Plane's to
 * decide.
 */
function parseRequest<T>(method: string, schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new RemoteError('gateway/bad-request', `invalid payload for ${method}`, { issues: parsed.error.issues })
}

/** Plugin config for the browser-facing knowledge Remote. */
export interface Config {
  /** Maximum distinct documents returned by a direct search. */
  searchDocuments?: number
}

/** Default number of distinct documents ranked by the search Remote. */
const DEFAULT_SEARCH_DOCUMENTS = 10

/** Host service backing the generated `ctx.remote.knowledge` namespace. */
export class KnowledgeController extends TypertRemoteService {
  static inject = ['agents', 'knowledge', 'typert']

  static Config: Schema<Config> = Schema.object({
    searchDocuments: Schema.natural().min(1).default(DEFAULT_SEARCH_DOCUMENTS),
  })

  /** Configured limit on distinct documents in a search response. */
  private readonly searchDocuments: number

  /**
   * @param ctx - Host context carrying the knowledge service and the agent registry.
   * @param config - the plugin config, with the schema's defaults applied.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'knowledgeController', { namespace: 'knowledge' })
    this.searchDocuments = (config as Required<Config>).searchDocuments
  }

  /**
   * What one Session may choose from, and what it has chosen.
   *
   * The directory is read on every open rather than cached: a grant revoked
   * since the last look should narrow the picker, and a knowledge base an
   * administrator switched off should leave it.
   * @param sessionId - the Session whose scope is being read.
   * @returns the authorized choices, the current scope, and any stale selection.
   * @throws RemoteError when the Session is unknown or knowledge cannot be reached.
   */
  @Remote('scope')
  async scope(sessionId: string): Promise<KnowledgeScopeView> {
    const request = parseRequest('knowledge.scope', sessionRequestSchema, { sessionId })
    const scope = this.scopeOf(request.sessionId)
    const choices = await this.directory()
    const known = new Set(choices.map(choice => choice.knowledgeRef))
    return {
      choices,
      scope,
      unavailable: scope.mode === 'selected'
        ? scope.bases.filter(base => !known.has(base.ref)).map(base => base.ref)
        : [],
    }
  }

  /**
   * Record one Session's knowledge choice.
   *
   * The display names are taken from the authorized directory as it stands
   * now and written into the event, because the prompt names them and a
   * model-visible name has to be reconstructable from the log. A reference the
   * directory does not hold is refused rather than recorded: the Control Plane
   * would refuse it at search time anyway, and recording it would put a
   * promise in the log that no search can keep.
   * @param sessionId - the Session to record the choice in.
   * @param mode - `off`, `all`, or `selected`.
   * @param knowledgeRefs - the chosen knowledge bases, required and non-empty for `selected`.
   * @returns the Session's scope as it now stands.
   * @throws RemoteError when the request is invalid, the Session is unknown, or a reference is not currently authorized.
   */
  @Remote('choose')
  async choose(sessionId: string, mode: string, knowledgeRefs?: string[]): Promise<KnowledgeScopeView> {
    const request = parseRequest('knowledge.choose', chooseRequestSchema, { sessionId, mode, knowledgeRefs })
    const agent = this.agentOf(request.sessionId)
    const scope = await this.buildScope(request.mode, request.knowledgeRefs ?? [])
    // Synchronous: the log is the durable source of truth, so a bad event
    // fails here rather than during a later flush.
    agent.session.append('knowledge/scope', scope)
    return this.scope(request.sessionId)
  }

  /**
   * Narrow one Session to documents inside one knowledge base.
   *
   * The title travels from the browser, which read it from an authorized
   * listing or retrieval, and is recorded as it was shown: there is no
   * governed operation that describes a single document, and the title is a
   * label the member chose by, not an authorization fact. It is normalized to
   * one line and bounded before it is written, because it reaches the prompt.
   * What is authorized here is what matters — every document sits in one
   * knowledge base the directory holds now.
   * @param sessionId - the Session to record the choice in.
   * @param documents - the documents, each with the title the member saw; at least one.
   * @returns the Session's scope as it now stands.
   * @throws RemoteError when the request is invalid, the Session is unknown, or a document is not currently authorized.
   */
  @Remote('chooseDocuments')
  async chooseDocuments(sessionId: string, documents: KnowledgeDocumentChoice[]): Promise<KnowledgeScopeView> {
    const request = parseRequest('knowledge.chooseDocuments', chooseDocumentsRequestSchema, { sessionId, documents })
    const agent = this.agentOf(request.sessionId)
    const scope = await this.buildDocumentScope(request.documents)
    agent.session.append('knowledge/scope', scope)
    return this.scope(request.sessionId)
  }

  /**
   * One page of the documents in one authorized knowledge base.
   *
   * Needs no Session, for the same reason the directory does not: what a
   * member may browse is a current authorization question, not a property of a
   * conversation. The knowledge base is authorized on this call.
   * @param knowledgeRef - the knowledge base to list.
   * @param page - which page, counting from one; the first page when absent.
   * @returns the page, empty when the knowledge base holds no document.
   * @throws RemoteError when the request is invalid, the knowledge base is refused, or knowledge cannot be reached.
   */
  @Remote('documents')
  async documents(knowledgeRef: string, page?: number): Promise<KnowledgeDocumentsView> {
    const request = parseRequest('knowledge.documents', documentsRequestSchema, { knowledgeRef, page })
    return this.listDocuments({ ref: this.refOf(request.knowledgeRef), ...(request.page === undefined ? {} : { page: request.page }) })
  }

  /**
   * List the authorized space's folder paths, with each parent before its children.
   * @param knowledgeRef - the knowledge base to browse.
   * @returns slash-separated paths relative to that base.
   */
  @Remote('folders')
  async folders(knowledgeRef: string): Promise<readonly string[]> {
    const request = parseRequest('knowledge.folders', baseRequestSchema, { knowledgeRef })
    const ref = this.refOf(request.knowledgeRef)
    try {
      return await this.ctx.knowledge.folders(ref)
    } catch (error) {
      throw this.unavailable(error)
    }
  }

  /**
   * Read a page of the documents filed directly under a folder.
   * @param knowledgeRef - the knowledge base containing the folder.
   * @param path - the folder's full path within the knowledge base.
   * @param page - the requested page, counting from one.
   * @param keyword - a title or file name fragment, empty to list every direct document.
   * @returns the matching documents and their pagination.
   */
  @Remote('folderDocuments')
  async folderDocuments(knowledgeRef: string, path: string, page: number, keyword: string): Promise<KnowledgeDocumentsView> {
    const request = parseRequest('knowledge.folderDocuments', folderDocumentsRequestSchema, { knowledgeRef, path, page, keyword })
    return this.listDocuments({
      ref: this.refOf(request.knowledgeRef), page: request.page,
      folder: { path: request.path, ...(request.keyword === '' ? {} : { keyword: request.keyword }) },
    })
  }

  private async listDocuments(request: KnowledgeDocumentsRequest): Promise<KnowledgeDocumentsView> {
    let result
    try {
      result = await this.ctx.knowledge.documents(request)
    } catch (error) {
      throw this.unavailable(error)
    }
    return {
      knowledgeRef: result.ref,
      documents: result.documents.map(document => ({
        docRef: document.docRef,
        knowledgeRef: document.ref,
        title: document.title,
        description: document.description,
        fileName: document.fileName,
        fileType: document.fileType,
        byteSize: document.byteSize,
        state: document.state,
        // Absent rather than undefined: the Remote boundary carries JSON, and
        // a field whose value is undefined is a field that is not there.
        ...(document.updatedAt === undefined ? {} : { updatedAt: document.updatedAt }),
      })),
      page: result.page,
      pageSize: result.pageSize,
      ...(result.total === undefined ? {} : { total: result.total }),
    }
  }

  /**
   * Read the authorized original or bounded source text. Word and PowerPoint files can include
   * a PDF rendered by the Host for the lifetime of the preview.
   * @param docRef - the document to read.
   * @param signal - cancels the read and releases the conversion reader.
   * @returns The original for download and any rendered pages, or parsed text.
   * @throws RemoteError when the request is invalid, the document is refused, or knowledge cannot be reached.
   */
  @Remote('documentContent')
  async documentContent(docRef: string, signal: AbortSignal): Promise<KnowledgeDocumentContentView> {
    const ref = this.documentRef('knowledge.documentContent', docRef)
    try {
      const content = await this.ctx.knowledge.documentContent({ docRef: ref, signal })
      if (content.kind === 'text') return content
      const { fileName, contentType, bytes } = content
      const extension = extname(fileName).slice(1).toLowerCase()
      const previewPdf = extension === 'doc' || extension === 'docx' || extension === 'ppt' || extension === 'pptx'
        ? await this.officePreview(ref, extension, bytes.byteLength, createHash('sha256').update(bytes).digest('hex'), signal)
        : undefined
      return {
        kind: 'bytes', docRef: content.docRef, fileName, contentType, base64: Buffer.from(bytes).toString('base64'),
        ...(previewPdf === undefined ? {} : { previewPdf }),
      }
    } catch (error) {
      signal.throwIfAborted()
      throw this.unavailable(error)
    }
  }

  /** Queued conversions hold only metadata. Reauthorize on admission and render exactly the downloaded revision. */
  private async officePreview(
    docRef: KnowledgeDocRef, extension: 'doc' | 'docx' | 'ppt' | 'pptx', bytes: number, version: string, signal: AbortSignal,
  ): Promise<string | undefined> {
    const kit = this.ctx.get('officeKit')
    if (!kit) return undefined
    try {
      const result = await kit.convert({
        extension, priority: 'foreground',
        source: {
          key: OfficeSourceKey(JSON.stringify(['knowledge', docRef])), version, bytes,
          read: async (lifetime, maxBytes) => {
            const current = await this.ctx.knowledge.documentContent({ docRef, maxBytes, signal: lifetime })
            if (current.kind !== 'bytes') throw new OfficeKitError('source-changed', 'The original is no longer available.')
            return { bytes: current.bytes, version: createHash('sha256').update(current.bytes).digest('hex') }
          },
        },
      }, signal)
      return Buffer.from(result.pdf).toString('base64')
    } catch (error) {
      signal.throwIfAborted()
      // Only converter failures allow the drawer to fall back to source text.
      if (!(error instanceof OfficeKitError)) throw error
      if (error.code === 'source-changed') throw new KnowledgeError('document-unavailable', error.message)
      return undefined
    }
  }

  /**
   * Read the source's parsed text for a document the browser cannot render from its original file.
   * @param docRef - the governed document reference, reauthorized for this read.
   * @returns bounded text, or null when the source has no preview text to serve.
   */
  @Remote('documentText')
  async documentText(docRef: string): Promise<KnowledgeDocumentTextView | null> {
    const ref = this.documentRef('knowledge.documentText', docRef)
    try {
      const answer = await this.ctx.knowledge.documentContent({ docRef: ref, maxBytes: 0 })
      if (answer.kind !== 'text') throw new KnowledgeError('upstream-invalid', 'expected parsed document text')
      return { text: answer.text, truncated: answer.truncated }
    } catch (error) {
      if (error instanceof KnowledgeError && error.reason === 'document-unavailable') return null
      throw this.unavailable(error)
    }
  }

  private documentRef(method: string, value: string): KnowledgeDocRef {
    const { docRef } = parseRequest(method, documentRequestSchema, { docRef: value })
    if (!isKnowledgeDocRef(docRef)) {
      throw new RemoteError('knowledge/not-available', 'that document is not available to this member', { knowledgeRef: docRef })
    }
    return KnowledgeDocRef(docRef)
  }

  /**
   * Run one retrieval for the member, outside any Session.
   *
   * A direct search makes no model request or Session event. The Control Plane
   * checks the member’s access to each named knowledge base for this call.
   * @param query - the natural-language question.
   * @param mode - `all` for every currently authorized knowledge base, or `selected`.
   * @param knowledgeRefs - the chosen references, required and non-empty for `selected`.
   * @returns the ranked passages and the knowledge bases actually searched.
   * @throws RemoteError when the request is invalid, a named reference is refused, or knowledge cannot be reached.
   */
  @Remote('search')
  async search(query: string, mode: string, knowledgeRefs?: string[]): Promise<KnowledgeSearchView> {
    const request = parseRequest('knowledge.search', searchRequestSchema, { query, mode, knowledgeRefs })
    const scope: KnowledgeScopeSelection = request.mode === 'all'
      ? { mode: 'all' }
      : { mode: 'selected', refs: this.refsOf(request.knowledgeRefs ?? []) }
    let result
    try {
      result = await this.ctx.knowledge.search({ query: request.query, scope, maxDocuments: this.searchDocuments })
    } catch (error) {
      throw this.unavailable(error)
    }
    // Names come from what was searched rather than from a second directory
    // read: `all` expands on the Control Plane, so this is the only answer
    // that names the knowledge bases this retrieval actually reached.
    const names = new Map(result.searched.map(entry => [entry.ref as string, entry.displayName]))
    return {
      query: result.query,
      searched: result.searched.map(entry => ({
        knowledgeRef: entry.ref,
        displayName: entry.displayName,
        description: entry.description,
      })),
      passages: result.passages.map(passage => ({
        knowledgeRef: passage.ref,
        ...(passage.docRef === undefined ? {} : { docRef: passage.docRef }),
        knowledgeName: names.get(passage.ref) ?? '',
        title: passage.title,
        text: passage.text,
        truncated: passage.truncated,
        score: passage.score,
      })),
      truncated: result.truncated,
    }
  }

  /**
   * Read the references one retrieval names, refusing what no call could use.
   *
   * Syntax alone is checked here. Whether a well-formed reference is one this
   * member may search is the Control Plane's decision, made on the call that
   * follows; anticipating it would cost a directory read per keystroke and
   * could still disagree with the answer that matters.
   */
  private refsOf(refs: readonly string[]): readonly KnowledgeRef[] {
    if (refs.length === 0) {
      throw new RemoteError('knowledge/empty-selection', 'a knowledge selection names at least one knowledge base', {})
    }
    return refs.map(ref => this.refOf(ref))
  }

  /** One reference, refused as unavailable when it is not one at all. */
  private refOf(value: string): KnowledgeRef {
    if (!isKnowledgeRef(value)) {
      throw new RemoteError('knowledge/not-available', 'that knowledge base is not available to this member', { knowledgeRef: value })
    }
    return KnowledgeRef(value)
  }

  /** Turn one requested mode into the scope value a Session records. */
  private async buildScope(mode: 'off' | 'all' | 'selected', refs: readonly string[]): Promise<KnowledgeScope> {
    if (mode !== 'selected') return { version: 1, mode }
    if (refs.length === 0) {
      throw new RemoteError('knowledge/empty-selection', 'a knowledge selection names at least one knowledge base', {})
    }
    const authorized = new Map((await this.directory()).map(choice => [choice.knowledgeRef, choice.displayName]))
    const bases = refs.map((ref) => {
      const displayName = authorized.get(ref)
      if (!isKnowledgeRef(ref) || displayName === undefined) {
        throw new RemoteError('knowledge/not-available', 'that knowledge base is not available to this member', { knowledgeRef: ref })
      }
      return { ref: KnowledgeRef(ref), displayName }
    })
    return { version: 1, mode: 'selected', bases }
  }

  /**
   * Turn a document selection into the scope value a Session records.
   *
   * Every document has to sit in one knowledge base, and that knowledge base
   * has to be one the directory holds now — the same rule a knowledge-base
   * selection follows, for the same reason: the recorded name reaches a
   * prompt, so it has to have been earned at the moment of choice.
   */
  private async buildDocumentScope(documents: readonly KnowledgeDocumentChoice[]): Promise<KnowledgeScope> {
    // The request schema already refused an empty list.
    const head = (documents[0] as KnowledgeDocumentChoice).docRef
    const ref = parseKnowledgeDocRef(head)?.ref
    if (ref === undefined) {
      throw new RemoteError('knowledge/not-available', 'that document is not available to this member', { knowledgeRef: head })
    }
    const chosen = documents.map(({ docRef, title }) => {
      // Every document has to be in the knowledge base the first one named:
      // that knowledge base is what gets authorized, and a document from
      // elsewhere would ride an admission nobody asked for.
      if (parseKnowledgeDocRef(docRef)?.ref !== ref) {
        throw new RemoteError('knowledge/not-available', 'that document is not available to this member', { knowledgeRef: docRef })
      }
      return { ref: KnowledgeDocRef(docRef), title: titleOf(title) }
    })
    const displayName = (await this.directory()).find(choice => choice.knowledgeRef === ref)?.displayName
    if (displayName === undefined) {
      throw new RemoteError('knowledge/not-available', 'that knowledge base is not available to this member', { knowledgeRef: ref })
    }
    // Recorded as a one-knowledge-base selection carrying its documents: an
    // optional field is a same-version persistence addition, where a mode of
    // its own would have been a format-version bump.
    return { version: 1, mode: 'selected', bases: [{ ref, displayName, documents: chosen }] }
  }

  /**
   * The knowledge bases this member may search right now.
   *
   * Read on every call rather than cached: a grant revoked since the last look
   * should narrow what a panel shows, and a knowledge base an administrator
   * switched off should leave it.
   * @returns the authorized directory, empty when the member holds nothing.
   * @throws RemoteError when knowledge cannot be reached or the member cannot be established.
   */
  @Remote('directory')
  async directory(): Promise<readonly KnowledgeChoice[]> {
    try {
      // Conditional spreads, not `?? undefined`: a Remote boundary carries
      // JSON, where an absent field and one set to undefined are not the same.
      return (await this.ctx.knowledge.catalog()).map(entry => ({
        knowledgeRef: entry.ref,
        displayName: entry.displayName,
        description: entry.description,
        ...(entry.documentCount === undefined ? {} : { documentCount: entry.documentCount }),
        ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
      }))
    } catch (error) {
      throw this.unavailable(error)
    }
  }

  /**
   * The refusal a failed knowledge operation reaches the browser as.
   *
   * The closed reason travels so a surface can say "sign in again" or "the
   * Control Plane is unreachable" rather than showing an empty list, which
   * would read as "you have access to nothing".
   */
  private unavailable(error: unknown): RemoteError<'knowledge/unavailable'> {
    return new RemoteError('knowledge/unavailable', 'private knowledge could not be read', { reason: error instanceof KnowledgeError ? error.reason : 'control-plane-unreachable' })
  }

  /** One Session's folded scope, or the refusal that it is not open here. */
  private scopeOf(sessionId: string): KnowledgeScope {
    // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
    return foldKnowledgeScope(this.agentOf(sessionId).session.snapshotEvents())
  }

  /** The live agent driving one Session. */
  private agentOf(sessionId: string): Agent {
    const agent = this.ctx.agents.get(SessionId(sessionId))
    if (agent === undefined) {
      throw new RemoteError('knowledge/session-not-open', 'that conversation is not open', {})
    }
    return agent
  }
}

export default KnowledgeController
