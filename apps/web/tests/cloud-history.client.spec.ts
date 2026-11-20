/** An empty cloud Session snapshot still admits the signed-in member's welcome screen. */
import { expect, it } from 'vitest'
import { ConversationView } from '../src/cloud/client.ts'

it('distinguishes a pending subscription from a snapshot of a new conversation', () => {
  const view = new ConversationView()
  expect(view.cursor).toBeUndefined()
  expect(view.apply({ type: 'snapshot', cursor: -1, records: [], hasMore: false })).toBe('snapshot')
  expect(view.cursor).toBe(-1)
  expect(view.messages.size).toBe(0)
})
