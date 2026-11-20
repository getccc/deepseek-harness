/** Authentication wire between the public cloud Host and its fixed Control Plane. */
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { controlPlaneFetch, type ControlPlaneFetch } from '@deepseek-ai/dsh-team-account-client'
import { isApplicationVisit, type ApplicationId, type ApplicationVisit } from '@deepseek-ai/dsh-team-agent-apps/protocol'
import { CLOUD_FILE_TOOLS_PATH, CLOUD_LOGIN_PATH, CLOUD_LOGOUT_PATH, CLOUD_SERVICE_HEADER, CLOUD_SESSION_PATH,
  CLOUD_VISIT_PATH, CLOUD_VISIT_SESSION_PATH, CLOUD_VISIT_END_PATH, isCloudMember, type CloudMember } from '@deepseek-ai/dsh-team-control-plane-http/cloud'

/** A public refusal which never includes credentials, upstream bodies or internal paths. */
export class CloudRefusal extends HarnessError {
  constructor(readonly status: number, code: string) { super(code, code) }
}

/** A verified login and its server-only resource credential. */
export interface Delegation {
  readonly member: CloudMember
  readonly accessToken: string
}

/** A deployment origin. Plain HTTP is confined to loopback development.
 * @param value - absolute HTTP(S) origin.
 * @returns canonical origin.
 */
export function deploymentOrigin(value: string): string {
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/'
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new HarnessError('Configure an HTTPS origin or a loopback HTTP development origin.', 'CLOUD_ORIGIN_INVALID')
  }
  return url.origin
}

/** Calls only the configured identity endpoints and follows no redirects. */
export class CloudAuthority {
  private readonly origin: string
  private readonly send: ControlPlaneFetch
  private readonly secretRef: CredentialRef

  constructor(private readonly ctx: Context, origin: string, secretRef: string, private readonly timeoutMs: number, ca?: string) {
    this.origin = deploymentOrigin(origin)
    this.secretRef = credentialRef(secretRef)
    this.send = controlPlaneFetch(ctx, ca)
  }

  /** Resolve the deployment credential at startup and for every subsequent call.
   * @returns the current service credential. */
  async secret(): Promise<string> {
    const secret = await this.ctx.credentials.resolve(this.secretRef)
    if (!secret?.value) throw new HarnessError('Set the configured cloud Host credential.', 'CLOUD_SERVICE_CREDENTIAL_MISSING')
    return secret.value
  }

  /** Authenticate organization credentials.
   * @param loginName - organization account.
   * @param password - password presented at sign-in.
   * @returns the member and private resource credential. */
  async login(loginName: string, password: string): Promise<Delegation> {
    const body = await this.call(CLOUD_LOGIN_PATH, 'POST', undefined, { loginName, secret: password })
    if (!isCloudMember(body.member) || typeof body.accessToken !== 'string' || !body.accessToken) {
      throw new CloudRefusal(502, 'invalid-control-plane-response')
    }
    return { member: body.member, accessToken: body.accessToken }
  }

  /** Revalidate the subject and account status.
   * @param token - server-side delegation.
   * @returns the current, unexpired member. */
  async member(token: string): Promise<CloudMember> {
    const body = await this.call(CLOUD_SESSION_PATH, 'GET', token)
    if (!isCloudMember(body.member)) throw new CloudRefusal(502, 'invalid-control-plane-response')
    return body.member
  }

  /** Resolve current document permissions under the caller's delegation.
   * @param token - private member or visitor credential.
   * @param signal - cancellation of the calling request or Agent step.
   * @returns effective tool identifiers after checking the role and release.
   */
  async fileTools(token: string, signal?: AbortSignal): Promise<readonly string[]> {
    const body = await this.call(CLOUD_FILE_TOOLS_PATH, 'GET', token, undefined, signal)
    if (!Array.isArray(body.tools) || !body.tools.every(tool => typeof tool === 'string')) throw new CloudRefusal(502, 'invalid-control-plane-response')
    return body.tools
  }

  /** Revoke authority at the resource gateways.
   * @param token - server-side delegation to revoke. */
  async logout(token: string): Promise<void> {
    await this.call(CLOUD_LOGOUT_PATH, 'POST', token)
  }

  /** Obtain a visit pinned to the current publication or an authorized preview.
   * @param appId - public locator.
   * @param ticket - one-use preview credential provided by an administrator.
   * @returns the verified visitor and its private resource credential. */
  async openVisit(appId: ApplicationId, ticket?: string): Promise<{ visit: ApplicationVisit; accessToken: string }> {
    const result = await this.call(CLOUD_VISIT_PATH, 'POST', undefined, { appId, ...(ticket === undefined ? {} : { ticket }) })
    if (!isApplicationVisit(result.visit) || result.visit.appId !== appId || typeof result.accessToken !== 'string' || !result.accessToken) {
      throw new CloudRefusal(502, 'invalid-control-plane-response')
    }
    return { visit: result.visit, accessToken: result.accessToken }
  }

  /** Check that the application grant is still valid for resource calls.
   * @param token - private visitor grant.
   * @returns the current status and immutable release. */
  async visit(token: string): Promise<ApplicationVisit> {
    const result = await this.call(CLOUD_VISIT_SESSION_PATH, 'GET', token)
    if (!isApplicationVisit(result.visit)) throw new CloudRefusal(502, 'invalid-control-plane-response')
    return result.visit
  }

  /** Invalidate a visitor delegation at the resource servers.
   * @param token - private credential to revoke. */
  async endVisit(token: string): Promise<void> { await this.call(CLOUD_VISIT_END_PATH, 'POST', token) }

  private async call(
    path: string, method: string, token?: string, fields?: object, signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal?.throwIfAborted()
    const secret = await this.secret()
    const deadline = AbortSignal.timeout(this.timeoutMs)
    let response
    let body: unknown
    try {
      response = await this.send(new URL(path, this.origin), {
        method, redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: {
          [CLOUD_SERVICE_HEADER]: secret, 'content-type': 'application/json',
          ...(token === undefined ? {} : { authorization: 'Bearer ' + token }),
        },
        ...(fields === undefined ? {} : { body: JSON.stringify(fields) }),
      })
      body = await response.json()
    } catch (error) {
      signal?.throwIfAborted()
      if (deadline.aborted) throw new CloudRefusal(504, 'control-plane-timeout')
      throw new HarnessError('The cloud Host could not reach its Control Plane.', 'CLOUD_AUTHORITY_UNAVAILABLE', { cause: error })
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new CloudRefusal(502, 'invalid-control-plane-response')
    const result = body as Record<string, unknown>
    if (response.ok) return result
    if (response.status === 401 && result.error === 'unauthenticated') throw new CloudRefusal(401, 'unauthenticated')
    if (response.status === 403 && result.error === 'password-change-required') throw new CloudRefusal(403, 'password-change-required')
    if (path === CLOUD_VISIT_PATH && [403, 404, 429].includes(response.status)) {
      throw new CloudRefusal(response.status, response.status === 429 ? 'application-capacity' : 'application-unavailable')
    }
    throw new CloudRefusal(502, 'control-plane-unavailable')
  }
}
