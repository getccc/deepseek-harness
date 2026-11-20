/** Launch the cloud Web and Agent profile through the shared dsh command. */
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'
import { Command } from 'commander'

/** Stable Cordis plugin name. */
export const name = 'team-cloud-agent-startup'
/** The CLI owns this profile's arguments and exit handling. */
export const inject = ['cmdlineArgs']

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Profile command accepted and cloud services may initialize. */
    teamCloudStartup: { readonly accepted: true }
  }
}

/** Parse the app invocation before mounting its runtime or opening its database.
 * @param ctx - launcher Context. */
export function apply(ctx: Context): void {
  const command = new Command().name('dsh --profile team-cloud-agent')
    .description('Serve organization Web conversations and cloud Agents.')
    .helpOption('-h, --help', 'show this help')
    .action(() => { ctx.provide('teamCloudStartup', { accepted: true }) })
  parseCmdline(ctx, command)
}
