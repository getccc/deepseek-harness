/** The composer control choosing which office document this conversation should produce. */

import { useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the ui-conversation SlotMap merge (the shortcuts above the composer).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the `office` SessionProjectionMap merge for useProjection.
import type {} from '@deepseek-ai/dsh-tool-office/client'
import type { OfficeKind } from '@deepseek-ai/dsh-office'
import css from './OfficeSelect.module.css'

/**
 * The kinds this control offers, in display order. Mirrors the vocabulary's
 * `OFFICE_KINDS`; kept local because a client bundle may not import a runtime
 * value across plugins.
 */
const OFFICE_KINDS = ['word', 'ppt', 'excel', 'chart'] as const satisfies readonly Exclude<OfficeKind, 'none'>[]

/** What this control needs from the plugin that registered it. */
export interface OfficeSelectInjected {
  /** Record one office-kind choice, as the whole choice it makes. */
  apply: (kind: OfficeKind) => Promise<void>
}

/** Full control props: the composer zone's runtime share, the locale seat, and the plugin's face. */
export type OfficeSelectProps =
  PropsRuntime<'conversation.input.shortcuts'>
  & InjectFace<OfficeSelectInjected>
  & PropsLocale<'office'>

/**
 * Choose this conversation's office deliverable from the composer.
 *
 * Single-select: the chosen kind is read from the `office` projection rather
 * than held here, so a reload or a second browser shows the same choice.
 * Clicking the chosen kind again clears it back to no imposed format.
 * @param props - the composer zone's runtime share, the account-side face, and the locale seat.
 * @returns the control, or null in a build whose Host folds no office choice
 * or for a chat Session, whose tool-less preset produces no document.
 */
export function OfficeSelect({ sessionId, useSessions, useProjection, apply, t }: OfficeSelectProps) {
  const choice = useProjection('office')
  const kind = useSessions(s => s.byId[sessionId]?.kind)
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle')

  if (choice === undefined || kind === 'chat') return null

  const saving = status === 'saving'
  const choose = (format: typeof OFFICE_KINDS[number]): void => {
    setStatus('saving')
    void apply(format === choice.kind ? 'none' : format).then(
      () => { setStatus('idle') },
      () => { setStatus('failed') },
    )
  }

  return (
    <div className={css.formats} role="group" aria-label={t('group.label')} aria-busy={saving}>
      {OFFICE_KINDS.map(format => (
        <button
          key={format}
          type="button"
          className={css.format}
          aria-pressed={choice.kind === format}
          aria-disabled={saving}
          onClick={saving ? undefined : () => { choose(format) }}
        >
          {t(`kind.${format}`)}
        </button>
      ))}
      {status === 'failed' && <span role="alert" className={css.error}>{t('choice.failed')}</span>}
    </div>
  )
}
