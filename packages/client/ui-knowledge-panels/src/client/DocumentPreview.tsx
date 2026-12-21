/** The knowledge panel's document preview: one document, drawn from what the Control Plane served. */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  IconCheckOutlineRegular, IconRefreshOutlineRegular, IconCopyOutlineRegular, IconDownloadOutlineRegular,
  Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgeDocumentContentView, KnowledgeDocumentTextView } from '@deepseek-ai/dsh-api-knowledge-controller/types'
import type { DocumentViewContent } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { Translate } from './locales.ts'
import { ListRead } from './ListRead.tsx'
import css from './panels.module.css'

/** What the preview is showing right now. */
type Phase = 'loading' | 'ready' | 'failed'

/** What the preview needs to show one document. */
export interface DocumentPreviewProps extends Pick<PropsRenderSlots<'document.view'>, 'renderSlotChain'> {
  /** The document's title; the preview is mounted per document a member opens. */
  readonly title: string
  /** The document to read. */
  readonly docRef: string
  /** Read one document's content. */
  readonly content: (docRef: string, signal: AbortSignal) => Promise<KnowledgeDocumentContentView>
  /** Read source-parsed text when no viewer claims the original file. */
  readonly parsedText?: ((docRef: string) => Promise<KnowledgeDocumentTextView | null>) | undefined
  /** Optional passage to locate in a PDF and to retain when the original is unavailable. */
  readonly citation?: { readonly quote: string; readonly excerpt: ReactNode }
  /** The panel's bound translate. */
  readonly t: Translate
}

/** How long the copy control says it copied before it offers to copy again. */
const COPIED_MS = 1000

/** Content types that arrive as bytes but read as text. */
const TEXT_TYPES = /^(text\/|application\/json)/u

/** Content types the preview draws as an image when no renderer claims the document. */
const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|bmp|svg\+xml)$/u

/** One answered read, in the forms the preview uses: to draw, to copy, and to save. */
export interface PreparedDocument {
  readonly fileName: string
  /** Name for a rendered PDF when the original has a different format. */
  readonly previewName?: string
  /** What a renderer is offered. */
  readonly view: DocumentViewContent
  /** The document's text, when it has any to copy. */
  readonly text?: string
  /** The original file's bytes, when the source served the file rather than parsed text. */
  readonly bytes?: Uint8Array<ArrayBuffer>
  /** The media type the file was served as; empty for parsed text. */
  readonly contentType: string
  /** Whether the text is the source's parsed text cut to the deployment's bound. */
  readonly truncated: boolean
}

/**
 * Decode the bytes one answer carried.
 *
 * Base64 because the Remote boundary carries JSON; the array is built once per
 * answer.
 * @param base64 - the answer's encoded bytes.
 * @returns the decoded bytes.
 */
function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Put one answered read into the forms the preview uses.
 *
 * A text file served as bytes is decoded once here, so a Markdown file reaches
 * its renderer as text and can be copied, while its original bytes stay what
 * a download saves.
 * @param answer - what the content read answered.
 * @returns the document to draw, copy, and save.
 */
export function prepareDocument(answer: KnowledgeDocumentContentView): PreparedDocument {
  if (answer.kind === 'text') {
    return {
      fileName: answer.fileName, view: { kind: 'text', text: answer.text }, text: answer.text, contentType: '', truncated: answer.truncated,
    }
  }
  const { fileName, contentType } = answer
  const bytes = bytesOf(answer.base64)
  if (answer.previewPdf !== undefined) {
    return {
      fileName, previewName: fileName + '.pdf', view: { kind: 'bytes', data: bytesOf(answer.previewPdf) },
      bytes, contentType, truncated: false,
    }
  }
  if (TEXT_TYPES.test(contentType)) {
    const text = new TextDecoder().decode(bytes)
    return { fileName, view: { kind: 'text', text }, text, bytes, contentType, truncated: false }
  }
  return { fileName, view: { kind: 'bytes', data: bytes }, bytes, contentType, truncated: false }
}

/**
 * Show one authorized document and keep its original download separate from rendered pages.
 * @param props - Document identity, reads, viewer and locale.
 * @returns The file toolbar and preview surface.
 */
