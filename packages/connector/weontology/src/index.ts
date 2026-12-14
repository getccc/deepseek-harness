/**
 * Read-only WeOntology Studio catalog lookups for a DSH profile.
 * @module @deepseek-ai/dsh-weontology
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import s from '@deepseek-ai/schemastery'
import { WeOntologyError } from './errors.ts'
import { operations, queryCatalog, sections, sourceKinds } from './query.ts'
import { readCatalog, type CatalogSource } from './source.ts'
import { queryStudio, resources } from './studio.ts'

/** Cordis plugin identity. */
export const name = 'weontology'

/** Registries for the query tool and the user-invoked skill. */
export const inject = ['tools', 'skills']

/** Operator-owned catalog sources and per-call limits. */
export interface Config {
  /** Absolute path to the exported ontology.json file. */
  snapshotPath?: string
  /** Studio HTTP(S) base URL used for live queries. */
  endpoint?: string
  /** Absolute path to a supported answer engine provided independently of the snapshot. */
  answerEnginePath?: string
  /** Optional Studio design ID that limits the live export. */
  designId?: string
  /** Host environment variable containing the Studio token. Defaults to WEO_TOKEN. */
  tokenEnv: string
  /** Catalog retrieval deadline in milliseconds. */
  timeoutMs: number
  /** Maximum UTF-8 bytes in a snapshot or decompressed HTTP response. */
  maxCatalogBytes: number
  /** Maximum UTF-8 bytes in a complete JSON tool result. */
  maxResultBytes: number
}

/** Validates catalog locations and bounds. */
export const Config: s<Config> = s.object({
  snapshotPath: s.string().min(1),
  endpoint: s.string().min(1),
  answerEnginePath: s.string().min(1),
  designId: s.string().min(1),
  tokenEnv: s.string().min(1).default('WEO_TOKEN'),
  timeoutMs: s.natural().min(1).max(2_147_483_647).default(10_000),
  maxCatalogBytes: s.natural().min(1).default(8 * 1024 * 1024),
  maxResultBytes: s.natural().min(1).default(16 * 1024),
})

const TOOL_DESCRIPTION = 'Query WeOntology models, data mappings, libraries, business rules, observations, and document drafts. Use stats for catalog counts, inspect for structured records, and ask for business questions and document drafts. Include the data timestamp. A null cardinality means Studio did not specify one. Disambiguate objects using the returned design ID and object ID.'

const SKILL_INSTRUCTIONS = '使用 `weontology` 并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。业务问答与观测查询默认尝试实时，工具返回快照时注明快照时间。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。工具不可用时，请用户在工作任务的标准模式中使用 `/weontology`。'

const LIVE_SKILL_INSTRUCTIONS = '使用 `weontology` 查询 Studio 实时数据，并说明数据时间。目录数量用 stats，清单与字段用 inspect 或结构查询，业务问题和单据草稿用 ask。用户未附问题时查目录统计。保留工具给出的本体范围和缺失提示。生成单据仅交付草稿。Studio 查询失败时，报告工具返回的原因。'

