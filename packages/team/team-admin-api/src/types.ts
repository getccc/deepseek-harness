/**
 * What the administration console receives over the wire.
 *
 * These are the browser's view of records the Control Plane's services own,
 * narrowed on the way out: an account's failed-attempt count and lock deadline
 * are the authentication provider's business, not an administrator's table,
 * and a `bigint` policy revision is sent as a decimal string because JSON has
 * no such number.
 * @module @deepseek-ai/dsh-team-admin-api/types
 */

import type { SecretCharacterClass } from '@deepseek-ai/dsh-account-auth'

export type { SecretCharacterClass } from '@deepseek-ai/dsh-account-auth'
import type {
  AccountUserStatus,
  DepartmentCategory,
  DepartmentStatus,
  MemberGender,
} from '@deepseek-ai/dsh-account-store'
import type { RoleKind } from '@deepseek-ai/dsh-access-control'
import type { ConsoleMenuKind, ConsoleMenuStatus } from '@deepseek-ai/dsh-team-console-menu'
import type { ModelInputModality, ModelStatus } from '@deepseek-ai/dsh-model-gateway'

/**
 * The organization one Control Plane serves, and the company row at the root
 * of its department tree.
 */
export interface WireOrganization {
  readonly id: string
  readonly name: string
  readonly code?: string
  readonly leaderId?: string
  /** That account's display name, so the row needs no second request to show it. */
  readonly leaderName?: string
  readonly phone?: string
  readonly email?: string
  /** Decimal string: the counter is a `bigint`, and JSON has no such number. */
  readonly policyRevision: string
  readonly createdAt: number
}

/** A role as it is named against a member, without its grants. */
export interface WireRoleRef {
  readonly id: string
  readonly name: string
}

/** One member of the organization, with the roles this console could unbind. */
export interface WireMember {
  readonly id: string
  readonly loginName: string
  readonly displayName: string
  readonly email?: string
  readonly phone?: string
  readonly gender?: MemberGender
  readonly status: AccountUserStatus
  /** The department this account sits in, absent while it sits in none. */
  readonly departmentId?: string
  /** That department's name, so a table row needs no second request to show it. */
  readonly departmentName?: string
  readonly createdAt: number
  readonly lastLoginAt?: number
  /** Roles from this organization only; a binding to another organization's role is not shown. */
  readonly roles: readonly WireRoleRef[]
}

/**
 * One department, with the two facts about its people a directory row shows.
 *
 * `leaderName` and `memberNames` are resolved here rather than left to the
 * console, because a member who may read the organization chart does not
 * necessarily hold `member.read`, and a column of raw account ids is not a
 * column anyone can read.
 */
export interface WireDepartment {
  readonly id: string
  readonly parentId?: string
  readonly name: string
  readonly code: string
  readonly category: DepartmentCategory
  readonly leaderId?: string
  readonly leaderName?: string
  readonly phone?: string
  readonly email?: string
  readonly sortOrder: number
  readonly status: DepartmentStatus
  readonly createdAt: number
  readonly memberCount: number
  /** Display names of the accounts in it, in the order the store lists them. */
  readonly memberNames: readonly string[]
}

/**
 * One navigation entry.
 *
 * `labelKey` is the console's own copy key for an entry this build ships;
 * `shipped` says whether the product put the entry there, which is what the
 * console uses to explain that deleting it only lasts until the next start.
 */
export interface WireMenu {
  readonly id: string
  readonly parentId?: string
  readonly name: string
  readonly labelKey?: string
  readonly kind: ConsoleMenuKind
  readonly routePath?: string
  readonly componentPath?: string
  /** The permission it needs, as `resourceType|action`, when it needs one. */
  readonly permission?: string
  readonly icon?: string
  readonly sortOrder: number
  readonly status: ConsoleMenuStatus
  readonly visible: boolean
  readonly shipped: boolean
  readonly createdAt: number
}

/**
 * One grant inside a role.
 *
 * `scope` says what the grant covers: `type` admits every resource of the type,
 * `resource` admits the one named, and only that second kind carries a display
 * name to show it by.
 */
export interface WireGrant {
  readonly id: string
  readonly scope: 'type' | 'resource'
  readonly resourceType: string
  readonly action: string
  readonly resourceId?: string
  readonly resourceDisplayName?: string
}

/** One role and the grants composing it. */
export interface WireRole {
  readonly id: string
  readonly name: string
  /** The stable identifier a deployment's own configuration names it by. */
  readonly code: string
  readonly description: string
  readonly kind: RoleKind
  /**
   * Whether the role holds every permission this build governs, and is brought
   * up to the catalog as the Control Plane starts.
   */
  readonly coversCatalog: boolean
  /** Absent for a role stored by a build that did not record the moment. */
  readonly createdAt?: number
  readonly grants: readonly WireGrant[]
  readonly memberCount: number
  /** Display names of the accounts holding it, in the order the store lists them. */
  readonly memberNames: readonly string[]
}

