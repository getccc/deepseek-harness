/** Window-chrome controls for the fully hidden sidebar (frame shell.leading seat). */
import {
  IconFolderOpenOutlineRegular, IconNewChatOutlineRegular, IconPanelLeftOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the frame's shell.leading slot declaration.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarRootInjected } from './contract/slots.ts'
import css from './HeaderLeadingControls.module.css'

/** Full props of the shell.leading occupant. */
export type HeaderLeadingControlsProps =
  PropsRuntime<'shell.leading'>
  & InjectFace<SidebarRootInjected>
  & PropsLocale<'sidebar'>

/**
 * Sidebar opener in the frame's window chrome. Desktop also offers the work
 * task and chat actions when the page can create Sessions.
 * @param props - Injected sidebar actions plus the sidebar locale seat.
 * @returns the three window-chrome controls.
 */
export function HeaderLeadingControls({
  toggleSidebar, startChat, startSession, trackEntryClick, useRemoteAccess, useShortcuts, t,
}: HeaderLeadingControlsProps) {
  const canStartSession = useRemoteAccess('session/create')
  const desktop = document.documentElement.hasAttribute('data-platform')
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  return (
    <div className={css.controls}>
      <Tooltip label={t('toggle.open')} shortcutKeys={shortcut?.keys} delayMs={500}>
        <button
          data-sidebar-opener
          type="button"
          className={css.iconButton}
          aria-label={t('toggle.open')}
          aria-keyshortcuts={shortcut?.aria}
          onClick={() => { toggleSidebar() }}
        >
          <IconPanelLeftOutlineRegular size={16} />
        </button>
      </Tooltip>
      {desktop && canStartSession && <>
        <Tooltip label={t('work.new.label')} shortcutKeys={newShortcut?.keys} delayMs={500}>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('work.new.label')}
            aria-keyshortcuts={newShortcut?.aria}
            onClick={() => {
              trackEntryClick({ menu_name: 'new_session', position: 'titlebar' })
              startSession()
            }}
          >
            <IconFolderOpenOutlineRegular size={16} />
          </button>
        </Tooltip>
        <Tooltip label={t('chat.new.label')} delayMs={500}>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('chat.new.label')}
            onClick={() => { startChat() }}
          >
            <IconNewChatOutlineRegular size={16} />
          </button>
        </Tooltip>
      </>}
    </div>
  )
}
