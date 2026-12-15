/** Independent navigation widths for the three-column and stacked document layouts. */
import { useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type { Translate } from './locales.ts'
import css from './panels.module.css'

const DEFAULT_WIDTH = 18
// Leave at least 42% for documents at the three-column breakpoint.
const NAVIGATION_LIMIT = 58

function availableWidth(other: number) {
  return Math.round((NAVIGATION_LIMIT - Math.max(DEFAULT_WIDTH, other)) * 10) / 10
}

/**
 * Keep navigation widths while switching spaces or opening a preview.
 * @param props - Localized divider labels and the browser contents.
 * @returns A grid with two independent dividers or a shared divider above the documents.
 */
export function BrowserGrid({ t, children }: { readonly t: Translate; readonly children: ReactNode }) {
  const [bases, setBases] = useState(DEFAULT_WIDTH)
  const [folders, setFolders] = useState(DEFAULT_WIDTH)
  const [pair, setPair] = useState(50)
  return (
    <div className={css.workspace} style={{
      '--bases-width': `${bases}%`, '--folders-width': `${folders}%`, '--pair-width': `${pair}%`,
    } as React.CSSProperties}>
      {children}
      <Divider label={t('bases.resize')} column="bases" width={bases} resize={setBases}
        maximum={availableWidth(folders)} />
      <Divider label={t('folders.resize')} column="folders" width={folders} resize={setFolders}
        maximum={availableWidth(bases)} />
      <Divider label={t('bases.resizePair')} column="pair" width={pair} resize={setPair} maximum={64} />
    </div>
  )
}

function Divider({ label, column, width, maximum, resize }: {
  readonly label: string
  readonly column: 'bases' | 'folders' | 'pair'
  readonly width: number
  readonly maximum: number
  readonly resize: (width: number) => void
}) {
  const drag = useRef({ x: 0, width: 0, total: 0 })
  const minimum = column === 'pair' ? 36 : 16
  function adjust(value: number) {
    resize(Math.min(maximum, Math.max(minimum, Math.round(value * 10) / 10)))
  }
  return (
    <div className={clsx(css.divider, css.columnDivider)} data-column={column} role="separator"
      tabIndex={0} aria-orientation="vertical" aria-label={label}
      aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={width}
      onDoubleClick={() => { resize(column === 'pair' ? 50 : DEFAULT_WIDTH) }}
      onPointerDown={(event) => {
        const total = event.currentTarget.parentElement?.clientWidth
        if (event.button !== 0 || !event.isPrimary || !total) return
        drag.current = { x: event.clientX, width, total }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const start = drag.current
        adjust(start.width + 100 * (event.clientX - start.x) / start.total)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') adjust(width - 2)
        else if (event.key === 'ArrowRight') adjust(width + 2)
        else if (event.key === 'Home') adjust(minimum)
        else if (event.key === 'End') adjust(maximum)
        else return
        event.preventDefault()
      }} />
  )
}
