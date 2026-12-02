/** Sidebar icon for the knowledge-base browser. */

import { IconDataOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the sidebar SlotMap merge (the panel-row list seat).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'

/**
 * The knowledge-base row's glyph: the one the composer's knowledge chip wears,
 * so the row and the control name the same knowledge.
 * @param props - the sidebar row's requested icon size.
 * @returns the icon element.
 */
export function KnowledgeBasesGlyph({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconDataOutlineRegular size={size} />
}
