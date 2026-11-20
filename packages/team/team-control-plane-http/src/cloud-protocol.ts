/** Server-to-server member sign-in and delegation between a cloud Host and its Control Plane. */
import type { OrgId, UserId } from '@deepseek-ai/dsh-account-store'

/** Sign in a member with the Control Plane's configured account provider. */
export const CLOUD_LOGIN_PATH = '/team/cloud/login'
/** Resolve the current member from a cloud access token. */
export const CLOUD_SESSION_PATH = '/team/cloud/session'
/** Resolve current document tool grants for a member or an application visit. */
export const CLOUD_FILE_TOOLS_PATH = '/team/cloud/file-tools'
/** Revoke the presented cloud access token. */
export const CLOUD_LOGOUT_PATH = '/team/cloud/logout'
/** Deployment credential authenticating the cloud Host to the session endpoints. */
export const CLOUD_SERVICE_HEADER = 'x-dsh-cloud-service'
/** Exchange an application locator or one-use preview for a new scoped visit. */
export const CLOUD_VISIT_PATH = '/team/cloud/visits'
/** Revalidate an existing visitor delegation and recover its pinned configuration. */
export const CLOUD_VISIT_SESSION_PATH = '/team/cloud/visit'
/** Revoke one visitor delegation. */
export const CLOUD_VISIT_END_PATH = '/team/cloud/visit/end'

/** Member identity returned to an authenticated cloud Host. */
export interface CloudMember {
  readonly kind: 'member'
  readonly orgId: OrgId
  readonly principalId: UserId
  readonly displayName: string
  readonly expiresAt: number
}

/**
 * Check a member assertion received from the configured Control Plane.
 * @param value - decoded HTTP response field or stored login assertion.
 * @returns whether it carries the supported identity kind, organization, subject and expiration.
 */
export function isCloudMember(value: unknown): value is CloudMember {
  if (typeof value !== 'object' || value === null) return false
  const member = value as Record<string, unknown>
  return member.kind === 'member' && typeof member.orgId === 'string' && member.orgId.length > 0
    && typeof member.principalId === 'string' && member.principalId.length > 0
    && typeof member.displayName === 'string' && typeof member.expiresAt === 'number'
    && Number.isSafeInteger(member.expiresAt) && member.expiresAt > 0
}
