/**
 * Talking to the Control Plane.
 *
 * One place carries the CSRF value the session handed out and turns a refusal
 * into something the console can switch on, so no view builds a request by
 * hand and no view parses an error body twice.
 */

import type {
  AgentApplication,
  ApplicationDefinition,
  WireBiAccess,
  WireBiCatalog,
  WireGmoAccess,
  WireGmoCatalog,
  WireDepartment,
  WireDevice,
  WireMember,
  WireMenu,
  WireKnowledgeAccess,
  WireKnowledgeCatalog,
  WireModel,
  WireOrganization,
  WireOverview,
  WirePermission,
  WireRefusal,
  WireRefusalReason,
  WireRelease,
  WireReleaseCatalog,
  WireReleaseDetail,
  WireRole,
  WireSession,
  WireUsageRecords,
  WireUsageReport,
} from '@deepseek-ai/dsh-team-admin-api'

export type {
  AgentApplication, ApplicationDefinition,
  SecretCharacterClass, WireBiAccess, WireBiCatalog, WireBiProject, WireGmoAccess, WireGmoCatalog, WireGmoCategory,
  WireDepartment, WireDevice, WireGrant, WireKnowledgeAccess,
  WireKnowledgeBase, WireKnowledgeCatalog, WireMember, WireMenu, WireModel,
  WireOrganization, WireOverview, WirePermission, WireRelease, WireReleaseCatalog,
  WireRole, WireSecretPolicy, WireSession, WireMemberUsage, WireUsageBucket, WireUsageRecord,
  WireUsageRecords, WireUsageReport,
} from '@deepseek-ai/dsh-team-admin-api'

/** The fields the company row's form collects; an empty string clears a stored one. */
export interface OrganizationInput {
  name: string
  code?: string
  leaderId?: string
  phone?: string
  email?: string
}

/** The fields a department form collects; an empty string clears a stored one. */
export interface DepartmentInput {
  name: string
  code: string
  parentId?: string
  category?: 'company' | 'department'
  leaderId?: string
  phone?: string
  email?: string
  sortOrder?: number
}

/** The fields a navigation-entry form collects. */
export interface MenuInput {
  name: string
  kind: 'catalog' | 'menu' | 'action'
  parentId?: string
  routePath?: string
  componentPath?: string
  permission?: string
  icon?: string
  sortOrder?: number
  visible?: boolean
}

/** The route fields a model form collects; the stable ref names which entry. */
export interface ModelInput {
  modelRef: string
  displayName: string
  providerRef: string
  upstreamModel: string
  endpoint: string
  credentialRef: string
  maxOutputTokens: number
  /** What a request may carry; `text` alone, or `text` and `image`. */
  inputModalities: WireModel['inputModalities']
}

/** The time range, and optional narrowing, a token usage read asks for. */
export interface UsageRange {
  /** First moment included, in epoch milliseconds. */
  from: number
  /** First moment excluded, in epoch milliseconds. */
  to: number
  /** The reader's offset from UTC in minutes, so day buckets start at local midnight. */
  utcOffsetMinutes: number
  /** Only this account's calls. */
  member?: string
}

/** One version registered in the independently deployed WeWork plugin center. */
export interface WirePluginVersion {
  readonly pluginType?: 'plugin' | 'connector'
  readonly name: string
  readonly version: string
  readonly title: string
  readonly description: string
  readonly author: string
  readonly state: 'draft' | 'published' | 'withdrawn'
  readonly updatedAt: number
  readonly engines: { readonly dsh?: string }
}

/** The administrator's catalog, including versions hidden from member discovery. */
export interface WirePluginCatalog {
  readonly versions: readonly WirePluginVersion[]
  readonly registry: string
  readonly indexPath: string
}

/** The package version and display text an administrator registers. */
export interface PluginRegistration {
  readonly pluginType: 'plugin' | 'connector'
  readonly name: string
  readonly version: string
  readonly title: string
  readonly description?: string
}

/** The account fields an administrator may edit after issuing the account. */
export interface MemberProfileInput {
  displayName?: string
  email?: string
  phone?: string
  gender?: 'male' | 'female' | 'unspecified' | ''
  departmentId?: string
}

/** Address prefix the Control Plane serves the administration API under. */
const API_PREFIX = '/team/api'

