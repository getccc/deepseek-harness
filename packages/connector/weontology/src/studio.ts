/** Studio 1.1 sidecar inspection and deterministic answers from the pinned Studio engine. */

import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Script } from 'node:vm'
import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import { WeOntologyError } from './errors.ts'
import { pageRows, type QueryPage } from './query.ts'
import { readDocument, type CatalogSource } from './source.ts'

/** Additional catalog views supported by Studio 1.1 exports. */
export const resources = [
  'data_sources', 'tables', 'templates', 'library', 'classes', 'semantic',
  'playbook', 'observations', 'releases', 'validation',
] as const

type Resource = typeof resources[number]
type SnapshotSource = Extract<CatalogSource, { kind: 'snapshot' }>
type JsonDocument = Record<string, JsonValue>
const documentSchema = z.record(z.string(), z.json())
const catalogSchema = z.object({
  kind: z.literal('weontology-ontology-catalog'),
  schemaVersion: z.literal('1.1'),
  generatedAt: z.iso.datetime({ offset: true }),
})
const answerSchema = z.object({
  lead: z.string(),
  bullets: z.array(z.string()).default([]),
  options: z.array(z.object({ label: z.string(), q: z.string().optional() })).default([]),
  cite: z.string().optional(),
})

/** A paginated Studio catalog view or a natural-language question. */
export type StudioQuery = {
  query: string
  design: string
  offset: number
  limit: number
} & ({ operation: 'ask' } | { operation: 'inspect'; resource: Resource })

interface Limits {
  maxCatalogBytes: number
  timeoutMs: number
  maxResultBytes: number
}

interface QueryOptions {
  allowFallback?: boolean
  enginePath?: string | undefined
}

// Studio's lib/answer-engine.js from the 2026-12-10 and 2026-12-11 exports.
const ENGINE_HASHES = new Set([
  'b758197eb797be8cd61e7f3aa0871a657dc6324285582c30982270c01429991e',
  '2c85f2e829f0186021089069fba6971ba5d7c79720f4b0c959303042ff3604ca',
])

/**
 * Read the selected 1.1 catalog and return one bounded response.
 * @param source - Configured export or Studio server.
 * @param local - Configured export used for an export-supplied engine or fallback.
 * @param input - Question or catalog view.
 * @param limits - Retrieval and result limits.
 * @param signal - Caller cancellation.
 * @param options - Independent answer engine path and whether an unavailable live response may use the export.
 * @returns The answer or one page of matching records.
 */
export async function queryStudio(
  source: CatalogSource, local: SnapshotSource | undefined, input: StudioQuery, limits: Limits, signal: AbortSignal,
  options: QueryOptions = {},
): Promise<QueryPage> {
  try {
    return await readStudio(source, local, input, limits, signal, options.enginePath)
  } catch (error) {
    signal.throwIfAborted()
    if (!options.allowFallback || source.kind !== 'live' || local === undefined || !(error instanceof WeOntologyError)
      || (error.code !== 'WEONTOLOGY_SOURCE_UNAVAILABLE' && error.code !== 'WEONTOLOGY_SOURCE_TIMEOUT')) throw error
    return readStudio(local, local, input, limits, signal, options.enginePath, { designId: source.url.searchParams.get('design') })
  }
}

