/** One transient sidebar tab for the answer's cited passages and authorized document reads. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { FileTypeIcon, IconChevronLeftOutlineRegular, IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgeDocumentTextView } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { SourceList } from './CitationBody.tsx'
import type { DocumentPreviewProps } from './DocumentPreview.tsx'
import { passagePosition, passageText, type Passage } from './citations.ts'
import { ListRead } from './ListRead.tsx'
import type { Translate } from './locales.ts'
import css from './citations.module.css'

type Reads = Pick<DocumentPreviewProps, 'content'> & {
  parsedText: NonNullable<DocumentPreviewProps['parsedText']>
}
type View = Reads & Pick<PropsRenderFactories, 'renderFactorySlot'> & { t: Translate }
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & InjectFace<Reads> & PropsRenderFactories & PropsLocale<'knowledgePanels'>

/** @param props - Localized labels.
 * @returns The source tab's title.
 */
export function SourceTitle({ t }: PropsLocale<'knowledgePanels'>) {
  return <><IconDatabaseOutlineRegular size={16} />{t('source.title')}</>
}

/** @param props - Sidebar navigation, authorized reads and document renderer.
 * @returns The latest answer opened in this tab, or recovery guidance after reload.
 */
export function SourcePanel({ useTabInfo, t, parsedText, content, renderFactorySlot }: PanelProps) {
  const { params, revision } = useTabInfo().tab.navigation
  if (!params || !('passages' in params)) return <p className={css.notice}>{t('source.expired')}</p>
  return <Browser key={revision} {...params} t={t} parsedText={parsedText} content={content} renderFactorySlot={renderFactorySlot} />
}

function Browser({ passages, selected, t, parsedText, content, renderFactorySlot }: SourceList & View) {
  const [marker, setMarker] = useState(selected)
  const [alternate, setAlternate] = useState(false)
  const index = passages.findIndex(passage => passage.marker === marker)
  const source = passages[index]
  if (!source) return <div className={css.list}>
    {passages.map((item, position) => (
      <button type="button" className={css.row} key={item.marker} onClick={() => { setMarker(item.marker) }}>
        <span className={css.title}>{position + 1} · {item.title || t('docs.untitled')}</span>
        <span className={css.meta}>{item.base}</span>
        <span className={css.snippet}>{item.text}</span>
      </button>
    ))}
  </div>
  const title = source.title || t('docs.untitled')
  const preferFile = /\.(?:docx?|pptx?|xlsx?|pdf)$/iu.test(title)
  const file = !!source.docRef && preferFile !== alternate
  return <div className={css.panel}>
    <div className={css.toolbar}>
      <button type="button" className={css.action} onClick={() => { setAlternate(false); setMarker(undefined) }}>
        <IconChevronLeftOutlineRegular size={14} />{t('source.back')}
      </button>
      <span className={css.origin}>{index + 1} · {source.base}</span>
      {source.docRef && <button type="button" className={css.action} onClick={() => { setAlternate(!alternate) }}>
        {!file && <FileTypeIcon path={title} size={16} />}{file ? t('source.return') : t('source.original')}
      </button>}
    </div>
    {file && source.docRef
      ? renderFactorySlot('knowledge.document', {
        title, docRef: source.docRef, content, parsedText,
        ...preferFile && { citation: { quote: quoteText(source.text), excerpt: <Excerpt source={source} t={t} /> } },
      })
      : <>
        <header className={css.heading}>
          <h3 className={css.title}>{index + 1} · {title}</h3>
          <div className={css.meta}>{source.base}</div>
        </header>
        <div className={css.detail} data-source-pane="">
          {source.docRef
            ? <CurrentText docRef={source.docRef} source={source} t={t} parsedText={parsedText} />
            : <><Excerpt source={source} t={t} /><p className={css.meta}>{t('source.noFile')}</p></>}
        </div>
      </>}
  </div>
}

/** Remove structural Markdown added by retrieval before looking up printable text. */
function quoteText(text: string): string {
  return text.replace(/\*\*/gu, '').replace(/^[-*]\s+/gmu, '')
    .replace(/^\|[ :|-]+\|$/gmu, '').replace(/^\|.*\|$/gmu, line => line.replaceAll('|', '\n'))
}

function Excerpt({ source, t }: { source: Passage; t: Translate }) {
  return <div className={css.excerpt}>
    <div className={css.meta}>{t('source.excerpt')}</div>
    <div className={css.text}>{source.text}{source.truncated && '…'}</div>
  </div>
}

function CurrentText({ docRef, source, t, parsedText }: Pick<View, 'parsedText' | 't'> & { docRef: string; source: Passage }) {
  const load = useCallback(async () => {
    const answer = await parsedText(docRef)
    return answer && { ...answer, text: passageText(answer.text) }
  }, [parsedText, docRef])
  const pending = useCallback(() => <Excerpt source={source} t={t} />, [source, t])
  return <ListRead pending={pending} load={load} loading={t('preview.loading')} failed={t('source.readFailed')} retry={t('bases.retry')}>
    {(answer) => {
      const start = answer && passagePosition(answer.text, source.text)
      if (!answer || start == null) return <>
        <p className={css.meta}>{t('source.missing')}</p>
        <Excerpt source={source} t={t} />
      </>
      return <ContextText answer={answer} start={start} source={source} t={t} />
    }}
  </ListRead>
}

function ContextText({ answer, start, source, t }: {
  answer: KnowledgeDocumentTextView
  start: number
  source: Passage
  t: Translate
}) {
  const highlight = useRef<HTMLElement>(null)
  useEffect(() => {
    const mark = highlight.current
    if (!mark) return
    const pane = mark.closest('[data-source-pane]')
    if (pane) {
      const gap = Math.max(16, (pane.clientHeight - mark.offsetHeight) / 2)
      pane.scrollTop += mark.getBoundingClientRect().top - pane.getBoundingClientRect().top - gap
    }
  }, [])
  return <>
    <div className={css.meta}>{t('preview.parsed')}</div>
    <div className={css.text}>
      {answer.text.slice(0, start)}
      <mark ref={highlight} className={css.highlight}>{source.text}</mark>
      {answer.text.slice(start + source.text.length)}
    </div>
    {answer.truncated && <p className={css.meta}>{t('preview.truncated')}</p>}
  </>
}