/**
 * Mount the WeOntology tool and its explicit invocation skill.
 * @param ctx - Context containing the tool and skill registries.
 * @param config - Validated locations, credential variable, and retrieval limits.
 * @throws {WeOntologyError} If the enabled plugin has no usable source configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const sources = resolveSources(config)
  const liveOnly = sources.snapshot === undefined
  ctx.tools.register(defineTool({
    name: 'weontology',
    description: TOOL_DESCRIPTION,
    parameters: {
      operation: {
        type: 'string', enum: [...operations, 'ask', 'inspect'], required: true,
        description: 'ask answers one business question. inspect reads a Studio 1.1 resource. designs, list, get, search, relations, and stats query the structure.',
      },
      source: {
        type: 'string', enum: liveOnly ? ['live'] as const : sourceKinds,
        description: liveOnly ? 'This profile queries Studio live. Omit source or select live.'
          : 'Omit for the default: ask and observations prefer configured live data with dated snapshot fallback. Other operations prefer snapshots. Select live to require a current Studio response, or snapshot to read only the export.',
      },
      design: {
        type: 'string',
        description: 'Optional design ID or name. For inspect tables, use the data source name or ID. For classes, use the library ontology name or ID.',
      },
      query: {
        type: 'string',
        description: 'Pass the original question for ask, an object identifier for get, or a keyword for search or inspect.',
      },
      section: {
        type: 'string', enum: sections,
        description: 'For get only. Defaults to overview. Read attributes, relations, or actions for their full lists.',
      },
      resource: {
        type: 'string', enum: resources,
        description: 'Resource for inspect. observations includes distributions, document counts, and data checks.',
      },
      offset: { type: 'integer', description: 'Use nextOffset from the previous page with the same filters. Defaults to 0.' },
      limit: { type: 'integer', description: 'Maximum items on this page, from 1 to 100. Defaults to 20.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, properties: {
          source: { type: 'string', enum: sourceKinds, required: true },
          generatedAt: { type: 'string', required: true, description: 'Studio export timestamp.' },
          dataAsOf: { type: 'string', description: 'Timestamp of the observations used in the answer.' },
          fallback: { type: 'string', enum: ['studio_unavailable'], description: 'A live query used the snapshot because Studio was unavailable.' },
          status: { type: 'string', enum: ['ok', 'design_not_found', 'object_not_found', 'ambiguous_object'], required: true },
          total: { type: 'integer', required: true, description: 'Item count before pagination.' },
          items: { type: 'array', required: true, description: 'Matching records or candidates for an ambiguous object.' },
          nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
        },
      },
      render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: 'WeOntology', kind: 'read', rawInput: args }),
    async execute(args, exec) {
      const { operation, section, resource } = args
      const query = args.query?.trim() ?? ''
      if ((operation === 'get' || operation === 'search' || operation === 'ask') && !query) {
        throw new ToolArgsError(['query must be non-empty for get, search, or ask'])
      }
      if (section !== undefined && operation !== 'get') throw new ToolArgsError(['section is only valid for get'])
      if (resource !== undefined && operation !== 'inspect') throw new ToolArgsError(['resource is only valid for inspect'])
      const offset = args.offset ?? 0
      const limit = args.limit ?? 20
      if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolArgsError(['offset must be a non-negative safe integer'])
      if (limit < 1 || limit > 100) throw new ToolArgsError(['limit must be between 1 and 100'])
      const prefersLive = operation === 'ask' || (operation === 'inspect' && resource === 'observations')
      const sourceKind = args.source ?? (prefersLive && sources.live ? 'live' : sources.preferred)
      const source = sources[sourceKind]
      if (!source) {
        throw new WeOntologyError('WEONTOLOGY_SOURCE_UNCONFIGURED', `The WeOntology ${sourceKind} source is not configured for this profile.`)
      }
      const request = { query, design: args.design?.trim() ?? '', offset, limit }
      const allowFallback = args.source === undefined && prefersLive
      if (operation === 'ask') {
        return queryStudio(source, sources.snapshot, { ...request, operation }, config, exec.signal, {
          allowFallback, enginePath: config.answerEnginePath,
        })
      }
      if (operation === 'inspect') {
        if (resource === undefined) throw new ToolArgsError(['resource is required for inspect'])
        return queryStudio(source, sources.snapshot, { ...request, operation, resource }, config, exec.signal, { allowFallback })
      }
      const catalog = await readCatalog(source, config.maxCatalogBytes, config.timeoutMs, exec.signal)
      return queryCatalog(catalog, {
        ...request, operation, source: sourceKind, section: section ?? 'overview',
      }, config.maxResultBytes)
    },
  }))
  ctx.skills.register({
    name,
    description: '查询 WeOntology 本体、数据接入、业务规则与观测数据，按模型生成单据草稿。',
    source: 'bundled',
    content: liveOnly ? LIVE_SKILL_INSTRUCTIONS : SKILL_INSTRUCTIONS,
    invocation: { userInvocable: true, modelInvocable: false },
  })
}

function resolveSources(config: Config): {
  snapshot?: Extract<CatalogSource, { kind: 'snapshot' }>
  live?: CatalogSource
  preferred: CatalogSource['kind']
} {
  const { snapshotPath, endpoint, answerEnginePath, designId, tokenEnv } = config
  if (!snapshotPath && !endpoint) throw new WeOntologyError('WEONTOLOGY_CONFIG_INVALID', 'Configure snapshotPath or endpoint before enabling WeOntology.')
  if (snapshotPath && !isAbsolute(snapshotPath)) throw new WeOntologyError('WEONTOLOGY_CONFIG_INVALID', 'WeOntology snapshotPath must be an absolute path.')
  if (answerEnginePath && !isAbsolute(answerEnginePath)) {
    throw new WeOntologyError('WEONTOLOGY_CONFIG_INVALID', 'WeOntology answerEnginePath must be an absolute path.')
  }
  if (designId && !endpoint) throw new WeOntologyError('WEONTOLOGY_CONFIG_INVALID', 'WeOntology designId requires a live endpoint.')
  const sources = snapshotPath
    ? { preferred: 'snapshot', snapshot: { kind: 'snapshot', path: snapshotPath } } as const
    : { preferred: 'live' } as const
  if (!endpoint) return sources
  const url = URL.parse(endpoint)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new WeOntologyError('WEONTOLOGY_CONFIG_INVALID', 'Set endpoint to a Studio HTTP(S) base URL without credentials, query, or fragment.')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/ontology-skill/summary'
  if (designId) url.searchParams.set('design', designId)
  return { ...sources, live: { kind: 'live', url, tokenEnv } }
}
