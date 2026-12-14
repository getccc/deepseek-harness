/**
 * The Connectors tab: its actions beside the first heading, and the official connectors with their brand icons, each
 * with an Install action or its enable switch, above the custom servers section; and the page of a connector the
 * profile does not hold.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, PluginArtworkDefault, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PluginTabProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import dingtalk from './assets/dingtalk.svg'
import feishu from './assets/feishu.svg'
import linear from './assets/linear.svg'
import notion from './assets/notion.svg'
import tencentDocs from './assets/tencent-docs.svg'
import tencentMeeting from './assets/tencent-meeting.svg'
import wecom from './assets/wecom.svg'
import { ConnectorPage } from './ConnectorPage.tsx'
import { CONNECTORS, type Connector, type ConnectorId } from './connectors.ts'
import type { ConnectorsFace, ConnectorStatus } from './connectors-store.ts'
import type { CustomServersView } from './CustomServersSection.tsx'
import type { ConnectorsLocaleKey } from './locales.ts'
import css from './ConnectorsTab.module.css'

/** Each connector's brand icon, the same file its bundle declares. */
const ICONS: Readonly<Record<ConnectorId, string>> = {
  'feishu': feishu, 'wecom': wecom, 'dingtalk': dingtalk, 'tencent-meeting': tencentMeeting, 'notion': notion,
  'tencent-docs': tencentDocs, 'linear': linear,
}

/**
 * The tab's own pages as the Plugins page keys them: the form of a new server, one server's page by its row id, and
 * the page of a connector the profile does not hold by its dictionary prefix.
 */
const NEW_PAGE = 'new'
const SERVER_PAGE = 'server:'
const CONNECTOR_PAGE = 'connector:'

/** The custom servers view a page key of the Plugins page names; no key is the lists. */
function viewOf(page: string | undefined): CustomServersView {
  if (page === undefined) return { kind: 'list' }
  return page.startsWith(SERVER_PAGE) ? { kind: 'server', id: page.slice(SERVER_PAGE.length) } : { kind: 'new' }
}

/** What the Connectors tab passes to each of its actions: the change of the view it shows. */
export interface ConnectorsActionOwnerProps {
  readonly setView: (view: CustomServersView) => void
}

/**
 * Tab props: the Plugins page's install, open, and own-page callbacks, the tab's actions and custom servers section,
 * the dictionary, and the injected face.
 */
export type ConnectorsTabProps = PropsRuntime<'plugins.tab'> & PropsRenderSlots<'connectors.actions' | 'plugins.intranet-connectors' | 'connectors.custom'>
  & PropsLocale<'connectors'> & InjectFace<ConnectorsFace>

/**
 * List every official connector above the custom servers section, with the tab's actions at the end of the first
 * heading's row; a missing connector installs at the running release through the page's install dialog, and an
 * installed one carries its enable switch. Once the states are read, a row opens the connector's page from anywhere
 * outside its action: an installed connector's page on Installed, and otherwise a page of the tab's own. A connector's
 * and a server's page are the tab's own pages on the Plugins page: while one is open, the tab shows only that page,
 * under the crumb the Plugins page draws.
 * @param props - the owner's callbacks, the actions' and the section's slots, the dictionary, and the connectors' states.
 * @returns the tab's content.
 */
