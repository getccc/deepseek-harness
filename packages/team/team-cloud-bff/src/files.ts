/** Member and Chatbox file requests after the caller has established Session ownership. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { fileId } from '@deepseek-ai/dsh-team-cloud-worker/protocol'
import { sendTeamJson } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import { CloudRefusal } from './authority.ts'

/** File actions exposed by the effective tool permissions of an application or employee. */
export interface FileAccess { upload: boolean; view: boolean }

/** Derive browser file actions from the granted Agent tools.
 * @param tools - tool identifiers effective for this identity.
 * @returns whether the UI can list deliverables and upload inputs.
 */
export function fileAccess(tools: readonly string[]): FileAccess {
  const upload = ['read_session_file', 'process_file_python', 'process_text_command'].some(tool => tools.includes(tool))
  return { upload, view: upload || tools.includes('list_session_files') || tools.includes('create_office_file') }
}

/** Admit one cloud prompt, including any Session-scoped files, and persist its receipt before replying.
 * @param ctx - cloud Host.
 * @param session - previously authorized Session.
 * @param body - browser prompt.
 * @param access - current file capability.
 * @param admit - native prompt admission for the same Session.
 * @returns the native admission result after the Session checkpoint.
 */
export async function withPromptFiles(ctx: Context, session: SessionId, body: Record<string, unknown>, access: FileAccess,
  admit: (content: PromptContentPart[]) => Promise<unknown>): Promise<unknown> {
  if (typeof body.text !== 'string' || !body.text.trim()) throw new CloudRefusal(400, 'invalid-request')
  const content: PromptContentPart[] = [{ type: 'text', text: body.text }]
  async function accept(): Promise<unknown> {
    const result = await admit(content)
    const live = ctx.sessions.get(session)
    if (!live || !await ctx.sessions.flush(live)) throw new CloudRefusal(503, 'session-checkpoint-unavailable')
    return result
  }
  if (body.fileIds === undefined) return accept()
  if (!Array.isArray(body.fileIds) || body.fileIds.length > ctx.cloudFiles.config.maxInputFiles
    || new Set(body.fileIds).size !== body.fileIds.length) throw new CloudRefusal(400, 'invalid-input-files')
  if (!body.fileIds.length) return accept()
  if (!access.upload) throw new CloudRefusal(403, 'files-not-allowed')
  const files = body.fileIds.map(value => ctx.cloudFiles.resolve(session, fileId(value)))
  const owner = await ctx.sessionController.resolveAgent(session)
  if ('error' in owner) throw owner.error
  using staged = ctx.fileUploads.stageStoredFiles(owner.agent, files)
  for (const receiptId of staged.receipts) content.push({ type: 'file', receiptId })
  return await accept()
}

/** Serve an authorized collection or file response with no transport-level blob identity.
 * @param ctx - cloud Host.
 * @param session - authorized Session.
 * @param path - route below the Session or application, beginning with files.
 * @param access - effective browser actions.
 * @param req - raw incoming request.
 * @param res - response owned here.
 * @param signal - request lifetime.
 */
export async function serveFiles(ctx: Context, session: SessionId, path: string, access: FileAccess,
  req: IncomingMessage, res: ServerResponse, signal: AbortSignal): Promise<void> {
  if (!access.view) throw new CloudRefusal(403, 'files-not-allowed')
  if (path === 'files') {
    if (req.method === 'GET') { sendTeamJson(res, 200, { items: ctx.cloudFiles.list(session) }); return }
    if (req.method !== 'POST') throw new CloudRefusal(405, 'method-not-allowed')
    if (!access.upload) throw new CloudRefusal(403, 'files-not-allowed')
    if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream') throw new CloudRefusal(415, 'binary-upload-required')
    const rawName = req.headers['x-dsh-filename']
    const key = req.headers['x-dsh-upload-id']
    if (typeof rawName !== 'string' || typeof key !== 'string') throw new CloudRefusal(400, 'invalid-upload')
    let name: string
    try { name = decodeURIComponent(rawName) } catch { throw new CloudRefusal(400, 'invalid-file-name') }
    const length = req.headers['content-length']
    const result = await ctx.cloudFiles.upload(session, key, name, req, length === undefined ? undefined : Number(length), signal)
    req.resume()
    sendTeamJson(res, 200, result); return
  }
  const match = /^files\/([^/]+)\/(download|preview)$/u.exec(path)
  if (!match || !match[1]) throw new CloudRefusal(404, 'file-unavailable')
  if (req.method !== 'GET') throw new CloudRefusal(405, 'method-not-allowed')
  const id = fileId(match[1])
  const preview = match[2] === 'preview'
  const file = preview ? await ctx.cloudFiles.preview(session, id, signal)
    : { ...ctx.cloudFiles.download(session, id, signal), mediaType: 'application/octet-stream' }
  const encoded = encodeURIComponent(file.name).replace(/['()*]/gu, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
  res.writeHead(200, {
    'content-type': file.mediaType, 'content-length': file.bytes, 'cache-control': 'no-store',
    'content-security-policy': "sandbox; default-src 'none'", 'x-content-type-options': 'nosniff',
    'content-disposition': (preview ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encoded,
  })
  await pipeline(Readable.from(file.data), res, { signal })
}
