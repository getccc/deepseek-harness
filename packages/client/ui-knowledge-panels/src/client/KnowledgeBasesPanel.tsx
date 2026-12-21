/** Searchable directory of the Team member's authorized knowledge bases. */
import { type ChangeEvent, useCallback, useMemo, useState } from 'react'
import {
  IconDatabaseOutlineRegular, IconDataOutlineRegular, IconSearchOutlineRegular, Input,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  KnowledgeChoice, KnowledgeDocumentContentView, KnowledgeDocumentsView, KnowledgeSearchView,
} from '@deepseek-ai/dsh-api-knowledge-controller/types'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { BrowserGrid } from './BrowserGrid.tsx'
import { PreviewPane, type PreviewReads } from './PreviewPane.tsx'
import { SpaceBrowser } from './SpaceBrowser.tsx'
import { ListRead } from './ListRead.tsx'
import type { Translate } from './locales.ts'
import css from './panels.module.css'

/** Reads authorized knowledge for the member browsing the panel. */
export interface KnowledgeBasesInjected extends Pick<PreviewReads, 'parsedText'> {
  /** The knowledge bases this member may search right now. */
  directory: () => Promise<readonly KnowledgeChoice[]>
  /** Folder paths in one authorized knowledge space, ordered with parents first. */
  folders: (knowledgeRef: string) => Promise<readonly string[]>
  /** One page filed directly in the given folder, optionally filtered by title or file name. */
  folderDocuments: (knowledgeRef: string, path: string, page: number, keyword: string) => Promise<KnowledgeDocumentsView>
  /** One page of one knowledge base's documents. */
  documents: (knowledgeRef: string, page: number) => Promise<KnowledgeDocumentsView>
  /** Ranked passages from the selected knowledge base. */
  search: (knowledgeRef: string, query: string) => Promise<KnowledgeSearchView>
  /** One document's original file or parsed text. */
  content: (docRef: string, signal: AbortSignal) => Promise<KnowledgeDocumentContentView>
}

/** Main panel with the document preview chain and localized controls. */
export type KnowledgeBasesPanelProps =
  PropsRuntime<'main'>
  & InjectFace<KnowledgeBasesInjected>
  & PropsRenderFactories
  & PropsLocale<'knowledgePanels'>

/**
 * Browse the first authorized knowledge base on arrival and switch bases from the directory.
 * @param props - Authorized reads, the document preview chain and panel labels.
 * @returns The knowledge directory and selected document list.
 */
export function KnowledgeBasesPanel({
  directory, folders, folderDocuments, documents, search, content, parsedText, renderFactorySlot, t,
}: KnowledgeBasesPanelProps) {
  const [selected, setSelected] = useState<string>()
  return (
    <section className={css.panel} aria-label={t('bases.title')}>
      <PreviewPane content={content} parsedText={parsedText} renderFactorySlot={renderFactorySlot} t={t}>
        {(open, active) => (
          <div className={css.browser}>
            <BrowserGrid t={t}>
              <header className={css.pageHead}>
                <IconDataOutlineRegular size={18} />
                <h1 className={css.title}>{t('bases.title')}</h1>
              </header>
              <ListRead load={directory} loading={t('bases.loading')} failed={t('bases.failed')} retry={t('bases.retry')}>
                {(entries) => {
                  const base = entries.find(entry => entry.knowledgeRef === selected) ?? entries[0]
                  if (!base) return <p className={css.empty}>{t('bases.empty')}</p>
                  return (
                    <>
                      <Directory entries={entries} selected={base.knowledgeRef} choose={setSelected} t={t} />
                      <SpaceBrowser key={base.knowledgeRef} base={base} folders={folders} folderDocuments={folderDocuments}
                        documents={documents} search={search} open={open} active={active} t={t} />
                    </>
                  )
                }}
              </ListRead>
            </BrowserGrid>
          </div>
        )}
      </PreviewPane>
    </section>
  )
}

/** Filtering the directory keeps the active document list open. */
function Directory({ entries, selected, choose, t }: {
  readonly entries: readonly KnowledgeChoice[]
  readonly selected: string
  readonly choose: (ref: string) => void
  readonly t: Translate
}) {
  const [filter, setFilter] = useState('')
  const index = useMemo(() => new TextSearchIndex(entries, entry => ({
    fuzzy: [entry.displayName], substring: [entry.description, entry.knowledgeRef],
  })), [entries])
  const visible = index.search(filter)
  const changeFilter = useCallback((event: ChangeEvent<HTMLInputElement>) => { setFilter(event.currentTarget.value) }, [])
  return (
    <nav className={css.directory} aria-label={t('bases.space')}>
      <Input className={css.directorySearch as string} type="search" icon={<IconSearchOutlineRegular size={15} />}
        aria-label={t('bases.filter')} placeholder={t('bases.filter')} value={filter}
        onChange={changeFilter} />
      <div className={css.directoryGroup}>
        <IconDataOutlineRegular size={15} />
        {t('bases.space')}
      </div>
      <ul className={css.baseList}>
        {visible.map((entry) => {
          const active = entry.knowledgeRef === selected
          return (
            <li key={entry.knowledgeRef}>
              <button type="button" className={css.baseRow} title={entry.displayName}
                aria-current={active ? 'true' : undefined}
                onClick={() => { choose(entry.knowledgeRef) }}>
                <IconDatabaseOutlineRegular size={16} />
                <span>{entry.displayName}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {visible.length === 0 && <p className={css.noBases} role="status">{t('bases.noMatch')}</p>}
    </nav>
  )
}