async function readStudio(
  source: CatalogSource, local: SnapshotSource | undefined, input: StudioQuery, limits: Limits, signal: AbortSignal,
  enginePath?: string,
  fallback?: { designId: string | null },
): Promise<QueryPage> {
  const selected = source.kind === 'snapshot' ? await resolveSnapshot(source) : source
  const load = (location: CatalogSource) => readDocument(location, limits.maxCatalogBytes, limits.timeoutMs, signal)
  const catalog = parseDocument(await load(selected))
  const info = catalogSchema.safeParse(catalog)
  if (!info.success) {
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'This query requires a Studio catalog exported in schema version 1.1.', { cause: info.error })
  }
  if (fallback?.designId && asRecord(catalog.scope).designId !== fallback.designId) {
    throw new WeOntologyError('WEONTOLOGY_SOURCE_UNAVAILABLE', 'Studio is unavailable and the snapshot does not match the configured design scope.')
  }
  const metadata = {
    source: source.kind, generatedAt: info.data.generatedAt,
    ...(fallback ? { fallback: 'studio_unavailable' as const } : {}),
  }
  const designs = records(catalog.designs).filter(design => matches(input.design, design.id, design.name, asRecord(design.page).name))
  const sidecars = {
    library: 'library.json',
    semantic: 'semantic.json',
    playbook: 'playbook.json',
    observations: 'live.json',
  } as const
  async function supplement(resource: keyof typeof sidecars): Promise<JsonValue> {
    if (selected.kind === 'snapshot') {
      return parseDocument(await load({ kind: 'snapshot', path: join(dirname(selected.path), sidecars[resource]) }))
    }
    switch (resource) {
      case 'library':
        return catalog.library ?? {}
      case 'semantic':
        return { items: records(catalog.semantics) }
      case 'playbook':
        return { items: records(catalog.playbooks) }
      case 'observations': {
        const url = new URL(selected.url)
        url.pathname = url.pathname.replace(/\/summary$/, '/live')
        const response = parseDocument(await load({ ...selected, url }))
        if (response.stale || response.degraded) {
          throw new WeOntologyError('WEONTOLOGY_SOURCE_UNAVAILABLE', 'Studio reported unavailable data sources. Retry live data or query the dated snapshot.')
        }
        const live = asRecord(response.live)
        if (!observationTimestamp(live)) {
          throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'Studio returned observations without a valid data timestamp.')
        }
        return live
      }
      default:
        return assertNever(resource)
    }
  }
  if (input.operation === 'ask') {
    const path = enginePath ?? await exportedEnginePath(selected, local)
    const [library, semantic, playbook, live, engine] = await Promise.all([
      supplement('library'), supplement('semantic'), supplement('playbook'), supplement('observations'),
      load({ kind: 'snapshot', path }),
    ])
    const answer = answerQuestion(engine, input.query, { catalog, library, semantic, playbook, live }, limits.timeoutMs)
    return pageRows({ ...metadata, dataAsOf: observationTimestamp(live) ?? info.data.generatedAt },
      { status: 'ok', items: [{ answer }] }, input, limits.maxResultBytes)
  }
  if (input.resource === 'observations') {
    const observations = await supplement('observations')
    const items = sectionRows(observations, input, ['facts', 'checks', 'documents'])
    return pageRows({ ...metadata, dataAsOf: observationTimestamp(observations) ?? info.data.generatedAt },
      { status: 'ok', items }, input, limits.maxResultBytes)
  }
  const items = await inspect(input.resource, catalog, designs, input, supplement)
  return pageRows(metadata, { status: 'ok', items }, input, limits.maxResultBytes)
}

async function exportedEnginePath(source: CatalogSource, local: SnapshotSource | undefined): Promise<string> {
  if (source.kind === 'snapshot') return join(dirname(source.path), 'engine.js')
  if (local === undefined) {
    throw new WeOntologyError('WEONTOLOGY_SOURCE_UNCONFIGURED', 'Configure a supported Studio answer engine to use ask.')
  }
  return join(dirname((await resolveSnapshot(local)).path), 'engine.js')
}

async function resolveSnapshot(source: SnapshotSource): Promise<SnapshotSource> {
  try {
    return { ...source, path: await realpath(source.path) }
  } catch (cause) {
    throw new WeOntologyError('WEONTOLOGY_SOURCE_UNAVAILABLE', 'Cannot locate the configured Studio snapshot.', { cause })
  }
}

function parseDocument(text: string): JsonDocument {
  try {
    return documentSchema.parse(JSON.parse(text))
  } catch (cause) {
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'The Studio response or snapshot contains invalid JSON.', { cause })
  }
}

