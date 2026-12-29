import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { type SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse } from './mock-adapter.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

async function harness(adapter: MockAdapter): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, {})
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

describe('request preparation failures', () => {
  it('logs the human message when request preparation fails before any model request', async () => {
    const adapter = new MockAdapter([textResponse('unused')])
    const ctx = await harness(adapter)
    const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('request-error-unlogged-input'), agentOptions: { provider: 'mock', model: 'mock' } })
    let offline = true
    ctx.on('agent/request', (_request, next) => {
      if (offline) throw new Error('transport failed: refused (fetch failed)')
      return next()
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'keep me' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    const events = agent.session.snapshotEvents()
    expect(adapter.requests).toHaveLength(0)
    expect(events.filter(event => event.type === 'user/message')).toMatchObject([
      { data: { content: [{ type: 'text', text: 'keep me' }] } },
    ])
    expect(events.find(event => event.type === 'turn/end')).toMatchObject({
      data: { reason: { kind: 'error', error: { code: 'UNKNOWN' } } },
    })

    // The next request still leads with the system prompt, then carries the kept message.
    offline = false
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'again' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    const [sent] = adapter.requests
    expect(sent?.messages.map(message => message.role)).toEqual(['system', 'user', 'user'])
    expect(sent?.messages.slice(1).map(message => message.content)).toMatchObject([
      [{ text: 'keep me' }],
      [{ text: 'again' }],
    ])
  })

  it('keeps the existing system head when a later turn fails before its request', async () => {
    const adapter = new MockAdapter([textResponse('first')])
    const ctx = await harness(adapter)
    const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('request-error-later-turn'), agentOptions: { provider: 'mock', model: 'mock' } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'one' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    ctx.on('agent/request', () => {
      throw new Error('transport failed: refused (fetch failed)')
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'two' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    const events = agent.session.snapshotEvents()
    expect(events.filter(event => event.type === 'system/message')).toHaveLength(1)
    expect(events.filter(event => event.type === 'user/message')).toHaveLength(2)
  })
})