/** One computer bound to a member's account. */
export interface WireDevice {
  readonly id: string
  readonly ownerId: string
  readonly platform: string
  readonly runnerVersion: string
  /** What a member compares between the pairing page and the confirmation page. */
  readonly publicKeyDigest: string
  readonly status: string
  readonly createdAt: number
  readonly lastSeenAt: number
}

/** One company model, as the catalog holds it. */
export interface WireModel {
  /** Access-control resource id used when a role is granted this exact model. */
  readonly resourceId: string
  readonly modelRef: string
  readonly displayName: string
  readonly providerRef: string
  readonly upstreamModel: string
  readonly endpoint: string
  /** A credential reference, never secret material. */
  readonly credentialRef: string
  readonly maxOutputTokens: number
  /** What a request may carry; a Runner refuses an image for a model that does not list `image`. */
  readonly inputModalities: readonly ModelInputModality[]
  readonly status: ModelStatus
}

/** One governed knowledge base, as the console reads the catalog. */
export interface WireKnowledgeBase {
  /** The stable reference that names it across upstream renames. */
  readonly knowledgeRef: string
  /** Access-control resource id used when a role is granted this exact base. */
  readonly resourceId: string
  readonly displayName: string
  readonly description: string
  readonly kind: string
  readonly documentCount: number
  readonly processingCount: number
  /**
   * Which embedding model indexes it.
   *
   * Shown because knowledge bases that do not share one cannot be searched
   * together, and an administrator otherwise cannot see why a member's
   * selection was refused.
   */
  readonly embeddingModelId: string
  /** Whether an administrator has switched this entry on. */
  readonly adminEnabled: boolean
  /** Whether the last successful listing still held it. */
  /** Whether it can be searched at all. */
  readonly effectiveEnabled: boolean
  /** Epoch milliseconds when a successful listing last named it. */
  readonly lastDiscoveredAt: number
  /** Epoch milliseconds the source reported, when it reports one. */
  readonly upstreamUpdatedAt?: number
}

/** How the configured knowledge source is doing. */
export interface WireKnowledgeSource {
  readonly sourceCode: string
  readonly providerKind: string
  readonly health: string
  readonly lastAttemptAt?: number
  readonly lastSuccessAt?: number
  /**
   * Why the last attempt failed, as a closed word.
   *
   * A category rather than the source's own message: an operator diagnoses the
   * detail in the knowledge deployment's logs, not in a console page.
   */
  readonly lastFailure?: string
}

/** What the knowledge catalog page reads in one call. */
export interface WireKnowledgeCatalog {
  readonly source: WireKnowledgeSource
  readonly knowledgeBases: readonly WireKnowledgeBase[]
}

/** How much knowledge one role is given. */
export type WireKnowledgeAccess =
  | { readonly mode: 'none' }
  | { readonly mode: 'all' }
  | { readonly mode: 'selected'; readonly knowledgeRefs: readonly string[] }

/** One published desktop release, as the console reads it. */
export interface WireRelease {
  readonly version: string
  /** Whether this release is offered to everyone or only to staged members. */
  readonly channel: 'staged' | 'general'
  readonly publishedAt: number
  /** When an administrator withdrew it, or null while it is still offered. */
  readonly withdrawnAt: number | null
}

/** One registered release with the original signed manifest document. */
export interface WireReleaseDetail extends WireRelease {
  readonly manifest: string
}

/** Every release this deployment published, and the floor it enforces. */
export interface WireReleaseCatalog {
  readonly releases: readonly WireRelease[]
  /** The oldest version this deployment accepts, or null when it accepts every version. */
  readonly minimumVersion: string | null
}

/** One governed BI project, as the console reads the catalog. */
export interface WireBiProject {
  /** The stable reference that names it across upstream renames. */
  readonly projectRef: string
  /** Access-control resource id used when a role is granted this exact project. */
  readonly resourceId: string
  readonly displayName: string
  /** The administrator's description of the project, empty when the source supplies none. */
  readonly description: string
  /** The source's own word for what kind of project it is, empty when it supplies none. */
  readonly projectType: string
  /** The source's own word for the warehouse behind it, empty when it supplies none. */
  readonly warehouseType: string
  /** Whether an administrator has switched this entry on. */
  readonly adminEnabled: boolean
  /** Whether it can be analyzed at all. */
  readonly effectiveEnabled: boolean
  /** Epoch milliseconds when a successful listing last named it. */
  readonly lastDiscoveredAt: number
}

