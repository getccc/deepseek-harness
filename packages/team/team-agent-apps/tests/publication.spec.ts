import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { OrgId } from '@deepseek-ai/dsh-account-store'
import Accounts from '@deepseek-ai/dsh-account-store-sqlite'
import Access from '@deepseek-ai/dsh-access-control-sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Apps from '../src/index.ts'
import { isApplicationDefinition, type ApplicationDefinition } from '../src/protocol.ts'

const draft: ApplicationDefinition = { title: 'Travel desk', instructions: 'Answer from the published travel policy.',
  modelRef: 'company-v4', knowledgeRefs: ['faq'], tools: ['knowledge_search'], skills: [] }
let ctx: Context
let root: string
let org: OrgId
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-agent-apps-'))
  ctx = new Context()
  await ctx.plugin(Accounts, { path: ':memory:' }).await()
  await ctx.plugin(Access, { path: ':memory:' }).await()
  await ctx.plugin(Apps, { path: join(root, 'apps.sqlite'), busyTimeoutMs: 500,
    visitorTtlMs: 60000, previewTtlMs: 60000, maxActiveVisitsPerApp: 4 }).await()
  org = (await ctx.accountStore.createOrganization('ACME')).id
})
afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
})

it('separates a one-use draft preview from publications and pins old visits across edits and rollback', async () => {
  const role = await ctx.accessControl.createRole({ orgId: org, name: 'FAQ readers' })
  const app = await ctx.agentApps.create(org, role.id, draft)
  expect(() => ctx.agentApps.open(org, app.appId)).toThrow('application-unavailable')
  const preview = ctx.agentApps.preview(org, app.appId, app.generation)
  const trial = ctx.agentApps.open(org, app.appId, preview.ticket)
  expect(trial.visit.preview).toBe(true)
  expect(() => ctx.agentApps.open(org, app.appId, preview.ticket)).toThrow('preview-unavailable')
  const first = ctx.agentApps.publish(org, app.appId, app.generation)
  const original = ctx.agentApps.open(org, app.appId)
  const revised = ctx.agentApps.save(org, app.appId, first.generation, { ...draft, instructions: 'New policy.' })
  expect(() => ctx.agentApps.publish(org, app.appId, first.generation)).toThrow('application-changed')
  const second = ctx.agentApps.publish(org, app.appId, revised.generation)
  const newer = ctx.agentApps.open(org, app.appId)
  expect(ctx.agentApps.resolve(original.accessToken)?.definition).toEqual(draft)
  expect(newer.visit.definition.instructions).toBe('New policy.')
  const rollback = ctx.agentApps.publish(org, app.appId, second.generation, 1)
  expect(rollback.releases).toEqual([2, 1])
  expect(ctx.agentApps.open(org, app.appId).visit.definition).toEqual(draft)
  expect(ctx.agentApps.resolve(newer.accessToken)?.version).toBe(2)
  expect(trial.visit.visitorId).not.toBe(original.visit.visitorId)
  expect(() => ctx.agentApps.open(org, app.appId)).toThrow('application-capacity')
  ctx.agentApps.end(trial.accessToken)
  expect(ctx.agentApps.open(org, app.appId).visit.preview).toBe(false)
})

it('uses the current role of an application without issuing a sign-in account and revokes visits durably on suspension', async () => {
  const role = await ctx.accessControl.createRole({ orgId: org, name: 'Model operators' })
  const resource = await ctx.accessControl.registerResource({ orgId: org, type: 'model', externalRef: draft.modelRef, displayName: draft.modelRef })
  const grant = await ctx.accessControl.grantResource(role.id, resource.id, 'model.invoke')
  const app = await ctx.agentApps.create(org, role.id, draft)
  const release = ctx.agentApps.publish(org, app.appId, app.generation)
  const access = ctx.agentApps.open(org, app.appId)
  expect(await ctx.accountStore.getUser(app.serviceId)).toBeUndefined()
  const request = { orgId: org, principalId: app.serviceId, action: 'model.invoke', resourceType: 'model', resourceId: draft.modelRef }
  expect((await ctx.accessControl.authorize(request)).allowed).toBe(true)
  await ctx.accessControl.revokeGrant(grant)
  expect((await ctx.accessControl.authorize(request)).allowed).toBe(false)
  const foreign = (await ctx.accountStore.createOrganization('Other')).id
  expect(ctx.agentApps.list(foreign)).toEqual([])
  expect(() => ctx.agentApps.open(foreign, app.appId)).toThrow('application-unavailable')
  const paused = await ctx.agentApps.setAccess(org, app.appId, release.generation, role.id, false)
  expect(ctx.agentApps.resolve(access.accessToken)).toBeUndefined()
  await ctx.agentApps.setAccess(org, app.appId, paused.generation, role.id, true)
  expect(ctx.agentApps.resolve(access.accessToken)).toBeUndefined()
  await expect(ctx.agentApps.create(foreign, role.id, draft)).rejects.toMatchObject({ code: 'application-role-unavailable' })
})

it('refuses duplicate skills and tools the cloud application profile cannot execute', () => {
  expect(isApplicationDefinition({ ...draft, tools: ['host_shell'] })).toBe(false)
  expect(isApplicationDefinition({ ...draft, skills: [{ name: 'FAQ', instructions: 'A' }, { name: 'FAQ', instructions: 'B' }] })).toBe(false)
})
