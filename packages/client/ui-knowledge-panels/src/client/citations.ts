/** Resolve only citations present in successful, earlier searches from the answer's Turn. */
import type { ToolCallBlock, ToolChatData } from '@deepseek-ai/dsh-client-ui-chat/client'

/** One passage as seen at search time. A document read uses current permissions. */
export interface Passage {
  readonly marker: string
  readonly base: string
  readonly title: string
  readonly docRef?: string
  readonly text: string
  readonly truncated: boolean
}

/**
 * Omit inline attachment destinations from both the parsed file and the search excerpt.
 * @param text - The source may use resource URLs or the provider's neutral placeholder.
 * @returns Plain document prose with standalone image placeholders removed.
 */
export function passageText(text: string): string {
  return text.replace(/resource:\/\/\S*/gu, '[attachment]')
    .replace(/!\[\]\(\[attachment\]\)?/gu, '')
    .replace(/\n{3,}/gu, '\n\n').trim()
}

function readSource(value: unknown, body: string): Passage | undefined {
  if (!value || typeof value !== 'object') return
  const row = value as Record<string, unknown>
  const { marker, base, title, docRef, start, length, truncated } = row
  if (typeof marker !== 'string' || !/^【K[a-f0-9]{10}】$/u.test(marker)
    || typeof base !== 'string' || typeof title !== 'string' || typeof truncated !== 'boolean'
    || (docRef !== undefined && typeof docRef !== 'string')
    || typeof start !== 'number' || !Number.isSafeInteger(start)
    || typeof length !== 'number' || !Number.isSafeInteger(length)
    || length < 1 || start + length > body.length) return
  const heading = '\n\n' + marker + (title ? ' ' + title : '') + '\n'
  if (start < heading.length || !body.startsWith(heading, start - heading.length)) return
  const text = passageText(body.slice(start, start + length))
  if (!text) return
  return { marker, title, base, text, truncated,
    ...docRef === undefined ? {} : { docRef } }
}

/**
 * Filter the Turn's tool trees by event position and reject ambiguous markers.
 * @param tools - Chat's indexed tools for this Turn, including nested PTC calls.
 * @param seq - The Assistant event that cites them.
 * @returns An unambiguous lookup, independent of dispatch completion order.
 */
export function sourcesBefore(tools: readonly ToolChatData[], seq: number): ReadonlyMap<string, Passage | null> {
  const sources = new Map<string, Passage | null>()
  function visit(call: ToolCallBlock): void {
    if (!('kind' in call) || call.seq >= seq || call.isError) return
    for (const child of call.subCalls) visit(child)
    if (call.name !== 'knowledge_search') return
    const { meta, content } = call
    const block = content[0]
    if (!meta || typeof meta !== 'object' || !('sources' in meta) || !Array.isArray(meta.sources)
      || block?.type !== 'text' || !('textLength' in meta) || meta.textLength !== block.text.length) return
    for (const raw of meta.sources) {
      const source = readSource(raw, block.text)
      if (!source) continue
      const previous = sources.get(source.marker)
      if (previous === undefined) sources.set(source.marker, source)
      else if (previous && (previous.docRef !== source.docRef || previous.text !== source.text
        || previous.title !== source.title || previous.base !== source.base || previous.truncated !== source.truncated)) {
        sources.set(source.marker, null)
      }
    }
  }
  for (const tool of tools) visit(tool.root)
  return sources
}

/**
 * Match only a unique verbatim passage in the current extracted document.
 * @param body - Authorized extracted text, possibly bounded.
 * @param passage - Recorded passage.
 * @returns Its position, or undefined for missing or repeated content.
 */
export function passagePosition(body: string, passage: string): number | undefined {
  const start = body.indexOf(passage)
  if (!passage || start < 0 || start !== body.lastIndexOf(passage)) return
  return start
}
