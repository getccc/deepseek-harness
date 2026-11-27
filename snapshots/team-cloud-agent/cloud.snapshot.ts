/** Replay an employee Web prompt through the shipped cloud profile and its governed gateways. */
import { glob, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { deriveReplayScript, parseSessionLog, prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import { fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizedSystemPrompts, normalizedToolSchemas,
  normalizeSessionSnapshots, parseSessionFixtureName, redactSessionSnapshotIds, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames,
  sessionHeaderVersion, stabilizeFixtureMessageIds, stabilizeRefreshLog, tokenizeSessionFixtureCwd } from '@deepseek-ai/dsh-session-snapshot'
import { publicKb, startControlPlane, type FixtureDelta } from '../../apps/cli/tests/profiles/team-cloud-agent/tests/control-plane.ts'
import { request, result, signIn } from '../../apps/cli/tests/profiles/team-cloud-agent/tests/browser-client.ts'
import { startCloudHost } from '../../apps/cli/tests/profiles/team-cloud-agent/tests/profile-host.ts'

const scenario = join(import.meta.dirname, 'employee-knowledge')

function modelReplies(fixture: string): FixtureDelta[][] {
  return deriveReplayScript(parseSessionLog(fixture)).map(entry => {
    if (entry.kind !== 'chunks') throw new Error('The employee recording must contain completed model calls.')
    const frames: FixtureDelta[] = []
    for (const chunk of entry.chunks) {
      const role = frames.length ? {} : { role: 'assistant' }
      if (chunk.type === 'text-delta') frames.push({ delta: { ...role, content: chunk.text } })
      if (chunk.type === 'tool-call-delta') frames.push({ delta: { ...role, tool_calls: [{ index: chunk.index, id: chunk.id,
        type: 'function', function: { name: chunk.name, arguments: chunk.argumentsDelta } }] } })
      if (chunk.type === 'finish') frames.push({ delta: {}, finish: chunk.reason.kind === 'tool-calls' ? 'tool_calls' : 'stop' })
    }
    return frames
  })
}

/** Check the account attribution before replacing this fixture's two generated directory IDs. */
function employeeLog(raw: string, member: { orgId: string; principalId: string }): string {
  interface Source { principal?: { kind: string; orgId: string; principalId: string } }
  return raw.trimEnd().split('\n').map(line => {
    const row = JSON.parse(line) as { type: string; data?: { message?: { source?: Source }; inserted?: { source?: Source }[] } }
    const sources = row.type === 'user/message' ? [row.data?.message?.source]
      : row.type === 'agent/inbox/spliced' ? row.data?.inserted?.map(item => item.source) ?? [] : []
    for (const source of sources) {
      if (!source?.principal) continue
      expect(source.principal).toEqual({ kind: 'cloud-member', ...member })
      source.principal.orgId = '{{cloud-organization:1}}'
      source.principal.principalId = '{{cloud-employee:1}}'
    }
    return JSON.stringify(row)
  }).join('\n') + '\n'
}

it('employee-knowledge replays the submitted message, scoped search, answer and native Session history', async () => {
  const refresh = process.env.DSH_SNAPSHOT === 'refresh' || process.env.DSH_SNAPSHOT === 'record'
  const files = await readdir(scenario)
  const [name] = files.some(file => parseSessionFixtureName(file) !== undefined) ? sessionFixtureNames(files) : []
  if (!name && !refresh) throw new Error('The employee Session recording is missing.')
  const prior = name ? await readFile(join(scenario, name), 'utf8') : undefined
  const recorded = prior && parseSessionLog(prior).find(e => e.type === 'user/message' && e.data.source.kind === 'user')
  const prompt = recorded && recorded.type === 'user/message' ? recorded.data.content.find(p => p.type === 'text')?.text
    : 'Search for travel guidance in the employee handbook and quote the policy.'
  if (!prompt) throw new Error('The employee recording needs one text prompt.')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-cloud-recording-')))
  let cp: Awaited<ReturnType<typeof startControlPlane>> | undefined
  let host: Awaited<ReturnType<typeof startCloudHost>> | undefined
  try {
    cp = await startControlPlane(root, prior ? { replay: modelReplies(prior) } : {})
    await cp.ctx.accessControl.grantType(cp.staff, 'cloud_tool', 'cloud.files.list')
    const home = join(root, 'home')
    host = await startCloudHost(home, cp.origin, [join(scenario, 'cordis.snapshot.yml')])
    const origin = host.origin
    const login = await signIn(origin, 'alice')
    const { member } = await result<{ member: { orgId: string; principalId: string } }>(await request(origin, '/cloud/api/me', login))
    const { sessionId } = await result<{ sessionId: string }>(await request(origin, '/cloud/api/sessions', { ...login, body: {} }))
    const path = '/cloud/api/sessions/' + sessionId
    await result(await request(origin, path + '/knowledge', { ...login, body: { mode: 'selected', refs: [publicKb] } }))
    await result(await request(origin, path + '/prompt', { ...login, body: { requestId: 'employee-travel-question', text: prompt } }))
    await expect.poll(async () => {
      const page = await result<{ records: { event: { type: string } }[] }>(await request(origin, path + '/history', login))
      return page.records.some(row => row.event.type === 'turn/end')
    }, { timeout: 15000 }).toBe(true)
    expect(cp.calls).toHaveLength(2)
    expect(cp.calls[0]?.tools).toEqual(expect.arrayContaining(['knowledge_search', 'list_session_files']))
    expect(cp.calls[1]?.text).toContain('Published travel guidance')
    expect(cp.calls[1]?.text).not.toContain('Internal records')
    await host.close()
    host = undefined
    const files = await Array.fromAsync(glob('**/session.v*.jsonl', { cwd: join(home, 'cloud', 'sessions') }))
    expect(files).toHaveLength(1)
    const live = employeeLog(await readFile(join(home, 'cloud', 'sessions', files[0]!), 'utf8'),
      { orgId: member.orgId, principalId: member.principalId })
    expect(fixtureContext(live).cwd).toBe(join(home, 'cloud', 'workspaces', sessionId))
    const raw = tokenizeSessionFixtureCwd(live)
    const context = fixtureContext(raw)
    const prompts = normalizedSystemPrompts(raw, context)
    const schemas = normalizedToolSchemas(raw, context)
    const promptText = formatSystemPromptSnapshot(prompts[0]!, prompts.slice(1))
    const schemaText = formatToolSchemasSnapshot(schemas[0]!, schemas.slice(1))
    const target = join(scenario, sessionFixtureName(0, sessionHeaderVersion(raw, 'employee recording')))
    if (refresh) {
      const stable = prior ? stabilizeRefreshLog(raw, prior, [
        { from: context.cwd, to: fixtureContext(prior).cwd }, { from: sessionId, to: '{{session:1}}' },
      ], context) : raw
      const stored = scrubSessionSnapshot(prepareSessionSnapshotFixtureForComparison(tokenizeSessionFixtureCwd(stable)))
      const [fixture] = redactSessionSnapshotIds(stabilizeFixtureMessageIds([stored], [prior ?? '']))
      await writeFile(target, fixture!)
      await writeFile(join(scenario, 'system-prompt.expected.md'), promptText)
      await writeFile(join(scenario, 'tool-schemas.expected.json'), schemaText)
    }
    const selected = refresh ? target : join(scenario, name!)
    const expected = await readFile(selected, 'utf8')
    expect(sessionHeaderVersion(raw, 'recorded employee session')).toBe(sessionHeaderVersion(expected, selected))
    expect(normalizeSessionSnapshots([raw], context, { nativeWriterOutput: true }))
      .toEqual(normalizeSessionSnapshots([expected], fixtureContext(expected), { nativeWriterOutput: true }))
    expect(promptText).toBe(await readFile(join(scenario, 'system-prompt.expected.md'), 'utf8'))
    expect(schemaText).toBe(await readFile(join(scenario, 'tool-schemas.expected.json'), 'utf8'))
  } finally {
    try { await host?.close() } finally {
      try { await cp?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  }
}, 60000)
