/** Node HTTP parsing and no-store JSON responses for the Team authentication endpoints. */
import type { IncomingMessage, ServerResponse } from 'node:http'

/** Read a bounded JSON object from a Team request.
 * @param req - incoming HTTP request.
 * @param limit - maximum body size in bytes.
 * @returns the decoded object or a reason suitable for a malformed-request response. */
export async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown> | string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.byteLength
    if (size > limit) return 'body too large'
    chunks.push(buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : 'body must be a JSON object'
  } catch {
    // A Runner that sent something unparsable gets the same answer as one that
    // sent the wrong shape: this is a wire boundary, and nothing beyond it runs.
    return 'body must be JSON'
  }
}

/** Write one non-cacheable JSON response.
 * @param res - response to complete.
 * @param status - HTTP status code.
 * @param body - value to encode. */
export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/** Read the bearer token a request presents, or undefined when it presents none. */
export function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization
  if (typeof header !== 'string') return undefined
  const [scheme, token, ...rest] = header.split(' ')
  return scheme?.toLowerCase() === 'bearer' && token !== undefined && token.length > 0 && rest.length === 0
    ? token
    : undefined
}
