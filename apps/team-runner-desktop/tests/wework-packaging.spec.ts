import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const configUrl = new URL('../electron-builder.wework.mjs', import.meta.url).href
let root: string
let env: NodeJS.ProcessEnv

function file(name: string, contents = ''): string {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
  return path
}

function configure(overrides: NodeJS.ProcessEnv = {}) {
  const script = `import build from ${JSON.stringify(configUrl)}; const value = await build(); console.log(JSON.stringify(value))`
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', env: { ...env, ...overrides },
  })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wework-config-'))
  const company = JSON.stringify({ name: '@wework/company-plugins', version: '0.1.3', main: 'lib.js', dsh: { bundle: { patch: 'patch.yml' } } })
  for (const directory of ['packages/company-plugins', 'plugins/@wework/company-plugins']) {
    file(`${directory}/package.json`, company)
    file(`${directory}/lib.js`, 'export default {}')
    file(`${directory}/patch.yml`, '[]')
  }
  for (const path of ['branding/wework.png', 'plugins/dsh-univer-office/package.json', 'plugins/@dsh-external/dsh-echarts/package.json',
    'trayTemplate@2x.png', 'office/node/bin/node.exe', 'office/node_modules/@deepseek-ai/libreoffice-kit/package.json',
    'office/node_modules/@deepseek-ai/libreoffice-kit-win32-x64/package.json']) file(path)
  for (const skill of ['amec-ppt', 'office-word', 'office-excel']) file(`skills/${skill}/SKILL.md`)
  file('latest-mac.yml', 'version: 1.2.9')
  file('latest.yml', 'version: 1.2.10')
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(WEWORK_|DSH_TEAM_)/u.test(key))),
    WEWORK_PLUGINS_ROOT: root, WEWORK_UPDATE_METADATA_DIR: root, WEWORK_VERSION_FLOOR: '1.2.9', DSH_TEAM_APP_VERSION: '1.2.10',
    DSH_TEAM_CONTROL_PLANE_CA: file('ca.crt'),
    DSH_TEAM_RUNNER_EXECUTABLE: file('runner.exe'), DSH_TEAM_PTC_BOOTSTRAP: file('process.mjs'),
    DSH_TEAM_PLUGIN_TREE: join(root, 'plugins'), DSH_TEAM_OFFICE_SIDECAR: join(root, 'office'),
    DSH_TEAM_SKILLS: join(root, 'skills'), DSH_TEAM_PPT_TEMPLATE: file('template.pptx'), DSH_TEAM_TRAY_ICON: file('trayTemplate.png'),
  }
})

afterEach(() => { rmSync(root, { recursive: true, force: true }) })

it('records only well-formed implicit thinking model lists', () => {
  const result = configure({ DSH_TEAM_IMPLICIT_THINKING_MODELS: 'test-model,other' })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toHaveProperty('extraMetadata.teamImplicitThinkingModels', 'test-model,other')
  expect(configure({ DSH_TEAM_IMPLICIT_THINKING_MODELS: 'a,,b' }).stderr).toContain('DSH_TEAM_IMPLICIT_THINKING_MODELS')
})

it('packages the company identity, pigeon and plugins even when the invoking shell sets another product', () => {
  const result = configure({ DSH_TEAM_APP_ICON: file('unrelated.png'), DSH_TEAM_PRODUCT_NAME: 'Other', DSH_TEAM_APP_ID: 'other' })
  expect(result.status, result.stderr).toBe(0)
  const config: unknown = JSON.parse(result.stdout)
  expect(config).toMatchObject({
    productName: 'WeWork', appId: 'com.welinkin.work', win: { icon: join(root, 'branding/wework.png') },
    extraMetadata: { version: '1.2.10', teamControlPlaneUrl: 'https://weworkops.amecnsh.com' },
  })
  expect(config).toHaveProperty('extraMetadata.teamPluginTreeFingerprint')
  expect(config).toHaveProperty('extraResources', expect.arrayContaining([
    { from: join(root, 'trayTemplate.png'), to: 'runner/trayTemplate.png' },
    { from: join(root, 'trayTemplate@2x.png'), to: 'runner/trayTemplate@2x.png' },
  ]))
})

it('uses the WeWork gateway for login and updates even with stale Team deployment settings', () => {
  const result = configure({ DSH_TEAM_CONTROL_PLANE_URL: 'https://team.example', DSH_TEAM_UPDATE_ORIGIN: 'https://old.example/files/' })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toMatchObject({
    extraMetadata: { teamControlPlaneUrl: 'https://weworkops.amecnsh.com' },
    publish: [{ url: 'https://weworkops.amecnsh.com/updates/' }],
  })
})

it('rejects builds lower than a published version on either platform or a higher verified local version', () => {
  expect(configure({ DSH_TEAM_APP_VERSION: '1.2.9' }).stderr).toContain('published desktop version 1.2.10')
  expect(configure({ WEWORK_VERSION_FLOOR: '1.3.0' }).stderr).toContain('verified floor 1.3.0')
})

it('rejects a missing company directory and an outdated entry under an unchanged package version', () => {
  file('plugins/@wework/company-plugins/lib.js', 'export default null')
  expect(configure().stderr).toContain('differs from the selected checkout')
  rmSync(join(root, 'plugins/@wework/company-plugins'), { recursive: true })
  expect(configure().stderr).toContain('@wework/company-plugins must name a file')
})

it('requires the pigeon and keeps a local helper out of the release path', () => {
  expect(configure({ WEWORK_PACKAGE_MODE: 'release', WEWORK_LOCAL_CUA_DIRECTORY: root }).stderr).toContain('official DSH_TEAM_CUA_HELPER')
  rmSync(join(root, 'branding/wework.png'))
  expect(configure().stderr).toContain('WeWork pigeon artwork must name a file')
})
