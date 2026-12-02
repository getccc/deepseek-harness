/** Display names and dates in the document list. */
import { describe, expect, it } from 'vitest'
import type { KnowledgeDocumentView } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import { dayText, titleOf } from '../src/client/documents.ts'

const REF_A = 'weknora:prod:690c0727-1af5-4b7a-8465-ebd2845f2266'

/** One document as the controller answers it. */
function document(id: string, patch: Partial<KnowledgeDocumentView> = {}): KnowledgeDocumentView {
  return {
    docRef: `${REF_A}/${id}`,
    knowledgeRef: REF_A,
    title: id,
    description: '',
    fileName: `${id}.pdf`,
    fileType: 'pdf',
    byteSize: 1,
    state: 'ready',
    updatedAt: 1756857600000,
    ...patch,
  }
}

describe('naming and dating a document', () => {
  it('uses the file name when the source holds no title', () => {
    expect(titleOf(document('doc-1'))).toBe('doc-1')
    expect(titleOf(document('doc-1', { title: '' }))).toBe('doc-1.pdf')
  })

  it('writes the day from this computer calendar, zero-padded', () => {
    const at = new Date(2026, 0, 5, 12).getTime()
    expect(dayText(at)).toBe('2026-01-05')
  })
})
