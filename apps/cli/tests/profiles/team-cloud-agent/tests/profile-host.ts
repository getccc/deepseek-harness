/** Start an isolated shipped team profile and await the address actually bound by its listener. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { cloudSecret } from './control-plane.ts'

const repo = fileURLToPath(new URL('../../../../../..', import.meta.url))

export async function startProfile(profile: string, home: string, vars: NodeJS.ProcessEnv, patches: readonly string[], ready: RegExp) {
  const env = { ...process.env, DSH_CLOUD_PUBLIC_ORIGIN: undefined, ...vars, DSH_HOME: home }
  const entry = process.env.DSH_EXAMPLE_MODE === 'lib' ? ['apps/cli/lib/bin.js'] : ['--import', 'tsx/esm', 'apps/cli/src/bin.ts']
  const host = spawn(process.execPath, [...entry, '--profile', profile, ...patches.flatMap(path => ['--patch', path])], {
    cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const terminal = once(host, 'close')
  const lines = createInterface({ input: host.stdout })
  let diagnostic = ''
  host.stderr.on('data', (chunk) => { diagnostic = (diagnostic + String(chunk)).slice(-5000) })
  async function close(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    lines.close()
    if (host.exitCode === null && host.signalCode === null) host.kill(signal)
    const deadline = setTimeout(() => host.kill('SIGKILL'), 5000)
    try { await terminal } finally { clearTimeout(deadline) }
  }
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => { reject(new Error(profile + ' readiness timed out. ' + diagnostic)) }, 30000)
      terminal.then(() => { clearTimeout(timeout); reject(new Error(profile + ' exited. ' + diagnostic)) }, reject)
      lines.on('line', (line) => {
        const found = ready.exec(line)?.[1]
        if (found) { clearTimeout(timeout); resolve(found) }
        else diagnostic = (diagnostic + line + '\n').slice(-5000)
      })
    })
    return { origin, close }
  } catch (error) {
    await close()
    throw error
  }
}

export function startCloudHost(home: string, control: string, patches: readonly string[] = []) {
  return startProfile('team-cloud-agent', home, { DSH_CLOUD_PORT: '0', DSH_CLOUD_CONTROL_PLANE: control,
    DSH_CLOUD_SERVICE_SECRET: cloudSecret, DSH_CLOUD_MODEL: 'staff-model' }, patches,
  /^dsh team-cloud-agent: (http:\/\/127\.0\.0\.1:\d+)\/cloud\/$/u)
}
