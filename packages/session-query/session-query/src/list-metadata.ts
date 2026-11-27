/** Session-list metadata projection definition registered by `SessionQueryEngine`. */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import type { SessionListMetadata } from './types.ts'

const sessionListMetadataSchema: z.ZodType<SessionListMetadata> = z.object({
  blank: z.boolean(),
  pristine: z.boolean(),
  lastPromptAt: z.number().nullable(),
})

/**
 * Events the composition writes before a fresh Session is published: the
 * permission facts pinned at creation, the agent preset mounted for it, and
 * the web switch's initial value the preset's `tool-web` row records when
 * the agent is created. They describe the build, not a person's choice, so
 * they leave `pristine` alone; without this a Session is set up before
 * anyone sees it and New Session could never hand one back. A person's
 * `/web` flip arrives as a `command/run`, which ends `pristine` as any
 * command does.
 */
const SEED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'permission/preset', 'sandbox/mode', 'approval/policy', 'agent-preset/selected', 'web/access',
])

/**
 * Advance the Session-list metadata projection by one committed event.
 * @param state - metadata before the event.
 * @param event - next committed Session event.
 * @returns the original or advanced metadata value.
 */
function applySessionListMetadata(
  state: SessionListMetadata,
  event: SessionEvent,
): SessionListMetadata {
  const blank = state.blank && event.type !== 'turn/start'
  const lastPromptAt = event.type === 'user/message' && event.data.source.kind === 'user'
    ? event.time
    : state.lastPromptAt
  // Every other event ends pristine: whatever it recorded, someone put it there.
  const pristine = state.pristine && SEED_EVENT_TYPES.has(event.type)
  return blank === state.blank && lastPromptAt === state.lastPromptAt && pristine === state.pristine
    ? state
    : { blank, pristine, lastPromptAt }
}

/** Blankness, pristine state, and latest human-prompt time for the Session list. */
export const sessionListMetadataDefinition = {
  key: 'sessionListMetadata',
  stateSchema: sessionListMetadataSchema,
  init: () => ({ blank: true, pristine: true, lastPromptAt: null }),
  apply: applySessionListMetadata,
  wire: { viewSchema: sessionListMetadataSchema, view: state => state },
  stateVersion: 3,
} satisfies ProjectionDefinition<'sessionListMetadata', SessionListMetadata>
