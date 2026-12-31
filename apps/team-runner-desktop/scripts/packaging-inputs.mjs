/** Packaging-time inputs an installed build carries: the release version and the plugin tree's identity. */

import { createHash, createPublicKey } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { satisfies } from 'semver'
import { CUA_ARCHITECTURES, readCuaApplication, verifyCuaHelperPayload } from '../../../scripts/cua-helper/payload.ts'

/** Environment variable naming the release this build is. */
export const APP_VERSION_ENV = 'DSH_TEAM_APP_VERSION'

/** A release version is three numbers and nothing else. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/u

/**
 * Validate the release version this build carries.
 *
 * A suffix breaks updating in two separate places, so neither form is
 * accepted. `electron-updater` reads the channel out of a prerelease tag, so
 * `1.1.0-beta.1` asks for `beta.yml` instead of `latest.yml`; and
 * `dsh-team-update` compares only the three numbers, so a prerelease and the
 * release that follows it compare equal and the update is refused as
 * `not-newer`. Build metadata after `+` is ignored by semver comparison
 * entirely, so two builds of one version would never replace each other.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @returns {string} the validated `MAJOR.MINOR.PATCH` version.
 */
export function resolveAppVersion(env) {
  const value = env[APP_VERSION_ENV]?.trim()
  if (value === undefined || value === '') {
    throw new Error(`${APP_VERSION_ENV} must name the release version, for example 1.0.0`)
  }
  if (!RELEASE_VERSION.test(value)) {
    throw new Error(
      `${APP_VERSION_ENV} must be MAJOR.MINOR.PATCH with no prerelease tag and no build metadata; received ${value}`,
    )
  }
  return value
}

/**
 * Select the staged plugins and check that an included company directory can register its intranet index.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @returns {string | undefined} the staged directory, or undefined when the installer carries no plugin tree.
 * @throws when the directory is unavailable or its company plugin cannot identify the intranet index.
 */
export function resolvePluginTree(env) {
  const directory = env.DSH_TEAM_PLUGIN_TREE
  if (directory === undefined) return undefined
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('DSH_TEAM_PLUGIN_TREE must name the installed plugin tree directory')
  }
  const companyPackage = '@wework/company-plugins'
  const companyDir = join(directory, companyPackage)
  if (lstatSync(companyDir, { throwIfNoEntry: false }) !== undefined) {
    const version = JSON.parse(readFileSync(join(companyDir, 'package.json'), 'utf8'))?.version
    const minimum = '0.1.3'
    if (typeof version !== 'string' || !satisfies(version, `>=${minimum}`, { includePrerelease: true })) {
      throw new Error(`DSH_TEAM_PLUGIN_TREE contains ${companyPackage}@${String(version)}. `
        + `Stage version ${minimum} or later for intranet connectors.`)
    }
  }
  return directory
}

/**
 * Identify the plugin tree by its content, so an upgrade that ships the same
 * plugins does not recopy them. File bytes, executable bits and link targets
 * participate; modification times do not.
 * @param {string} directory - the staged plugin tree.
 * @returns {string} a stable short digest of the tree's contents.
 */
export function pluginTreeFingerprint(directory) {
  const entries = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      const name = relative(directory, path).split(sep).join('/')
      if (entry.isSymbolicLink()) entries.push(`${name}\0link\0${readlinkSync(path)}`)
      else if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) {
        const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
        entries.push(`${name}\0${String(statSync(path).mode & 0o111)}\0${digest}`)
      }
    }
  }
  walk(directory)
  entries.sort()
  const hash = createHash('sha256')
  for (const entry of entries) hash.update(entry).update('\n')
  return hash.digest('hex').slice(0, 16)
}

/** Environment variable carrying the release public key this build trusts. */
export const RELEASE_KEY_ENV = 'DSH_TEAM_RELEASE_KEY'

/**
 * Validate the release public key, in the encoding the decision kernel reads:
 * base64url DER SPKI of an Ed25519 public key.
 *
 * A build without one carries no trust root for an update, so it never checks
 * for one. That is the safe absence: a deployment that has not yet published
 * a release key keeps distributing complete installers.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @returns {string | undefined} the validated key, or undefined when this build carries none.
 */
export function resolveReleaseKey(env) {
  const value = env[RELEASE_KEY_ENV]?.trim()
  if (value === undefined || value === '') return undefined
  let key
  try {
    key = createPublicKey({ key: Buffer.from(value, 'base64url'), format: 'der', type: 'spki' })
  } catch (cause) {
    throw new Error(`${RELEASE_KEY_ENV} must be base64url DER SPKI of the release public key`, { cause })
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${RELEASE_KEY_ENV} must be an Ed25519 public key; received ${String(key.asymmetricKeyType)}`)
  }
  return value
}

/** Environment variable naming where this build fetches release artifacts. */
export const UPDATE_ORIGIN_ENV = 'DSH_TEAM_UPDATE_ORIGIN'

/**
 * Where the installed build fetches release artifacts and the updater
 * metadata beside them.
 *
 * It defaults to the deployment's own Control Plane, which needs no second
 * address. A deployment whose Control Plane has little bandwidth — every
 * member pulls a few hundred megabytes on a release — points this at object
 * storage or a CDN instead. Nothing about trust moves with it: what may be
 * installed is decided by the signed manifest the Control Plane serves, and
 * the downloaded bytes are checked against the digest that manifest carries.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @param {string} controlPlaneUrl - the deployment's Control Plane origin.
 * @returns {string} the directory releases are served from, ending in a slash.
 */
export function resolveUpdateOrigin(env, controlPlaneUrl) {
  const value = env[UPDATE_ORIGIN_ENV]?.trim()
  const url = new URL(value === undefined || value === '' ? '/updates/' : value, controlPlaneUrl)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${UPDATE_ORIGIN_ENV} must be an http or https address; received ${url.protocol}`)
  }
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}

