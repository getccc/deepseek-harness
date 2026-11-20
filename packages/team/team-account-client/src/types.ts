/**
 * What the Runner keeps about its team account.
 * @module @deepseek-ai/dsh-team-account-client/types
 */

import type { DeviceId, FamilyId, TransactionId } from '@deepseek-ai/dsh-device-authorization'
import type { TeamMemberIdentity } from '@deepseek-ai/dsh-team-control-plane-http'

export type { TeamMemberIdentity } from '@deepseek-ai/dsh-team-control-plane-http'

/** What the local pairing page shows while a member confirms on the Control Plane. */
export interface BindingHandle {
  readonly transactionId: TransactionId
  /** Displayed locally for the member to compare with the Control Plane page. */
  readonly pairingCode: string
  readonly expiresAt: number
  /** Where the member's browser goes to confirm this transaction. */
  readonly confirmUrl: string
}

/** The credential this installation holds, as it is written to local storage. */
export interface StoredCredential {
  readonly deviceId: DeviceId
  readonly familyId: FamilyId
  readonly refreshToken: string
  readonly refreshExpiresAt: number
  readonly accessToken: string
  readonly accessExpiresAt: number
  /** Locally saved successor for an exchange whose result is pending. */
  readonly nextRefreshToken?: string
  /** Member authenticated when this credential was issued. */
  readonly member?: TeamMemberIdentity
}

/** Whether this computer is bound, and to what. */
export interface TeamAccountState {
  readonly bound: boolean
  readonly deviceId?: DeviceId
  readonly familyId?: FamilyId
  /** Member identity available for Runner-local account chrome. */
  readonly member?: TeamMemberIdentity
}
/** Supplies the current subject's bearer for one governed resource operation. */
export interface TeamResourceCredentials {
  /**
   * Read or recheck the credential for the calling device or cloud Session.
   * @param rejectedToken - bearer a gateway has just refused, when rechecking a response.
   * @returns a currently usable bearer for this subject.
   */
  accessToken(rejectedToken?: string): Promise<string>
}
