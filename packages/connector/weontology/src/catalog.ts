/** Decodes WeOntology Studio summary exports and selects the fields used by catalog queries. */

import { z } from 'zod'
import { WeOntologyError } from './errors.ts'

const label = z.string().min(1)
const optionalText = z.string().nullable().default(null)
const cardinality = z.string().transform(value => value.trim() || null)
const relation = {
  name: label,
  cardinality,
}

const attributes = z.object({
  name: label,
  type: label,
  required: z.boolean(),
  displayName: optionalText,
  description: optionalText,
  references: optionalText,
  column: z.string().optional(),
})

const object = z.object({
  id: label,
  name: label,
  apiName: optionalText,
  kind: z.string(),
  role: z.string(),
  category: z.string(),
  description: z.string(),
  synonyms: z.array(z.string()).default([]),
  abstract: z.boolean(),
  parent: optionalText,
  identityKey: z.array(z.string()).default([]),
  attributes: z.array(attributes),
  relations: z.object({
    outgoing: z.array(z.object({ ...relation, target: label })),
    incoming: z.array(z.object({ ...relation, source: label })),
  }),
  actions: z.array(z.object({ name: label, description: optionalText })).default([]),
  sourceTable: optionalText,
  sourceName: z.string().optional(),
  sourceType: z.string().optional(),
  indicatorCount: z.int().nonnegative(),
  derivedCount: z.int().nonnegative(),
  ruleCount: z.int().nonnegative(),
})

const page = z.object({
  kind: z.enum(['model', 'asset']),
  name: label,
  status: z.string(),
  scope: z.string(),
})

const design = z.object({
  id: label,
  name: label,
  domain: z.string(),
  status: z.string(),
  version: z.string(),
  revision: z.int().nonnegative(),
  description: z.string(),
  library: page.nullable().default(null),
  page: page.optional(),
  categories: z.array(z.object({ id: label, name: label, description: optionalText })),
  objects: z.array(object),
  relations: z.array(z.object({
    ...relation,
    id: label,
    sourceId: optionalText,
    source: label,
    targetId: optionalText,
    target: label,
    foreignKey: optionalText,
    description: optionalText,
  })),
}).transform(({ page, ...design }) => ({ ...design, library: page ?? design.library }))

const schema = z.object({
  kind: z.literal('weontology-ontology-catalog'),
  schemaVersion: z.enum(['1.0', '1.1']),
  generatedAt: z.iso.datetime({ offset: true }),
  scope: z.object({
    type: label,
    designId: optionalText,
    designName: optionalText,
  }),
  designs: z.array(design),
  counts: z.object({
    datasources: z.int().nonnegative().optional(),
    tables: z.int().nonnegative().optional(),
    templates: z.int().nonnegative().optional(),
    libraryOntologies: z.int().nonnegative().optional(),
  }).optional(),
})

/** Validated catalog fields available to the query engine. */
export type OntologyCatalog = z.infer<typeof schema>

/**
 * Validate an export and discard fields that queries never return, including tenant and owner metadata.
 * @param text - UTF-8 catalog JSON.
 * @returns A validated read-only query input.
 * @throws {WeOntologyError} If the JSON or export format is invalid.
 */
export function decodeCatalog(text: string): OntologyCatalog {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (cause) {
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', 'WeOntology catalog is not valid JSON. Export a fresh catalog from Studio.', { cause })
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    const field = parsed.error.issues.slice(0, 1).flatMap(issue => issue.path).join('.') || 'catalog'
    throw new WeOntologyError('WEONTOLOGY_CATALOG_INVALID', `WeOntology catalog has an invalid ${field}. Use a Studio ontology catalog export with schema version 1.0 or 1.1.`, { cause: parsed.error })
  }
  return parsed.data
}
