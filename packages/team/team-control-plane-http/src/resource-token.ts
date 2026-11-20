/** Principal used by model and knowledge authorization after checking the token's issuer. */
import type { Context } from '@deepseek-ai/cordis'
import type { OrgId, UserId } from '@deepseek-ai/dsh-account-store'
import type {} from '@deepseek-ai/dsh-device-authorization'
import { APPLICATION_TOKEN_PREFIX } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import type {} from './cloud-authorization.ts'

/** Prefix reserved for opaque member tokens issued to a cloud Host. */
export const CLOUD_MEMBER_PREFIX = 'dshcm_'

/** Verified subject of a governed operation. Device credentials additionally identify the Runner. */
export interface ResourcePrincipal {
  readonly orgId: OrgId
  readonly principalId: UserId
  readonly deviceId?: string
  /** Immutable resource ceiling attached to a visitor's application version. */
  readonly application?: { readonly modelRef: string; readonly knowledgeRefs: readonly string[] }
}

/**
 * Resolve the subject of a resource request against its current authority.
 * @param ctx - Control Plane with device authorization and optional cloud access.
 * @param token - bearer presented to the model or knowledge endpoint.
 * @returns the current principal, or undefined for unknown, expired or revoked authority.
 */
export async function verifyResourceToken(ctx: Context, token: string): Promise<ResourcePrincipal | undefined> {
  if (token.startsWith(CLOUD_MEMBER_PREFIX)) return ctx.get('cloudAuthorization')?.member(token)
  if (token.startsWith(APPLICATION_TOKEN_PREFIX)) {
    const visit = ctx.get('agentApps')?.resolve(token)
    if (!visit) return undefined
    const { modelRef, tools, knowledgeRefs } = visit.definition
    return { orgId: visit.orgId, principalId: visit.principalId,
      application: { modelRef, knowledgeRefs: tools.includes('knowledge_search') ? knowledgeRefs : [] } }
  }
  return ctx.deviceAuthorization.verifyAccessToken(token)
}
