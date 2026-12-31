/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list, and the layer must move the
 * Team Runner off the port `dsh web` already defaults to.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'

const root = fileURLToPath(new URL('..', import.meta.url))

interface PatchRow {
  id?: string
  name?: string
  config?: Record<string, unknown>
  inject?: string[]
  disabled?: boolean
  insert?: PatchRow[]
}

function patchRows(): PatchRow[] {
  const parsed = parseEntryYaml(
    readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'),
  )
  if (!Array.isArray(parsed)) throw new TypeError('team patch must parse to a patch list')
  return parsed as PatchRow[]
}

describe('dsh-team bundle', () => {
  it('takes the packaged PTC files from the carrier while leaving ordinary Node launches unchanged', () => {
    const row = patchRows().find(candidate => candidate.id === 'ptc-runtime')
    const expression = (row?.config?.['launch'] as { __jsExpr: string }).__jsExpr
    expect(evaluate({ process: { env: {} } }, expression)).toBeUndefined()
    expect(evaluate({ process: { env: { DSH_TEAM_PTC_NODE: '/app/node', DSH_TEAM_PTC_BOOTSTRAP: '/app/process.mjs' } } }, expression))
      .toEqual({ kind: 'node-script', executable: '/app/node', bootstrapPath: '/app/process.mjs' })
    expect(evaluate({ process: { env: { DSH_TEAM_PTC_NODE: '/app/node' } } }, expression))
      .toEqual({ kind: 'node-script', executable: '/app/node', bootstrapPath: '' })
  })
  it('starts with the current welcome notice acknowledged', () => {
    // Upstream bumps the notice version to show it to everyone again; a stale
    // seed would put a developer-facing dialog in front of every member.
    const source = readFileSync(
      resolve(root, '../../client/ui-settings-models/src/onboarding-copy.ts'),
      'utf8',
    )
    const current = /WELCOME_NOTICE_VERSION = '([^']+)'/u.exec(source)?.[1]
    expect(current).toBeDefined()
    const row = patchRows().find(candidate => candidate.id === 'ui-settings-general')
    expect(row?.config?.['welcomeNoticeVersion']).toBe(current)
  })

  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { dsh?: { bundle?: { patch?: string } } }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(Array.isArray(patchRows())).toBe(true)
  })

  it('separates the rows it overrides from the plugins it adds', () => {
    for (const row of patchRows()) {
      if (row.insert === undefined) {
        // An override targets a row an earlier layer inserted, so it names an
        // id and never a plugin: naming one would silently create a new row
        // instead of replacing the intended config.
        expect(row.name).toBeUndefined()
        expect(row.id).toBeTypeOf('string')
        continue
      }
      // An insert is new, so every row in it names both.
      for (const inserted of row.insert) {
        expect(inserted.id).toBeTypeOf('string')
        expect(inserted.name).toBeTypeOf('string')
      }
    }
  })

  it('adds the team account, local login, and company model transport', () => {
    const inserted = new Map(patchRows().flatMap(row => row.insert ?? [])
      .map(row => [row.id as string, row.name as string]))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    for (const [id, name] of [
      ['team-account-client', '@deepseek-ai/dsh-team-account-client'],
      ['team-local-login', '@deepseek-ai/dsh-team-local-login'],
      ['llm-http-transport', '@deepseek-ai/dsh-llm-http-transport-team'],
    ] as const) {
      expect(inserted.get(id), id).toBe(name)
      expect(manifest.dependencies ?? {}, id).toHaveProperty(name)
    }
  })

  it('inherits the Plugins page and enables More menus', () => {
    const patch = patchRows()
    expect(patch.find(row => row.id === 'ui-plugin-manager')?.disabled).not.toBe(true)
    expect(patch.find(row => row.id === 'entry-customization')?.disabled).toBe(false)
  })

  it('sends web search through the Control Plane and keeps fetch local', () => {
    // The base row selects the member's own DeepSeek key; a Team Runner
    // searches with the company credential the Control Plane holds instead.
    const patch = patchRows()
    expect(patch.find(row => row.id === 'web')?.config).toEqual({ searchProvider: 'team', fetchProvider: 'http' })
    expect(patch.find(row => row.id === 'ui-web-access')?.disabled).toBe(true)
    const inserted = new Map(patch.flatMap(row => row.insert ?? []).map(row => [row.id as string, row.name as string]))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    expect(inserted.get('web-search-team')).toBe('@deepseek-ai/dsh-web-search-team')
    expect(manifest.dependencies ?? {}).toHaveProperty('@deepseek-ai/dsh-web-search-team')
  })

  it('adds every half of private knowledge, so no surface is mounted without the one it needs', () => {
    // The picker is useless without the Remote that answers it, the Remote
    // without the transport that reaches the Control Plane, and the transport
    // without the tool that spends it: this layer is where all four meet.
    const inserted = new Map(patchRows().flatMap(row => row.insert ?? [])
      .map(row => [row.id as string, row.name as string]))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    for (const [id, name] of [
      ['knowledge', '@deepseek-ai/dsh-knowledge-team'],
      ['tool-knowledge', '@deepseek-ai/dsh-tool-knowledge'],
      ['api-knowledge-controller', '@deepseek-ai/dsh-api-knowledge-controller'],
      ['client-ui-knowledge', '@deepseek-ai/dsh-client-ui-knowledge'],
      ['client-ui-knowledge-panels', '@deepseek-ai/dsh-client-ui-knowledge-panels'],
    ] as const) {
      expect(inserted.get(id), id).toBe(name)
      expect(manifest.dependencies ?? {}, id).toHaveProperty(name)
    }
  })

  it('leaves BI analysis to separately installed connectors', () => {
    const rows = patchRows().flatMap(row => row.insert ?? [])
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    for (const name of [
      '@deepseek-ai/dsh-bi-team', '@deepseek-ai/dsh-tool-bi',
      '@deepseek-ai/dsh-api-bi-controller', '@deepseek-ai/dsh-client-ui-bi',
      '@wework/webi-charts',
    ]) {
      expect(rows, name).not.toContainEqual(expect.objectContaining({ name }))
      expect(manifest.dependencies, name).not.toHaveProperty(name)
    }
  })

  it('keeps all four GMO modules available but inactive until the member enables the plugin', () => {
    const inserted = new Map(patchRows().flatMap(row => row.insert ?? [])
      .map(row => [row.id, row]))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    for (const [id, name] of [
      ['gmo', '@deepseek-ai/dsh-gmo-team'],
      ['tool-gmo', '@deepseek-ai/dsh-tool-gmo'],
      ['api-gmo-controller', '@deepseek-ai/dsh-api-gmo-controller'],
      ['client-ui-gmo', '@deepseek-ai/dsh-client-ui-gmo'],
    ] as const) {
      expect(inserted.get(id), id).toMatchObject({ name, disabled: true })
      expect(manifest.dependencies ?? {}, id).toHaveProperty(name)
    }
    expect(inserted.get('tool-gmo')?.config).toBeUndefined()
    expect(manifest.dependencies).not.toHaveProperty('@wework/gmo-supply-chain')
  })

  it('opens a clean local login entry instead of a process-token URL', () => {
    const patch = patchRows()
    const runtime = patch.find(row => row.id === 'web-runtime')
    expect(runtime?.config?.['entryPath']).toBe('/team/open')
    expect(patch.find(row => row.id === 'agent-default-model')?.config).toEqual({
      provider: 'built-in',
      model: 'deepseek-v4-flash',
    })
    expect(patch.find(row => row.id === 'llm-deepseek')?.inject).toEqual(['llmHttpTransport'])
  })

  it('honors the selected company reasoning effort and budgets a million-token window', () => {
    const config = patchRows().find(row => row.id === 'llm-deepseek')?.config
    expect(config).toMatchObject({ disableBuiltInThinking: false, defaultContextWindow: 1_000_000 })
    const expression = (config?.['builtInImplicitThinkingModels'] as { __jsExpr: string }).__jsExpr
    expect(evaluate({ process: { env: {} } }, expression)).toEqual([])
    const env = { DSH_TEAM_IMPLICIT_THINKING_MODELS: 'test-model,other' }
    expect(evaluate({ process: { env } }, expression)).toEqual(['test-model', 'other'])
  })

  it('retries a stream the upstream model closed without [DONE], beside the default transient codes', () => {
    const policy = patchRows().find(row => row.id === 'llm-deepseek')?.config?.['retryPolicy']
    expect(policy).toEqual({
      mode: 'normal',
      maxRetries: 8,
      backoff: { initialDelayMs: 2000, maxDelayMs: 15000, jitterRatio: 0.2 },
      retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED'],
    })
  })

  it('sends model requests without the Session log the base row uploads by default', () => {
    expect(patchRows().find(row => row.id === 'session-log-deepseek')?.config).toEqual({ enabled: false })
  })

  it('leaves the company and the version unnamed, so a Runner nobody configured does not bind', () => {
    // A Runner that guessed its Control Plane would send a public key to a
    // stranger, and one that invented a version would put a wrong fact in
    // front of the administrator reading the device list.
    const client = patchRows().flatMap(row => row.insert ?? [])
      .find(row => row.id === 'team-account-client')
    expect(client?.config).not.toHaveProperty('controlPlaneUrl')
    expect(client?.config).not.toHaveProperty('runnerVersion')
  })

  it('points the callback at the same loopback port the Runner binds', () => {
    // The address is bound into every authorization code and compared on
    // redemption, so a callback naming another port is a binding that always
    // fails at the last step.
    const client = patchRows().flatMap(row => row.insert ?? [])
      .find(row => row.id === 'team-account-client')
    const expression = (client?.config?.['callbackUri'] as { __jsExpr: string }).__jsExpr
    expect(evaluate({ ctx: { webStartup: {} } }, expression)).toBe('http://127.0.0.1:3090/team/callback')
    expect(evaluate({ ctx: { webStartup: { port: 4200 } } }, expression))
      .toBe('http://127.0.0.1:4200/team/callback')
  })

  it('defaults the Team Runner to a port dsh web does not already claim', () => {
    const webserver = patchRows().find(row => row.id === 'webserver')
    expect(webserver).toBeDefined()
    // `dsh web` composes `?? 3080`; a Team Runner is a background service that
    // must coexist with it, so the two defaults may never converge.
    const expression = (webserver!.config!['port'] as { __jsExpr: string }).__jsExpr
    const port: unknown = evaluate({ ctx: { webStartup: {} } }, expression)
    expect(port).toBe(3090)
    expect(port).not.toBe(3080)
  })

  it('keeps --port authoritative over the composed default', () => {
    const webserver = patchRows().find(row => row.id === 'webserver')!
    const expression = (webserver.config!['port'] as { __jsExpr: string }).__jsExpr
    expect(evaluate({ ctx: { webStartup: { port: 8080 } } }, expression)).toBe(8080)
  })

  it('restates every webserver config key it owns, because a patch replaces the whole config', () => {
    const webserver = patchRows().find(row => row.id === 'webserver')!
    expect(Object.keys(webserver.config!).sort()).toEqual([
      'compression',
      'compressionLevel',
      'compressionThresholdBytes',
      'host',
      'port',
    ])
  })
})