export function DocumentPreview({ title, docRef, content, parsedText, citation, renderSlotChain, t }: DocumentPreviewProps) {
  const [revision, setRevision] = useState(0)
  const [phase, setPhase] = useState<Phase>('loading')
  const [prepared, setPrepared] = useState<PreparedDocument | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  const [parsedCopy, setParsedCopy] = useState<string>()
  const loadText = useMemo(() => parsedText && (() => parsedText(docRef)), [docRef, parsedText])
  useEffect(() => {
    const controller = new AbortController()
    setPhase('loading')
    content(docRef, controller.signal).then((served) => {
      if (controller.signal.aborted) return
      setPrepared(prepareDocument(served))
      setPhase('ready')
    }, () => {
      if (!controller.signal.aborted) setPhase('failed')
    })
    return () => { controller.abort() }
  }, [content, docRef, revision])

  // One object URL per served file, revoked when the file changes or the
  // preview unmounts: a URL that outlived its document would keep the file
  // readable from a page that is no longer showing it.
  const fileUrl = useMemo(() => prepared?.bytes === undefined
    ? undefined
    : URL.createObjectURL(new Blob([prepared.bytes], { type: prepared.contentType })), [prepared])
  useEffect(() => {
    if (fileUrl === undefined) return
    return () => { URL.revokeObjectURL(fileUrl) }
  }, [fileUrl])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => { setCopied(false) }, COPIED_MS)
    return () => { window.clearTimeout(timer) }
  }, [copied])

  const copy = (text: string): void => {
    void writeClipboard(text).then((accepted) => { if (accepted) setCopied(true) })
  }

  const download = (fileName: string, href: string): void => {
    const anchor = window.document.createElement('a')
    anchor.href = href
    anchor.download = fileName
    anchor.click()
  }

  const copyText = citation ? undefined : prepared?.text ?? parsedCopy
  const copyLabel = copied ? t('drawer.copied') : t('drawer.copy')

  return (
    <>
      <header className={css.drawerHead}>
        <span className={css.drawerTitle} title={prepared?.fileName || title}>{prepared?.fileName || title}</span>
        <div className={css.drawerActions}>
          {copyText !== undefined && (
            <Tooltip label={copyLabel} side="bottom">
              <button type="button" className={css.drawerAction} aria-label={copyLabel} onClick={() => { copy(copyText) }}>
                {copied ? <IconCheckOutlineRegular size={18} /> : <IconCopyOutlineRegular size={18} />}
              </button>
            </Tooltip>
          )}
          {prepared !== undefined && fileUrl !== undefined && (
            <Tooltip label={t('drawer.download')} side="bottom">
              <button
                type="button"
                className={css.drawerAction}
                aria-label={t('drawer.download')}
                onClick={() => { download(prepared.fileName, fileUrl) }}
              >
                <IconDownloadOutlineRegular size={18} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={t('pane.reload')} side="bottom">
            <button type="button" className={css.drawerAction} aria-label={t('pane.reload')} onClick={() => {
              setPrepared(undefined)
              setParsedCopy(undefined)
              setCopied(false)
              setPhase('loading')
              setRevision(value => value + 1)
            }}>
              <IconRefreshOutlineRegular size={18} />
            </button>
          </Tooltip>
        </div>
      </header>
      <div className={css.drawerBody}>
        <article className={css.sheet}>
          {phase === 'loading' && <p className={css.notice}>{t('preview.loading')}</p>}
          {phase === 'failed' && <p className={css.notice}><span className={css.failed}>{t('preview.failed')}</span></p>}
          {phase === 'failed' && citation?.excerpt}
          {phase === 'ready' && prepared !== undefined && (citation && prepared.view.kind === 'text'
            ? citation.excerpt
            : <>
              {prepared.truncated && <p className={css.sheetNote}>{t('preview.truncated')}</p>}
              {renderSlotChain('document.view', {
                fileName: prepared.previewName ?? prepared.fileName, content: prepared.view,
                ...citation && { highlight: citation.quote },
              }, {
                fallback: citation?.excerpt ?? (
                  <OwnDrawing prepared={prepared} fileUrl={fileUrl} loadText={loadText} onText={setParsedCopy} t={t} />
                ),
              })}
            </>
          )}
        </article>
      </div>
    </>
  )
}

/**
 * Draw a document no registered renderer claimed: text as it is, an image
 * from its object URL, or another file from its parsed text.
 * @param props - the prepared document, its object URL when it has one, and the locale seat.
 * @returns the drawing.
 */
function OwnDrawing({ prepared, fileUrl, loadText, onText, t }: {
  readonly prepared: PreparedDocument
  readonly fileUrl: string | undefined
  readonly loadText: (() => Promise<KnowledgeDocumentTextView | null>) | undefined
  readonly onText: (text: string | undefined) => void
  readonly t: Translate
}): ReactNode {
  if (prepared.view.kind === 'text') return <pre className={css.previewText}>{prepared.view.text}</pre>
  if (IMAGE_TYPES.test(prepared.contentType)) {
    return <img className={css.previewImage} src={fileUrl} alt={prepared.fileName} />
  }
  if (!loadText) return <p className={css.notice}>{t('preview.unsupported')}</p>
  return (
    <ListRead load={loadText} loading={t('preview.loading')} failed={t('preview.textFailed')} retry={t('bases.retry')}>
      {answer => <ParsedText answer={answer} onText={onText} t={t} />}
    </ListRead>
  )
}

/** Keep the copy action tied to the parsed text currently visible in the preview. */
function ParsedText({ answer, onText, t }: {
  readonly answer: KnowledgeDocumentTextView | null
  readonly onText: (text: string | undefined) => void
  readonly t: Translate
}) {
  useEffect(() => {
    onText(answer?.text)
    return () => { onText(undefined) }
  }, [answer, onText])
  if (answer === null) return <p className={css.notice}>{t('preview.noText')}</p>
  return (
    <>
      <p className={css.parsedLabel}>{t('preview.parsed')}</p>
      {answer.truncated && <p className={css.sheetNote}>{t('preview.truncated')}</p>}
      <pre className={css.previewText}>{answer.text}</pre>
    </>
  )
}
