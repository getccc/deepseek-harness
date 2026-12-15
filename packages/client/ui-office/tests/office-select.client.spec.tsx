// @vitest-environment jsdom
// The work composer reflects the Host's choice and keeps the draft independent.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { OfficeChoice } from '@deepseek-ai/dsh-office'
import { OfficeSelect, type OfficeSelectProps } from '../src/client/OfficeSelect.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t: OfficeSelectProps['t'] = makeTranslate(zh, commonZh)

/** Render the control over one projected choice, for a session of one kind (work unless said). */
function setup(
  choice: OfficeChoice | undefined,
  apply = vi.fn().mockResolvedValue(undefined),
  kind: 'work' | 'chat' = 'work',
) {
  const store = createSnapshotStore<{ value: OfficeChoice | undefined }>({ value: choice })
  const useProjection = (_key: string, selector?: (v: unknown) => unknown) =>
    bindSnapshotSelector(store)(s => (selector ?? (v => v))(s.value))
  const sessions = createSnapshotStore({ byId: { s1: { kind } } })
  const props = {
    sessionId: 's1', useSessions: bindSnapshotSelector(sessions), useProjection, apply, t,
  } as unknown as OfficeSelectProps
  return { store, apply, view: render(<OfficeSelect {...props} />) }
}

const button = (name: string) => screen.getByRole('button', { name })
const selected = () => screen.queryAllByRole('button', { pressed: true }).map(item => item.textContent)

describe('OfficeSelect', () => {
  it('renders nothing where the Host folds no office choice', () => {
    expect(setup(undefined).view.container.innerHTML).toBe('')
  })

  it('renders nothing for a chat session, whatever the Host folds', () => {
    // The kind is the session row's word: a chat session produces no
    // document, so a choice the Host still projects has nothing to impose.
    const chat = setup({ version: 1, kind: 'word' }, undefined, 'chat')
    expect(chat.view.container.innerHTML).toBe('')
  })

  it('shows all formats directly, with no default choice', () => {
    setup({ version: 1, kind: 'none' })
    expect(screen.getByRole('group', { name: '办公交付物' })).toBeTruthy()
    expect(screen.getAllByRole('button').map(item => item.textContent)).toEqual(['创作文档', '制作PPT', '输出Excel', '可视化数据'])
    expect(selected()).toEqual([])
  })

  it('tracks the single format projected by the session', () => {
    const { store } = setup({ version: 1, kind: 'ppt' })
    expect(selected()).toEqual(['制作PPT'])
    act(() => { store.set({ value: { version: 1, kind: 'chart' } }) })
    expect(selected()).toEqual(['可视化数据'])
    act(() => { store.set({ value: { version: 1, kind: 'none' } }) })
    expect(selected()).toEqual([])
  })

  it.each([['创作文档', 'word'], ['输出Excel', 'excel'], ['制作PPT', 'ppt'], ['可视化数据', 'chart']])(
    'selects %s with a single click', async (label, value) => {
      const { apply } = setup({ version: 1, kind: 'none' })
      await act(async () => { fireEvent.click(button(label)) })
      expect(apply).toHaveBeenCalledExactlyOnceWith(value)
    },
  )

  it('clears the format on a second click', async () => {
    const { apply } = setup({ version: 1, kind: 'word' })
    await act(async () => { fireEvent.click(button('创作文档')) })
    expect(apply).toHaveBeenCalledExactlyOnceWith('none')
  })

  it('blocks overlapping changes, retains the previous selection on failure and allows retry', async () => {
    const request = Promise.withResolvers<undefined>()
    const apply = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(undefined)
    setup({ version: 1, kind: 'word' }, apply)
    fireEvent.click(button('输出Excel'))
    expect(screen.getByRole('group', { busy: true })).toBeTruthy()
    fireEvent.click(button('制作PPT'))
    expect(apply).toHaveBeenCalledExactlyOnceWith('excel')
    await act(async () => { request.reject(new Error('offline')) })
    expect(screen.getByRole('alert').textContent).toBe('未能保存选择，请重试')
    expect(selected()).toEqual(['创作文档'])
    await act(async () => { fireEvent.click(button('输出Excel')) })
    expect(apply).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
