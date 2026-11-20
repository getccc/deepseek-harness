/** Same-origin public visitor transport. The browser bearer is scoped to a single Chatbox conversation. */
import type { VisitorEvent, VisitorFrame } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import type { FileCapability } from '@deepseek-ai/dsh-client-cloud-files'
import { copy } from './locale.ts'

/** Reloadable metadata for the current public chat. */
export interface Visit { bearer: string; title: string; version: number; expiresAt: number; files: FileCapability }

/** A bounded public failure whose message may be displayed to the visitor. */
export class VisitError extends Error {
  constructor(readonly status: number) {
    super(status === 401 ? copy.expired : status === 403 || status === 404 ? copy.unavailable : status === 429 ? copy.busy : copy.failed)
  }
}

export const appId = /^\/chatbox\/(app-[a-f0-9-]{36})\/?$/u.exec(location.pathname)?.[1] ?? ''
const prefix = '/chatbox/api/' + appId + '/'
const storageKey = 'dsh-chatbox:' + appId

/** Read the browser grant saved for this app in the current tab.
 * @returns saved bearer or null when browser storage is unavailable. */
export function savedBearer(): string | null {
  try { return sessionStorage.getItem(storageKey) }
  catch (error) { if (error instanceof DOMException) return null; throw error }
}
/** Persist or erase the app-scoped browser grant when tab storage is available.
 * @param token - granted bearer, or null to end the visit. */
export function saveBearer(token: string | null): void {
  try { if (token === null) sessionStorage.removeItem(storageKey); else sessionStorage.setItem(storageKey, token) }
  catch (error) { if (!(error instanceof DOMException)) throw error }
}

/** Read a visitor endpoint or submit an idempotently identified prompt.
 * @param path - relative Chatbox action.
 * @param bearer - private browser authorization.
 * @param body - JSON body for a write, omitted for reads.
 * @param signal - view lifetime.
 * @returns decoded public result. */
export async function call<T>(path: string, bearer?: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(prefix + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'omit',
    headers: { ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(signal ? { signal } : {}) })
  if (!response.ok) throw new VisitError(response.status)
  return response.json() as Promise<T>
}

/** Follow the sanitized, ordered stream without placing a visitor credential in a URL.
 * @param bearer - opaque visitor authorization.
 * @param signal - view lifetime.
 * @param receive - applies an opening snapshot or one subsequent public event. */
export async function follow(bearer: string, signal: AbortSignal, receive: (frame: VisitorFrame) => void): Promise<void> {
  const response = await fetch(prefix + 'events', { headers: { authorization: 'Bearer ' + bearer }, credentials: 'omit', signal })
  if (!response.ok || !response.body) throw new VisitError(response.status)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let pending = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      pending += value
      let newline: number
      while ((newline = pending.indexOf('\n')) !== -1) {
        receive(JSON.parse(pending.slice(0, newline)) as VisitorFrame)
        pending = pending.slice(newline + 1)
      }
    }
  } finally { reader.releaseLock() }
}

/** Accumulated visitor-visible messages and transient text for one tab. */
export class Transcript {
  readonly messages = new Map<number, Extract<VisitorEvent, { type: 'message' }>>()
  readonly blocks = new Map<number, string>()
  running = false
  failed = false
  before: number | null = null

  /** Merge one verified event from the visitor endpoint.
   * @param frame - public snapshot or live item. */
  apply(frame: VisitorFrame): void {
    switch (frame.type) {
      case 'snapshot':
        this.running = false; this.failed = false; this.blocks.clear()
        this.before = frame.before
        for (const event of frame.events) this.apply(event)
        break
      case 'message': this.messages.set(frame.seq, frame); break
      case 'reset': this.blocks.clear(); break
      case 'turn': this.running = frame.running; this.failed = frame.failed; break
      case 'delta': this.blocks.set(frame.index, (this.blocks.get(frame.index) ?? '') + frame.text); break
      case 'block': this.blocks.set(frame.index, frame.text); break
    }
  }
}
