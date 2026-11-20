/** Remote calls from the public member BFF carry the verified account identity in the native Session log. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteAccessBinding, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { CloudMember } from '@deepseek-ai/dsh-team-control-plane-http/cloud'
import type { ApplicationVisit } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type {} from './index.ts'

type MemberPrincipal = { readonly kind: 'cloud-member' } & Pick<CloudMember, 'orgId' | 'principalId'>
type VisitorPrincipal = { readonly kind: 'cloud-visitor' } & Pick<ApplicationVisit, 'orgId' | 'appId' | 'visitorId' | 'version'>

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Organization account attested by the cloud identity endpoint. */
    'cloud-member': MemberPrincipal
    /** Application and visitor of an immutable application version. */
    'cloud-visitor': VisitorPrincipal
  }
}

const globalRole: RemoteAccessRole<'global'> = {
  name: 'cloud member directory', resource: 'global', actions: ['session/list', 'knowledge/directory'],
}
const sessionRole: RemoteAccessRole<'session'> = {
  name: 'cloud member conversation', resource: 'session',
  actions: ['session/list', 'session/prompt', 'session/cancel', 'session/page', 'session/follow', 'knowledge/choose'],
}
const visitorRole: RemoteAccessRole<'session'> = {
  name: 'application visitor conversation', resource: 'session',
  actions: ['session/prompt', 'session/cancel', 'session/page', 'session/follow'],
}

/** Limit Chatbox Peers to their sole conversation.
 * @param ctx - isolated public ingress.
 * @returns disposer of the visitor policy. */
export function installVisitorPolicy(ctx: Context): () => void {
  return ctx.remoteAccess.registerPolicy('cloud-visitor', {
    bindings(visitor) {
      const id = ctx.cloudAccess.sessions.visitSession(visitor)
      return id ? [{ role: visitorRole, resource: { kind: 'session', id: SessionId(id) } }] : []
    },
  })
}

/** Create an operation-scoped native Peer for a verified visitor.
 * @param ctx - cloud Host.
 * @param visit - server-issued application grant.
 * @returns the Peer to release when the operation ends. */
export function visitorPeer(ctx: Context, visit: ApplicationVisit): PeerScope {
  const { orgId, appId, visitorId, version } = visit
  return ctx.connection.createPeer({ principal: { kind: 'cloud-visitor', orgId, appId, visitorId, version }, interactions: 'none' })
}

/** Bind member-scoped Remote endpoints to the database of published Sessions.
 * @param ctx - cloud ingress Context.
 * @returns release of this principal's policy. */
export function installMemberPolicy(ctx: Context): () => void {
  return ctx.remoteAccess.registerPolicy('cloud-member', {
    bindings(member): RemoteAccessBinding[] {
      const bindings: RemoteAccessBinding[] = [{ role: globalRole, resource: { kind: 'global' } }]
      for (const id of ctx.cloudAccess.sessions.owned(member)) {
        bindings.push({ role: sessionRole, resource: { kind: 'session', id: SessionId(id) } })
      }
      return bindings
    },
  })
}

/** Create a short-lived Peer carrying only durable attribution fields.
 * @param ctx - Host connection registry.
 * @param member - freshly verified member.
 * @returns the Peer to dispose after the call or stream ends. */
export function memberPeer(ctx: Context, member: CloudMember): PeerScope {
  return ctx.connection.createPeer({
    principal: { kind: 'cloud-member', orgId: member.orgId, principalId: member.principalId }, interactions: 'none',
  })
}