function asRecord(value: JsonValue | undefined): JsonDocument {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function observationTimestamp(value: JsonValue): string | undefined {
  const parsed = catalogSchema.shape.generatedAt.safeParse(asRecord(value).generatedAt)
  return parsed.data
}

function records(value: JsonValue | undefined): JsonDocument[] {
  return Array.isArray(value) ? value.map(asRecord) : []
}

function matches(query: string, ...values: Array<JsonValue | undefined>): boolean {
  return !query || values.some(value => typeof value === 'string' && value.toLowerCase().includes(query.toLowerCase()))
}

function answerQuestion(engine: string, question: string, skill: JsonDocument, timeoutMs: number): string {
  const hash = createHash('sha256').update(engine).digest('hex')
  if (!ENGINE_HASHES.has(hash)) {
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'The Studio answer engine does not match the supported export. Import the matching Studio skill package.')
  }
  try {
    // The pinned engine receives JSON values and has no host functions or credentials.
    const program = new Script(engine + '\nconst { question, skill } = JSON.parse(input); JSON.stringify(SkillEngine.answer(question, skill));')
    const output: unknown = program.runInNewContext({ input: JSON.stringify({ question, skill }) }, {
      timeout: timeoutMs,
      contextCodeGeneration: { strings: false, wasm: false },
    })
    if (typeof output !== 'string') throw new TypeError('The Studio engine did not return an answer')
    const answer = answerSchema.parse(JSON.parse(output))
    return [
      answer.lead,
      ...answer.bullets.filter(Boolean),
      ...(answer.options.length ? ['', '接着可以问：', ...answer.options.map(option => `· ${option.label}${option.q ? `（${option.q}）` : ''}`)] : []),
      ...(answer.cite ? [answer.cite] : []),
    ].join('\n')
  } catch (cause) {
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'Studio could not answer from this catalog. Use inspect to check the relevant records.', { cause })
  }
}

async function inspect(
  resource: Exclude<Resource, 'observations'>, catalog: JsonDocument, designs: JsonDocument[], input: StudioQuery,
  supplement: (resource: 'library' | 'semantic' | 'playbook' | 'observations') => Promise<JsonValue>,
): Promise<JsonValue[]> {
  const query = input.query
  switch (resource) {
    case 'data_sources':
      return records(asRecord(catalog.datasources).items)
        .filter(source => matches(query, source.name, source.type))
        .map(({ id, name, type, kind, status, tableCount }) => ({
          id: id ?? null, name: name ?? null, type: type ?? null,
          kind: kind ?? null, status: status ?? null, tableCount: tableCount ?? null,
        }))
    case 'tables':
      return records(asRecord(catalog.datasources).items)
        .filter(source => matches(input.design, source.id, source.name))
        .flatMap(source => records(source.tables)
          .filter((table) => {
            const columns = records(table.columns).flatMap(column => [column.name, column.label])
            return matches(query, table.name, table.label, table.description, ...columns)
          })
          .map(table => ({ dataSource: source.name ?? null, ...table })))
    case 'templates':
      return records(asRecord(catalog.templates).items).filter(template => matches(query, template.name, template.domain, template.pack))
    case 'library':
      return records(asRecord(catalog.library).items).filter(entry => matches(query, entry.name, entry.category, entry.desc))
        .map(({ classes: _classes, relations: _relations, ...item }) => item)
    case 'classes':
      return records(asRecord(await supplement('library')).items)
        .filter(item => matches(input.design, item.name, item.id))
        .flatMap(item => records(item.classes)
          .filter(entry => matches(query, entry.name, entry.label, entry.desc))
          .map(entry => ({ ontology: item.name ?? null, ...entry })))
    case 'releases':
    case 'validation':
      return designs.flatMap(design => (resource === 'releases' ? records(design.releases) : records(asRecord(design.validation).issues))
        .filter(entry => matches(query, entry.version, entry.level, entry.title, entry.message))
        .map(entry => ({ design: design.name ?? null, ...entry })))
    case 'semantic':
    case 'playbook':
      return sectionRows(await supplement(resource), input)
    default:
      return assertNever(resource)
  }
}

function sectionRows(value: JsonValue, input: StudioQuery, sections?: string[]): JsonValue[] {
  return records(asRecord(value).items).flatMap((item) => {
    const ontology = asRecord(item.ontology)
    if (!matches(input.design, ontology.id, ontology.name)) return []
    return Object.entries(item).flatMap(([section, entries]) =>
      Array.isArray(entries) && (sections === undefined || sections.includes(section))
        ? entries.filter(row => matches(input.query, section, JSON.stringify(row)))
          .map(row => ({ design: ontology.name ?? null, section, record: row }))
        : [])
  })
}
