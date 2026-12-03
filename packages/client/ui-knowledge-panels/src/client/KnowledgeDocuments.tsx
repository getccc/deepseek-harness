/** Paginated browsing, scoped retrieval and document preview for one knowledge base. */
import { useCallback, useState } from 'react'
import {
  Button, IconSearchOutlineRegular, Input,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { KnowledgeDocumentChoice } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { KnowledgeBasesPanelProps } from './KnowledgeBasesPanel.tsx'
import { DocumentDrawer } from './DocumentDrawer.tsx'
import { DocumentTable, SearchTable } from './DocumentTable.tsx'
import { ListRead } from './ListRead.tsx'
import { Pager } from './Pager.tsx'
import css from './panels.module.css'

/**
 * Open document previews from a paginated list or the passages retrieved for a submitted query.
 * @param props - The selected base, scoped reads, preview renderer and panel labels.
 * @returns The selected knowledge base's document browser.
 */
export function KnowledgeDocuments({ knowledgeRef, path, documents, folderDocuments, search, content, parsedText, renderSlotChain, t }:
  Pick<KnowledgeBasesPanelProps, 'documents' | 'folderDocuments' | 'search' | 'content' | 'parsedText' | 'renderSlotChain' | 't'>
  & { readonly knowledgeRef: string; readonly path: string | undefined }) {
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<KnowledgeDocumentChoice>()
  const [closing, setClosing] = useState(false)
  const readPage = useCallback(() => path === undefined
    ? documents(knowledgeRef, page)
    : folderDocuments(knowledgeRef, path, page, query), [knowledgeRef, path, page, query, documents, folderDocuments])
  const readSearch = useCallback(() => search(knowledgeRef, query), [knowledgeRef, query, search])
  const queryLabel = t(path === undefined ? 'docs.query' : 'folders.query')

  const emptyMessage = path === undefined ? 'docs.empty' : 'folders.noDocuments'

  const changeDraft = (value: string): void => {
    setDraft(value)
    if (value.trim() === '' && query !== '') {
      setQuery('')
      if (path !== undefined) setPage(1)
    }
  }

  return (
    <div className={css.collection}>
      <header className={css.collectionHead}>
        <div className={css.collectionBar}>
          <h3 className={css.collectionTitle}>{path ?? t('folders.all')}</h3>
          <form className={css.searchForm} role="search" aria-label={t('docs.search')} onSubmit={(event) => {
            event.preventDefault()
            if (path !== undefined) setPage(1)
            setQuery(draft.trim())
          }}>
            <Input className={css.queryField as string} icon={<IconSearchOutlineRegular size={15} />} type="search"
              placeholder={queryLabel} aria-label={queryLabel} value={draft}
              onChange={(event) => { changeDraft(event.currentTarget.value) }} />
            <Button type="submit" variant="primary" size="sm" disabled={draft.trim() === ''}>{t('docs.search')}</Button>
          </form>
        </div>
      </header>
      {query !== '' && (
        <div className={css.resultsHead}>
          <h3>{t('search.results', { query })}</h3>
          <Button size="sm" variant="outline" onClick={() => { changeDraft('') }}>{t('search.back')}</Button>
        </div>
      )}
      {query === '' || path !== undefined ? (
        <ListRead key={JSON.stringify([page, query])} load={readPage} loading={t('docs.loading')} failed={t('docs.failed')} retry={t('bases.retry')}>
          {answer => (
            <>
              {answer.documents.length === 0
                ? <p className={css.empty}>{t(answer.page > 1 ? 'docs.emptyPage' : query ? 'search.empty' : emptyMessage)}</p>
                : <DocumentTable rows={answer.documents} open={setOpened} t={t} />}
              {(answer.documents.length > 0 || answer.page > 1) && (
                <Pager page={answer.page} pageSize={answer.pageSize} total={answer.total}
                  shown={answer.documents.length} go={setPage} t={t} />
              )}
            </>
          )}
        </ListRead>
      ) : (
        <ListRead key={`search:${query}`} load={readSearch} loading={t('search.loading')} failed={t('search.failed')} retry={t('bases.retry')}>
          {answer => answer.passages.length === 0
            ? <p className={css.empty} role="status">{t('search.empty')}</p>
            : <SearchTable answer={answer} open={setOpened} t={t} />}
        </ListRead>
      )}
      {opened !== undefined && (
        <DocumentDrawer key={opened.docRef} title={opened.title} docRef={opened.docRef} content={content} parsedText={parsedText}
          closing={closing} close={() => { setClosing(true) }} closed={() => { setOpened(undefined); setClosing(false) }}
          renderSlotChain={renderSlotChain} t={t} />
      )}
    </div>
  )
}
