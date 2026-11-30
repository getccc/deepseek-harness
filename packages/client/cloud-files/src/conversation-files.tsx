/** Session file picker, authorized previews and downloads for both cloud browser entries. */
import { useEffect, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { fileLabels } from './locale.ts'

/** Public file information. Blob identifiers and resource credentials never appear in this value. */
interface Item { fileId: string; name: string; bytes: number; origin: 'upload' | 'generated' }

/** The browser's admission mode and current file capabilities. */
export interface FileCapability { view: boolean; upload: boolean }

interface Props {
  endpoint: string
  ensureEndpoint?: () => Promise<string>
  credential: { csrf: string } | { bearer: string }
  capability: FileCapability
  language: string
  refreshKey: string
  selected: readonly string[]
  disabled: boolean
  onSelect: (ids: string[]) => void
  onBusy: (busy: boolean) => void
}

/** Shared authorized file panel for the current conversation.
 * @param props - Session endpoint, credentials, grants and selected attachments.
 * @returns the file UI when the current identity can view it.
 */
export function ConversationFiles(props: Props) {
  const { endpoint, credential, capability, refreshKey, selected, onSelect, onBusy } = props
  const copy = fileLabels(props.language)
  const [listing, setListing] = useState<{ endpoint: string; items: Item[] }>()
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ name: string; text?: string; url?: string }>()
  const chooser = useRef<HTMLInputElement>(null)
  const operation = useRef<AbortController | undefined>(undefined)
  const retry = useRef<{ file: File; id: string; endpoint: string } | undefined>(undefined)
  const urls = useRef(new Set<string>())
  const items = listing?.endpoint === endpoint ? listing.items : []
  const member = 'csrf' in credential
  const token = member ? credential.csrf : credential.bearer
  async function fetchFile(url: string, signal: AbortSignal, options: RequestInit = {}) {
    const headers = new Headers(options.headers)
    if (member && options.method === 'POST') headers.set('x-dsh-csrf', token)
    if (!member) headers.set('authorization', 'Bearer ' + token)
    const response = await fetch(url, { ...options, headers, signal, credentials: member ? 'same-origin' : 'omit', redirect: 'error' })
    if (!response.ok) {
      const message = [401, 403, 404].includes(response.status) ? copy.denied : response.status === 413 ? copy.full
        : response.status === 415 ? copy.unsupported : response.status === 429 ? copy.busy : copy.failed
      throw new Error(message)
    }
    return response
  }
  useEffect(() => {
    if (!capability.view || !endpoint) return
    const life = new AbortController()
    void fetchFile(endpoint, life.signal).then(response => response.json() as Promise<{ items: Item[] }>).then((data) => {
      if (!life.signal.aborted) setListing({ endpoint, items: data.items })
    }).catch((cause: unknown) => { if (!life.signal.aborted) setError(cause instanceof Error ? cause.message : copy.failed) })
    return () => { life.abort() }
  }, [endpoint, refreshKey, refresh, member, token, capability.view])
  useEffect(() => {
    setPreview(undefined); setError('')
    return () => { for (const url of urls.current) URL.revokeObjectURL(url); urls.current.clear() }
  }, [endpoint, token])
  useEffect(() => () => operation.current?.abort(), [])
  useEffect(() => {
    if (!preview?.url) return
    const url = preview.url
    return () => { URL.revokeObjectURL(url); urls.current.delete(url) }
  }, [preview])
  if (!capability.view) return null
  const disabled = props.disabled || busy
  const act = async (fn: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current || disabled) return
    const life = new AbortController()
    operation.current = life
    setBusy(true); onBusy(true); setError('')
    try { await fn(life.signal) }
    catch (cause) { if (!life.signal.aborted) setError(cause instanceof Error ? cause.message : copy.failed) }
    finally { operation.current = undefined; if (!life.signal.aborted) { setBusy(false); onBusy(false) } }
  }
  const upload = (file: File) => act(async (signal) => {
    const path = endpoint || await props.ensureEndpoint?.()
    if (!path) throw new Error(copy.failed)
    const previous = retry.current
    const id = previous && previous.endpoint === path && previous.file.name === file.name && previous.file.size === file.size
      && previous.file.lastModified === file.lastModified ? previous.id : randomUUID()
    retry.current = { file, id, endpoint: path }
    const response = await fetchFile(path, signal, { method: 'POST', body: file, headers: {
      'content-type': 'application/octet-stream', 'x-dsh-filename': encodeURIComponent(file.name), 'x-dsh-upload-id': id,
    } })
    const item = await response.json() as Item
    if (signal.aborted) return
    retry.current = undefined
    onSelect([...new Set([...selected, item.fileId])])
    setRefresh(value => value + 1)
  })
  const open = (item: Item, inline: boolean) => act(async (signal) => {
    const response = await fetchFile(endpoint + '/' + item.fileId + (inline ? '/preview' : '/download'), signal)
    const blob = await response.blob()
    if (signal.aborted) return
    if (inline && blob.type.startsWith('text/plain')) { setPreview({ name: item.name, text: await blob.text() }); return }
    if (inline && blob.type !== 'application/pdf') throw new Error(copy.unsupported)
    const url = URL.createObjectURL(blob)
    urls.current.add(url)
    if (inline) { setPreview({ name: item.name, url }); return }
    const link = document.createElement('a')
    link.href = url; link.download = item.name; link.click()
    setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url) }, 1000)
  })
  return <div className="dsh-cloud-files">
    <details><summary>{copy.files}{items.length ? ` (${items.length})` : ''}</summary>
      {capability.upload && <><input className="dsh-file-input" type="file" ref={chooser} aria-label={copy.upload} disabled={disabled}
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} />
      <button type="button" disabled={disabled} onClick={() => chooser.current?.click()}>{copy.upload}</button></>}
      {!!items.length && <ul>{items.map(item => <li key={item.fileId}>
        <span className="dsh-file-name" title={item.name}>{item.name}</span>
        <small>{item.origin === 'generated' ? copy.generated : copy.uploaded} · {new Intl.NumberFormat(props.language).format(item.bytes)} B</small>
        <div className="dsh-file-actions">
          {capability.upload && <label><input type="checkbox" checked={selected.includes(item.fileId)} disabled={disabled}
            onChange={(e) => { onSelect(e.target.checked ? [...selected, item.fileId] : selected.filter(id => id !== item.fileId)) }} />
          {copy.attach}</label>}
          <button type="button" disabled={disabled} onClick={() => void open(item, true)}>{copy.preview}</button>
          <button type="button" disabled={disabled} onClick={() => void open(item, false)}>{copy.download}</button>
        </div></li>)}</ul>}
    </details>
    {!!selected.length && <small>{copy.attach} · {items.filter(item => selected.includes(item.fileId)).map(item => item.name).join(', ')}</small>}
    {busy && <small role="status">{copy.working}</small>}{error && <small role="alert">{error}</small>}
    {preview && <div className="dsh-file-preview" role="region" aria-label={preview.name}><header><b>{preview.name}</b>
      <button type="button" onClick={() => { setPreview(undefined) }}>{copy.close}</button></header>
    {preview.url ? <iframe src={preview.url} title={preview.name} referrerPolicy="no-referrer" /> : <pre>{preview.text}</pre>}</div>}
  </div>
}
