// @vitest-environment jsdom
/** Recorded search references in settled Markdown and sidebar navigation. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { CitationBody, type SourceList } from '../src/client/CitationBody.tsx'
import { SourcePanel } from '../src/client/SourcePanel.tsx'
import { passagePosition, passageText, sourcesBefore } from '../src/client/citations.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(zh)
const a = '【K0123456789】'
const b = '【Kfedcba9876】'

function hit(marker: string, text: string, docRef: string, seq: number): ToolResultNode {
  const prefix = 'Searched Lab.\n\n' + marker + ' Manual\n'
  const body = prefix + text
  return {
    kind: 'tool-result', name: 'knowledge_search', callId: 'call-' + String(seq), seq,
    args: {} as ToolResultNode['args'], call: null, time: seq, callTime: null,
    isError: false, content: [{ type: 'text', text: body }], subCalls: [],
    meta: { textLength: body.length, sources: [
      { marker, title: 'Manual', base: 'Lab', docRef, start: prefix.length, length: text.length, truncated: false },
    ] },
  }
}

const first = hit(a, 'First', 'lab/1', 5)
const second = hit(b, 'Second', 'lab/2', 4)
const nested = { ...first, seq: 6, name: 'run_code', subCalls: [first, second] }

it('resolves parallel PTC calls and native calls by marker, never by title or completion order', () => {
  const lookup = sourcesBefore([{ root: nested }, { root: first }], 7)
  expect(lookup.get(a)).toMatchObject({ text: 'First', docRef: 'lab/1' })
  expect(lookup.get(b)).toMatchObject({ text: 'Second', docRef: 'lab/2' })
  expect(sourcesBefore([{ root: first }], 5).size).toBe(0)
  expect(sourcesBefore([{ root: nested }, { root: hit(a, 'Third', 'lab/3', 2) }], 7).get(a)).toBeNull()
})

it('ignores failed calls, legacy metadata, shortened output and changed headings', () => {
  for (const root of [
    { ...first, isError: true }, { ...first, meta: { passageCount: 1 } },
    { ...first, content: [] }, { ...first, content: second.content },
    { ...first, content: hit(b, 'First', 'lab/1', 1).content },
  ]) expect(sourcesBefore([{ root }], 10).size).toBe(0)
})

it('counts only supported prose and table citations and reuses their numbers', () => {
  const openSources = vi.fn<(list: SourceList) => void>()
  const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
  const props = {
    markdown: { text: 'Body' + b + '\n\n| Type |\n| --- |\n| A' + a + b + ' |\n\n`' + a + '`【Kaaaaaaaaaa】', labels },
    seq: 7, turn: 1, t, openSources, useChat: vi.fn().mockReturnValue([{ root: nested }]),
  } as Partial<Parameters<typeof CitationBody>[0]>
  render(<CitationBody {...props as Parameters<typeof CitationBody>[0]} />)
  const summary = screen.getByRole('button', { name: '引用了 2 篇文档' })
  expect(screen.getAllByRole('button', { name: '引用 1 · Manual' })).toHaveLength(2)
  const button = screen.getByRole('button', { name: '引用 2 · Manual' })
  expect(button.closest('td')).toBeTruthy()
  expect(screen.getByText(a).tagName).toBe('CODE')
  expect(screen.getByText('〔引用无法核实〕')).toBeTruthy()
  fireEvent.click(button)
  expect(openSources.mock.calls[0]?.[0]).toMatchObject({
    selected: a, passages: [{ text: 'Second' }, { text: 'First' }],
  })
  fireEvent.click(summary)
  expect(openSources.mock.calls[1]?.[0].selected).toBeUndefined()
})

it('matches only unique text after removing provider image placeholders', () => {
  const body = passageText('Start\n\n![](resource://file)\n\nTarget')
  const passage = passageText('![]([attachment]\n\nTarget\n\n![]([attachment]')
  expect(passage).toBe('Target')
  expect(passagePosition(body, passage)).toBe(7)
  expect(passagePosition(body + body, passage)).toBeUndefined()
  expect(passagePosition(body, 'Changed')).toBeUndefined()
})

it('keeps the retrieved text visible when the current file read fails', async () => {
  const source = sourcesBefore([{ root: first }], 7).get(a)
  const navigation = { revision: 1, params: { selected: a, passages: [source] } }
  const parsedText = vi.fn().mockRejectedValue(new Error('Unavailable'))
  const props = { t, useTabInfo: () => ({ tab: { navigation } }), parsedText }
  render(<SourcePanel {...props as Parameters<typeof SourcePanel>[0]} />)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByText('First')).toBeTruthy()
  expect(parsedText).toHaveBeenCalledWith('lab/1')
  fireEvent.click(screen.getByRole('button', { name: '全部引用' }))
  expect(screen.getByRole('button', { name: /1 · Manual/u })).toBeTruthy()
})

it.each(['guide.DOCX', 'slides.pptx', 'data.xlsx', 'manual.pdf'])('opens %s in the document viewer and retains the passage', async (title) => {
  const source = { ...sourcesBefore([{ root: first }], 7).get(a), title, text: '**First**' }
  const navigation = { revision: 1, params: { selected: a, passages: [source] } }
  const parsedText = vi.fn().mockResolvedValue({ text: 'Title\n**First**' })
  const renderFactorySlot = vi.fn().mockReturnValue('Preview')
  const props = { t, useTabInfo: () => ({ tab: { navigation } }), parsedText, renderFactorySlot }
  render(<SourcePanel {...props as Parameters<typeof SourcePanel>[0]} />)
  expect(renderFactorySlot.mock.calls[0]).toMatchObject(['knowledge.document', {
    title, docRef: 'lab/1', citation: { quote: 'First' },
  }])
  expect(parsedText).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '引用片段' }))
  expect((await screen.findByText('**First**', { selector: 'mark' })).tagName).toBe('MARK')
  fireEvent.click(screen.getByRole('button', { name: '查看原文件' }))
  expect(screen.getByText('Preview')).toBeTruthy()
})
