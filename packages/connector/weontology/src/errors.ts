/** Model-visible failures for read-only WeOntology queries. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Failure classes that distinguish configuration, retrieval, and catalog data problems. */
export type WeOntologyErrorCode =
  | 'WEONTOLOGY_CONFIG_INVALID'
  | 'WEONTOLOGY_SOURCE_UNCONFIGURED'
  | 'WEONTOLOGY_SOURCE_UNAVAILABLE'
  | 'WEONTOLOGY_SOURCE_REJECTED'
  | 'WEONTOLOGY_SOURCE_TIMEOUT'
  | 'WEONTOLOGY_CATALOG_INVALID'
  | 'WEONTOLOGY_CATALOG_TOO_LARGE'
  | 'WEONTOLOGY_RESULT_TOO_LARGE'

/** WeOntology configuration or query failure with a stable code. */
export class WeOntologyError extends HarnessError {
  constructor(code: WeOntologyErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}