/** Header a write echoes the session's CSRF value in. */
const CSRF_HEADER = 'x-dsh-csrf'

/**
 * A request the Control Plane did not carry out.
 *
 * `error` is the word to switch on; `detail` is the server's own sentence and
 * is shown only when the console has nothing better to say.
 */
export class ApiError extends Error {
  constructor(
    readonly error: WireRefusal['error'],
    readonly reason?: WireRefusalReason,
    readonly detail?: string,
    /** An extension's stable refusal code, used for localized feedback. */
    readonly code?: string,
  ) {
    super(detail ?? error)
    this.name = 'ApiError'
  }
}

/** The CSRF value of the session this page is running under. */
let csrf = ''

/**
 * Remember the CSRF value a session handed out.
 * @param value - the value every later write echoes.
 */
export function holdCsrf(value: string): void {
  csrf = value
}

/**
 * Make one request and read its JSON.
 * @param method - the HTTP method.
 * @param path - the address under the API prefix.
 * @param body - the request body, for a method that takes one.
 * @returns the parsed answer.
 * @throws {ApiError} when the Control Plane refuses or cannot be reached.
 */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      method,
      // Same-origin only: the console is served by the Control Plane it talks
      // to, and a cookie should never travel further than that.
      credentials: 'same-origin',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method === 'GET' ? {} : { [CSRF_HEADER]: csrf }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    // A network failure is not a refusal, and telling a member their roles are
    // insufficient when the server is unreachable would send them to an
    // administrator for nothing.
    throw new ApiError('unavailable')
  }
  const answer: unknown = await response.json().catch(() => ({ error: 'unavailable' }))
  if (response.ok) return answer as T
  const refusal = answer as WireRefusal & { readonly code?: string }
  throw new ApiError(refusal.error, refusal.reason, refusal.detail, refusal.code)
}

/** The query string a usage read carries. */
function usageQuery(range: UsageRange): string {
  const params = new URLSearchParams({
    from: String(range.from),
    to: String(range.to),
    utcOffsetMinutes: String(range.utcOffsetMinutes),
  })
  if (range.member !== undefined) params.set('member', range.member)
  return params.toString()
}

/** Scope and usage limits enforced independently for each integration. */
export interface KeyPolicy {
  name: string
  models: string[]
  ips: string[]
  daily: number
  rpm: number
  concurrency: number
  expires: number | null
}

/** Public key metadata. The secret is returned only by create and rotate. */
export interface ModelKey extends KeyPolicy {
  id: string
  version: number
  prefix: string
  enabled: boolean
  revoked: boolean
  used: number
  created: number
  lastAt: number | null
}

/** Mutations include the version the administrator saw before confirming. */
export type KeyChange =
  | { action: 'create'; policy: KeyPolicy }
  | { action: 'edit'; id: string; version: number; policy: KeyPolicy }
  | { action: 'rotate' | 'disable' | 'enable' | 'revoke'; id: string; version: number }

/** A single application request without the prompt or the provider's answer. */
export interface ModelCall {
  id: string
  at: number
  name: string
  model: string
  status: number
  reason: string
  ms: number
  input: number
  output: number
  kind: 'reported' | 'estimated' | 'released' | 'pending'
}

/** Counts cover the selected range across all result pages. */
export interface CallReport {
  apps: { id: string; name: string }[]
  rows: ModelCall[]
  summary: { total: number; failed: number; latency: number; tokens: number }
}

