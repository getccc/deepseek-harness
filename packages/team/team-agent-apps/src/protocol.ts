/** Published application definitions and assertions shared by the Control Plane and cloud Host. */
import type { OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import type { RoleId } from '@deepseek-ai/dsh-access-control'
import { CLOUD_FILE_ACTIONS } from '@deepseek-ai/dsh-access-control'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Prefix of the opaque visitor grants issued by the application store. */
export const APPLICATION_TOKEN_PREFIX = 'dshca_'

/** Public locator for an organization application. */
export type ApplicationId = Branded<'ApplicationId'>
/** Browser subject unique to one visit to one application. */
export type VisitorId = Branded<'ApplicationVisitorId'>

/** Text and turn status an application visitor may see over their own Session stream. */
export type VisitorEvent =
  | { type: 'message'; seq: number; role: 'user' | 'assistant'; text: string; attachments?: string[] }
  | { type: 'delta' | 'block'; index: number; text: string }
  | { type: 'reset' }
  | { type: 'turn'; running: boolean; failed: boolean }

/** Sanitized Chatbox stream opening and subsequent public events. */
export type VisitorFrame = VisitorEvent | { type: 'snapshot'; events: VisitorEvent[]; before: number | null }

/** Explicitly available tools in the hosted application profile. */
export const APPLICATION_TOOLS = ['knowledge_search', ...Object.keys(CLOUD_FILE_ACTIONS)] as const

/** Prompt, capabilities and resource limits copied into each immutable application version. */
export interface ApplicationDefinition {
  readonly title: string
  readonly instructions: string
  readonly modelRef: string
  readonly knowledgeRefs: readonly string[]
  readonly tools: readonly string[]
  readonly skills: readonly { readonly name: string; readonly instructions: string }[]
}

/** Administrator's view of an application and its concurrent edit generation. */
export interface AgentApplication {
  readonly appId: ApplicationId
  readonly roleId: RoleId
  readonly serviceId: UserId
  readonly enabled: boolean
  readonly generation: number
  readonly draftVersion: number
  readonly publishedVersion: number | null
  readonly draft: ApplicationDefinition
  readonly releases: readonly number[]
}

/** Server-only assertion for a visit pinned to a published version or an authorized preview. */
export interface ApplicationVisit {
  readonly kind: 'visitor'
  readonly orgId: OrgId
  readonly appId: ApplicationId
  readonly visitorId: VisitorId
  readonly principalId: UserId
  readonly version: number
  readonly preview: boolean
  readonly expiresAt: number
  readonly definition: ApplicationDefinition
}

/** Expected application-management or visitor admission refusal. */
export class ApplicationRefusal extends HarnessError {
  constructor(readonly status: number, code: string) { super(code, code) }
}

const text = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function strings(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(item => text(item, 256))
    && new Set(value).size === value.length
}

/** Validate an untrusted draft, stored release or server assertion before use.
 * @param value - decoded application configuration.
 * @returns whether all runtime configuration is supported and bounded. */
export function isApplicationDefinition(value: unknown): value is ApplicationDefinition {
  if (!object(value) || !text(value.title, 120) || !text(value.instructions, 16384) || !text(value.modelRef, 256)
    || !strings(value.knowledgeRefs, 64) || !strings(value.tools, APPLICATION_TOOLS.length)
    || !value.tools.every(tool => APPLICATION_TOOLS.some(allowed => allowed === tool))
    || !Array.isArray(value.skills) || value.skills.length > 32) return false
  const names = new Set<string>()
  return value.skills.every((skill) => {
    if (!object(skill) || !text(skill.name, 80) || !text(skill.instructions, 4096) || names.has(skill.name)) return false
    names.add(skill.name)
    return true
  })
}

/** Check the cloud Host's decoded visit assertion before binding a Session.
 * @param value - server response or stored private login.
 * @returns whether it contains the scoped visitor, pinned version and valid runtime settings. */
export function isApplicationVisit(value: unknown): value is ApplicationVisit {
  return object(value) && value.kind === 'visitor' && text(value.orgId, 256) && isApplicationId(value.appId)
    && text(value.visitorId, 128) && value.principalId === 'urn:dsh:agent-app:' + value.appId
    && typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0
    && typeof value.preview === 'boolean' && typeof value.expiresAt === 'number' && Number.isSafeInteger(value.expiresAt)
    && isApplicationDefinition(value.definition)
}

/** Recognize a server-issued public application locator.
 * @param value - path or wire field.
 * @returns whether the locator uses the minted UUID syntax. */
export function isApplicationId(value: unknown): value is ApplicationId {
  return typeof value === 'string' && /^app-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)
}
