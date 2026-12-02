/** Titles and dates for knowledge-base document cards. */
import type { KnowledgeDocumentView } from '@deepseek-ai/dsh-api-knowledge-controller/types'

/**
 * What a document card calls a document.
 * @param document - the document as the listing answered it.
 * @returns its title, or its file name when the source holds no title.
 */
export function titleOf(document: KnowledgeDocumentView): string {
  return document.title === '' ? document.fileName : document.title
}

/**
 * The day a document last changed, as the calendar reads it here.
 *
 * Written out from the local parts rather than through `Intl`, so the same
 * timestamp reads the same in both dictionaries and a test can name the day it
 * expects.
 * @param at - epoch milliseconds the source reported.
 * @returns the day as `YYYY-MM-DD`.
 */
export function dayText(at: number): string {
  const when = new Date(at)
  const month = String(when.getMonth() + 1).padStart(2, '0')
  const day = String(when.getDate()).padStart(2, '0')
  return `${String(when.getFullYear())}-${month}-${day}`
}
