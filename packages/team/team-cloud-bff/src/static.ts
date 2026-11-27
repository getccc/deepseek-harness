/** Serve the cloud entry from the shared Web build on the isolated listener. */
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { serveStatic } from '@deepseek-ai/dsh-host-frontend-static'
import type {} from '@deepseek-ai/dsh-host-webserver'

/** Mount the member UI and its compiled assets under the browser cookie path.
 * @param ctx - cloud ingress Context.
 * @returns removal of the static route. */
export function installWeb(ctx: Context): () => void {
  const index = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-web-frontend/dist/cloud.html')
  return ctx.webServer.register({ kind: 'prefix', path: '/cloud', auth: 'anonymous', resource: async (request) => {
    const url = new URL(request.url)
    if (url.pathname === '/cloud') return new Response(null, { status: 308, headers: { location: '/cloud/' } })
    url.pathname = url.pathname.slice('/cloud'.length)
    if (url.pathname !== '/' && !url.pathname.startsWith('/assets/')) return new Response(null, { status: 404 })
    return serveStatic(
      new Request(url, { method: request.method, headers: request.headers, signal: request.signal }),
      dirname(index), index, url.pathname === '/' ? html => html : undefined,
    )
  } })
}

/** Serve only the embeddable application page and its compiled assets.
 * @param ctx - isolated public Web service.
 * @returns disposer of the Chatbox page route. */
export function installChatbox(ctx: Context): () => void {
  const index = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-team-chatbox/dist/index.html')
  return ctx.webServer.register({ kind: 'prefix', path: '/chatbox', auth: 'anonymous', resource: async (request) => {
    const url = new URL(request.url)
    if (/^\/chatbox\/app-[a-f0-9-]{36}\/?$/u.test(url.pathname)) url.pathname = '/'
    else if (url.pathname.startsWith('/chatbox/assets/')) url.pathname = url.pathname.slice('/chatbox'.length)
    else return new Response(null, { status: 404 })
    return serveStatic(
      new Request(url, { method: request.method, headers: request.headers, signal: request.signal }),
      dirname(index), index, url.pathname === '/' ? html => html : undefined,
    )
  } })
}