/** Environment variable naming the CPU architecture of a macOS build. */
export const MAC_ARCHITECTURE_ENV = 'DSH_TEAM_MAC_ARCH'

/**
 * Decide which CPU architecture the macOS build is for.
 *
 * The Runner executable, the Office sidecar, and the Electron shell must all
 * be the same architecture; an Intel shell around an Apple silicon Runner
 * installs and fails only when the Runner starts. The variable states the
 * intent, and the executable's conventional `-macos-<arch>` name (the one
 * `build-exe-for-python-sdk` writes) is checked against it. A build that
 * states nothing and uses another executable name is an Apple silicon build.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @param {string} runner - the Runner executable path.
 * @returns {'arm64' | 'x64'} the architecture to package for.
 */
export function resolveMacArchitecture(env, runner) {
  const value = env[MAC_ARCHITECTURE_ENV]?.trim()
  if (value !== undefined && value !== '' && value !== 'arm64' && value !== 'x64') {
    throw new Error(`${MAC_ARCHITECTURE_ENV} must be arm64 or x64; received ${value}`)
  }
  const named = /-macos-(arm64|x64)$/u.exec(runner)?.[1]
  if (value !== undefined && value !== '' && named !== undefined && value !== named) {
    throw new Error(`${MAC_ARCHITECTURE_ENV} is ${value} but the Runner executable ${runner} is built for ${named}`)
  }
  return /** @type {'arm64' | 'x64'} */ (value === undefined || value === '' ? named ?? 'arm64' : value)
}

/** Environment variable naming the prepared Office sidecar directory this build carries. */
export const OFFICE_SIDECAR_ENV = 'DSH_TEAM_OFFICE_SIDECAR'

/**
 * Validate the Office sidecar: the directory the Runner executable's bootstrap
 * reads through `DSH_OFFICE_SIDECAR` to convert Office documents. It holds a
 * Node runtime for the LibreOffice workers and the `@deepseek-ai/libreoffice-kit`
 * packages, the same layout `DSH_RUNTIME_DOWNLOAD=office <runner>` publishes
 * under the resource cache.
 *
 * A sidecar prepared for the other platform or CPU would install fine and fail
 * only when a member opens a document, so the engine package this build needs
 * is checked here rather than discovered there.
 * @param {NodeJS.ProcessEnv} env - the packaging environment.
 * @param {boolean} windows - whether the Runner executable is a Windows build.
 * @param {'arm64' | 'x64'} macArchitecture - the macOS architecture; ignored for Windows, which is x64 only.
 * @returns {string} the validated sidecar directory.
 */
export function resolveOfficeSidecar(env, windows, macArchitecture) {
  const value = env[OFFICE_SIDECAR_ENV]?.trim()
  if (value === undefined || value === '') {
    throw new Error(
      `${OFFICE_SIDECAR_ENV} must name the prepared Office sidecar directory; `
      + 'run the Runner executable with DSH_RUNTIME_DOWNLOAD=office to publish one',
    )
  }
  const engine = windows ? 'libreoffice-kit-win32-x64' : `libreoffice-kit-darwin-${macArchitecture}`
  const required = [
    ['Node runtime', join('node', 'bin', windows ? 'node.exe' : 'node')],
    ['@deepseek-ai/libreoffice-kit', join('node_modules', '@deepseek-ai', 'libreoffice-kit', 'package.json')],
    [`@deepseek-ai/${engine}`, join('node_modules', '@deepseek-ai', engine, 'package.json')],
  ]
  for (const [what, path] of required) {
    if (!existsSync(join(value, path))) {
      throw new Error(`${OFFICE_SIDECAR_ENV} ${value} must carry the ${what} at ${path}`)
    }
  }
  return value
}

/** Environment variable naming the extracted, notarized Computer Use artifact. */
export const CUA_HELPER_ENV = 'DSH_TEAM_CUA_HELPER'

/**
 * Select a signed helper from the official producer's verified artifact.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {boolean} windows - Whether this is a Windows build, which carries no helper.
 * @param {'arm64' | 'x64'} architecture - Target macOS CPU architecture.
 * @param {string} sourceDigest - Expected digest of the current helper's build inputs.
 * @returns {string | undefined} Complete application to stage, or undefined on Windows.
 */
export function resolveCuaHelper(env, windows, architecture, sourceDigest) {
  if (windows) return undefined
  const root = env[CUA_HELPER_ENV]?.trim()
  if (root === undefined || root === '') {
    throw new Error(`${CUA_HELPER_ENV} must name the extracted artifact from scripts/cua-helper/package.ts`)
  }
  verifyCuaHelperPayload(root, { sourceDigest, architectures: CUA_ARCHITECTURES })
  return readCuaApplication(join(root, 'native/bin', `darwin-${architecture}`)).application
}
