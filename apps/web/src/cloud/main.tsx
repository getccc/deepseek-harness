/** Employee Web entry for a cloud-hosted conversation. */
import { useEffect, useLayoutEffect, useRef, useState, type SubmitEvent, type SyntheticEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  createIconSprite, IconBriefcaseOutlineRegular, IconChevronDownOutlineRegular, IconDatabaseOutlineRegular, IconLoadingOutlineRegular,
  IconNewChatOutlineRegular, IconPanelLeftOutlineRegular, IconPlusOutlineRegular, IconSendOutlineMedium,
  IconStopFillRegular, IconUserOutlineRegular, MarkdownText, Tooltip, UserTextRun, WeWorkLogo,
} from '@deepseek-ai/dsh-client-ui-primitives/chat-controls'
import { memberWelcome, pageCopy, signInStyle, XIAOWEI_FIGURE_HEIGHT, XIAOWEI_FIGURE_SOURCE, XIAOWEI_FIGURE_WIDTH } from '@deepseek-ai/dsh-team-local-login/appearance'
import { ConversationFiles } from '@deepseek-ai/dsh-client-cloud-files'
import '@deepseek-ai/dsh-client-cloud-files/style.css'
import { api, ConversationView, RequestError, type Conversation, type Identity } from './client.ts'
import { copy, language } from './locale.ts'
import './style.css'

const labels = { code: { copyLabel: copy.copy, copiedLabel: copy.copied }, footnotes: copy.footnotes }
const locale = language === 'zh-CN' ? 'zh-CN' : 'en-US'
const signIn = pageCopy(locale)
const sessionLink = (): string => /^#session-[a-f0-9-]{36}$/u.test(location.hash) ? location.hash.slice(1) : ''
function message(error: unknown): string { return error instanceof RequestError ? error.message : copy.failed }

function CloudApp() {
  const [identity, setIdentity] = useState<Identity | null | undefined>(undefined)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const { element } = createIconSprite()
    document.body.prepend(element)
    return () => { element.remove() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    api<Identity>('/me', { signal: controller.signal }).then(setIdentity).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      if (!(reason instanceof RequestError && reason.status === 401)) setError(message(reason))
      setIdentity(null)
    })
    return () => { controller.abort() }
  }, [])
  if (identity === undefined) return <main className="cloud-loading" role="status" aria-label={copy.loading}><IconLoadingOutlineRegular size={24} /></main>
  if (!identity) return <Login error={error} onLogin={(value) => { setError(''); setIdentity(value) }} />
  return <Chat identity={identity} onLogout={() => { location.hash = ''; setIdentity(null) }} />
}

function Login({ error: initialError, onLogin }: { error: string; onLogin: (value: Identity) => void }) {
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    document.title = signIn.loginTitle
    return () => { document.title = copy.brand }
  }, [])
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try { onLogin(await api<Identity>('/login', { body: { loginName: fields.get('account'), password: fields.get('password') } })) }
    catch (reason) { setError(reason instanceof RequestError && reason.status === 401 ? copy.refusedLogin : message(reason)) }
    finally { setBusy(false) }
  }
  return <><style>{signInStyle}</style><div className="ambient" aria-hidden="true" />
    <main className="page cloud-login"><section className="login-card" aria-labelledby="cloud-login-title">
      <div className="brand"><span className="brand-mark"><WeWorkLogo size={56} /></span>
        <span className="brand-copy"><span className="brand-name">{signIn.productName}</span><span className="brand-team">{signIn.teamLabel}</span></span>
      </div>
      <h1 id="cloud-login-title">{signIn.loginTitle}</h1>
      {error && <p className="alert" role="alert">{error}</p>}
      <form className="form" onSubmit={(event) => { void submit(event) }}>
        <label className="field"><span className="field-label">{signIn.account}</span>
          <span className="input-wrap"><IconUserOutlineRegular className="input-icon" size={18} />
            <input name="account" autoComplete="username" spellCheck={false} placeholder={signIn.accountPlaceholder} required /></span></label>
        <label className="field"><span className="field-label">{signIn.password}</span>
          <span className="input-wrap"><svg className="input-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="4.5" y="8.2" width="11" height="8" rx="2" /><path d="M7 8.2V6.5a3 3 0 0 1 6 0v1.7" /></svg>
          <input name="password" type="password" autoComplete="current-password" placeholder={signIn.passwordPlaceholder} required /></span></label>
        <button className="submit" type="submit" disabled={busy}>{busy ? copy.signingIn : signIn.signIn}</button>
      </form>
    </section></main></>
}