export function ConnectorsTab(props: ConnectorsTabProps): ReactNode {
  const { t, install, openPackage, page, openPage, closePage, ensure, retry, setEnabled, version } = props
  const state = props.useConnectors(snapshot => snapshot)
  const language = props.useLocale(snapshot => snapshot.active)
  useEffect(() => { ensure() }, [ensure])
  const opened = CONNECTORS.find(connector => page === `${CONNECTOR_PAGE}${connector.id}`)
  if (opened !== undefined) {
    return (
      <section className={css.section} data-connectors>
        <ConnectorPage connector={opened} icon={ICONS[opened.id]} status={state.connectors[opened.packageName]}
          version={version} language={language} t={t} install={install} openPackage={openPackage} />
      </section>
    )
  }
  const customView = viewOf(page)
  const setCustomView = (view: CustomServersView): void => {
    switch (view.kind) {
      case 'list': closePage(); return
      case 'new': openPage(NEW_PAGE); return
      case 'server': openPage(`${SERVER_PAGE}${view.id}`); return
      /* v8 ignore next -- closed view union */
      default: assertNever(view)
    }
  }
  const custom = props.renderSlot('connectors.custom', { view: customView, setView: setCustomView })
  // A custom server's page replaces the tab's lists.
  if (customView.kind !== 'list') return <section className={css.section} data-connectors>{custom}</section>
  const failed = CONNECTORS.find(connector => connector.packageName === state.failed)
  return (
    <section className={css.section} data-connectors>
      <div className={css.headingRow}>
        <h3 className={css.heading}>{t('official')}</h3>
        <div className={css.actions}>{props.renderSlot('connectors.actions', { setView: setCustomView })}</div>
      </div>
      {state.status === 'error'
        ? (
          <p className={css.notice} role="alert">
            {t('loadFailed')}
            <Button variant="ghost" size="sm" onClick={retry}>{t('retry')}</Button>
          </p>
        )
        : null}
      {failed === undefined
        ? null
        : <p className={css.notice} role="alert">{t('switchFailed', { name: t(`${failed.id}.title`) })}</p>}
      <ul className={css.list} aria-busy={state.status === 'loading'}>
        {CONNECTORS.map(connector => (
          <OfficialConnectorRow key={connector.id} connector={connector} status={state.connectors[connector.packageName]}
            busy={state.busy.includes(connector.packageName) || state.locked.includes(connector.packageName)}
            t={t} install={install} openPackage={openPackage} openPage={openPage} version={version} setEnabled={setEnabled} />
        ))}
      </ul>
      <section className={css.extensions}>
        <h3 className={css.heading}>{t('extensions')}</h3>
        {props.renderSlot('plugins.intranet-connectors', {
          install, update: props.update, openPackage, ...props.renderBundleConfig && { renderBundleConfig: props.renderBundleConfig },
          ...props.renderBundleActivation && { renderBundleActivation: props.renderBundleActivation },
        })}
      </section>
      {custom}
    </section>
  )
}

function OfficialConnectorRow({
  connector: { id, packageName }, status, busy, t, install, openPackage, openPage, version, setEnabled,
}: Pick<ConnectorsTabProps, 't' | 'install' | 'openPackage' | 'openPage' | 'version' | 'setEnabled'> & {
  readonly connector: Connector
  readonly status: ConnectorStatus | undefined
  readonly busy: boolean
}): ReactNode {
  const title = t(`${id}.title`)
  const installed = status === 'installed' || status === 'enabled'
  const open = useCallback(() => {
    if (installed) openPackage(packageName)
    else openPage(`${CONNECTOR_PAGE}${id}`)
  }, [id, installed, openPackage, openPage, packageName])
  const installConnector = useCallback(() => {
    if (version !== undefined) install({ spec: `${packageName}@${version}`, title, version })
  }, [install, packageName, title, version])
  return <ConnectorRow officialId={id} name={packageName} title={title} description={t(`${id}.description`)}
    icon={ICONS[id]} t={t} installed={installed} status={status} busy={busy} setEnabled={setEnabled}
    open={open} install={status === 'missing' && version !== undefined ? installConnector : undefined} />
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
  name, title, description, icon, officialId, installed, status, busy, failed, t, install, installUnavailable,
  open, setEnabled, renderBundleActivation,
}: {
  readonly name: string
  readonly title: string
  readonly description: string | undefined
  readonly icon: string | undefined
  readonly officialId?: ConnectorId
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
  const listed = installed || (officialId !== undefined && status !== undefined)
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
    <li className={listed ? `${css.row} ${css.link}` : css.row} data-connector={officialId} data-market-entry={officialId === undefined ? name : undefined}>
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
