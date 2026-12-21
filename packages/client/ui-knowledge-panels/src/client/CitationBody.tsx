/** Inline markers and the source count for one settled answer. */
import { useMemo, type ReactNode } from 'react'
import { HoverCard, IconChevronRightOutlineRegular, IconDatabaseOutlineRegular, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HocShare, InjectFace, PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { sourcesBefore, type Passage } from './citations.ts'
import type { Translate } from './locales.ts'
import css from './citations.module.css'

/** Navigation data stays in the active tab, outside the persisted layout. */
export interface SourceList {
  readonly passages: readonly Passage[]
  readonly selected?: string
}

/** Open a list or one of its passages in the current Session. */
export interface CitationActions {
  openSources: (list: SourceList) => void
}

type Body = 'conversation.chat.markdown.body'
type BodyProps = PropsRuntime<Body> & HocShare<SlotMap[Body]> & PropsLocale<'knowledgePanels'> & InjectFace<CitationActions>

function decorate(sources: ReturnType<typeof sourcesBefore>, open: CitationActions['openSources'], t: Translate) {
  const used = new Map<string, { source: Passage; number: number }>()
  const passages = () => Array.from(used.values(), entry => entry.source)
  return {
    text(value: string) {
      if (!value.includes('【K')) return value
      const result: ReactNode[] = []
      let cursor = 0
      for (const [index, match] of Array.from(value.matchAll(/【K[a-f0-9]{10}】/gu)).entries()) {
        const marker = match[0]
        result.push(value.slice(cursor, match.index))
        cursor = match.index + marker.length
        const source = sources.get(marker)
        if (!source) {
          result.push(<span key={index} className={css.unavailable}>{t('source.unverified')}</span>)
          continue
        }
        const number = used.get(marker)?.number ?? used.size + 1
        used.set(marker, { source, number })
        const title = source.title || t('docs.untitled')
        result.push(<HoverCard key={index} inline surface="theme" anchor={
          <button type="button" className={css.badge} aria-label={t('source.label', { number, title })}
            onClick={() => { open({ passages: passages(), selected: marker }) }}>{number}</button>
        } content={
          <div className={css.hover}>
            <div className={css.title}>{title}</div>
            <div className={css.meta}>{source.base}</div>
            <div className={css.text}>{source.text}{source.truncated && '…'}</div>
          </div>
        } />)
      }
      result.push(value.slice(cursor))
      return result
    },
    header() {
      if (!used.size) return null
      const list = passages()
      const docs = new Set(list.map(source => source.docRef))
      const label = docs.has(undefined) ? t('source.fragments', { count: list.length }) : t('source.docs', { count: docs.size })
      return <button key="sources" type="button" className={css.summary} onClick={() => { open({ passages: list }) }}>
        <IconDatabaseOutlineRegular size={14} />{label}<IconChevronRightOutlineRegular size={14} />
      </button>
    },
  }
}

/**
 * Decorate settled Markdown only when it contains a reference.
 * @param props - Markdown, position, Turn index and source navigation.
 * @returns The decorated block or its original content.
 */
export function CitationBody({ markdown, turn, seq, useChat, t, openSources, children }: BodyProps) {
  const enabled = markdown.text.includes('【K')
  const tools = useChat(chat => enabled ? chat.nodes.turnDataSource(turn, 'tool-call').getSnapshot() : undefined)
  const visitor = useMemo(() => {
    if (!tools) return
    const sources = sourcesBefore(tools, seq)
    return () => decorate(sources, openSources, t)
  }, [tools, seq, openSources, t])
  return visitor ? <MarkdownText {...markdown} decorate={visitor} /> : children
}
