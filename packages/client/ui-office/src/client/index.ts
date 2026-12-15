/**
 * Office deliverable plugin, browser half — the buttons for choosing an office format.
 *
 * The control sits over one Host fold: it writes an `office/kind` event through
 * the Team-only `office` Remote, and reads the projection of that same event.
 * Nothing about the choice is kept here, so a second browser, a reload, and
 * the model all see the same choice.
 *
 * The `office` namespace is mounted here rather than in the shared Client
 * assembly because only a Team Host serves it: a build without the office tool
 * does not mount this plugin, and never grows a namespace whose every call
 * would fail.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import officeRemote from '@deepseek-ai/dsh-api-office-controller/remote'
import type { OfficeKind } from '@deepseek-ai/dsh-office'
// Type-only: the assembled Client Remote face this plugin extends.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-office-controller/remote'
// Type-only: pulls the ui-conversation SlotMap merge (the shortcuts above the composer).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { OfficeSelect, type OfficeSelectInjected } from './OfficeSelect.tsx'
import { en, zh, type OfficeKey } from './locales.ts'

export type { OfficeKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Labels and save errors for office format buttons. */
    office: OfficeKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'office'

/** Required services: the control's slot registry, locale and Remote mount. */
export const inject = ['locale', 'remote', 'slots']

/**
 * Client plugin body: mount the office Remote and register the format buttons.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.remote.$mount(officeRemote), 'ui-office: office Remote namespace')
  ctx.inject(['locale', 'remote.office', 'slots'], registerUi)
}

/** Register the composer buttons over a live `office` namespace. */
function registerUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-office: dictionaries')

  ctx.slots.inject('conversation.input.shortcuts', () => ctx.slots.register({
    name: 'conversation.input.shortcuts',
    id: NS,
    order: 0,
    locale: NS,
    inject: (sessionId: SessionId): OfficeSelectInjected => ({
      apply: async (kind: OfficeKind) => {
        const result = await ctx.remote.office.choose(sessionId, kind)
        if (!result.ok) throw new Error(`${result.error.message} (${result.error.code})`)
      },
    }),
  }, OfficeSelect))
}
