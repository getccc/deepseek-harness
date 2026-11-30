/** The configured model catalog follows the key's presence, not whether a request could use the key. */
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { afterEach, assert, expect, it, vi } from 'vitest'
import * as ApiKey from '../src/index.ts'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.unstubAllEnvs()
})

async function boot(key: string): Promise<Context> {
  vi.stubEnv('DEEPSEEK_API_KEY', key)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(DeepSeekAuth)
  await ctx.plugin(ApiKey, {})
  return ctx
}

it.each(['sk-test', 'invalid\nheader'])('advertises configured models for a present API key: %j', async (key) => {
  const ctx = await boot(key)
  // A key no header can carry still registers the route; the request reports it.
  expect(await ctx.llm.listModels('deepseek-official')).toEqual(expect.arrayContaining([
    expect.objectContaining({ provider: 'deepseek-official', id: 'deepseek-flash' }),
  ]))
})

it('advertises no models while the API key is empty', async () => {
  const ctx = await boot('')
  await expect(ctx.llm.listModels('deepseek-official')).rejects.toMatchObject({ code: 'NO_ADAPTER' })
})

it('advertises a customized catalog for a present API key', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-api-key')
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(DeepSeekAuth)
  await ctx.plugin(ApiKey, { models: [{ id: 'configured-model' }] })
  expect(await ctx.llm.listModels('deepseek-official')).toEqual([
    expect.objectContaining({ provider: 'deepseek-official', id: 'configured-model' }),
  ])
})

it('names the Loader entry id in credential diagnostics, as product profiles mount the route', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'invalid\nheader')
  const ctx = new Context()
  try {
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(DeepSeekAuth)
    await ctx.plugin({
      name: ApiKey.name, inject: ApiKey.inject, Config: ApiKey.Config,
      apply: (inner: Context, config: ApiKey.Config) => {
        // The Loader attaches the entry before a plugin applies; product profiles use the id `llm-deepseek`.
        Object.defineProperty(inner.fiber, 'entry', { value: { options: { id: 'llm-deepseek' } } })
        return ApiKey.apply(inner, config)
      },
    }, {})
    expect(ctx.llm.listConfigurableProviders().map(entry => entry.settingsNs)).toEqual(['llm-deepseek'])
    const chunks = []
    for await (const chunk of ctx.llm.stream({
      provider: 'deepseek-official', model: 'deepseek-flash', messages: [],
    })) chunks.push(chunk)
    const finish = chunks.at(-1)
    assert(finish?.type === 'finish' && finish.reason.kind === 'error', 'expected the stream to finish with an error')
    expect(finish.reason.failure.code).toBe('INVALID_CREDENTIAL')
    expect(finish.reason.failure.message).toContain(
      'llm-deepseek: the API key resolved from DEEPSEEK_API_KEY contains characters no HTTP header can carry',
    )
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
})

it('connects its route id, key reference and deployment, so other DeepSeek consumers send its key to its origin', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'default-key')
  vi.stubEnv('ROUTE_KEY', 'fixture-api-key')
  const ctx = new Context()
  try {
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(DeepSeekAuth)
    const search = { consumer: 'web-test', accepts: ['api-key'], billing: 'api-key', destination: { path: '/v1/tools/search' } } as const
    const route = await ctx.plugin(ApiKey, { baseURL: 'https://route.deepseek.test/anthropic', apiKeyEnv: 'ROUTE_KEY' })
    expect(ctx.deepseekAuth.routeKind('deepseek-official')).toBe('api-key')
    expect(await ctx.deepseekAuth.authorize(search)).toEqual({
      kind: 'api-key', endpoint: 'https://route.deepseek.test/v1/tools/search', reference: 'ROUTE_KEY', headers: { authorization: 'Bearer fixture-api-key' },
    })
    vi.stubEnv('ROUTE_KEY', 'invalid\nheader')
    await expect(ctx.deepseekAuth.authorize(search)).rejects.toThrow('llm-deepseek-api-key: the API key resolved from ROUTE_KEY contains characters')
    await route.dispose()
    expect(ctx.deepseekAuth.routeKind('deepseek-official')).toBeUndefined()
    expect(await ctx.deepseekAuth.authorize(search)).toMatchObject({ endpoint: 'https://api.deepseek.com/v1/tools/search', reference: 'DEEPSEEK_API_KEY' })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
})

it('fails a model listing whose credential store cannot be read with the store\'s failure', async () => {
  const failure = new Error('credential store unreadable')
  const ctx = new Context()
  try {
    ctx.provide('credentials', {
      describe: async () => ({ configured: true }),
      resolve: () => Promise.reject(failure),
    } as never)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(DeepSeekAuth)
    await ctx.plugin(ApiKey, { models: [{ id: 'configured-model' }] })
    await expect(ctx.llm.listModels('deepseek-official')).rejects.toBe(failure)
  } finally {
    await ctx.fiber.dispose()
  }
})
