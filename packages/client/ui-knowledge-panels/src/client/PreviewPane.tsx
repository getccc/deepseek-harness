/** Panel-local preview tabs for authorized files, independent of folder navigation. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  FileTypeIcon, IconCloseOutlineRegular, IconPanelLeftOutlineRegular, Tooltip, classifyFileType, useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { KnowledgeDocumentChoice } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DocumentPreviewProps } from './DocumentPreview.tsx'
import css from './panels.module.css'

type PreviewFile = KnowledgeDocumentChoice & { readonly fileName: string }

/** Shared by document listings and search results. */
export interface PreviewSelection {
  readonly open: (file: PreviewFile) => void
  readonly active: string | undefined
}

/** Authorized reads and renderers shared by all tabs. */
export type PreviewReads = Pick<DocumentPreviewProps, 'content' | 'parsedText' | 't'> & Pick<PropsRenderFactories, 'renderFactorySlot'>

function FullscreenIcon({ full }: { readonly full: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d={full ? 'M9.5 2v4.5H14M2 9.5h4.5V14' : 'M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5'}
      stroke="currentColor" strokeLinejoin="round" />
  </svg>
}

/**
 * Keep each preview mounted until its tab closes. Only full screen owns the window keyboard focus.
 * @param props - Directory renderer, authorized document reads, viewer and locale.
 * @returns The directory, draggable divider and tabbed document pane.
 */
export function PreviewPane({ children, ...reads }: PreviewReads & {
  readonly children: (open: PreviewSelection['open'], active: string | undefined) => ReactNode
}) {
  const { t } = reads
  const [tabs, setTabs] = useState<readonly PreviewFile[]>([])
  const [active, setActive] = useState<string>()
  const [full, setFull] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [width, setWidth] = useState(54)
  const pane = useRef<HTMLElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const prefix = useId()
  const visible = tabs.length > 0 && !collapsed
  const mode = full ? t('pane.restore') : t('pane.expand')
  useModalLayer(pane, full, () => { setFull(false) })

  useEffect(() => {
    if (!visible) return
    const tab = strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    tab?.focus()
  }, [active, visible, full])

  function open(file: PreviewFile) {
    setTabs(current => current.some(item => item.docRef === file.docRef) ? current : [...current, file])
    setActive(file.docRef)
    setCollapsed(false)
  }

  function close(file: PreviewFile) {
    const remaining = tabs.filter(item => item !== file)
    setTabs(remaining)
    if (file.docRef === active) {
      setActive((remaining[tabs.indexOf(file)] ?? remaining.at(-1))?.docRef)
    }
    if (!remaining.length) setFull(false)
  }

  function resize(value: number) {
    setWidth(Math.min(75, Math.max(25, Math.round(value))))
  }

  return (
    <>
      {children(open, visible ? active : undefined)}
      {collapsed && tabs.length > 0 && (
        <button type="button" className={css.restore} onClick={() => { setCollapsed(false) }}>
          <IconPanelLeftOutlineRegular size={16} />{t('pane.show')} ({tabs.length})
        </button>
      )}
      {tabs.length > 0 && (
        <>
          {visible && !full && (
            <div className={css.divider} role="separator" tabIndex={0} aria-orientation="vertical"
              aria-label={t('pane.resize')} aria-valuemin={25} aria-valuemax={75} aria-valuenow={100 - width}
              onDoubleClick={() => { setWidth(54) }}
              onPointerDown={(event) => {
                if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                const frame = event.currentTarget.parentElement?.getBoundingClientRect()
                if (!frame?.width) return
                resize(100 * (frame.right - event.clientX) / frame.width)
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') resize(width + 2)
                else if (event.key === 'ArrowRight') resize(width - 2)
                else if (event.key === 'Home') resize(75)
                else if (event.key === 'End') resize(25)
                else return
                event.preventDefault()
              }} />
          )}
          <aside className={clsx(css.preview, full && css.full)} aria-label={t('pane.title')} ref={pane}
            hidden={collapsed} style={{ flexBasis: `${width}%` }}
            onKeyDown={(event) => {
              if (!full && !event.defaultPrevented && event.key === 'Escape' && !event.nativeEvent.isComposing && !event.repeat) {
                event.preventDefault()
                const file = tabs.find(item => item.docRef === active)
                if (file) close(file)
              }
            }}>
            <div className={css.bar}>
              <div role="tablist" aria-label={t('pane.title')} ref={strip} className={css.strip}>
                {tabs.map((file, index) => {
                  const selected = file.docRef === active
                  const label = t('pane.closeTab', { title: file.title })
                  return (
                    <div key={file.docRef} className={css.tab} data-selected={selected}>
                      <button type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1}
                        id={`${prefix}-tab-${index}`} aria-controls={`${prefix}-panel-${index}`}
                        title={file.title} className={css.tabName} onClick={() => { setActive(file.docRef) }}
                        onKeyDown={(event) => {
                          if (event.key === 'Delete') close(file)
                          else if (event.key === 'Home') setActive(tabs[0]?.docRef)
                          else if (event.key === 'End') setActive(tabs.at(-1)?.docRef)
                          else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                            const step = event.key === 'ArrowRight' ? 1 : -1
                            setActive(tabs[(index + step + tabs.length) % tabs.length]?.docRef)
                          } else return
                          event.preventDefault()
                        }}>
                        <FileTypeIcon kind={classifyFileType(file.fileName)} size={16} />
                        <span>{file.title}</span>
                      </button>
                      <button type="button" aria-label={label} title={label} className={css.tabClose} onClick={() => { close(file) }}>
                        <IconCloseOutlineRegular size={14} />
                      </button>
                    </div>
                  )
                })}
              </div>
              <Tooltip label={mode} side="bottom">
                <button type="button" className={css.drawerAction} aria-label={mode} onClick={() => { setFull(!full) }}>
                  <FullscreenIcon full={full} />
                </button>
              </Tooltip>
              <Tooltip label={t('pane.collapse')} side="bottom">
                <button type="button" className={css.drawerAction} aria-label={t('pane.collapse')}
                  onClick={() => { setFull(false); setCollapsed(true) }}>
                  <IconPanelLeftOutlineRegular className={css.collapseIcon} size={16} />
                </button>
              </Tooltip>
            </div>
            {tabs.map((file, index) => (
              <div key={file.docRef} id={`${prefix}-panel-${index}`} aria-labelledby={`${prefix}-tab-${index}`}
                role="tabpanel" className={css.tabBody} hidden={active !== file.docRef}>
                {
                  reads.renderFactorySlot('knowledge.document', {
                    content: reads.content, parsedText: reads.parsedText, title: file.title, docRef: file.docRef,
                  })
                }
              </div>
            ))}
          </aside>
        </>
      )}
    </>
  )
}
