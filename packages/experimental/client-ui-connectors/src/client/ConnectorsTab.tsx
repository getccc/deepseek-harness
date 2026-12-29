/** The Team intranet catalog shares connector state with the Installed workspace. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, PluginArtworkDefault, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConnectorsFace, ConnectorStatus } from './connectors-store.ts'
import type { ConnectorsLocaleKey } from './locales.ts'
import css from './ConnectorsTab.module.css'

type ConnectorsTabProps = PropsRuntime<'plugins.tab'> & PropsRenderSlots<'plugins.intranet-connectors'>
  & PropsLocale<'connectors'> & InjectFace<ConnectorsFace>

/**
 * Display intranet connectors with package actions supplied by the Plugins page.
 * @param props - Catalog slot, connector state and package actions.
 * @returns The intranet connector list.
 */
export function ConnectorsTab(props: ConnectorsTabProps): ReactNode {
  const { t, install, openPackage, ensure, retry } = props
  const status = props.useConnectors(snapshot => snapshot.status)
  useEffect(() => { ensure() }, [ensure])
  return (
    <section className={css.section} data-connectors>
      {status === 'error' && (
        <p className={css.notice} role="alert">
          {t('loadFailed')}
          <Button variant="ghost" size="sm" onClick={retry}>{t('retry')}</Button>
        </p>
      )}
      <section className={css.extensions}>
        <h3 className={css.heading}>{t('extensions')}</h3>
        {props.renderSlot('plugins.intranet-connectors', {
          install, update: props.update, openPackage, ...props.renderBundleConfig && { renderBundleConfig: props.renderBundleConfig },
          ...props.renderBundleActivation && { renderBundleActivation: props.renderBundleActivation },
        })}
      </section>
    </section>
  )
}

type CatalogRowProps = PropsRuntime<'plugins.intranet-connectors.row'> & PropsLocale<'connectors'> & InjectFace<ConnectorsFace>

/**
 * Render an intranet package with the same controls and Host enablement as an official connector.
 * @param props - localized catalog entry, navigation and profile state.
 * @returns the connector row.
 */
export function IntranetConnectorRow(props: CatalogRowProps): ReactNode {
  const state = props.useConnectors(snapshot => snapshot)
  const status = state.connectors[props.name]
  return <ConnectorRow {...props} status={status} busy={state.busy.includes(props.name) || state.locked.includes(props.name)
    || status === undefined || status === 'missing' || state.status === 'error'} failed={state.failed === props.name} />
}

function ConnectorRow({
  name, title, description, icon, installed, status, busy, failed, t, install, installUnavailable,
  open, setEnabled, renderBundleActivation,
}: {
  readonly name: string
  readonly title: string
  readonly description: string | undefined
  readonly icon: string | undefined
  readonly installed: boolean
  readonly status: ConnectorStatus | undefined
  readonly busy: boolean
  readonly failed?: boolean
  readonly t: Translate<ConnectorsLocaleKey>
  readonly install: (() => void) | undefined
  readonly installUnavailable?: string | undefined
  readonly open: () => void
  readonly setEnabled: ConnectorsFace['setEnabled']
  readonly renderBundleActivation?: PluginTabProps['renderBundleActivation']
}): ReactNode {
  const [failedIcon, setFailedIcon] = useState<string>()
  const [prompt, setPrompt] = useState(false)
  const listed = installed
  const onToggle = useCallback((enabled: boolean): void => {
    setPrompt(false)
    if (enabled && renderBundleActivation) setEnabled(name, true, () => { setPrompt(true) })
    else setEnabled(name, enabled)
  }, [name, renderBundleActivation, setEnabled])
  const installButton = !installed && install !== undefined ? (
    <Button variant="outline" size="sm" aria-label={t('installTitle', { name: title })} aria-disabled={installUnavailable ? true : undefined}
      onClick={installUnavailable ? undefined : install}>{t('install')}</Button>
  ) : null
  return (
    <li className={listed ? `${css.row} ${css.link}` : css.row} data-market-entry={name}>
      <span className={css.icon} aria-hidden="true">{icon === undefined || icon === failedIcon ? <PluginArtworkDefault size={36} />
        : <img src={icon} width={36} height={36} alt="" referrerPolicy="no-referrer" onError={() => { setFailedIcon(icon) }} />}</span>
      <div className={css.main}>
        {listed
          ? (
            <button type="button" className={`${css.title} ${css.open}`} aria-label={t('openTitle', { name: title })}
              onClick={open}>{title}</button>
          )
          : <span className={css.title}>{title}</span>}
        {description === undefined ? null : <span className={css.description}>{description}</span>}
        {failed ? <span className={css.notice} role="alert">{t('switchFailed', { name: title })}</span> : null}
      </div>
      <div className={css.end}>
        {installed
          ? (
            <Switch checked={status === 'enabled'} label={title} disabled={busy}
              onChange={onToggle} />
          )
          : null}
        {installUnavailable && installButton ? <Tooltip label={installUnavailable} side="bottom" portal>{installButton}</Tooltip> : installButton}
      </div>
      {prompt && status === 'enabled' && renderBundleActivation?.({
        packageName: name, onDismiss: () => { setPrompt(false) }, onOpenDetails: () => { setPrompt(false); open() },
      })}
    </li>
  )
}
