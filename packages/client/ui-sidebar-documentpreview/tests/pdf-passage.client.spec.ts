// @vitest-environment jsdom
/** Citation selection uses offsets in the open document and leaves its selectable text intact. */
import { afterEach, expect, it, vi } from 'vitest'
import { highlightPassage, locatePassage } from '../src/client/pdf/passage.ts'

function pdf(...pages: string[]) {
  const getPage = vi.fn(async (page: number) => ({
    getTextContent: async () => ({ items: [{ str: pages[page - 1] }] }),
    cleanup: vi.fn(),
  }))
  return { numPages: pages.length, getPage: vi.fn().mockImplementation(getPage) }
}

afterEach(() => { vi.unstubAllGlobals() })

it('pins a unique passage across pages, ignoring layout spaces and soft hyphens', async () => {
  const matches = await locatePassage(pdf('1. A B', 'Ｃ\u00adD end'), 'ABCD', new AbortController().signal)
  expect([...matches]).toEqual([
    [1, { start: 2, end: 4, text: 'AB', first: true }],
    [2, { start: 0, end: 2, text: 'CD', first: false }],
  ])
})

it('locates list bullets and an intact table cell when the PDF reorders headings', async () => {
  const signal = new AbortController().signal
  const doc = pdf('BA • Alpha • Beta')
  expect((await locatePassage(doc, 'BA Alpha Beta', signal)).get(1)?.text).toBe('BAAlphaBeta')
  expect((await locatePassage(doc, 'AB\nAlpha Beta', signal)).get(1)?.text).toBe('AlphaBeta')
  expect((await locatePassage(doc, 'Another heading\nAlpha Beta', signal)).size).toBe(0)
  expect((await locatePassage(pdf('Alpha Beta Alpha Beta'), 'AB\nAlpha Beta', signal)).size).toBe(0)
})

it('leaves repeated and missing passages unmarked and stops after cancellation', async () => {
  const signal = new AbortController().signal
  for (const quote of ['ABC', 'changed', ' ']) {
    expect((await locatePassage(pdf('ABC', 'ABC'), quote, signal)).size).toBe(0)
  }
  const doc = pdf('ABC')
  await expect(locatePassage(doc, 'ABC', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  expect(doc.getPage).not.toHaveBeenCalled()
})

it('highlights only the verified text and removes each range independently', () => {
  const highlights = new Map<string, Set<Range>>()
  vi.stubGlobal('CSS', { highlights })
  vi.stubGlobal('Highlight', Set)
  const host = document.createElement('div')
  host.innerHTML = '<span> A B</span><span> C D</span>'
  const match = { start: 1, end: 3, text: 'BC', first: true }
  expect(highlightPassage(host, { ...match, text: 'XX' })).toBeUndefined()
  const first = highlightPassage(host, match)
  const second = highlightPassage(host, match)
  first?.()
  expect([...highlights.values()].flatMap(group => [...group].map(String))).toEqual(['B C'])
  second?.()
  expect(highlights.size).toBe(0)
  expect(host.textContent).toBe(' A B C D')
})
