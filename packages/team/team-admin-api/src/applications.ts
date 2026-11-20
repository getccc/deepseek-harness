/** Authorized organization administration of application Agent drafts and releases. */
import type { Context } from '@deepseek-ai/cordis'
import { RoleId } from '@deepseek-ai/dsh-access-control'
import type { OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import type { AuditActionName } from '@deepseek-ai/dsh-audit'
import { ApplicationRefusal, isApplicationDefinition, isApplicationId, type AgentApplication, type ApplicationId } from '@deepseek-ai/dsh-team-agent-apps/protocol'

interface WrittenApplication {
  action: AuditActionName
  id: ApplicationId
  result: unknown
}

/** Read only the application drafts visible to this account and its available actions on each.
 * @param ctx - organization Control Plane.
 * @param orgId - session organization.
 * @param principalId - signed-in console account.
 * @param applications - applications owned by this organization.
 * @returns visible applications with their per-application editing and publishing rights. */
export async function visibleApplications(ctx: Context, orgId: OrgId, principalId: UserId, applications: readonly AgentApplication[]) {
  const visible = []
  const permissions: Record<string, { manage: boolean; publish: boolean }> = {}
  for (const app of applications) {
    const can = async (action: string) => (await ctx.accessControl.authorize({
      orgId, principalId, action, resourceType: 'agent_app', resourceId: app.appId,
    })).allowed
    if (!await can('agent.app.read')) continue
    const [manage, publish] = await Promise.all([can('agent.app.manage'), can('agent.app.publish')])
    permissions[app.appId] = { manage, publish }
    visible.push(app)
  }
  return { apps: visible, permissions }
}

/** Execute one authenticated write after the console checks management, publication and role-assignment rights.
 * @param ctx - organization Control Plane.
 * @param org - authenticated administrator's organization.
 * @param method - HTTP method.
 * @param route - path components after agent-apps.
 * @param body - decoded edit.
 * @returns the result and the audit record to append before acknowledging the write. */
export async function writeApplication(ctx: Context, org: OrgId, method: string, route: readonly string[],
  body: Record<string, unknown>): Promise<WrittenApplication> {
  const apps = ctx.get('agentApps')
  if (!apps) throw new ApplicationRefusal(404, 'application-unavailable')
  if (!route.length && method === 'POST') {
    if (!isApplicationDefinition(body.draft) || typeof body.roleId !== 'string') throw new ApplicationRefusal(400, 'invalid-draft')
    const result = await apps.create(org, RoleId(body.roleId), body.draft)
    return { action: 'agent.app.create', id: result.appId, result }
  }
  const [id, operation] = route
  if (!isApplicationId(id) || route.length > 2) throw new ApplicationRefusal(404, 'application-unavailable')
  if (operation === 'permission' && method === 'POST') {
    const { action, allowed, roleId } = body
    if (typeof action !== 'string' || !['agent.app.read', 'agent.app.manage', 'agent.app.publish'].includes(action)
      || typeof allowed !== 'boolean' || typeof roleId !== 'string') throw new ApplicationRefusal(400, 'invalid-access')
    const role = RoleId(roleId)
    const resource = (await ctx.accessControl.listResources(org, 'agent_app')).find(item => item.externalRef === id)
    if (!resource || !(await ctx.accessControl.listRoles(org)).some(item => item.id === role)) {
      throw new ApplicationRefusal(404, 'application-unavailable')
    }
    if (allowed) await ctx.accessControl.grantResource(role, resource.id, action)
    else {
      const grants = await ctx.accessControl.listRoleGrants(role)
      const held = grants.find(grant => grant.kind === 'resource' && grant.resourceId === resource.id && grant.action === action)
      if (held) await ctx.accessControl.revokeGrant(held.id)
    }
    return { action: 'agent.app.access', id, result: { allowed, action, roleId } }
  }
  const generation = body.generation
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 1) throw new ApplicationRefusal(400, 'invalid-generation')
  if (!operation && method === 'PATCH') {
    if (!isApplicationDefinition(body.draft)) throw new ApplicationRefusal(400, 'invalid-draft')
    return { action: 'agent.app.edit', id, result: apps.save(org, id, generation, body.draft) }
  }
  if (method !== 'POST') throw new ApplicationRefusal(404, 'application-unavailable')
  switch (operation) {
    case 'preview': return { action: 'agent.app.preview', id, result: apps.preview(org, id, generation) }
    case 'publish': return { action: 'agent.app.publish', id, result: apps.publish(org, id, generation) }
    case 'rollback': {
      if (typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version < 1) throw new ApplicationRefusal(400, 'invalid-version')
      return { action: 'agent.app.rollback', id, result: apps.publish(org, id, generation, body.version) }
    }
    case 'access': {
      if (typeof body.roleId !== 'string' || typeof body.enabled !== 'boolean') throw new ApplicationRefusal(400, 'invalid-access')
      return { action: 'agent.app.access', id, result: await apps.setAccess(org, id, generation, RoleId(body.roleId), body.enabled) }
    }
    default: throw new ApplicationRefusal(404, 'application-unavailable')
  }
}
