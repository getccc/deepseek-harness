/** Catalog retrieval from an operator-configured snapshot or WeOntology Studio summary endpoint. */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { decodeCatalog, type OntologyCatalog } from './catalog.ts'
import { WeOntologyError } from './errors.ts'

/** Selected source with its resolved location and optional Studio credential. */
export type CatalogSource = {
  kind: 'snapshot'
  path: string
} | {
  kind: 'live'
  url: URL
  tokenEnv: string
}

/**
 * Read one complete catalog without writing to its source or following HTTP redirects.
 * @param source - Operator-selected catalog source.
 * @param maxBytes - Maximum decompressed UTF-8 input size.
 * @param timeoutMs - Deadline for retrieval.
 * @param signal - Caller cancellation.
 * @returns The catalog for this call.
 * @throws {WeOntologyError} If retrieval or decoding fails.
 */
export async function readCatalog(
  source: CatalogSource, maxBytes: number, timeoutMs: number, signal: AbortSignal,
): Promise<OntologyCatalog> {
  return decodeCatalog(await readDocument(source, maxBytes, timeoutMs, signal))
}

/**
 * Read one bounded UTF-8 document from a configured source.
 * @param source - Snapshot file or Studio URL.
 * @param maxBytes - Maximum decompressed input size.
 * @param timeoutMs - Deadline for retrieval.
 * @param signal - Caller cancellation.
 * @returns The complete document text.
 */
export async function readDocument(
  source: CatalogSource, maxBytes: number, timeoutMs: number, signal: AbortSignal,
): Promise<string> {
  const deadline = AbortSignal.timeout(timeoutMs)
  const readSignal = AbortSignal.any([signal, deadline])
  let text: string
  try {
    readSignal.throwIfAborted()
    const stream = source.kind === 'snapshot'
      ? await openSnapshot(source.path, maxBytes, readSignal)
      : await openLive(source, readSignal)
    text = await readText(stream, maxBytes)
    readSignal.throwIfAborted()
  } catch (cause) {
    signal.throwIfAborted()
    if (deadline.aborted) {
      throw new WeOntologyError('WEONTOLOGY_SOURCE_TIMEOUT', 'Reading the WeOntology catalog timed out. Check the configured source and try again.', { cause })
    }
    if (cause instanceof WeOntologyError) throw cause
    const message = source.kind === 'snapshot'
      ? 'Cannot read the WeOntology snapshot. Check the configured snapshot file and its permissions.'
      : 'Cannot reach WeOntology Studio. Check the configured URL and make sure Studio is running.'
    throw new WeOntologyError('WEONTOLOGY_SOURCE_UNAVAILABLE', message, { cause })
  }
  return text
}

async function openSnapshot(path: string, maxBytes: number, signal: AbortSignal): Promise<Readable> {
  const entry = await stat(path)
  signal.throwIfAborted()
  if (!entry.isFile()) throw new WeOntologyError('WEONTOLOGY_SOURCE_UNAVAILABLE', 'Set snapshotPath to a regular WeOntology ontology.json file.')
  if (entry.size > maxBytes) throw catalogTooLarge()
  return createReadStream(path, { end: maxBytes, signal })
}

async function openLive(source: Extract<CatalogSource, { kind: 'live' }>, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>> {
  const headers = new Headers({ accept: 'application/json' })
  const token = process.env[source.tokenEnv]
  if (token) headers.set('x-auth-token', token)
  const response = await fetch(source.url, { headers, redirect: 'error', signal })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    const unavailable = response.ok || response.status >= 500 || response.status === 408 || response.status === 429
    const code = unavailable ? 'WEONTOLOGY_SOURCE_UNAVAILABLE' : 'WEONTOLOGY_SOURCE_REJECTED'
    const hint = response.status === 401 || response.status === 403
      ? 'Check the Studio token and its access.'
      : 'Check the configured Studio URL and service status.'
    throw new WeOntologyError(code, `WeOntology Studio returned HTTP ${response.status}. ${hint}`)
  }
  return response.body
}

async function readText(stream: AsyncIterable<Uint8Array>, maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) throw catalogTooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes).toString('utf8')
}

function catalogTooLarge(): WeOntologyError {
  return new WeOntologyError('WEONTOLOGY_CATALOG_TOO_LARGE', 'The WeOntology catalog exceeds maxCatalogBytes. Export a smaller catalog or increase the configured limit.')
}
