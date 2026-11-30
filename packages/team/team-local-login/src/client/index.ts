/** Browser account launcher for the Team Runner sidebar. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
// Type-only: pulls ctx.locale and ctx.slots into the client Context.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the settings.launcher slot declaration into this program.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the conversation.hero.headline slot declaration into this program.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the conversation.chat.assistant-identity slot declaration into this program.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls ctx.uiWorkspace into the client Context.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { ACCOUNT_PATH, LOGOUT_PATH, OPEN_PATH, PASSWORD_PATH, PRODUCT_PATH, SIGNED_IN_PARAM } from '../paths.ts'
import { AssistantIdentity } from './AssistantIdentity.tsx'
import { HeroGreeting } from './HeroGreeting.tsx'
import { ProductVersionRow } from './ProductVersionRow.tsx'
import type { ChangePasswordResult, PasswordPolicy } from './ChangePasswordDialog.tsx'
import {
  TeamAccountLauncher, type TeamAccountLauncherInjected, type TeamMemberIdentity,
} from './TeamAccountLauncher.tsx'
import { en, zh, type TeamAccountKey } from './locales.ts'

export type { TeamAccountActionOwnerProps } from './account-slots.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Team member launcher copy. */
    'team.account': TeamAccountKey
  }
}

/** Dictionary namespace owned by the Team account launcher. */
export const NS = 'team.account'

/** Required browser services for the localized Settings launcher and the sign-in landing. */
export const inject = ['slots', 'locale', 'remote', 'uiWorkspace']

/** Validate the intentionally small identity response from the local Host. */
function isMemberIdentity(value: unknown): value is TeamMemberIdentity {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<TeamMemberIdentity>
  return typeof candidate.loginName === 'string' && typeof candidate.displayName === 'string'
}

/** Read the account belonging to the current local browser session. */
async function loadAccount(): Promise<TeamMemberIdentity> {
  const response = await fetch(ACCOUNT_PATH.slice(1), {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`team account endpoint refused with ${String(response.status)}`)
  const body: unknown = await response.json()
  if (!isMemberIdentity(body)) throw new Error('team account endpoint returned an invalid identity')
  return body
}

/** Read the installed product version; a deployment that names none answers 404. */
async function loadProductVersion(): Promise<string | undefined> {
  const response = await fetch(PRODUCT_PATH.slice(1), {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`team product endpoint refused with ${String(response.status)}`)
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || !('version' in body) || typeof body.version !== 'string') {
    throw new Error('team product endpoint returned an invalid version')
  }
  return body.version
}

/** Failure words the local Host answers a password change with, and the reason each means. */
const PASSWORD_FAILURES = {
  'current-secret-incorrect': 'current-incorrect',
  'secret-unchanged': 'unchanged',
  'weak-secret': 'weak',
  'unauthorized': 'expired',
  'unreachable': 'unreachable',
  'update-required': 'update-required',
  'unsupported': 'unsupported',
} as const

/** Whether a refusal's `policy` carries the fields the dialog states to the member. */
function isPasswordPolicy(value: unknown): value is PasswordPolicy {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<PasswordPolicy>
  return typeof candidate.minLength === 'number' && Array.isArray(candidate.requiredClasses)
}

/** Ask the local Host to replace the signed-in member's password. */
async function changePassword(currentSecret: string, newSecret: string): Promise<ChangePasswordResult> {
  let response: Response
  try {
    response = await fetch(PASSWORD_PATH.slice(1), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'accept': 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ currentSecret, newSecret }),
    })
  } catch {
    // The local Host itself did not answer, which reads as a network failure.
    return { ok: false, reason: 'unreachable' }
  }
  if (response.ok) return { ok: true }
  const body: unknown = await response.json().catch(() => undefined)
  const word = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined
  const reason = typeof word === 'string' && Object.hasOwn(PASSWORD_FAILURES, word)
    ? PASSWORD_FAILURES[word as keyof typeof PASSWORD_FAILURES]
    : 'failed'
  if (reason !== 'weak') return { ok: false, reason }
  const policy = typeof body === 'object' && body !== null && 'policy' in body ? body.policy : undefined
  return isPasswordPolicy(policy) ? { ok: false, reason, policy } : { ok: false, reason }
}

/**
 * Land a member who has just signed in on an empty conversation.
 *
 * The selection is persisted per browser while the conversations belong to
 * this computer, so a second member signing in would otherwise arrive inside
 * the first member's conversation. The parameter is removed from the address
 * as it is consumed, so a reload keeps whatever they have opened since.
 * @param ctx - client root context carrying the Session selection.
 */
function landOnEmptyConversation(ctx: ClientContext): void {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(SIGNED_IN_PARAM)) return
  ctx.uiWorkspace.clearSession()
  url.searchParams.delete(SIGNED_IN_PARAM)
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

/** Recheck the local sign-in on credential changes and after reconnecting. */
function watchSignIn(ctx: ClientContext): void {
  ctx.effect(() => {
    const controller = new AbortController()
    let navigating = false
    const check = (): void => {
      if (navigating) return
      void fetch(ACCOUNT_PATH.slice(1), { method: 'HEAD', credentials: 'same-origin', signal: controller.signal }).then(
        (response) => {
          if (response.status !== 401 || controller.signal.aborted || navigating) return
          navigating = true
          window.location.replace(OPEN_PATH)
        },
        (error: unknown) => {
          if (!controller.signal.aborted) ctx.logger('team-local-login').debug('local sign-in check failed', error)
        },
      )
    }
    const offReset = ctx.on('connection/reset', check)
    const offRecord = ctx.remote.$on('credentials/record-updated', check)
    check()
    return () => {
      controller.abort()
      offReset()
      offRecord()
    }
  }, 'team-local-login: sign-in changes')
}

/** Register the localized account launcher into the Settings shell. */
export function apply(ctx: ClientContext): void {
  landOnEmptyConversation(ctx)
  watchSignIn(ctx)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'team-local-login: account dictionaries')
  const operations = (): TeamAccountLauncherInjected => ({
    loadAccount,
    signOut: () => { window.location.assign(LOGOUT_PATH) },
    changePassword,
  })

  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher',
    locale: NS,
    // The member row lays out its own trailing actions; the desktop update
    // control is the one this deployment ships.
    children: { 'team.account.action': { kind: 'list', scope: 'root' } },
    inject: operations,
  }, TeamAccountLauncher))

  // The blank-session headline greets whoever is signed in; a composition
  // without an account keeps the shell's own line.
  ctx.slots.inject('conversation.hero.headline', () => ctx.slots.register({
    name: 'conversation.hero.headline',
    locale: NS,
    inject: operations,
  }, HeroGreeting))

  // Settings names the installed product's release, which is what a member
  // reports and updates, in place of the client build's DSH version. The row
  // shadows the General section's own version row by sharing its id.
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'current-version',
    order: 100,
    priority: -1,
    locale: NS,
    inject: () => ({ loadProductVersion }),
  }, ProductVersionRow))

  // Every reply in the transcript opens with the same face and name the hero uses.
  ctx.slots.inject('conversation.chat.assistant-identity', () => ctx.slots.register({
    name: 'conversation.chat.assistant-identity',
    locale: NS,
  }, AssistantIdentity))
}
