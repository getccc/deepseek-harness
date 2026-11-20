/** The visitor transcript exposes public chat text and turn status from an owned Session. */
import type { SessionFollowFrame, SessionWireEvent } from '@deepseek-ai/dsh-api-session-controller/types'
import type { VisitorEvent, VisitorFrame } from '@deepseek-ai/dsh-team-agent-apps/protocol'

type VisibleChunk = Extract<VisitorEvent, { index: number }>

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function chatEvent(event: SessionWireEvent): VisitorEvent | undefined {
  const data = fields(event.data)
  if (event.type === 'turn/start') return { type: 'turn', running: true, failed: false }
  if (event.type === 'turn/end') {
    const reason = fields(data.reason).kind
    return { type: 'turn', running: false, failed: reason === 'error' || reason === 'interrupted' }
  }
  const user = event.type === 'user/message' && fields(data.source).kind === 'user'
  if (!user && event.type !== 'assistant/message') return undefined
  const content = (user ? data : fields(data.message)).content
  if (!Array.isArray(content)) return undefined
  const text = content.map(fields).filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n')
  const attachments = user ? content.map(fields).filter(block => block.type === 'file')
    .map(block => fields(block.attachment).name).filter((name): name is string => typeof name === 'string') : []
  return text ? { type: 'message', seq: event.seq, role: user ? 'user' : 'assistant', text, ...(attachments.length ? { attachments } : {}) } : undefined
}

function chunk(value: unknown): VisibleChunk | undefined {
  const item = fields(value)
  if (typeof item.index !== 'number') return undefined
  if (item.type === 'text-delta' && typeof item.text === 'string') return { type: 'delta', index: item.index, text: item.text }
  const block = fields(item.block)
  if (item.type === 'block-end' && block.type === 'text' && typeof block.text === 'string') {
    return { type: 'block', index: item.index, text: block.text }
  }
  return undefined
}

/** Project a native Session frame into the public Chatbox protocol.
 * @param frame - typed frame of an authorized native Session.
 * @returns visitor-visible text and status, or undefined for private events. */
export function visitorFrame(frame: SessionFollowFrame): VisitorFrame | undefined {
  if (frame.type === 'event') return chatEvent(frame.event)
  if (frame.type === 'assistant-stream') return frame.frame.type === 'chunk' ? chunk(frame.frame.chunk) : { type: 'reset' }
  const events: VisitorEvent[] = []
  for (const record of frame.records) {
    const visible = chatEvent(record.event)
    if (visible) events.push(visible)
  }
  for (const record of frame.assistantStream?.activeAttempt?.stream ?? []) {
    const item = fields(record)
    if (item.type === 'text-chunks' && typeof item.index === 'number' && Array.isArray(item.texts) && item.texts.every(t => typeof t === 'string')) {
      events.push({ type: 'delta', index: item.index, text: item.texts.join('') })
    } else if (item.type === 'chunk') {
      const delta = chunk(item.chunk)
      if (delta) events.push(delta)
    }
  }
  return { type: 'snapshot', events, before: frame.hasMore ? frame.records[0]?.event.seq ?? null : null }
}
