/**
 * API-key authentication, discovery, and the official model listing for the
 * official DeepSeek route, plus the `built-in` route a mounted LLM HTTP
 * transport supplies. The member
 * route is registered only while its credential reference resolves, so a
 * keyless composition advertises no DeepSeek models and the route appears the
 * moment a key is stored; the built-in route follows the transport, whose
 * credential lives on the Control Plane. Each registration re-registers in
 * place when its route set or retry policy changes.
 * @module @deepseek-ai/dsh-llm-deepseek-api-key
 */
import { FiberState, type Context } from '@deepseek-ai/cordis'
import { APP_IDENTITY, INVALID_CREDENTIAL_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import type { AdapterRegistrationHandle, LlmAdapter, LlmModelBadge, ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { credentialRefConfigured } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-llm-http-transport'
import { DeepSeekAuthError } from '@deepseek-ai/dsh-deepseek-auth'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import {
  BUILT_IN_PROVIDER, catalogModelInfo, createBuiltInAdapter, createDeepSeekAdapter, createModelListingCache,
  refuseListedModel, resolveListedCatalog,
} from '@deepseek-ai/dsh-llm-deepseek'
import type { CatalogRefusal, DeepSeekCatalogModel, DeepSeekRequestAuth, ListingView, ModelListing } from '@deepseek-ai/dsh-llm-deepseek'
import { Config, plainOptions, resolveAdapterOptions } from './config.ts'
import type { ResolvedDeepSeekOptions } from './config.ts'

export { Config } from './config.ts'
export type { Options, ResolvedDeepSeekOptions } from './config.ts'
export const name = 'llm-deepseek-api-key'
export const inject = ['llm', 'deepseekAuth']

const PROVIDER = 'deepseek-official'
/** Fiber states in which a late credential lookup must leave the registry alone. */
const INACTIVE_STATES: ReadonlySet<FiberState> = new Set([
  FiberState.UNLOADING,
  FiberState.DISPOSED,
  FiberState.FAILED,
])
/** Console tag of listing diagnostics; product profiles mount no console exporter for `ctx.logger`. */
const LOG_TAG = '[llm-deepseek-api-key]'

/** Connection facts of one operation: protocol settings plus the catalog resolved with them. */
interface OfficialConnection extends ResolvedDeepSeekOptions {
  /** Selectable models: the configured catalog, or the offered part of the followed listing. */
  readonly offered: readonly DeepSeekCatalogModel[]
  /** Listed models refused before network I/O, by id. */
  readonly refusals: ReadonlyMap<string, CatalogRefusal>
  /** Listed badges of offered models, by id; empty without a followed listing. */
  readonly badges: ReadonlyMap<string, LlmModelBadge>
}

/**
 * One adapter's registration, holding whatever route set it was last given.
 * The registry captures the route set and the retry policy at registration,
 * so a change to either re-registers through `replace`, which swaps in one
 * synchronous registry section: disposing and re-registering instead would
 * publish an empty route set between the two. The registry refuses an empty
 * first registration, so none is made until some route is on; `replace([])`
 * then carries a live registration through a later empty stretch.
 */
function routeRegistration(ctx: Context, adapter: LlmAdapter, retryPolicy: () => ResolvedRetryPolicy): (routes: string[]) => void {
  let registration: AdapterRegistrationHandle | undefined
  let registered: { routes: string[]; retryPolicy: ResolvedRetryPolicy } | undefined
  return (routes) => {
    const facts = { routes, retryPolicy: retryPolicy() }
    if (deepEqualJson(facts, registered)) return
    if (registration === undefined) {
      if (routes.length > 0) registration = ctx.llm.registerAdapter(routes, adapter)
    } else {
      registration.replace(routes)
    }
    registered = facts
  }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const settingsNs = ctx.fiber.entry?.options.id ?? name
  const options = () => resolveAdapterOptions(plainOptions(config), launchEnvironmentOf(ctx))
  options()
  // Every other DeepSeek consumer billed by the API key sends this route's key to this route's deployment.
  ctx.effect(() => ctx.deepseekAuth.connect('api-key', PROVIDER, () => {
    const connection = options()
    return { baseURL: connection.baseURL, reference: connection.apiKeyEnv, owner: settingsNs }
  }), 'llm-deepseek-api-key: API-key deployment')
  /**
   * The key `ctx.deepseekAuth` releases for `endpoint` from one configuration generation, in the header Messages
   * expects; `undefined` when none is configured or `endpoint` is outside the route's deployment. An unusable key fails
   * as this route's `INVALID_CREDENTIAL`; store failures propagate.
   */
  const resolveAuth = async (connection: ResolvedDeepSeekOptions, endpoint: string): Promise<DeepSeekRequestAuth | undefined> => {
    try {
      return await ctx.deepseekAuth.authorize({
        consumer: settingsNs, accepts: ['api-key'], billing: 'api-key', destination: { url: endpoint },
        connections: { 'api-key': { baseURL: connection.baseURL, reference: connection.apiKeyEnv } },
        apiKeyHeaders: ['x-api-key'],
      })
    } catch (error) {
      if (error instanceof DeepSeekAuthError && error.code === 'INVALID_CREDENTIAL') {
        throw new LlmError(error.message, INVALID_CREDENTIAL_CODE, { cause: error })
      }
      throw error
    }
  }
  const missingCredential = (connection: ResolvedDeepSeekOptions) => new LlmError(
    `llm-deepseek: no API key for provider route "${PROVIDER}"; store ${connection.apiKeyEnv} through the credentials`
    + ` service (the web Models page writes it), or export ${connection.apiKeyEnv} in the launching environment`,
    'MISSING_CREDENTIAL',
  )
  const listings = createModelListingCache(ctx, name, PROVIDER, {
    settings: () => options().listing,
    credential: async url => (await resolveAuth(options(), url))?.headers,
  })
  let reportedListing: ModelListing | undefined
  /** Resolve the catalog, reporting each listing's hidden entries and dropped badges once. */
  const connectionOf = (connection: ResolvedDeepSeekOptions, view: ListingView | undefined): OfficialConnection => {
    if (view === undefined) return { ...connection, offered: connection.models, refusals: new Map(), badges: new Map() }
    const catalog = resolveListedCatalog({
      listing: view.listing?.entries,
      supported: connection.models,
      overrides: {},
      routeMaxTokens: connection.maxTokens,
      clientVersion: APP_IDENTITY.version,
    })
    if (view.listing !== reportedListing) {
      reportedListing = view.listing
      for (const problem of catalog.problems) console.warn(LOG_TAG, problem)
    }
    return { ...connection, models: catalog.resolution, offered: catalog.offered, refusals: catalog.refusals, badges: catalog.badges }
  }
  // The declaration outlives the route: it is what keeps the Models card and
  // the first-run key prompt reachable while the route below is dormant.
  ctx.llm.registerConfigurableProviders([
    { provider: PROVIDER, displayName: 'DeepSeek API', settingsNs, settingsPath: [] },
  ])
  const retryPolicy = (): ResolvedRetryPolicy => options().retryPolicy

  const member = routeRegistration(ctx, createDeepSeekAdapter<OfficialConnection>(ctx, {
    providerName: 'DeepSeek',
    options: () => {
      const connection = options()
      return connectionOf(connection, connection.listing === undefined ? undefined : listings.current())
    },
    connect: async (signal) => {
      const connection = options()
      if (connection.listing === undefined) return connectionOf(connection, undefined)
      let view: ListingView
      try { view = await listings.view(connection.listing, signal) }
      catch (error) {
        if (signal?.aborted === true) throw error
        // The cache keeps the previous credential's listing when this lookup fails, so gate nothing;
        // `resolveAuth` reports the failure on the model request, after the turn records the prompt.
        return connectionOf(connection, undefined)
      }
      return connectionOf(connection, view)
    },
    resolveAuth,
    missingCredential,
    admit: (connection, model) => { refuseListedModel(model, connection.refusals.get(model)) },
    // The route is registered only while a key is present, so discovery lists the catalog without
    // judging the key; a key no request header can carry is reported by the model request.
    discoverModels: async (provider) => {
      const connection = options()
      if (connection.listing === undefined) {
        try {
          if (await resolveAuth(connection, connection.baseURL) === undefined) return []
        } catch (error) {
          if (!(error instanceof LlmError && error.code === INVALID_CREDENTIAL_CODE)) throw error
        }
        return connection.models.map(model => catalogModelInfo(provider, model))
      }
      let view: ListingView
      try { view = await listings.view(connection.listing) }
      catch (error) {
        if (error instanceof LlmError && error.code === 'INVALID_CREDENTIAL') {
          return connection.models.map(model => catalogModelInfo(provider, model))
        }
        throw error
      }
      if (!view.authenticated) return []
      const { offered, badges } = connectionOf(connection, view)
      return offered.map(model => catalogModelInfo(provider, model, badges.get(model.id)))
    },
  }), retryPolicy)
  // Whether the member route's reference resolves right now, read from the
  // same two planes `resolveApiKey` reads: the credentials seam when mounted,
  // otherwise the launching environment alone.
  let memberKeyConfigured = false
  const syncMember = (): void => { member(memberKeyConfigured ? [PROVIDER] : []) }
  // Credential lookups are asynchronous and may overlap: the latest one owns
  // the registry, and none of them touches it once this fiber is going away.
  let evaluation = 0
  const reevaluateMemberRoute = async (): Promise<void> => {
    const generation = ++evaluation
    const configured = await credentialRefConfigured(ctx, options().apiKeyEnv)
    if (generation !== evaluation || INACTIVE_STATES.has(ctx.fiber.state)) return
    memberKeyConfigured = configured
    syncMember()
  }
  const reevaluateInBackground = (): void => {
    void reevaluateMemberRoute().catch((error: unknown) => {
      ctx.logger.error('llm-deepseek: keeping the previously registered routes after a refused update')
      ctx.logger.error(error)
    })
  }
  ctx.on('credentials/reference-updated', (ref) => {
    if (ref === options().apiKeyEnv) reevaluateInBackground()
  })
  // A credentials seam attaching or detaching changes which plane answers, so
  // the route is re-judged on both edges; the plugin's own unload is not one.
  ctx.inject(['credentials'], (scoped) => {
    reevaluateInBackground()
    scoped.effect(() => () => {
      if (!INACTIVE_STATES.has(ctx.fiber.state)) reevaluateInBackground()
    }, 'llm-deepseek: credentials seam detached')
  })

  // The built-in route lives exactly as long as the transport that carries it.
  let syncBuiltIn: (() => void) | undefined
  ctx.inject(['llmHttpTransport'], (scoped) => {
    const builtIn = routeRegistration(scoped, createBuiltInAdapter(scoped, {
      options, transport: () => scoped.get('llmHttpTransport'),
      disableThinking: config.disableBuiltInThinking === true,
      implicitThinkingModels: new Set(config.builtInImplicitThinkingModels),
    }), retryPolicy)
    syncBuiltIn = () => { builtIn([BUILT_IN_PROVIDER]) }
    syncBuiltIn()
    scoped.effect(() => () => { syncBuiltIn = undefined }, 'llm-deepseek: built-in transport detached')
  })

  // Starting or stopping to follow the listing discards it, so restoring the built-in
  // catalog after a customization reloads the listing on the next access.
  let following = options().listing !== undefined
  ctx.on('loader/volatile-update', () => {
    let next: boolean
    try { next = options().listing !== undefined }
    catch (error) { ctx.logger.warn(error); return }
    if (next !== following) listings.invalidate()
    following = next
    // A changed retry policy re-registers at once; a renamed reference is
    // re-judged behind it.
    syncMember()
    syncBuiltIn?.()
    reevaluateInBackground()
  })
  // Loading completes only once the route set is known, so a request issued
  // right after the plugin's own await never lands in an unregistered window.
  await reevaluateMemberRoute()
}
