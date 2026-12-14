/** Catalog lookups and pagination. Each returned row retains the identity of its design. */

import { assertNever, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type { OntologyCatalog } from './catalog.ts'
import { WeOntologyError } from './errors.ts'

type Design = OntologyCatalog['designs'][number]
type Entity = Design['objects'][number]
interface Match {
  design: Design
  entity: Entity
}

/** Supported read-only catalog operations. */
export const operations = ['designs', 'list', 'get', 'search', 'relations', 'stats'] as const
/** Object sections available through get. */
export const sections = ['overview', 'attributes', 'relations', 'actions'] as const
/** Catalog sources selectable by a query. */
export const sourceKinds = ['snapshot', 'live'] as const

/** Resolved arguments for one catalog lookup. */
export interface Query {
  operation: typeof operations[number]
  source: typeof sourceKinds[number]
  design: string
  query: string
  section: typeof sections[number]
  offset: number
  limit: number
}

type Status = 'ok' | 'design_not_found' | 'object_not_found' | 'ambiguous_object'

interface Rows {
  status: Status
  items: JsonValue[]
}

/** Read-only query result with an offset for the next page, when available. */
export interface QueryPage extends Rows {
  source: Query['source']
  generatedAt: string
  /** Observation time when an answer includes data rows or counts. */
  dataAsOf?: string
  /** Present when an automatic live query used the dated snapshot. */
  fallback?: 'studio_unavailable'
  total: number
  nextOffset: number | null
}

const fold = (value: string) => value.trim().toLowerCase()

function findDesigns(catalog: OntologyCatalog, key: string): Design[] {
  if (!key) return catalog.designs
  const byId = catalog.designs.filter(design => fold(design.id) === key)
  if (byId.length) return byId
  const names = (design: Design) => [fold(design.name), fold(design.library?.name ?? '')]
  const exact = catalog.designs.filter(design => names(design).includes(key))
  return exact.length ? exact : catalog.designs.filter(design => names(design).some(name => name.includes(key)))
}

function exactObjects(pool: Match[], key: string): Match[] {
  const ids = pool.filter(({ entity }) => fold(entity.id) === key)
  if (ids.length) return ids
  const named = pool.filter(({ entity }) => [entity.name, entity.apiName ?? '', ...entity.synonyms].some(name => fold(name) === key))
  return named.length ? named : pool.filter(({ entity }) => fold(entity.name).includes(key))
}

function counts(design: Design) {
  return {
    objects: design.objects.length,
    relations: design.relations.length,
    attributes: design.objects.reduce((sum, entity) => sum + entity.attributes.length, 0),
  }
}

function designIdentity(design: Design) {
  return { id: design.id, name: design.name, library: design.library }
}

function entityIdentity(entity: Entity) {
  return { id: entity.id, name: entity.name, apiName: entity.apiName }
}

function entitySummary(match: Match) {
  const { design, entity } = match
  return {
    design: designIdentity(design),
    ...entityIdentity(entity),
    kind: entity.kind,
    role: entity.role,
    category: entity.category,
    description: entity.description,
    attributeCount: entity.attributes.length,
    relationCount: entity.relations.outgoing.length + entity.relations.incoming.length,
    actionCount: entity.actions.length,
  }
}

function objectRows(match: Match, section: Query['section']): JsonValue[] {
  const { design, entity } = match
  const identity = { design: designIdentity(design), object: entityIdentity(entity) }
  switch (section) {
    case 'overview':
      return [{
        ...entitySummary(match),
        synonyms: entity.synonyms,
        abstract: entity.abstract,
        parent: entity.parent,
        identityKey: entity.identityKey,
        sourceTable: entity.sourceTable,
        ...(entity.sourceName === undefined ? {} : { sourceName: entity.sourceName }),
        ...(entity.sourceType === undefined ? {} : { sourceType: entity.sourceType }),
        indicatorCount: entity.indicatorCount,
        derivedCount: entity.derivedCount,
        ruleCount: entity.ruleCount,
      }]
    case 'attributes':
      return entity.attributes.map(({ column, ...attribute }) => ({
        ...identity, ...attribute, ...(column === undefined ? {} : { column }),
      }))
    case 'relations':
      return [
        ...entity.relations.outgoing.map(relation => ({ ...identity, ...relation, source: entity.name })),
        ...entity.relations.incoming.map(relation => ({ ...identity, ...relation, target: entity.name })),
      ]
    case 'actions':
      return entity.actions.map(action => ({ ...identity, ...action }))
    /* v8 ignore next 2 -- Tool argument validation rejects unknown sections before dispatch. */
    default:
      return assertNever(section)
  }
}

function collectRows(catalog: OntologyCatalog, input: Query): Rows {
  const designs = findDesigns(catalog, fold(input.design))
  if (input.design && !designs.length) return { status: 'design_not_found', items: [] }
  const key = fold(input.query)
  switch (input.operation) {
    case 'designs':
      return { status: 'ok', items: designs.map(design => ({
        ...designIdentity(design),
        domain: design.domain,
        description: design.description,
        status: design.status,
        version: design.version,
        revision: design.revision,
        categories: design.categories,
        counts: counts(design),
      })) }
    case 'list':
      return { status: 'ok', items: designs.flatMap(design => design.objects.map(entity => entitySummary({ design, entity }))) }
    case 'search':
      return { status: 'ok', items: designs.flatMap(design => design.objects
        .filter(entity => [entity.name, entity.apiName ?? '', entity.description, entity.category, ...entity.synonyms]
          .some(value => fold(value).includes(key)))
        .map(entity => entitySummary({ design, entity }))) }
    case 'get': {
      const pool = designs.flatMap(design => design.objects.map(entity => ({ design, entity })))
      const matches = exactObjects(pool, key)
      const match = matches[0]
      if (!match) return { status: 'object_not_found', items: [] }
      if (matches.length > 1) return { status: 'ambiguous_object', items: matches.map(entitySummary) }
      return { status: 'ok', items: objectRows(match, input.section) }
    }
    case 'relations':
      return { status: 'ok', items: designs.flatMap(design => design.relations.map(relation => ({
        design: designIdentity(design),
        ...relation,
      }))) }
    case 'stats': {
      const status = { designs: designs.length, models: 0, assets: 0, objects: 0, relations: 0, attributes: 0 }
      for (const design of designs) {
        if (design.library?.kind === 'model') status.models++
        if (design.library?.kind === 'asset') status.assets++
        const totals = counts(design)
        status.objects += totals.objects
        status.relations += totals.relations
        status.attributes += totals.attributes
      }
      const extended: Record<string, number> = {}
      if (!input.design) {
        for (const [key, value] of Object.entries(catalog.counts ?? {})) {
          if (value !== undefined) extended[key] = value
        }
      }
      return { status: 'ok', items: [{ scope: catalog.scope, counts: { ...extended, ...status } }] }
    }
    /* v8 ignore next 2 -- Tool argument validation rejects unknown operations before dispatch. */
    default:
      return assertNever(input.operation)
  }
}

/**
 * Run a query and bound the complete serialized page, including source, export time, and paging fields.
 * @param catalog - Validated data for this call.
 * @param input - Resolved query and paging controls.
 * @param maxBytes - Maximum UTF-8 size of the serialized result.
 * @returns One page with matches or a domain status, plus the source and export timestamp.
 * @throws {WeOntologyError} If the envelope or first available item exceeds the output limit.
 */
export function queryCatalog(catalog: OntologyCatalog, input: Query, maxBytes: number): QueryPage {
  return pageRows({ source: input.source, generatedAt: catalog.generatedAt }, collectRows(catalog, input), input, maxBytes)
}

/**
 * Bound the serialized envelope and result items before returning a page.
 * @param metadata - Source and export time shared by the page.
 * @param rows - Result status and matching items.
 * @param input - Requested offset and item limit.
 * @param maxBytes - Output byte budget.
 * @returns The next page and its continuation offset.
 */
export function pageRows(
  metadata: Pick<QueryPage, 'source' | 'generatedAt' | 'dataAsOf' | 'fallback'>,
  rows: Rows,
  input: Pick<Query, 'offset' | 'limit'>,
  maxBytes: number,
): QueryPage {
  const { status, items } = rows
  const page: QueryPage = {
    ...metadata,
    status,
    total: items.length,
    items: [],
    nextOffset: input.offset < items.length ? input.offset : null,
  }
  let bytes = Buffer.byteLength(JSON.stringify(page))
  if (bytes > maxBytes) throw resultTooLarge()
  for (const item of items.slice(input.offset, input.offset + input.limit)) {
    const next = input.offset + page.items.length + 1
    const nextOffset = next < items.length ? next : null
    const nextBytes = bytes + Buffer.byteLength(JSON.stringify(item)) + Number(page.items.length > 0)
      + JSON.stringify(nextOffset).length - JSON.stringify(page.nextOffset).length
    if (nextBytes > maxBytes) {
      if (!page.items.length) throw resultTooLarge()
      break
    }
    page.items.push(item)
    page.nextOffset = nextOffset
    bytes = nextBytes
  }
  return page
}

function resultTooLarge(): WeOntologyError {
  return new WeOntologyError('WEONTOLOGY_RESULT_TOO_LARGE', 'An item or its metadata exceeds maxResultBytes. Ask the profile operator to increase the result limit or narrow the export.')
}
