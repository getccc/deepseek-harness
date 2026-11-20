/** Browser calls and native Session follow frames for organization-scoped conversations. */
import { copy } from './locale.ts'
import type { FileCapability } from '@deepseek-ai/dsh-client-cloud-files'

/** One organization login as seen by the browser. */
export interface Identity { member: { displayName: string }; csrf: string; files: FileCapability }
/** One authorized conversation in the sidebar. */
export interface Conversation { sessionId: string; title?: string | null; running: boolean }
/** A message exposed by native Session history. */
export interface ChatMessage { seq: number; role: 'user' | 'assistant'; text: string; attachments?: string[] }

/** User-visible message for an authenticated API refusal. */
export class RequestError extends Error {
  constructor(readonly status: number, code: string) {
    super(code === 'password-change-required' ? copy.passwordChange : status === 401 ? copy.signedOut
      : status === 403 ? copy.denied : status === 404 ? copy.unavailable : copy.failed)
  }
}

/** Call the same-origin cloud API and read its JSON response.
 * @param path - route below the cloud API.
 * @param options - CSRF proof and body for mutations or cancellation for reads.
 * @returns the endpoint's decoded result. */
export async function api<T>(path: string, options: { csrf?: string; body?: object; signal?: AbortSignal } = {}): Promise<T> {
  const write = options.body !== undefined
  const res = await fetch('/cloud/api' + path, {
    method: write ? 'POST' : 'GET', credentials: 'same-origin',
    headers: { ...(write ? { 'content-type': 'application/json' } : {}), ...(options.csrf ? { 'x-dsh-csrf': options.csrf } : {}) },
    ...(write ? { body: JSON.stringify(options.body) } : {}), ...(options.signal ? { signal: options.signal } : {}),
  })
  const data: unknown = await res.json()
  if (!res.ok) {
    const code = object(data).error
    throw new RequestError(res.status, typeof code === 'string' ? code : '')
  }
  return data as T
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

/** Fold native events and transient assistant chunks into the visible transcript. */
export class ConversationView {
  readonly messages = new Map<number, ChatMessage>()
  /** Undefined until the first follow frame. An empty Session has cursor -1. */
  cursor: number | undefined
  before: number | undefined
  live = ''
  running = false
  interrupted = false
  scope = 'off'
  private readonly blocks = new Map<number, string>()

  /** Apply one native follow frame to the selected conversation.
   * @param value - decoded WebSocket item.
   * @returns whether the opening snapshot or the sidebar needs to be refreshed. */
  apply(value: unknown): 'snapshot' | 'refresh' | 'update' {
    const frame = object(value)
    if (frame.type === 'snapshot') {
      if (!Array.isArray(frame.records) || typeof frame.cursor !== 'number') throw new Error(copy.failed)
      this.blocks.clear()
      this.live = ''
      this.running = false
      this.interrupted = false
      this.page(frame.records, frame.hasMore === true, true)
      this.cursor = frame.cursor
      const active = object(object(frame.assistantStream).activeAttempt)
      if (Array.isArray(active.stream)) {
        this.running = true
        for (const item of active.stream) {
          const record = object(item)
          if (record.type === 'text-chunks' && Array.isArray(record.texts)) {
            this.chunk({ type: 'text-delta', index: record.index, text: record.texts.join('') })
          } else if (record.type === 'chunk') this.chunk(record.chunk)
        }
      }
      return 'snapshot'
    } else if (frame.type === 'event') {
      const event = object(frame.event)
      this.event(event, true)
      if (event.type === 'turn/end' || event.type === 'session/title') return 'refresh'
    } else if (frame.type === 'assistant-stream') {
      const item = object(frame.frame)
      if (item.type === 'chunk') this.chunk(item.chunk)
      else if (item.type === 'start' || item.type === 'end') { this.blocks.clear(); this.live = '' }
    } else throw new Error(copy.failed)
    return 'update'
  }

  /** Merge a native backwards page without duplicating events.
   * @param records - chronological event entries.
   * @param hasMore - whether earlier events exist.
   * @param current - whether these events can update current turn state. */
  page(records: unknown[], hasMore: boolean, current: boolean): void {
    for (const row of records) this.event(object(row).event, current)
    const first = object(object(records[0]).event).seq
    this.before = hasMore && typeof first === 'number' ? first : undefined
  }

  private chunk(value: unknown): void {
    const item = object(value)
    if (typeof item.index !== 'number') return
    if (item.type === 'text-delta' && typeof item.text === 'string') {
      this.blocks.set(item.index, (this.blocks.get(item.index) ?? '') + item.text)
    } else if (item.type === 'block-end') {
      const block = object(item.block)
      if (block.type === 'text' && typeof block.text === 'string') this.blocks.set(item.index, block.text)
    }
    this.live = [...this.blocks.entries()].sort(([a], [b]) => a - b).map(([, text]) => text).join('\n')
  }

  private event(value: unknown, current: boolean): void {
    const event = object(value)
    const data = object(event.data)
    if (typeof event.seq !== 'number') throw new Error(copy.failed)
    if (current) {
      this.cursor = Math.max(this.cursor ?? -1, event.seq)
      if (event.type === 'turn/start') { this.running = true; this.interrupted = false }
      if (event.type === 'turn/end') {
        this.running = false
        const reason = object(data.reason).kind
        this.interrupted = reason === 'error' || reason === 'interrupted'
      }
      if (event.type === 'knowledge/scope') {
        this.scope = data.mode === 'all' ? 'all' : data.mode === 'selected' && Array.isArray(data.bases)
          ? String(object(data.bases[0]).ref) : 'off'
      }
    }
    if (event.type !== 'user/message' && event.type !== 'assistant/message') return
    const role = event.type === 'user/message' ? 'user' : 'assistant'
    const msg = role === 'user' ? data : object(data.message)
    if (!Array.isArray(msg.content)) return
    const text = msg.content.map(object).filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    const attachments = role === 'user' ? msg.content.map(object).filter(part => part.type === 'file')
      .map(part => object(part.attachment).name).filter((name): name is string => typeof name === 'string') : []
    if (text) this.messages.set(event.seq, { seq: event.seq, role, text, ...(attachments.length ? { attachments } : {}) })
  }
}
