/** Controls on the desktop-owned backdrop, isolated from the WebI login document. */
import { ipcRenderer } from 'electron'
import { WEBI_OVERLAY_IPC } from './webi-ipc.ts'

window.addEventListener('DOMContentLoaded', () => {
  const backdrop = document.getElementById('backdrop')
  const close = document.getElementById('close')
  const site = document.getElementById('site')
  const dismiss = (): void => { ipcRenderer.send(WEBI_OVERLAY_IPC.dismiss) }
  close?.addEventListener('click', dismiss)
  let startedOutside = false
  backdrop?.addEventListener('pointerdown', (event) => { startedOutside = event.target === backdrop })
  backdrop?.addEventListener('click', (event) => { if (startedOutside && event.target === backdrop) dismiss() })
  ipcRenderer.on(WEBI_OVERLAY_IPC.host, (_event, host: string) => { if (site) site.textContent = host })
})