/** Everything the console asks the Control Plane for. */
export const api = {
  modelKeys: (): Promise<{ keys: ModelKey[]; models: string[]; offsetMinutes: number }> => call('GET', '/model-keys'),
  changeKey: (change: KeyChange): Promise<{ id: string; secret?: string }> => call('POST', '/model-keys', change),
  modelCalls: (app: string, days: number, page: number): Promise<CallReport> =>
    call('GET', '/model-calls?' + new URLSearchParams({ app, days: String(days), page: String(page) }).toString()),
  /** Read the catalog from the deployment's independent plugin-center extension. */
  pluginCatalog: (): Promise<WirePluginCatalog> => call('GET', '/plugin-catalog'),
  /** Verify an internal npm bundle and save its version as a draft. */
  registerPlugin: (input: PluginRegistration): Promise<WirePluginCatalog> => call('POST', '/plugin-catalog', input),
  /** Publish or withdraw a version without changing members' installed packages. */
  setPluginState: (name: string, version: string, state: 'published' | 'withdrawn'): Promise<WirePluginCatalog> =>
    call('PATCH', '/plugin-catalog/state', { name, version, state }),
  /** Who is signed in, what they hold, and the CSRF value writes must echo. */
  session: (): Promise<WireSession> => call('GET', '/session'),
  /** Sign in with a member name and password. */
  signIn: (loginName: string, secret: string): Promise<WireSession> =>
    call('POST', '/session', { loginName, secret }),
  /** End this session. */
  signOut: (): Promise<{ ended: boolean }> => call('DELETE', '/session'),

  /** The counts on the overview. */
  overview: (): Promise<WireOverview> => call('GET', '/overview'),
  /** The organization this deployment serves. */
  organization: (): Promise<WireOrganization> => call('GET', '/organization'),
  /** Change the organization's own fields, the way an edit changes a department. */
  updateOrganization: (input: OrganizationInput): Promise<WireOrganization> =>
    call('PATCH', '/organization', input),

  /** Every member, with the roles this console could also unbind. */
  members: (): Promise<WireMember[]> => call('GET', '/members'),
  /** Issue one account. */
  addMember: (input: {
    loginName: string
    displayName: string
    secret: string
    email?: string
    phone?: string
    gender?: string
    departmentId?: string
  }): Promise<WireMember[]> => call('POST', '/members', input),
  /** Change one account's profile fields. */
  updateMember: (id: string, input: MemberProfileInput): Promise<WireMember[]> =>
    call('PATCH', `/members/${encodeURIComponent(id)}`, input),
  /** Delete one account, with its role bindings, devices, and sessions. */
  removeMember: (id: string): Promise<WireMember[]> =>
    call('DELETE', `/members/${encodeURIComponent(id)}`),
  /** Suspend or reactivate one account. */
  setMemberStatus: (id: string, status: 'active' | 'suspended'): Promise<WireMember[]> =>
    call('PATCH', `/members/${encodeURIComponent(id)}`, { status }),
  /** Replace one account's password and end every session and device credential it holds. */
  resetMemberPassword: (id: string, secret: string): Promise<{ reset: true; self: boolean }> =>
    call('PATCH', `/members/${encodeURIComponent(id)}/password`, { secret }),
  /** Bind one role to one member. */
  bindRole: (id: string, roleId: string): Promise<WireMember[]> =>
    call('POST', `/members/${encodeURIComponent(id)}/roles`, { roleId }),
  /** Take one role away from one member. */
  unbindRole: (id: string, roleId: string): Promise<WireMember[]> =>
    call('DELETE', `/members/${encodeURIComponent(id)}/roles/${encodeURIComponent(roleId)}`),

  /** Every department of this organization, parents before their children. */
  departments: (): Promise<WireDepartment[]> => call('GET', '/departments'),
  /** Create one department. */
  addDepartment: (input: DepartmentInput): Promise<WireDepartment[]> =>
    call('POST', '/departments', input),
  /** Change one department. */
  updateDepartment: (
    id: string,
    input: Partial<DepartmentInput> & { status?: 'active' | 'suspended' },
  ): Promise<WireDepartment[]> => call('PATCH', `/departments/${encodeURIComponent(id)}`, input),
  /** Delete one department. */
  removeDepartment: (id: string): Promise<WireDepartment[]> =>
    call('DELETE', `/departments/${encodeURIComponent(id)}`),

  /** The console's navigation, which needs a session and no grant. */
  menus: (): Promise<WireMenu[]> => call('GET', '/menus'),
  /** Create one navigation entry. */
  addMenu: (input: MenuInput): Promise<WireMenu[]> => call('POST', '/menus', input),
  /** Change one navigation entry. */
  updateMenu: (
    id: string,
    input: Partial<MenuInput> & { status?: 'active' | 'suspended' },
  ): Promise<WireMenu[]> => call('PATCH', `/menus/${encodeURIComponent(id)}`, input),
  /** Delete one navigation entry. */
  removeMenu: (id: string): Promise<WireMenu[]> =>
    call('DELETE', `/menus/${encodeURIComponent(id)}`),

  /** Every role with its grants. */
  roles: (): Promise<WireRole[]> => call('GET', '/roles'),
  /** Create one role. */
  addRole: (input: { name: string; code?: string; description?: string }): Promise<WireRole[]> =>
    call('POST', '/roles', input),
  /** Change one role's name, code, description, or catalog coverage. */
  updateRole: (
    id: string,
    input: { name?: string; code?: string; description?: string; coversCatalog?: boolean },
  ): Promise<WireRole[]> => call('PATCH', `/roles/${encodeURIComponent(id)}`, input),
  /** Make one role's knowledge grants exactly what this mode describes. */
  setRoleKnowledge: (id: string, access: WireKnowledgeAccess): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(id)}/knowledge-bases`, access),
  /** Make one role's BI grants exactly what this mode describes. */
  setRoleBi: (id: string, access: WireBiAccess): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(id)}/bi-projects`, access),
  /** Make one role's GMO grants exactly what this mode describes. */
  setRoleGmo: (id: string, access: WireGmoAccess): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(id)}/gmo-categories`, access),
  /** Make one role's model grants match these exact managed models. */
  setRoleModels: (id: string, modelIds: readonly string[]): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(id)}/models`, { modelIds }),
  /** Delete one role, with its grants and the bindings carrying it. */
  removeRole: (id: string): Promise<WireRole[]> =>
    call('DELETE', `/roles/${encodeURIComponent(id)}`),
  /** Make one role's grants match the navigation entries it is given. */
  setRoleMenus: (id: string, menuIds: readonly string[]): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(id)}/menus`, { menuIds }),
  /** Add one catalog permission to one role. */
  addGrant: (roleId: string, resourceType: string, action: string): Promise<WireRole[]> =>
    call('POST', `/roles/${encodeURIComponent(roleId)}/grants`, { resourceType, action }),
  /** Take one grant away. */
  revokeGrant: (grantId: string): Promise<WireRole[]> =>
    call('DELETE', `/grants/${encodeURIComponent(grantId)}`),
  /** Every `(resourceType, action)` pair a grant may name. */
  permissions: (): Promise<WirePermission[]> => call('GET', '/permissions'),

  /** Every computer bound in this organization. */
  devices: (): Promise<WireDevice[]> => call('GET', '/devices'),
  /** Stop one computer's credential working. */
  revokeDevice: (id: string): Promise<WireDevice[]> =>
    call('DELETE', `/devices/${encodeURIComponent(id)}`),

  /** Token spending by member and over time, for one time range. */
  usage: (range: UsageRange): Promise<WireUsageReport> => call('GET', `/usage?${usageQuery(range)}`),
  /** One page of settled calls in a time range, newest first. */
  usageRecords: (range: UsageRange, limit: number, offset: number): Promise<WireUsageRecords> =>
    call('GET', `/usage/records?${usageQuery(range)}&limit=${String(limit)}&offset=${String(offset)}`),

  /** The company model catalog. */
  models: (): Promise<WireModel[]> => call('GET', '/models'),
  applications: (): Promise<{
    apps: AgentApplication[]
    permissions: Record<string, { manage: boolean; publish: boolean }>
    tools: string[]
    cloudOrigin: string | null
  }> => call('GET', '/agent-apps'),
  createApplication: (roleId: string, draft: ApplicationDefinition): Promise<AgentApplication> => call('POST', '/agent-apps', { roleId, draft }),
  saveApplication: (id: string, generation: number, draft: ApplicationDefinition): Promise<AgentApplication> =>
    call('PATCH', '/agent-apps/' + encodeURIComponent(id), { generation, draft }),
  previewApplication: (id: string, generation: number): Promise<{ ticket: string; expiresAt: number }> =>
    call('POST', '/agent-apps/' + encodeURIComponent(id) + '/preview', { generation }),
  publishApplication: (id: string, generation: number, version?: number): Promise<AgentApplication> =>
    call('POST', '/agent-apps/' + encodeURIComponent(id) + (version === undefined ? '/publish' : '/rollback'), { generation, version }),
  updateApplicationAccess: (id: string, generation: number, roleId: string, enabled: boolean): Promise<AgentApplication> =>
    call('POST', '/agent-apps/' + encodeURIComponent(id) + '/access', { generation, roleId, enabled }),
  setApplicationPermission: (id: string, roleId: string, action: string, allowed: boolean): Promise<{ allowed: boolean }> =>
    call('POST', '/agent-apps/' + encodeURIComponent(id) + '/permission', { roleId, action, allowed }),
  /** The governed knowledge catalog and how its source is doing. */
  knowledgeBases: (): Promise<WireKnowledgeCatalog> => call('GET', '/knowledge-bases'),
  /** Reconcile the catalog against the source and answer the result. */
  syncKnowledgeBases: (): Promise<WireKnowledgeCatalog> =>
    call('POST', '/knowledge-bases/sync', {}),
  /** Switch one knowledge base on or off for the whole organization. */
  setKnowledgeBaseEnabled: (knowledgeRef: string, enabled: boolean): Promise<WireKnowledgeCatalog> =>
    call('PATCH', `/knowledge-bases/${encodeURIComponent(knowledgeRef)}`, { enabled }),
  /** The governed BI project catalog and how its source is doing. */
  biProjects: (): Promise<WireBiCatalog> => call('GET', '/bi-projects'),
  /** Reconcile the BI catalog against the source and answer the result. */
  syncBiProjects: (): Promise<WireBiCatalog> => call('POST', '/bi-projects/sync', {}),
  /** Switch one BI project on or off for the whole organization. */
  setBiProjectEnabled: (projectRef: string, enabled: boolean): Promise<WireBiCatalog> =>
    call('PATCH', `/bi-projects/${encodeURIComponent(projectRef)}`, { enabled }),
  /** The governed GMO category catalog and how its source is doing. */
  gmoCategories: (): Promise<WireGmoCatalog> => call('GET', '/gmo-categories'),
  /** Reconcile the GMO catalog against the source and answer the result. */
  syncGmoCategories: (): Promise<WireGmoCatalog> => call('POST', '/gmo-categories/sync', {}),
  /** Switch one GMO category on or off for the whole organization. */
  setGmoCategoryEnabled: (categoryRef: string, enabled: boolean): Promise<WireGmoCatalog> =>
    call('PATCH', `/gmo-categories/${encodeURIComponent(categoryRef)}`, { enabled }),
  /**
   * Put one model in the catalog, or update the one already there. The stable
   * ref is the identity, so a write naming a stored one is the edit.
   */
  addModel: (input: ModelInput): Promise<WireModel[]> => call('POST', '/models', input),
  /** Withdraw one model from service, or return it. */
  setModelStatus: (modelRef: string, status: 'active' | 'retired'): Promise<WireModel[]> =>
    call('PATCH', `/models/${encodeURIComponent(modelRef)}`, { status }),
  /** Take one model out of the catalog, with the grants that named it. */
  removeModel: (modelRef: string): Promise<WireModel[]> =>
    call('DELETE', `/models/${encodeURIComponent(modelRef)}`),
  /** Every desktop release this deployment published, and the floor it enforces. */
  releases: (): Promise<WireReleaseCatalog> => call('GET', '/releases'),
  /** Read the original signed document and metadata of one registered release. */
  release: (version: string): Promise<WireReleaseDetail> => call('GET', `/releases/${encodeURIComponent(version)}`),
  /** Register a signed release for the selected audience. */
  publishRelease: (input: {
    version: string
    manifest: string
    signature: string
    channel: 'staged' | 'general'
  }): Promise<WireRelease> => call('POST', '/releases', input),
  /** Replace the signed document without changing who is offered the release. */
  replaceReleaseManifest: (version: string, manifest: string): Promise<WireRelease> =>
    call('PATCH', `/releases/${encodeURIComponent(version)}`, { manifest }),
  /** Offer an active release to all members using its stored signed document. */
  promoteRelease: (version: string): Promise<WireRelease> =>
    call('POST', `/releases/${encodeURIComponent(version)}/promote`, {}),
  /** Stop offering one release without forgetting it was published. */
  withdrawRelease: (version: string): Promise<{ withdrawn: boolean }> =>
    call('POST', `/releases/${encodeURIComponent(version)}/withdraw`, {}),
  /** Set the oldest version this deployment accepts, or null to accept every version. */
  setReleaseFloor: (version: string | null): Promise<{ minimumVersion: string | null }> =>
    call('POST', '/releases/floor', { version }),
}
