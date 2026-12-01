/** Exercise the installer’s Team Runner with the deployment's catalog and a disposable member. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { extractFile } from '@electron/asar'
import { chromium } from 'playwright'
import { startAccountControlPlane, PASSWORD } from '../../../packages/team/team-account-client/tests/control-plane-fixture.ts'
import { verifyWeWorkTree } from '../electron-builder.wework.mjs'
import { deploymentPatch, resolveDeployment, runnerEnvironment } from '../src/deployment.ts'
import { provisionProfile } from '../src/profile.ts'
import { resolveAppVersion } from './packaging-inputs.mjs'

const [resources, evidence] = process.argv.slice(2)
assert.ok(resources && evidence, 'Usage: verify:wework <unpacked app resources> <evidence directory>')
const root = fileURLToPath(new URL('../../..', import.meta.url))
const runner = resolve(resources, 'runner')
const windows = process.platform === 'win32'
const executable = join(runner, windows ? 'dsh.exe' : 'dsh')
const runtimeVersion = execFileSync(executable, ['--version'], { encoding: 'utf8', timeout: 30_000 }).trim()
assert.equal(runtimeVersion, JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, 'The shipped Runner version differs from the selected Harness checkout')
const meta = JSON.parse(extractFile(resolve(resources, 'app.asar'), 'package.json').toString('utf8'))
assert.equal(meta.productName, 'WeWork')
assert.equal(meta.version, resolveAppVersion(process.env))
assert.ok(process.env.DSH_TEAM_CONTROL_PLANE_URL, 'Set the expected DSH_TEAM_CONTROL_PLANE_URL')
assert.equal(new URL(meta.teamControlPlaneUrl).origin, new URL(process.env.DSH_TEAM_CONTROL_PLANE_URL).origin)
assert.deepEqual(meta.teamOfficeSkills, { ppt: 'amec-ppt', word: 'office-word', excel: 'office-excel' })
assert.match(meta.teamPluginTreeFingerprint ?? '', /^[a-f0-9]{16}$/u)
if ((process.env.WEWORK_PACKAGE_MODE ?? 'local') === 'local') assert.equal(meta.teamReleaseKey, undefined)
else {
  assert.ok(process.env.DSH_TEAM_RELEASE_KEY, 'Set the expected release public key')
  assert.equal(meta.teamReleaseKey, process.env.DSH_TEAM_RELEASE_KEY.trim())
}
const tree = join(runner, 'plugins')
const checkout = resolve(process.env.WEWORK_PLUGINS_ROOT ?? join(root, '../wework-plugins'))
const company = verifyWeWorkTree(checkout, tree)
const catalogUrl = new URL('/team/plugins/index.json', meta.teamControlPlaneUrl)
const catalog = execFileSync('curl', ['--fail', '--silent', '--show-error', '--max-time', '20', '--cacert',
  join(runner, 'control-plane-ca.crt'), catalogUrl.href], { maxBuffer: 8 * 1024 * 1024 })
const webi = '@wework/webi-charts'
const ehs = '@wework/ehs-environment-reports'
const entries = JSON.parse(catalog).plugins
const expectedWebi = process.env.WEWORK_WEBI_VERSION
assert.ok(expectedWebi, 'Set WEWORK_WEBI_VERSION to the expected compatible published connector version')
assert.ok(entries.find(entry => entry.name === webi)?.versions.some(v => v.version === expectedWebi && v.pluginType === 'connector'),
  `The deployment catalog does not publish WebI ${expectedWebi} as a connector`)
const logoFile = join(root, 'packages/client/ui-primitives/src/client/WeWorkLogo.tsx')
const logo = readFileSync(logoFile, 'utf8').match(/data:image\/webp;base64,[A-Za-z0-9+/=]+/u)?.[0]
assert.ok(logo, 'The checkout must contain the WeWork login artwork')

// Keep the real installer and deployment index, replacing only the account service for this login.
const scratch = mkdtempSync(join(tmpdir(), 'wework-package-'))
let fixture
let child
let exit
let browser
try {
  fixture = await startAccountControlPlane()
  fixture.context.effect(() => fixture.context.webServer.register({
    kind: 'exact', path: catalogUrl.pathname, auth: 'anonymous',
    handler: (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end(catalog) },
  }))
  const home = join(scratch, 'home')
  provisionProfile(home, { directory: tree, fingerprint: meta.teamPluginTreeFingerprint })
  const office = join(runner, 'dsh-office')
  const ptcLaunch = { executable: join(office, 'node/bin', windows ? 'node.exe' : 'node'), bootstrapPath: join(runner, 'ptc/process.mjs') }
  const patch = join(scratch, 'deployment.yml')
  writeFileSync(patch, deploymentPatch(resolveDeployment({
    controlPlaneUrl: fixture.origin, callbackUrl: 'http://127.0.0.1:3090/team/callback', runnerVersion: meta.version,
    locale: 'zh-CN', skillDir: join(runner, 'skills'), officeSkills: meta.teamOfficeSkills,
    welinkinTemplatePath: join(runner, 'templates/welinkin-ppt.pptx'), ptcLaunch,
  })))
  const helper = windows ? undefined : join(runner, 'cua/DSH Computer Use.app/Contents/MacOS/dsh-cua-native')
  child = spawn(executable, [
    '--profile', 'team', '--patch', join(root, 'apps/web/tests/pin-browse-picker.overlay.yml'),
    '--patch', patch, '--port', '0', '--no-open',
  ], { cwd: scratch, env: runnerEnvironment(process.env, home, office, helper, join(runner, 'pnpm/bin/pnpm.mjs'), ptcLaunch),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  exit = once(child, 'close')
  let output = ''
  const append = chunk => { output = (output + chunk.toString()).slice(-32_768) }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  const deadline = Date.now() + 90_000
  const address = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/team\/open)/u
  while (!address.test(output) && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    if (await Promise.race([exit.then(() => true), delay(150, false)])) break
  }
  const url = address.exec(output)?.[1]
  assert.ok(url, 'The packaged Team Runner did not open its isolated login page')
  browser = await chromium.launch({ ...(process.env.WEWORK_TEST_BROWSER ? { executablePath: process.env.WEWORK_TEST_BROWSER } : {}) })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 820 } })
  page.setDefaultTimeout(25_000)
  if (process.platform === 'darwin') {
    const plist = key => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, resolve(resources, '../Info.plist')], { encoding: 'utf8' }).trim()
    assert.equal(plist('CFBundleIdentifier'), 'com.welinkin.work')
    assert.equal(plist('CFBundleShortVersionString'), meta.version)
    const icons = join(scratch, 'app.iconset')
    execFileSync('iconutil', ['-c', 'iconset', '-o', icons, resolve(resources, plist('CFBundleIconFile'))])
    const images = [join(icons, 'icon_512x512@2x.png'), join(checkout, 'branding/wework.png')]
    const sameIcon = await page.evaluate(async sources => {
      const pixels = await Promise.all(sources.map(async source => {
        const bitmap = await createImageBitmap(await (await fetch(source)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d')
        context.drawImage(bitmap, 0, 0)
        return context.getImageData(0, 0, bitmap.width, bitmap.height)
      }))
      const [actual, expected] = pixels
      return actual.width === expected.width && actual.height === expected.height
        && actual.data.every((byte, index) => byte === expected.data[index])
    }, images.map(path => `data:image/png;base64,${readFileSync(path).toString('base64')}`))
    assert.ok(sameIcon, 'The macOS app icon differs from branding/wework.png')
  }
  await page.goto(url)
  assert.ok((await page.content()).includes(logo), 'The packaged login page is missing the WeWork pigeon')
  await page.locator('input[name="loginName"]').fill('alice')
  await page.locator('input[name="secret"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await page.getByRole('button', { name: /^(插件空间|Plugins)$/u }).first().click()
  const panel = page.locator('[data-plugin-panel]')
  const card = (parent, name) => parent.locator(`[data-market-entry="${name}"]`)
  const install = row => row.getByRole('button', { name: /^(安装|Install)(\s|$)/iu })
  mkdirSync(evidence, { recursive: true })
  await panel.getByRole('tab', { name: /^(连接器|Connectors)$/u }).click()
  const intranet = panel.locator('[data-intranet-catalog]')
  await card(intranet.locator('ul[aria-busy="false"]'), webi).waitFor()
  assert.equal(await intranet.getByRole('button', { name: /^(刷新|Refresh)$/u }).count(), 0)
  assert.equal(await card(panel, ehs).count(), 0)
  const displayed = await card(intranet, webi).innerText()
  await install(card(intranet, webi)).click()
  const confirmation = page.getByRole('dialog')
  await confirmation.getByText(expectedWebi, { exact: true }).waitFor()
  await confirmation.getByRole('button', { name: /^(取消|Cancel)$/u }).click()
  await page.screenshot({ path: join(evidence, 'connectors.png') })
  await panel.getByRole('tab', { name: /^(发现|Discover)$/u }).click()
  await install(card(panel, ehs)).waitFor()
  assert.equal(await card(panel, webi).count(), 0)
  await page.screenshot({ path: join(evidence, 'discover.png') })
  console.log(`Verified WeWork ${meta.version}, DSH ${runtimeVersion}, company directory ${company}, login artwork and both plugin tabs.\n${displayed}`)
} finally {
  try {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill()
      if (!await Promise.race([exit.then(() => true), delay(5000, false, { ref: false })])) child.kill('SIGKILL')
    }
    if (exit) await exit
  } finally {
    try {
      await Promise.all([browser?.close(), fixture?.context.fiber.dispose()])
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