function Welcome({ name }: { name: string }) {
  const [now, setNow] = useState(() => new Date())
  const { headline, tagline, endsIn } = memberWelcome(locale, name, now)
  useEffect(() => {
    const timer = setTimeout(() => { setNow(new Date()) }, endsIn)
    return () => { clearTimeout(timer) }
  }, [now, endsIn])
  return <div className="cloud-welcome">
    <img className="cloud-mascot" src={XIAOWEI_FIGURE_SOURCE} width={XIAOWEI_FIGURE_WIDTH} height={XIAOWEI_FIGURE_HEIGHT} alt="" />
    <h1>{headline}</h1><p>{tagline}</p>
  </div>
}

function Chat({ identity, onLogout }: { identity: Identity; onLogout: () => void }) {
  const [list, setList] = useState<Conversation[]>([])
  const [historyReady, setHistoryReady] = useState(false)
  const [selected, select] = useState(sessionLink)
  const [draft, setDraft] = useState('')
  const [fileIds, setFileIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [knowledge, setKnowledge] = useState<{ knowledgeRef: string; displayName: string }[]>([])
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 720px)').matches)
  const [showSidebar, setShowSidebar] = useState<boolean>()
  const sidebarVisible = showSidebar ?? !compact
  const sidebarButton = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const [revision, render] = useState(0)
  const view = useRef(new ConversationView())
  const active = useRef(selected)
  const pending = useRef<{ id: string; session: string; message: string } | undefined>(undefined)
  const end = useRef<HTMLDivElement>(null)
  const logoutRef = useRef(onLogout)
  logoutRef.current = onLogout
  const refresh = () => api<{ items: Conversation[] }>('/sessions').then((data) => { setList(data.items) })

  useEffect(() => {
    const size = matchMedia('(max-width: 720px)')
    const changed = () => {
      if (sidebar.current?.contains(document.activeElement)) sidebarButton.current?.focus()
      setCompact(size.matches); setShowSidebar(undefined)
    }
    const theme = matchMedia('(prefers-color-scheme: dark)')
    const paint = () => { document.body.toggleAttribute('data-ds-dark-theme', theme.matches) }
    paint(); size.addEventListener('change', changed); theme.addEventListener('change', paint)
    return () => {
      size.removeEventListener('change', changed); theme.removeEventListener('change', paint)
      document.body.removeAttribute('data-ds-dark-theme')
    }
  }, [])

  function closeMobileHistory() {
    if (compact && sidebarVisible) { setShowSidebar(false); sidebarButton.current?.focus() }
  }

  function report(reason: unknown) {
    if (reason instanceof RequestError && reason.status === 401) logoutRef.current()
    else setError(message(reason))
  }
  function open(id: string, keepDraft = false) {
    if (active.current !== id) {
      view.current = new ConversationView(); pending.current = undefined
      if (!keepDraft) { setDraft(''); setFileIds([]) }
    }
    active.current = id; select(id); setError(''); closeMobileHistory()
    history.replaceState(null, '', id ? '#' + id : location.pathname)
  }
  useEffect(() => {
    const lifetime = new AbortController()
    const options = { signal: lifetime.signal }
    api<{ items: Conversation[] }>('/sessions', options).then((data) => {
      if (lifetime.signal.aborted) return
      setList(data.items)
      if (!active.current && data.items[0]) open(data.items[0].sessionId)
    }).catch((reason: unknown) => { if (!lifetime.signal.aborted) report(reason) })
      .finally(() => { if (!lifetime.signal.aborted) setHistoryReady(true) })
    api<typeof knowledge>('/knowledge', options).then(setKnowledge).catch((reason: unknown) => {
      if (!lifetime.signal.aborted) report(reason)
    })
    return () => { lifetime.abort() }
  }, [identity])

  useEffect(() => {
    if (!selected) return
    const id = selected
    const lifetime = new AbortController()
    const current = view.current
    let ws: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = 400
    function connect() {
      const url = new URL('/cloud/api/follow', location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('sessionId', id)
      const socket = new WebSocket(url)
      ws = socket
      let processing = Promise.resolve()
      const isCurrent = () => !lifetime.signal.aborted && socket === ws
      socket.onmessage = (event) => {
        processing = processing.then(async () => {
          if (!isCurrent()) return
          const frame: unknown = JSON.parse(String(event.data))
          const previous = current.cursor
          const update = current.apply(frame)
          if (update === 'snapshot') {
            while (previous !== undefined && current.before !== undefined && current.before > previous + 1) {
              const page = await api<{ records: unknown[]; hasMore: boolean }>(
                `/sessions/${id}/history?throughSeq=${current.cursor}&beforeSeq=${current.before}`, { signal: lifetime.signal })
              if (!isCurrent()) return
              current.page(page.records, page.hasMore, false)
            }
            setOffline(false); delay = 400
          }
          if (!isCurrent()) return
          render(n => n + 1)
          if (update === 'refresh') await refresh()
        }).catch((reason: unknown) => { if (!lifetime.signal.aborted) { report(reason); socket.close() } })
      }
      socket.onclose = () => {
        if (lifetime.signal.aborted) return
        setOffline(true)
        void api('/sessions/' + id + '/history', { signal: lifetime.signal }).then(() => {
          if (!lifetime.signal.aborted) timer = setTimeout(connect, delay)
        }).catch((reason: unknown) => {
          if (lifetime.signal.aborted) return
          if (reason instanceof RequestError && (reason.status === 401 || reason.status === 404)) { setOffline(false); report(reason) }
          else timer = setTimeout(connect, delay)
        })
        delay = Math.min(10000, delay * 2)
      }
    }
    connect()
    return () => { lifetime.abort(); clearTimeout(timer); ws?.close() }
  }, [selected])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [selected, revision])

  async function create(keepDraft = false): Promise<string> {
    const { sessionId } = await api<{ sessionId: string }>('/sessions', { csrf: identity.csrf, body: {} })
    open(sessionId, keepDraft); await refresh()
    return sessionId
  }
  async function ensureSession(): Promise<string> {
    return active.current || create(true)
  }
  async function selectKnowledge(value: string): Promise<void> {
    const id = await ensureSession()
    await api('/sessions/' + id + '/knowledge', { csrf: identity.csrf, body: {
      mode: value === 'off' || value === 'all' ? value : 'selected', refs: [value],
    } })
    view.current.scope = value
    render(n => n + 1)
  }
  async function act(operation: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await operation() } catch (reason) { report(reason) } finally { setBusy(false) }
  }
  function send(event: SyntheticEvent<HTMLFormElement | HTMLTextAreaElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    void act(async () => {
      const id = await ensureSession()
      const previous = pending.current
      const message = JSON.stringify([text, fileIds])
      const requestId = previous?.session === id && previous.message === message ? previous.id : randomUUID()
      pending.current = { id: requestId, session: id, message }; setDraft(text)
      await api('/sessions/' + id + '/prompt', { csrf: identity.csrf, body: { text, requestId, ...(fileIds.length ? { fileIds } : {}) } })
      pending.current = undefined; setDraft(''); setFileIds([]); await refresh()
    })
  }
  const transcript = [...view.current.messages.values()].sort((a, b) => a.seq - b.seq)
  const current = view.current
  const welcome = historyReady && (!selected || current.cursor !== undefined)
    && !transcript.length && !current.live && !current.running && !current.interrupted
  const title = list.find(row => row.sessionId === selected)?.title || copy.assistant
  const toggleLabel = sidebarVisible ? copy.closeSidebar : copy.openSidebar
  const knowledgeLabel = current.scope === 'all' ? copy.all
    : knowledge.find(base => base.knowledgeRef === current.scope)?.displayName ?? copy.knowledge
  const sendLabel = pending.current && error ? copy.retry : copy.send
  const member = identity.member.displayName
  return <div className="cloud-shell" data-sidebar={sidebarVisible ? 'open' : 'closed'}
    onKeyDown={(event) => { if (event.key === 'Escape') closeMobileHistory() }}>
    <Tooltip label={toggleLabel} side="bottom" portal>
      <button className="cloud-sidebar-toggle" type="button" aria-label={toggleLabel} aria-expanded={sidebarVisible}
        aria-controls="cloud-sidebar" ref={sidebarButton} onClick={() => { setShowSidebar(!sidebarVisible) }}>
        <IconPanelLeftOutlineRegular size={18} />
      </button>
    </Tooltip>
    <aside id="cloud-sidebar" className="cloud-sidebar" ref={sidebar} hidden={!sidebarVisible}>
      <div className="cloud-brand"><WeWorkLogo size={32} /><span lang="en">{copy.brand}</span></div>
      <button className="cloud-new-chat" type="button" disabled={busy || !historyReady} onClick={() => void act(async () => { await create() })}>
        <IconNewChatOutlineRegular size={16} />{copy.newChat}</button>
      <h2 className="cloud-history-title">{copy.history}</h2>
      <nav className="cloud-history" aria-label={copy.history}>{list.map(row =>
        <button className="cloud-history-row" key={row.sessionId} type="button" disabled={busy} title={row.title || copy.newChat}
          aria-current={row.sessionId === selected ? 'page' : undefined} onClick={() => { open(row.sessionId) }}>
          <IconBriefcaseOutlineRegular size={16} /><span>{row.title || copy.newChat}</span>
        </button>)}</nav>
      <footer className="cloud-account"><span className="cloud-avatar" aria-hidden="true">{Array.from(member)[0]}</span>
        <span className="cloud-account-name" title={member}>{member}</span>
        <button type="button" disabled={busy} onClick={() => void act(async () => {
          await api('/logout', { csrf: identity.csrf, body: {} }); onLogout()
        })}>{copy.signOut}</button>
      </footer>
    </aside>
    <main className="cloud-main" data-welcome={welcome} hidden={compact && sidebarVisible}>
      {!welcome && <header className="cloud-chat-header"><h1>{title}</h1></header>}
      <div className="cloud-stage">
        <section className="cloud-thread" aria-label={copy.assistant}>
          {view.current.before !== undefined && <button className="cloud-earlier" type="button" disabled={busy} onClick={() => void act(async () => {
            const current = view.current
            if (current.before === undefined) return
            const page = await api<{ records: unknown[]; hasMore: boolean }>(`/sessions/${selected}/history?beforeSeq=${current.before}`)
            current.page(page.records, page.hasMore, false); render(n => n + 1)
          })}>{copy.earlier}</button>}
          {welcome && <Welcome name={member} />}
          {transcript.map(row => row.role === 'user'
            ? <article className="cloud-user" key={row.seq}><UserTextRun text={row.text} />{row.attachments?.map((name, i) =>
              <small className="dsh-file-chip" key={i}>{name}</small>)}</article>
            : <AssistantReply key={row.seq} text={row.text} />)}
          {view.current.live && <AssistantReply text={view.current.live} streaming />}
          {view.current.interrupted && <p role="status">{copy.interrupted}</p>}{!welcome && <div ref={end} />}
        </section>
        <form className="cloud-composer" onSubmit={send}>
          {error && <p role="alert">{error}</p>}{offline && <p role="status">{copy.offline}</p>}
          <textarea aria-label={copy.prompt} placeholder={copy.prompt} disabled={busy || !historyReady} value={draft}
            onChange={(event) => { setDraft(event.target.value) }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event) }} />
          <div className="cloud-actions">
            {identity.files.view && <div className="cloud-file-tool">
              <IconPlusOutlineRegular className="cloud-file-icon" size={17} />
              <ConversationFiles endpoint={selected ? '/cloud/api/sessions/' + selected + '/files' : ''}
                ensureEndpoint={async () => '/cloud/api/sessions/' + await ensureSession() + '/files'}
                credential={{ csrf: identity.csrf }} capability={identity.files} language={language}
                refreshKey={`${transcript.length}/${view.current.running}`} selected={fileIds} onSelect={setFileIds}
                disabled={busy || !historyReady} onBusy={setBusy} />
            </div>}
            <label className="cloud-knowledge"><IconDatabaseOutlineRegular size={16} />
              <span>{knowledgeLabel}</span>
              <IconChevronDownOutlineRegular size={12} />
              <select aria-label={copy.knowledge} value={view.current.scope} disabled={busy || !historyReady}
                onChange={(event) => { const value = event.currentTarget.value; void act(() => selectKnowledge(value)) }}>
                <option value="off">{copy.off}</option><option value="all">{copy.all}</option>
                {knowledge.map(base => <option key={base.knowledgeRef} value={base.knowledgeRef}>{base.displayName}</option>)}
              </select>
            </label>
            <div className="cloud-send-actions">
              {view.current.running && <Tooltip label={copy.stop} side="top" portal><button className="cloud-stop" type="button"
                aria-label={copy.stop} disabled={busy} onClick={() => void act(async () => {
                  await api('/sessions/' + selected + '/cancel', { csrf: identity.csrf, body: {} })
                })}><IconStopFillRegular size={16} /></button></Tooltip>}
              <Tooltip label={sendLabel} side="top" portal><button className="cloud-send" type="submit" aria-label={sendLabel}
                disabled={busy || !historyReady || !draft.trim()}><IconSendOutlineMedium size={18} /></button></Tooltip>
            </div>
          </div>
        </form>
      </div>
    </main>
  </div>
}

function AssistantReply({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return <article className="cloud-assistant"><div className="cloud-author"><WeWorkLogo size={25} />{copy.assistantName}</div>
    <MarkdownText text={text} streaming={streaming} labels={labels} /></article>
}

document.documentElement.lang = language
const root = document.getElementById('root')
if (root) createRoot(root).render(<CloudApp />)
