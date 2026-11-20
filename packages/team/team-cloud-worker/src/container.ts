/** One disposable, network-isolated Docker container per document job. */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { CloudFileError, type DocumentAction } from './protocol.ts'

/** Operator-provided container image and ceilings shared by the Host and the image. */
export interface ContainerLimits {
  /** Name or digest of an operator-built local document image. */
  image: string
  /** Maximum runtime of a document task in milliseconds. */
  timeoutMs: number
  /** Time allowed to confirm container removal, in milliseconds. */
  cleanupTimeoutMs: number
  /** Container memory ceiling in mebibytes. */
  memoryMiB: number
  /** Writable temporary filesystem size in mebibytes. */
  scratchMiB: number
  /** CPU quota expressed in logical cores. */
  cpu: number
  /** Maximum number of container processes. */
  pids: number
  /** Maximum size of a returned file in bytes. */
  maxFileBytes: number
}

const executeFile = promisify(execFile)

async function docker(args: string[], signal: AbortSignal, maxBuffer: number, input?: string): Promise<string> {
  const result = executeFile('docker', args, { signal, maxBuffer, encoding: 'utf8', windowsHide: true })
  const { child } = result
  // A failed launch can close stdin before the engine error reaches the caller.
  child.stdin?.on('error', () => child.kill())
  child.stdin?.end(input)
  return (await result).stdout
}

/** Run a bounded job with no host mounts, Docker socket or upstream credentials.
 * @param limits - deployment sandbox settings.
 * @param action - operation validated before dispatch.
 * @param inputs - named base64 content previously resolved under the owning Session.
 * @param signal - request cancellation or Host disposal.
 * @returns one validated output file in memory.
 */
export async function runContainer(
  limits: ContainerLimits, action: DocumentAction, inputs: readonly { name: string; data: string }[], signal: AbortSignal,
): Promise<Buffer> {
  signal.throwIfAborted()
  const name = 'dsh-cloud-task-' + randomUUID()
  const deadline = AbortSignal.timeout(limits.timeoutMs)
  const lifetime = AbortSignal.any([signal, deadline])
  const env: string[] = []
  for (const proxy of ['HTTP_PROXY', 'HTTPS_PROXY', 'FTP_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    env.push('--env', proxy + '=', '--env', proxy.toLowerCase() + '=')
  }
  const memory = String(limits.memoryMiB) + 'm'
  let created = false
  let createNeverStarted = false
  try {
    await docker(['create', '--pull=never', '--name', name, '--interactive', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges:true', '--user=65534:65534', '--log-driver=none', '--no-healthcheck',
      '--pids-limit', String(limits.pids), '--cpus', String(limits.cpu), '--memory', memory, '--memory-swap', memory,
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,mode=1777,size=' + String(limits.scratchMiB) + 'm', ...env, limits.image],
    lifetime, 65536)
    created = true
    const encodedLimit = Math.ceil(limits.maxFileBytes / 3) * 4
    const raw = await docker(['start', '--attach', '--interactive', name], lifetime, encodedLimit + 4096,
      JSON.stringify({ maxOutputBytes: limits.maxFileBytes, action, inputs }))
    const result: unknown = JSON.parse(raw)
    if (typeof result !== 'object' || result === null || !('name' in result) || result.name !== action.name
      || !('data' in result) || typeof result.data !== 'string' || result.data.length > encodedLimit) {
      throw new CloudFileError(422, 'invalid-worker-output', 'The task could not return the requested file.')
    }
    const bytes = Buffer.from(result.data, 'base64')
    if (bytes.length > limits.maxFileBytes || bytes.toString('base64') !== result.data) {
      throw new CloudFileError(422, 'invalid-worker-output', 'The task returned an invalid or oversized file.')
    }
    return bytes
  } catch (error) {
    createNeverStarted = !created && error instanceof Error && 'code' in error && error.code === 'ENOENT'
    signal.throwIfAborted()
    if (error instanceof CloudFileError) throw error
    if (deadline.aborted) throw new CloudFileError(504, 'document-task-timeout', 'The task exceeded its time limit.')
    throw created
      ? new CloudFileError(422, 'document-task-failed', 'The isolated task could not produce the requested file.')
      : new CloudFileError(503, 'worker-unavailable', 'The document worker or its configured local image is unavailable.')
  } finally {
    if (!createNeverStarted) {
      // A cancelled create may have reached the daemon before the CLI reported its ID.
      const cleanup = AbortSignal.timeout(limits.cleanupTimeoutMs)
      try {
        if (created || (await docker(['container', 'ls', '--all', '--quiet', '--filter', 'name=^/' + name + '$'], cleanup, 65536)).trim()) {
          await docker(['rm', '--force', '--volumes', name], cleanup, 65536)
        }
      } catch (error) {
        throw new CloudFileError(503, 'worker-cleanup-unconfirmed', 'The worker could not confirm container removal.', error)
      }
    }
  }
}
