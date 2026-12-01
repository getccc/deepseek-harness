/** Public desktop capability for the first-party Runner page. */

/** The fixed local Team Runner authority. */
export const RUNNER_ORIGIN = 'http://127.0.0.1:3090'
/** Main-process handler for an explicit employee connection request. */
export const WEBI_CONNECT_IPC = 'wework:webi-connect'

/** Only the connection's outcome reaches the initiating renderer. */
export type WebiConnectResult = { readonly status: 'connected' | 'cancelled' | 'failed'; readonly message?: string }
