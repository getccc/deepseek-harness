/** Embeddable application conversation for one short-lived visitor. */
import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { VisitorEvent } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { ConversationFiles } from '@deepseek-ai/dsh-client-cloud-files'
import '@deepseek-ai/dsh-client-cloud-files/style.css'
import {
  createIconSprite, IconLoadingOutlineRegular, IconPlusOutlineRegular, IconSendOutlineMedium,
  IconStopFillRegular, Tooltip, WeWorkLogo,
} from '@deepseek-ai/dsh-client-ui-primitives/chat-controls'
import { signInStyle, XIAOWEI_FIGURE_HEIGHT, XIAOWEI_FIGURE_SOURCE, XIAOWEI_FIGURE_WIDTH } from '@deepseek-ai/dsh-team-local-login/appearance'
import { appId, call, follow, savedBearer, saveBearer, Transcript, VisitError, type Visit } from './client.ts'
import { copy, language } from './locale.ts'
import './style.css'

const preview = new URLSearchParams(location.hash.slice(1)).get('preview')
if (preview) history.replaceState(null, '', location.pathname)
const reason = (error: unknown): string => error instanceof VisitError ? error.message : copy.failed

function Chatbox() {
  const [visit, setVisit] = useState<Visit>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [ended, setEnded] = useState(false)
  const ticket = useRef(preview)

  async function start() {
    setLoading(true); setError('')
    try {
      if (!appId) throw new VisitError(404)
      const created = await call<Visit>('start', undefined, ticket.current ? { ticket: ticket.current } : {})
      ticket.current = null
      saveBearer(created.bearer); setVisit(created); setEnded(false)
    } catch (failure) { setError(reason(failure)) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    const token = preview ? null : savedBearer()
    if (!token) { setLoading(false); return }
    const controller = new AbortController()
    call<Omit<Visit, 'bearer'>>('me', token, undefined, controller.signal).then((info) => {
      if (!controller.signal.aborted) setVisit({ ...info, bearer: token })
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return
      if (failure instanceof VisitError && [401, 404].includes(failure.status)) { saveBearer(null); setEnded(true) }
      else setError(reason(failure))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => { controller.abort() }
  }, [])
  if (visit) return <Conversation key={visit.bearer} visit={visit} finish={() => {
    saveBearer(null); setVisit(undefined); setEnded(true)
  }} />
  return <>
    <style>{signInStyle}</style>
    <div className="ambient" aria-hidden="true" />
    <main className="page visitor-start"><section className="login-card" aria-labelledby="visitor-welcome">
      <div className="brand">
        <span className="brand-mark"><WeWorkLogo size={56} /></span>
        <span className="brand-copy"><span className="brand-name" lang="en">{copy.brand}</span><span className="brand-team">{copy.title}</span></span>
      </div>
      <h1 id="visitor-welcome">{ended ? <span role="status">{copy.expired}</span> : copy.welcome}</h1>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="submit" type="button" disabled={loading} onClick={() => void start()}>
        {loading ? copy.loading : ended ? copy.again : copy.begin}
      </button>
    </section></main>
  </>
}

type MessageBody = Pick<Extract<VisitorEvent, { type: 'message' }>, 'text' | 'role' | 'attachments'>

function ChatMessage({ row, title }: { row: MessageBody; title: string }) {
  const assistant = row.role === 'assistant'
  return <article className={assistant ? 'cloud-assistant' : 'cloud-user'}>
    {assistant && <div className="cloud-author"><WeWorkLogo size={25} /><span>{title}</span></div>}
    <p className={row.role}>{row.text}</p>
    {row.attachments?.map((name, i) => <small className="dsh-file-chip" key={i}>{name}</small>)}
  </article>
}

function Conversation({ visit, finish }: { visit: Visit; finish: () => void }) {
  const view = useRef(new Transcript())
  const [revision, redraw] = useState(0)
  const [draft, setDraft] = useState('')
  const [fileIds, setFileIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef<{ message: string; id: string } | undefined>(undefined)
  const thread = useRef<HTMLElement>(null)
  const atBottom = useRef(true)
  const historyAnchor = useRef<{ height: number; top: number } | undefined>(undefined)
  const onFinish = useRef(finish)
  onFinish.current = finish
  useLayoutEffect(() => {
    const { element } = createIconSprite()
    document.body.prepend(element)
    const theme = matchMedia('(prefers-color-scheme: dark)')
    const sync = () => { document.body.toggleAttribute('data-ds-dark-theme', theme.matches) }
    sync(); theme.addEventListener('change', sync)
    document.title = visit.title
    return () => {
      theme.removeEventListener('change', sync)
      document.body.removeAttribute('data-ds-dark-theme')
      document.title = copy.brand
      element.remove()
    }
  }, [visit.title])
  useEffect(() => {
    const life = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let delay = 500
    const connect = async () => {
      try {
        await follow(visit.bearer, life.signal, (frame) => {
          if (life.signal.aborted) return
          if (frame.type === 'snapshot') { setOffline(false); delay = 500 }
          view.current.apply(frame); redraw(v => v + 1)
        })
      } catch (failure) {
        if (!life.signal.aborted && failure instanceof VisitError && [401, 403, 404].includes(failure.status)) {
          onFinish.current(); return
        }
      }
      if (!life.signal.aborted) {
        setOffline(true); timer = setTimeout(() => void connect(), delay); delay = Math.min(10000, delay * 2)
      }
    }
    void connect()
    return () => { life.abort(); clearTimeout(timer) }
  }, [visit.bearer])
  useLayoutEffect(() => {
    const pane = thread.current
    if (!pane) return
    const anchor = historyAnchor.current
    if (anchor) {
      pane.scrollTop = anchor.top + pane.scrollHeight - anchor.height
      historyAnchor.current = undefined
    } else if (atBottom.current) pane.scrollTop = pane.scrollHeight
  }, [revision])

  async function act(effect: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await effect() }
    catch (failure) { if (failure instanceof VisitError && failure.status === 401) onFinish.current(); else setError(reason(failure)) }
    finally { setBusy(false) }
  }
  function send(event: SyntheticEvent<HTMLFormElement | HTMLTextAreaElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    void act(async () => {
      const message = JSON.stringify([text, fileIds])
      if (pending.current?.message !== message) pending.current = { message, id: randomUUID() }
      await call('prompt', visit.bearer, { text, requestId: pending.current.id, ...(fileIds.length ? { fileIds } : {}) })
      pending.current = undefined; setDraft(''); setFileIds([])
    })
  }
  const { messages, blocks, running, failed, before } = view.current
  const streamed = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, value]) => value).join('\n')
  const welcome = revision > 0 && !messages.size && !streamed && !running && !failed
  return <main className="cloud-shell cloud-main visitor-chat" data-welcome={welcome}>
    <header className="cloud-chat-header visitor-header">
      <div className="visitor-title"><WeWorkLogo size={32} /><h1>{visit.title}</h1></div>
      <button type="button" className="visitor-end" disabled={busy} onClick={() => void act(async () => {
        await call('end', visit.bearer, {}); onFinish.current()
      })}>{copy.end}</button>
    </header>
    <div className="cloud-stage">
      <section ref={thread} className="cloud-thread" aria-label={visit.title} onScroll={(event) => {
        const pane = event.currentTarget
        atBottom.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 1
      }}>
        {revision === 0 && !offline && <div className="cloud-loading visitor-loading" role="status" aria-label={copy.loading}><IconLoadingOutlineRegular size={24} /></div>}
        {before !== null && <button className="cloud-earlier" type="button" disabled={busy} onClick={() => void act(async () => {
          const page = await call<{ events: VisitorEvent[]; before: number | null }>(`history?before=${before}`, visit.bearer)
          const pane = thread.current
          if (pane) historyAnchor.current = { top: pane.scrollTop, height: pane.scrollHeight }
          for (const item of page.events) view.current.apply(item)
          view.current.before = page.before; redraw(v => v + 1)
        })}>{copy.earlier}</button>}
        {welcome && <div className="cloud-welcome">
          <img className="cloud-mascot" src={XIAOWEI_FIGURE_SOURCE} width={XIAOWEI_FIGURE_WIDTH} height={XIAOWEI_FIGURE_HEIGHT} alt="" />
          <h2>{copy.empty}</h2>
        </div>}
        {[...messages.values()].sort((a, b) => a.seq - b.seq).map(row => <ChatMessage key={row.seq} row={row} title={visit.title} />)}
        {streamed && <ChatMessage row={{ role: 'assistant', text: streamed }} title={visit.title} />}
        {failed && <p role="status">{copy.interrupted}</p>}
      </section>
      <form className="cloud-composer" onSubmit={send} aria-busy={busy}>
        {offline && <p role="status">{copy.connecting}</p>}{error && <p role="alert">{error}</p>}
        <textarea aria-label={copy.prompt} placeholder={copy.prompt} value={draft} readOnly={busy}
          onChange={(e) => { setDraft(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e) }} />
        <div className="cloud-actions">
          {visit.files.view && <div className="cloud-file-tool">
            <IconPlusOutlineRegular className="cloud-file-icon" size={17} />
            <ConversationFiles endpoint={'/chatbox/api/' + appId + '/files'} credential={{ bearer: visit.bearer }}
              capability={visit.files} language={language} refreshKey={`${messages.size}/${running}`}
              selected={fileIds} onSelect={setFileIds} disabled={busy} onBusy={setBusy} />
          </div>}
          <div className="cloud-send-actions">
            {running && <Tooltip label={copy.stop} side="top" portal><button type="button" className="cloud-stop" aria-label={copy.stop}
              disabled={busy} onClick={() => void act(async () => { await call('cancel', visit.bearer, {}) })}><IconStopFillRegular size={16} /></button></Tooltip>}
            <Tooltip label={copy.send} side="top" portal><button className="cloud-send" type="submit" aria-label={copy.send}
              disabled={busy || !draft.trim()}><IconSendOutlineMedium size={18} /></button></Tooltip>
          </div>
        </div>
      </form>
    </div>
  </main>
}

document.documentElement.lang = language
const root = document.getElementById('root')
if (root) createRoot(root).render(<Chatbox />)
