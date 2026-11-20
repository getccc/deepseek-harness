/** A single governed model route for the cloud runtime. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { BUILT_IN_PROVIDER, Config, createBuiltInAdapter, plainOptions, resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import type {} from '@deepseek-ai/dsh-llm-http-transport'

export { Config }
/** The cloud transport supplies both the member's catalog and model invocation. */
export const inject = ['llm', 'llmHttpTransport']
/** Stable Cordis plugin name. */
export const name = 'team-cloud-model'

/** Register the governed Chat Completions adapter without a direct provider route.
 * @param ctx - cloud Host.
 * @param config - protocol and retry settings for the adapter. */
export function apply(ctx: Context, config: Config): void {
  const options = () => resolveAdapterOptions(plainOptions(config), launchEnvironmentOf(ctx))
  options()
  const adapter = createBuiltInAdapter(ctx, { options, transport: () => ctx.llmHttpTransport })
  const handle = ctx.llm.registerAdapter([BUILT_IN_PROVIDER], adapter)
  ctx.on('loader/volatile-update', () => { handle.replace([BUILT_IN_PROVIDER]) })
}
