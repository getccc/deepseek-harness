// @vitest-environment jsdom
/** Member filters and device actions in the administration console. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App, ConfigProvider } from 'antd'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, type WireDevice } from '../src/api.ts'
import { LocaleProvider } from '../src/locale.tsx'
import { Members } from '../src/pages/Members.tsx'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  vi.spyOn(api, 'organization').mockResolvedValue({ id: 'org', name: 'Team', policyRevision: '1', createdAt: 0 })
  vi.spyOn(api, 'members').mockResolvedValue([{
    id: 'alice', loginName: 'alice', displayName: 'Alice', status: 'active', createdAt: 0, roles: [],
  }])
  vi.spyOn(api, 'roles').mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function device(runnerVersion: string): WireDevice {
  return {
    id: 'desktop', ownerId: 'alice', platform: 'win32', runnerVersion, publicKeyDigest: 'digest',
    status: 'active', createdAt: 0, lastSeenAt: 0,
  }
}

function showMembers(grants: string[]) {
  render(
    <LocaleProvider>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <Members held={new Set(grants)} signedInId="admin" secretPolicy={{ minLength: 8, requiredClasses: [] }} />
        </App>
      </ConfigProvider>
    </LocaleProvider>,
  )
}

it('applies the member filters without requesting devices when inventory access is missing', async () => {
  const devices = vi.spyOn(api, 'devices').mockResolvedValue([])
  showMembers([])
  await screen.findByText('Alice')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bob' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(screen.queryByText('Alice')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.getByText('Alice')).toBeTruthy()
  expect(devices).not.toHaveBeenCalled()
})

it('leaves member status unchanged when the administrator cancels', async () => {
  const changeStatus = vi.spyOn(api, 'setMemberStatus').mockResolvedValue([])
  showMembers(['member|member.disable'])
  fireEvent.click(await screen.findByRole('switch'))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText('Suspend Alice?')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => { expect(screen.queryAllByRole('dialog').length).toBe(0) })
  expect(changeStatus).not.toHaveBeenCalled()
})

it('revokes the selected device only after confirmation', async () => {
  const revoke = vi.spyOn(api, 'revokeDevice').mockResolvedValue([{ ...device('1.0.0'), status: 'revoked' }])
  vi.spyOn(api, 'devices').mockResolvedValue([device('1.0.0')])
  showMembers(['device|device.inventory.read', 'device|device.revoke'])
  fireEvent.click(await screen.findByRole('button', { name: 'Expand row' }))
  const button = await screen.findByText('Revoke')
  fireEvent.click(button)
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText('Revoke this win32 computer?')).toBeTruthy()
  expect(revoke).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
  await waitFor(() => { expect(screen.queryAllByRole('dialog').length).toBe(0) })
  expect(revoke).toHaveBeenCalledExactlyOnceWith('desktop')
})

it('refreshes the expanded device on Search and Enter without changing filters', async () => {
  const devices = vi.spyOn(api, 'devices')
    .mockResolvedValueOnce([device('1.0.0')])
    .mockResolvedValueOnce([device('1.0.1')])
    .mockResolvedValueOnce([device('1.0.2')])
  showMembers(['device|device.inventory.read'])
  fireEvent.click(await screen.findByRole('button', { name: 'Expand row' }))
  await screen.findByText('1.0.0')
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByText('1.0.1')
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter', code: 'Enter', keyCode: 13 })
  await screen.findByText('1.0.2')
  expect(devices).toHaveBeenCalledTimes(3)
})

it('keeps the last device on failure and ignores a slower, superseded search', async () => {
  let respond!: (devices: WireDevice[]) => void
  const pending = new Promise<WireDevice[]>((resolve) => { respond = resolve })
  vi.spyOn(api, 'devices')
    .mockResolvedValueOnce([device('1.0.0')])
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([device('1.0.2')])
  showMembers(['device|device.inventory.read'])
  fireEvent.click(await screen.findByRole('button', { name: 'Expand row' }))
  const search = screen.getByRole('button', { name: 'Search' })
  fireEvent.click(search)
  await screen.findByText('This site could not answer. Try again shortly.')
  expect(screen.getByText('1.0.0')).toBeTruthy()
  fireEvent.click(search)
  fireEvent.click(search)
  await screen.findByText('1.0.2')
  await act(async () => { respond([device('1.0.1')]) })
  expect(screen.getByText('1.0.2')).toBeTruthy()
})
