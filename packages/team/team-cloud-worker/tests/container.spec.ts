/** Runs the published document protocol against a local operator-built OCI image. */
import { describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runContainer, type ContainerLimits } from '../src/container.ts'
import type { DocumentAction } from '../src/protocol.ts'

const image = process.env.DSH_CLOUD_WORKER_IMAGE
const limits: ContainerLimits = { image: image ?? '', timeoutMs: 30000, cleanupTimeoutMs: 10000,
  memoryMiB: 512, scratchMiB: 128, cpu: 1, pids: 96, maxFileBytes: 4194304 }
const run = (action: DocumentAction, files: Record<string, Buffer> = {}) => runContainer(limits, action,
  Object.entries(files).map(([name, data]) => ({ name, data: data.toString('base64') })), new AbortController().signal)

it('reports an unavailable worker when the container executable cannot start', async () => {
  const moduleUrl = new URL('../src/container.ts', import.meta.url).href
  const program = `import { runContainer } from ${JSON.stringify(moduleUrl)}
    try { await runContainer(${JSON.stringify(limits)}, { operation: 'command', command: 'wc', name: 'total.txt' }, [], new AbortController().signal) }
    catch (error) { process.stdout.write(error.code) }`
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '--eval', program],
    { env: { ...process.env, PATH: '' } })
  expect(stdout).toBe('worker-unavailable')
})

describe.skipIf(!image)('isolated cloud document image', () => {
  it.each([
    ['report.docx', '差旅报告', '# 杭州\n报销清单'],
    ['report.pptx', '差旅报告', '# 杭州\n报销清单'],
    ['report.xlsx', '差旅报告', '城市,说明\n杭州,报销清单'],
  ])('creates, reads and renders %s', async (name, title, content) => {
    const data = await run({ operation: 'office', name, title, content })
    expect(data.subarray(0, 2).toString()).toBe('PK')
    const input = { [name]: data }
    const text = await run({ operation: 'extract', name: 'extracted.txt', offset: 0, limit: 200 }, input)
    expect(text.toString()).toContain('报销清单')
    const pdf = await run({ operation: 'preview', name: 'preview.pdf' }, input)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const rendered = await run({ operation: 'extract', name: 'pdf-text.txt', offset: 0, limit: 500 }, { 'preview.pdf': pdf })
    expect(rendered.toString().replaceAll(/\s/gu, '')).toContain('杭州')
  }, 60000)

  it('processes selected files with restricted text commands and offline non-root Python', async () => {
    const sorted = await run({ operation: 'command', name: 'sorted.txt', command: 'sort' }, { 'input.txt': Buffer.from('b\na\n') })
    expect(sorted.toString()).toBe('a\nb\n')
    const code = [
      'from pathlib import Path', 'import json, os',
      'assert os.getuid() == 65534 and os.statvfs("/").f_flag & os.ST_RDONLY',
      'assert not Path("/var/run/docker.sock").exists()',
      'assert not any(r.split()[1] == "00000000" for r in Path("/proc/net/route").read_text().splitlines()[1:])',
      'assert not os.getenv("DSH_CLOUD_SERVICE_SECRET")',
      'Path("answer.txt").write_text(Path("sorted.txt").read_text().upper())',
    ].join('\n')
    const answer = await run({ operation: 'python', name: 'answer.txt', content: code }, { 'sorted.txt': sorted })
    expect(answer.toString()).toBe('A\nB\n')
  }, 60000)

  it('terminates an over-time job and accepts a later task', async () => {
    await expect(runContainer({ ...limits, timeoutMs: 1200 }, { operation: 'python', name: 'late.txt', content: 'import time; time.sleep(60)' },
      [], new AbortController().signal)).rejects.toMatchObject({ code: 'document-task-timeout' })
    expect((await run({ operation: 'python', name: 'next.txt', content: 'open("next.txt","w").write("ready")' })).toString()).toBe('ready')
  }, 30000)

  it('accepts a large input when the remaining output allowance is small', async () => {
    const data = Buffer.from('one\n'.repeat(2048)).toString('base64')
    const result = await runContainer({ ...limits, maxFileBytes: 64 },
      { operation: 'command', name: 'total.txt', command: 'wc' },
      [{ name: 'many-lines.txt', data }], new AbortController().signal)
    expect(result.toString().trim().split(/\s+/u)).toEqual(['2048', '2048', '8192'])
  }, 30000)
})