/** How the configured BI source is doing. */
export interface WireBiSource {
  readonly sourceCode: string
  readonly providerKind: string
  readonly health: string
  readonly lastAttemptAt?: number
  readonly lastSuccessAt?: number
  /**
   * Why the last attempt failed, as a closed word.
   *
   * A category rather than the source's own message: an operator diagnoses the
   * detail in the BI deployment's logs, not in a console page.
   */
  readonly lastFailure?: string
}

/** What the BI catalog page reads in one call. */
export interface WireBiCatalog {
  readonly source: WireBiSource
  readonly projects: readonly WireBiProject[]
}

/** How much BI one role is given. */
export type WireBiAccess =
  | { readonly mode: 'none' }
  | { readonly mode: 'all' }
  | { readonly mode: 'selected'; readonly projectRefs: readonly string[] }

/** One governed GMO category (a business line such as GB / GL), as the console reads the catalog. */
export interface WireGmoCategory {
  /** The stable reference that names it across upstream renames. */
  readonly categoryRef: string
  /** Access-control resource id used when a role is granted this exact category. */
  readonly resourceId: string
  readonly displayName: string
  /** How many results the source reported when it last listed the category. */
  readonly resultCount?: number
  /** Whether an administrator has switched this entry on. A newly discovered category starts off. */
  readonly adminEnabled: boolean
  /** Whether it can be analyzed at all. */
  readonly effectiveEnabled: boolean
  /** Epoch milliseconds when a successful listing last named it. */
  readonly lastDiscoveredAt: number
}

/** How the configured GMO source is doing. */
export interface WireGmoSource {
  readonly sourceCode: string
  readonly providerKind: string
  readonly health: string
  readonly lastAttemptAt?: number
  readonly lastSuccessAt?: number
  /**
   * Why the last attempt failed, as a closed word.
   *
   * A category rather than the source's own message: an operator diagnoses the
   * detail in the excel-tools deployment, not in a console page.
   */
  readonly lastFailure?: string
}

/** What the GMO catalog page reads in one call. */
export interface WireGmoCatalog {
  readonly source: WireGmoSource
  readonly categories: readonly WireGmoCategory[]
}

/** How much GMO one role is given. */
export type WireGmoAccess =
  | { readonly mode: 'none' }
  | { readonly mode: 'all' }
  | { readonly mode: 'selected'; readonly categoryRefs: readonly string[] }

/** One account's company-model spending in the report's time range. */
export interface WireMemberUsage {
  /** The account id; the ledger keeps it after the account itself is deleted. */
  readonly memberId: string
  /** Absent once the account has been deleted. */
  readonly loginName?: string
  /** Absent once the account has been deleted. */
  readonly displayName?: string
  readonly departmentName?: string
  /** Settled calls that produced tokens. */
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
  /** What the calls charged against the budget, which is what the ledger bills. */
  readonly chargedTokens: number
  /** When the account last sent a call in this range; absent when it sent none. */
  readonly lastCallAt?: number
}

/** The calls sent inside one time bucket. */
export interface WireUsageBucket {
  /** First moment of the bucket, in epoch milliseconds. */
  readonly start: number
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly chargedTokens: number
}

/** Everything the token monitoring page reads for one time range. */
export interface WireUsageReport {
  readonly from: number
  readonly to: number
  /** Length of one `series` bucket, which the server chooses from the range. */
  readonly bucketMs: number
  readonly totals: {
    readonly calls: number
    readonly inputTokens: number
    readonly outputTokens: number
    readonly chargedTokens: number
    /** Accounts that sent at least one call. */
    readonly activeMembers: number
  }
  /** Every account of the organization, then any deleted account that still has calls. */
  readonly members: readonly WireMemberUsage[]
  /** Buckets holding at least one call, oldest first; narrowed to one account when the request named one. */
  readonly series: readonly WireUsageBucket[]
}

/** One settled company-model call. */
export interface WireUsageRecord {
  readonly id: string
  readonly memberId: string
  /** Absent once the account has been deleted. */
  readonly displayName?: string
  readonly modelRef: string
  readonly deviceId?: string
  /** `estimated` means the provider reported no usage and the ledger charged its estimate. */
  readonly kind: 'reported' | 'estimated'
  /** True when the reconciler settled the call, which charges the whole reservation. */
  readonly reconciled: boolean
  readonly inputTokens: number
  readonly outputTokens: number
  readonly chargedTokens: number
  /** When the member sent the call, in epoch milliseconds. */
  readonly startedAt: number
  /** When the ledger settled it, in epoch milliseconds. */
  readonly settledAt: number
}

