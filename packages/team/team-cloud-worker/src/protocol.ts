/** Session file identifiers, browser metadata and the isolated document task protocol. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Opaque file address valid only inside the owning Session. */
export type CloudFileId = Branded<'CloudFileId'>

/** File information an authorized client or model may see. */
export interface CloudFile {
  fileId: CloudFileId
  name: string
  bytes: number
  origin: 'upload' | 'generated'
}

/** Fixed programs supported by the restricted text command task. */
export const TEXT_COMMANDS = ['wc', 'sort', 'uniq', 'head', 'tail'] as const

/** A task receives only the explicitly selected Session files in a temporary directory. */
export type DocumentAction =
  | { operation: 'office'; name: string; title: string; content: string }
  | { operation: 'python'; name: string; content: string }
  | { operation: 'command'; name: string; command: typeof TEXT_COMMANDS[number] }
  | { operation: 'extract'; name: string; offset: number; limit: number }
  | { operation: 'preview'; name: string }

/** Safe status and stable failure identifier for a file request or Agent tool. */
export class CloudFileError extends HarnessError {
  constructor(readonly status: number, code: string, message: string, cause?: unknown) {
    super(message, code, cause === undefined ? undefined : { cause })
  }
}

/** Parse the public file identifier before storage or job access.
 * @param value - untrusted path segment or tool argument.
 * @returns a Session-local file identifier.
 */
export function fileId(value: unknown): CloudFileId {
  if (typeof value !== 'string' || !/^file-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)) {
    throw new CloudFileError(404, 'file-unavailable', 'This file is unavailable in this conversation.')
  }
  return value as CloudFileId
}

/** Require a single portable filename usable by both the content store and the Worker.
 * @param value - decoded upload or output name.
 * @returns the validated name.
 */
export function fileName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.startsWith('.') || value !== value.trim()
    || value.endsWith('.') || Buffer.byteLength(value) > 200 || /[\\/<>"|:*?\u0000-\u001f\u007f]/u.test(value)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(value)) {
    throw new CloudFileError(400, 'invalid-file-name', 'Choose a filename without folders or reserved characters.')
  }
  return value
}
