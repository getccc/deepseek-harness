/** Document metadata and ranked passages in the knowledge browser. */
import {
  IconChevronRightOutlineRegular, IconDocumentOutlineRegular, Tag, fileSizeText, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  KnowledgeDocumentStateView, KnowledgeDocumentView, KnowledgePassageView, KnowledgeSearchView,
} from '@deepseek-ai/dsh-api-knowledge-controller/types'
import { dayText, titleOf } from './documents.ts'
import type { PreviewSelection } from './PreviewPane.tsx'
import type { Translate } from './locales.ts'
import css from './panels.module.css'

interface TableProps extends PreviewSelection {
  readonly t: Translate
}

const stateTones = { ready: 'neutral', processing: 'warning', unavailable: 'outline' } satisfies Record<KnowledgeDocumentStateView, TagTone>

/** Only an addressable document can open a preview. */
function DocumentTitle({ title, docRef, open, active, fileName }: PreviewSelection & {
  readonly fileName?: string
  readonly title: string
  readonly docRef: string | undefined
}) {
  const name = <><IconDocumentOutlineRegular size={16} /><span>{title}</span></>
  return docRef === undefined
    ? <span className={css.documentTitle}>{name}</span>
    : <button type="button" className={css.documentTitle} aria-current={active === docRef || undefined}
      onClick={() => { open({ docRef, title, fileName: fileName || title }) }}>{name}</button>
}

/**
 * Show one page of document titles, retrieval states and source metadata.
 * @param props - The listed documents, preview action and localized column labels.
 * @returns A document table.
 */
export function DocumentTable({ rows, open, active, t }: TableProps & { readonly rows: readonly KnowledgeDocumentView[] }) {
  return (
    <div className={css.tableArea}>
      <table className={css.documents} aria-label={t('docs.list')}>
        <thead><tr>
          <th scope="col">{t('docs.title')}</th>
          <th scope="col">{t('docs.state')}</th>
          <th scope="col">{t('docs.description')}</th>
          <th scope="col">{t('docs.attachment')}</th>
          <th scope="col">{t('docs.updated')}</th>
        </tr></thead>
        <tbody>{rows.map(row => (
          <tr key={row.docRef}>
            <td><DocumentTitle title={titleOf(row) || t('docs.untitled')} docRef={row.docRef} fileName={row.fileName} open={open} active={active} /></td>
            <td><Tag tone={stateTones[row.state]}>{t(`docs.state.${row.state}`)}</Tag></td>
            <td className={row.description === '' ? css.emptySummary : undefined}>
              {row.description === '' ? t('docs.missing') : (
                <details className={css.summary}>
                  <summary><span>{row.description}</span><IconChevronRightOutlineRegular size={12} /></summary>
                </details>
              )}
            </td>
            <td>
              <span className={css.mobileLabel}>{t('docs.attachment')}</span>
              <span>{row.fileName || t('docs.missing')}</span>
              <div className={css.fileFacts}>
                {row.fileType !== '' && <span>{row.fileType}</span>}
                {row.byteSize > 0 && <span>{fileSizeText(row.byteSize)}</span>}
              </div>
            </td>
            <td><span className={css.mobileLabel}>{t('docs.updated')}</span>{row.updatedAt === undefined ? t('docs.missing') : dayText(row.updatedAt)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

/**
 * Show a document's matching passages together, in the order the source ranked them.
 * @param props - The scoped search answer, preview action and localized labels.
 * @returns The matching titles and passages.
 */
export function SearchTable({ answer, open, active, t }: TableProps & { readonly answer: KnowledgeSearchView }) {
  const groups = new Map<string, { source: KnowledgePassageView; passages: KnowledgePassageView[] }>()
  for (const passage of answer.passages) {
    const key = passage.docRef === undefined ? `title:${passage.title}` : `ref:${passage.docRef}`
    const group = groups.get(key)
    if (group) group.passages.push(passage)
    else groups.set(key, { source: passage, passages: [passage] })
  }
  return (
    <div className={css.tableArea}>
      <table className={css.matches} aria-label={t('search.matches')}>
        <thead><tr><th scope="col">{t('docs.title')}</th><th scope="col">{t('search.matches')}</th></tr></thead>
        <tbody>{Array.from(groups, ([key, { source, passages }]) => (
          <tr key={key}>
            <td><DocumentTitle title={source.title || t('docs.untitled')} docRef={source.docRef} open={open} active={active} /></td>
            <td>{passages.map((passage, index) => (
              <p className={css.excerpt} key={index}>{passage.text}{passage.truncated && '…'}</p>
            ))}</td>
          </tr>
        ))}</tbody>
      </table>
      {answer.truncated && <p className={css.resultNote}>{t('search.limited')}</p>}
    </div>
  )
}