/** One page of calls, newest first. */
export interface WireUsageRecords {
  readonly records: readonly WireUsageRecord[]
  /** Every call the filter matches, not only this page. */
  readonly total: number
}

/** One `(resourceType, action)` pair a grant may name. */
export interface WirePermission {
  readonly resourceType: string
  readonly action: string
}

/** Counts on the overview. */
export interface WireOverview {
  readonly members: number
  readonly activeMembers: number
  readonly roles: number
  readonly devices: number
  readonly activeDevices: number
  readonly models: number
  readonly activeModels: number
}

/**
 * Who is signed in, and what this console may offer them.
 *
 * `permissions` lets the console leave out a control nobody could use; it is
 * not what enforces anything. Every route asks access control again, so a
 * console that showed a button it should not have still gets a refusal.
 */
export interface WireSession {
  readonly member: {
    readonly id: string
    readonly loginName: string
    readonly displayName: string
  }
  readonly organization: WireOrganization
  /** Held permissions as `resourceType|action`, for hiding controls only. */
  readonly permissions: readonly string[]
  /** What a password this console sets must satisfy, for checking a form as it is typed. */
  readonly secretPolicy: WireSecretPolicy
  /** The value every write must echo in the CSRF header. */
  readonly csrf: string
}

/**
 * The deployment's password policy, as the console receives it.
 *
 * The console checks a new password against this before sending it, so an
 * administrator reads what is wanted in their own language beside the box
 * rather than a refusal after the fact. The Control Plane still enforces it.
 */
export interface WireSecretPolicy {
  /** Fewest characters a password may have. */
  readonly minLength: number
  /** Character classes the password must contain at least one of, each. */
  readonly requiredClasses: readonly SecretCharacterClass[]
}

/**
 * What a request was refused for, when the console can say something better
 * than "that was malformed".
 *
 * A closed vocabulary rather than a sentence, because the console renders in
 * more than one language and the copy a member reads has to be the console's
 * own. `detail` says the same thing in English for a caller that is not the
 * console — a script, a log, a person reading a response body.
 */
export type WireRefusalReason =
  /** The request body was not a JSON object. */
  | 'body'
  /** A field the route cannot proceed without was absent or empty. */
  | 'fields'
  /** Another account in this organization already has that login name. */
  | 'login-taken'
  /** The password does not satisfy this deployment's password policy. */
  | 'weak-secret'
  /** Another record in this organization already has that code. */
  | 'code-taken'
  /** Another role in this organization already has that name. */
  | 'name-taken'
  /** Departments or accounts still hang from the department that was to be deleted. */
  | 'department-not-empty'
  /** Entries still sit under the navigation entry that was to be deleted. */
  | 'menu-not-empty'
  /** The role ships with the product and cannot be deleted. */
  | 'system-role'
  /** The request would delete the account it was made from. */
  | 'self-delete'
  /** Departments do not have the status that was asked for. */
  | 'department-status'
  /** Navigation entries do not have the status that was asked for. */
  | 'menu-status'
  /** The request named a navigation entry kind this build does not have. */
  | 'menu-kind'
  /** The request named a gender this build does not record. */
  | 'gender'
  /** Accounts do not have the status that was asked for. */
  | 'member-status'
  /** The catalog does not name that `(resourceType, action)` pair. */
  | 'permission'
  /** The provider endpoint was not an absolute URL. */
  | 'endpoint'
  /** The endpoint was not HTTPS, or the token ceiling was not a positive whole number. */
  | 'endpoint-security'
  /** The credential field held something that is not a credential reference. */
  | 'credential'
  /** The catalog does not have the model status that was asked for. */
  | 'model-status'
  /** The input modality list was empty, repeated a word, or named one this build does not carry. */
  | 'modalities'
  /** A signed release document was missing, unreadable, or described another version. */
  | 'release-document'
  /** The release is missing or the requested action requires it to be active. */
  | 'release-unavailable'
  /** A usage request's time range, page, or clock offset was missing, malformed, or out of range. */
  | 'usage-query'

/**
 * Why a request was not carried out.
 *
 * `error` is the word the console switches on, `reason` narrows it where the
 * console has its own copy for the case, and `detail` is the English sentence
 * for a caller that is not the console. None of the three is ever the only
 * thing that distinguishes two outcomes.
 */
export interface WireRefusal {
  readonly error:
    | 'unauthenticated'
    | 'forbidden'
    | 'malformed'
    | 'conflict'
    | 'not-found'
    | 'too-large'
    | 'unavailable'
  readonly reason?: WireRefusalReason
  readonly detail?: string
}
