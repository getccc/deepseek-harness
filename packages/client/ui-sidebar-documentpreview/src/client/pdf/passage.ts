/** Match quoted text against the PDF text stream, then map it back to the selectable layer. */
import type { PdfDocument } from './document.ts'

/** Half-open offsets within one page's normalized text. */
export interface PageMatch {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly first: boolean
}

function compact(text: string): string {
  return text.normalize('NFKC').replace(/[\s\u00ad\u200b•]/gu, '')
}

/**
 * Find a unique passage, including page breaks. If layout changes break the full
 * match, accept only a complete line containing most of the quoted text.
 * @param document - Open PDF for the current preview.
 * @param quote - Printed text to locate.
 * @param signal - The current request's lifetime.
 * @returns Matches keyed by one-based page, empty for missing or repeated quotes.
 */
export async function locatePassage(document: PdfDocument, quote: string, signal: AbortSignal): Promise<Map<number, PageMatch>> {
  const matches = new Map<number, PageMatch>()
  let needle = compact(quote)
  if (!needle) return matches
  const ends: number[] = []
  let body = ''
  for (let page = 1; page <= document.numPages; page++) {
    signal.throwIfAborted()
    const proxy = await document.getPage(page)
    signal.throwIfAborted()
    const content = await proxy.getTextContent()
    signal.throwIfAborted()
    body += compact(content.items.map(item => 'str' in item ? item.str : '').join(''))
    ends.push(body.length)
  }
  let start = body.indexOf(needle)
  if (start < 0) {
    const line = quote.split('\n').map(compact).find(value => value.length > needle.length / 2)
    if (!line || line === needle) return matches
    needle = line
    start = body.indexOf(needle)
  }
  if (start < 0 || start !== body.lastIndexOf(needle)) return matches
  const end = start + needle.length
  let offset = 0
  for (const [index, limit] of ends.entries()) {
    const from = Math.max(offset, start)
    const to = Math.min(limit, end)
    if (from < to) matches.set(index + 1, {
      start: from - offset, end: to - offset, text: body.slice(from, to), first: from === start,
    })
    offset = limit
  }
  return matches
}

/**
 * Leave PDF.js's spans intact for selection, copy, rotation and zoom.
 * @param host - The rendered page's text layer.
 * @param match - Offsets verified against the open PDF.
 * @returns Cleanup for this range only, or nothing when the text layers disagree.
 */
export function highlightPassage(host: HTMLElement, match: PageMatch): (() => void) | undefined {
  const owner = host.ownerDocument
  const view = owner.defaultView
  if (!view || !('Highlight' in view) || !('highlights' in view.CSS)) return
  const walker = owner.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  const range = owner.createRange()
  let position = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let offset = 0
    for (const char of node.nodeValue ?? '') {
      const length = compact(char).length
      if (position === match.start && length) range.setStart(node, offset)
      offset += char.length
      position += length
      if (position < match.end) continue
      range.setEnd(node, offset)
      if (compact(range.toString()) !== match.text) return
      const name = 'dsh-pdf-passage'
      const registry = view.CSS.highlights
      const highlight = registry.get(name) ?? new view.Highlight()
      highlight.add(range)
      registry.set(name, highlight)
      const pane = host.closest('[data-document-zoom-scrollport]')
      const frame = view.requestAnimationFrame(() => {
        if (!pane || !match.first) return
        const box = range.getBoundingClientRect()
        pane.scrollTop += box.top - pane.getBoundingClientRect().top - Math.max(16, (pane.clientHeight - box.height) / 2)
      })
      return () => {
        view.cancelAnimationFrame(frame)
        highlight.delete(range)
        if (!highlight.size && registry.get(name) === highlight) registry.delete(name)
      }
    }
  }
}
