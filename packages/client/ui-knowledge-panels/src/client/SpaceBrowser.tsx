/** Browse the folder directory and direct documents of the selected knowledge space. */
import { useCallback, useState } from 'react'
import {
  IconDataOutlineRegular, IconFolderCloseRegular, IconFolderOpenOutlineRegular, IconSearchOutlineRegular, Input,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { KnowledgeChoice } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { PreviewSelection } from './PreviewPane.tsx'
import type { KnowledgeBasesPanelProps } from './KnowledgeBasesPanel.tsx'
import { KnowledgeDocuments } from './KnowledgeDocuments.tsx'
import { dayText } from './documents.ts'
import { ListRead } from './ListRead.tsx'
import css from './panels.module.css'

/**
 * Select a folder without changing the active knowledge space.
 * @param props - The selected space, authorized reads and localized controls.
 * @returns The space header, folder navigation and documents for the current selection.
 */
export function SpaceBrowser({ base, folders, t, ...reads }:
  Pick<KnowledgeBasesPanelProps, 'folders' | 'folderDocuments' | 'documents' | 'search' | 't'> & PreviewSelection
  & { readonly base: KnowledgeChoice }) {
  const [path, setPath] = useState<string>()
  const [filter, setFilter] = useState('')
  const load = useCallback(() => folders(base.knowledgeRef), [folders, base.knowledgeRef])
  const needle = filter.trim().toLowerCase()

  return (
    <>
      <header className={css.spaceHead}>
        <h2 className={css.title}>{base.displayName}</h2>
        <div className={css.baseFacts}>
          {base.description !== '' && <span>{base.description}</span>}
          {base.documentCount !== undefined && <span>{t('bases.documents', { count: base.documentCount })}</span>}
          {base.createdAt !== undefined && <span>{t('bases.created', { day: dayText(base.createdAt) })}</span>}
        </div>
      </header>
      <nav className={css.folders} aria-label={t('folders.title')}>
        <Input className={css.directorySearch as string} type="search" icon={<IconSearchOutlineRegular size={15} />}
          aria-label={t('folders.filter')} placeholder={t('folders.filter')} value={filter}
          onChange={(event) => { setFilter(event.currentTarget.value) }} />
        <button type="button" className={css.baseRow} aria-current={path === undefined ? 'true' : undefined}
          onClick={() => { setPath(undefined) }}>
          <IconDataOutlineRegular size={16} /><span>{t('folders.all')}</span>
        </button>
        <ListRead load={load} loading={t('folders.loading')} failed={t('folders.failed')} retry={t('bases.retry')}>
          {(paths) => {
            const visible = paths.filter(item => item.toLowerCase().includes(needle))
            if (visible.length === 0) return (
              <p className={css.noBases} role="status">{t(paths.length ? 'folders.noMatch' : 'folders.empty')}</p>
            )
            return (
              <ul className={css.baseList}>
                {visible.map((item) => {
                  const parts = item.split('/')
                  const active = path === item
                  const Icon = active ? IconFolderOpenOutlineRegular : IconFolderCloseRegular
                  return (
                    <li key={item}>
                      <button type="button" className={css.baseRow} aria-label={item} title={item}
                        aria-current={active ? 'true' : undefined}
                        style={needle ? undefined : { paddingInlineStart: `min(${8 + (parts.length - 1) * 14}px, 35%)` }}
                        onClick={() => { setPath(item) }}>
                        <Icon size={16} /><span>{needle ? item : parts.at(-1)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )
          }}
        </ListRead>
      </nav>
      <KnowledgeDocuments key={path ?? ''} knowledgeRef={base.knowledgeRef} path={path} {...reads} t={t} />
    </>
  )
}
