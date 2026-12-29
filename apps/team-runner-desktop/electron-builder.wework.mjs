/** WeWork installer inputs and signing mode, applied before the Team shell reads its deployment. */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { load } from 'js-yaml'
import { lt, rcompare, valid } from 'semver'
import { readCuaApplication } from '../../scripts/cua-helper/payload.ts'
import { SHIPPED_PLUGIN_BUNDLES } from './src/profile.ts'
import { resolveAppVersion, resolvePluginTree, resolveUpdateOrigin } from './scripts/packaging-inputs.mjs'

/** Enterprise gateway shared by the WeWork installers and their verification. */
export const WEWORK_GATEWAY = 'https://wework.amecnsh.com:3095'

function requireFile(path, label) {
  if (!path || !statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${label} must name a file. Received ${path ?? '(missing)'}`)
  }
  return path
}

function readPackage(directory, name) {
  return JSON.parse(readFileSync(requireFile(join(directory, 'package.json'), name), 'utf8'))
}

function desktopVersion(value, source) {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/u.test(value) || !valid(value)) {
    throw new Error(`${source} must contain a WeWork MAJOR.MINOR.PATCH version`)
  }
  return value
}

function updateVersion(env, filename) {
  const origin = resolveUpdateOrigin(env, env.DSH_TEAM_CONTROL_PLANE_URL)
  const url = new URL(filename, origin)
  if (url.protocol !== 'https:') throw new Error('WeWork update metadata requires HTTPS')
  const trust = url.origin === new URL(env.DSH_TEAM_CONTROL_PLANE_URL).origin ? ['--cacert', env.DSH_TEAM_CONTROL_PLANE_CA] : []
  const yaml = env.WEWORK_UPDATE_METADATA_DIR
    ? readFileSync(join(env.WEWORK_UPDATE_METADATA_DIR, filename), 'utf8')
    : execFileSync('curl', ['--fail', '--silent', '--show-error', '--max-time', '20', ...trust, url.href], { encoding: 'utf8' })
  return desktopVersion(load(yaml)?.version, filename)
}

/** Verify the company, chart and Office entries in a staging tree or unpacked installer.
 * @param {string} checkout - Selected wework-plugins checkout with its company package built.
 * @param {string | undefined} directory - Plugin directory to inspect.
 * @returns {string} The verified company bundle version.
 */
export function verifyWeWorkTree(checkout, directory) {
  const tree = resolvePluginTree({ DSH_TEAM_PLUGIN_TREE: directory })
  if (!tree) throw new Error('WeWork requires DSH_TEAM_PLUGIN_TREE with the company, Office and chart bundles')
  for (const name of SHIPPED_PLUGIN_BUNDLES) requireFile(join(tree, name, 'package.json'), name)
  const name = '@wework/company-plugins'
  const source = join(checkout, 'packages/company-plugins')
  const staged = join(tree, name)
  const expected = readPackage(source, name)
  const actual = readPackage(staged, name)
  if (typeof expected.main !== 'string' || typeof expected.dsh?.bundle?.patch !== 'string'
    || expected.name !== name || actual.name !== name || actual.version !== expected.version
    || actual.main !== expected.main || actual.dsh?.bundle?.patch !== expected.dsh?.bundle?.patch) {
    throw new Error(`Stage ${name}@${expected.version} with the entry and bundle patch from ${source}`)
  }
  for (const file of [expected.main, expected.dsh.bundle.patch]) {
    if (!readFileSync(join(source, file)).equals(readFileSync(join(staged, file)))) {
      throw new Error(`Staged ${name}/${file} differs from the selected checkout. Rebuild and stage its packed files.`)
    }
  }
  return actual.version
}

/** Load the company checkout's artwork and verify the deployment-specific packaging inputs. */
function configureWeWork(env) {
  const checkout = resolve(env.WEWORK_PLUGINS_ROOT ?? join(import.meta.dirname, '../../../wework-plugins'))
  const version = resolveAppVersion(env)
  const floor = desktopVersion(env.WEWORK_VERSION_FLOOR, 'WEWORK_VERSION_FLOOR')
  desktopVersion(version, 'DSH_TEAM_APP_VERSION')
  if (lt(version, floor)) throw new Error(`WeWork ${version} is below the verified floor ${floor}`)
  verifyWeWorkTree(checkout, env.DSH_TEAM_PLUGIN_TREE)
  env.DSH_TEAM_CONTROL_PLANE_URL = WEWORK_GATEWAY
  env.DSH_TEAM_UPDATE_ORIGIN = new URL('/updates/', WEWORK_GATEWAY).href
  requireFile(env.DSH_TEAM_CONTROL_PLANE_CA, 'DSH_TEAM_CONTROL_PLANE_CA')
  const published = ['latest-mac.yml', 'latest.yml'].map(file => updateVersion(env, file)).sort(rcompare)[0]
  if (lt(version, published)) throw new Error(`WeWork ${version} is below the published desktop version ${published}`)
  requireFile(env.DSH_TEAM_PPT_TEMPLATE, 'DSH_TEAM_PPT_TEMPLATE')
  const tray = requireFile(env.DSH_TEAM_TRAY_ICON, 'DSH_TEAM_TRAY_ICON')
  if (basename(tray) !== 'trayTemplate.png') throw new Error('The Team shell loads trayTemplate.png')
  requireFile(join(dirname(tray), 'trayTemplate@2x.png'), 'The double-resolution WeWork tray icon')
  Object.assign(env, {
    DSH_TEAM_PRODUCT_NAME: 'WeWork', DSH_TEAM_APP_ID: 'com.welinkin.work',
    DSH_TEAM_APP_ICON: requireFile(join(checkout, 'branding/wework.png'), 'The WeWork pigeon artwork'),
    DSH_TEAM_PPT_SKILL: 'amec-ppt', DSH_TEAM_WORD_SKILL: 'office-word', DSH_TEAM_EXCEL_SKILL: 'office-excel',
  })
}

/** @returns The branded Team configuration for the requested local installer or distribution. */
export default async function weworkConfig() {
  const env = process.env
  configureWeWork(env)
  const mode = env.WEWORK_PACKAGE_MODE ?? 'local'
  if (mode !== 'local' && mode !== 'release') throw new Error('WEWORK_PACKAGE_MODE must be local or release')
  const localHelper = env.WEWORK_LOCAL_CUA_DIRECTORY
  if (mode === 'release') {
    if (localHelper) throw new Error('A release requires the official DSH_TEAM_CUA_HELPER. Unset WEWORK_LOCAL_CUA_DIRECTORY.')
    if (!env.DSH_TEAM_RELEASE_KEY) throw new Error('A WeWork release requires DSH_TEAM_RELEASE_KEY for desktop updates')
    if (!env.DSH_TEAM_RUNNER_EXECUTABLE?.endsWith('.exe') && !env.DSH_TEAM_APPLE_TEAM_ID) {
      throw new Error('A WeWork macOS release requires DSH_TEAM_APPLE_TEAM_ID for notarization')
    }
  } else {
    delete env.DSH_TEAM_RELEASE_KEY
    delete env.DSH_TEAM_APPLE_TEAM_ID
  }
  const { default: teamDesktopConfig, withMacHelper } = await import('./electron-builder.config.mjs')
  const config = localHelper ? withMacHelper(readCuaApplication(localHelper).application) : teamDesktopConfig()
  if (mode === 'release') return config
  return {
    ...config,
    artifactName: '${productName}-${version}-${os}-${arch}-local.${ext}',
    mac: { ...config.mac, identity: '-', notarize: false },
  }
}
