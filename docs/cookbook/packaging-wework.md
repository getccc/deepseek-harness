---
description: "Build the WeWork enterprise desktop installer and verify its version, pigeon artwork and member plugin catalog from the finished installer."
---

# Package the WeWork desktop client

English | [中文](packaging-wework.zh.md)

“WeWork 打包” produces a local Apple silicon Mac installer unless the request names another target. Use the Team desktop shell and its `team` profile. A request for a Windows build, Intel Mac or signed distribution selects that target explicitly. Installing over a member’s client, uploading files, changing catalog entries and publishing an update each require a request for that action.

## 1. Select the source and version

Use the requested Harness checkout and the `wework-plugins` checkout containing the intended company directory. Record both Git revisions, any uncommitted build inputs, the target OS and CPU. Use a separate worktree if either checkout is being edited during packaging. `WEWORK_PLUGINS_ROOT` defaults to the sibling `wework-plugins` directory. Its `branding/wework.png` is the white pigeon used for the app and installer.

Set `WEWORK_VERSION_FLOOR` to the highest confirmed WeWork client version across the console’s general and staged releases, both platforms’ update feeds, the installed client and the last accepted local build. Compare the three numeric components. The builder also reads `latest-mac.yml` and `latest.yml` from the configured update origin and rejects a lower target. For an offline rebuild, `WEWORK_UPDATE_METADATA_DIR` can name a dated copy of both feeds. Record its date when reporting the result.

Set `DSH_TEAM_APP_VERSION` to the requested three-part version. For a new build without a requested number, increment the patch component of the verified floor once. Keep that number across retries and architectures for this delivery. An explicitly requested local rebuild can reuse the same version. Check the DSH runtime version in the Harness checkout, the company bundle version in its own `package.json`, and WebI’s compatible published version in the deployment index separately.

## 2. Prepare the enterprise inputs

Use the supported Node and pnpm versions. In a fresh checkout, install dependencies with `pnpm install --frozen-lockfile` in each repository. Set `WEWORK_PLUGINS_ROOT` to the absolute company checkout path. From the Harness root, build the Apple silicon Runner and the selected company package. For Intel use `node24-macos-x64`. Build the Windows Runner on Windows x64 with `node24-win-x64`. [Runner build instructions](../../python/development.md)

```sh
pnpm exec tsx scripts/build-exe-for-python-sdk.ts --targets=node24-macos-arm64
pnpm --dir "$WEWORK_PLUGINS_ROOT" --filter @wework/company-plugins run build
```

| Input | What to supply |
|---|---|
| `DSH_TEAM_RUNNER_EXECUTABLE`, `DSH_TEAM_OFFICE_SIDECAR` | Use the new `dist-exe/` Runner with its adjacent binaries. Run that target’s executable with `DSH_RUNTIME_DOWNLOAD=office` and use the Office directory it reports. |
| `DSH_TEAM_PLUGIN_TREE` | Stage a complete target-platform plugin tree with `dsh-univer-office`, `@dsh-external/dsh-echarts` and `@wework/company-plugins`. Use compatible Office/chart versions. Install the exact company tarball in the staging profile. If the registry is behind, use `npm pack` on the selected built company package. The builder compares its version, entry bytes and bundle patch with the staged copy and enforces the connector-capable minimum. |
| `DSH_TEAM_CONTROL_PLANE_CA` | The WeWork installer uses `https://wework.amecnsh.com:3095` and checks for updates under `/updates/` on that gateway. Provide the gateway CA certificate. Read `/team/plugins/index.json` with this CA. Set `WEWORK_WEBI_VERSION` to the expected compatible published WebI version whose `versions[].pluginType` is `connector`. The installer carries the company directory. Members install the WebI connector and the ordinary EHS plugin themselves. |
| `DSH_TEAM_TRAY_ICON`, `DSH_TEAM_PPT_TEMPLATE`, `DSH_TEAM_SKILLS` | Supply the deployment’s `trayTemplate.png` and adjacent `trayTemplate@2x.png`, Welinkin PowerPoint template, and skills directory with `amec-ppt`, `office-word` and `office-excel`. The WeWork entry sets the product name, bundle ID, app artwork and skill names. |
| Computer Use on macOS | Supply the matching official `DSH_TEAM_CUA_HELPER`, or set `WEWORK_LOCAL_CUA_DIRECTORY` to the architecture directory with `current.json` from a local native helper build for local testing. A release requires the official signed and notarized helper. [Native helper build](../../packages/computer-use/cua-macos/native/README.md) |

Use absolute input paths. A prior installer can supply an unchanged deployment asset after comparison. Rebuild or verify the Runner, Office engine and complete plugin tree against this delivery’s revision, versions and architecture before reuse. [Team desktop deployment inputs](../../apps/team-runner-desktop/README.md#deployment-inputs)

### Build the Windows Runner with GitHub Actions

On a Mac packaging for Windows x64, use the [Build single-exe workflow](../../.github/workflows/build-exe-for-python-sdk.yml) to compile and test the native Runner. Set `source_sha` to the selected full Harness commit, `repo` to the intended GitHub `OWNER/REPO`, `ref` to the build branch, and `win_work` to a new absolute working directory. If the commit exists only locally and the source is approved for that repository, push it with `git push "$remote" "${source_sha}:refs/heads/${ref}"`, where `remote` names the Git remote for `repo`. The company plugins, deployment assets and finished installer stay on the packaging machine.

```sh
gh workflow run build-exe-for-python-sdk.yml --repo "$repo" --ref "$ref" -f targets=node24-win-x64
```

Set `run_id` from the dispatch result. Wait for success and compare the run’s commit before downloading its Windows runtime wheel. Keep the adjacent ripgrep executable and `win-x64/downloads.json` with the Runner.

```sh
set -eu
gh run watch "$run_id" --repo "$repo" --exit-status
test "$(gh run view "$run_id" --repo "$repo" --json headSha --jq .headSha)" = "$source_sha"
gh run download "$run_id" --repo "$repo" --pattern '*-win_amd64.whl' --dir "$win_work/ci"
wheel=$(find "$win_work/ci" -type f -name '*-win_amd64.whl')
unzip -q "$wheel" 'deepseek_harness_runtime/runtime/*' -d "$win_work"
runner_dir="$win_work/deepseek_harness_runtime/runtime"
export DSH_TEAM_RUNNER_EXECUTABLE="$runner_dir/deepseek-harness-sdk-runtime-win-x64.exe"
```

From the Harness root, prepare the Windows Office sidecar from the wheel’s pinned downloads. Use the Windows x64 plugin tree when packaging the installer on the Mac.

```sh
export DSH_TEAM_OFFICE_SIDECAR="$win_work/office"
node --input-type=module - "$runner_dir/win-x64/downloads.json" "$DSH_TEAM_OFFICE_SIDECAR" "$win_work/archives" <<'JS'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { downloadNodeRuntime } from './scripts/primary-runtime/prepare.ts'
import { downloadOfficeSidecar } from './scripts/build-exe-for-python-sdk-office.ts'
const [file, destination, cache] = process.argv.slice(2)
const { target, office } = JSON.parse(await readFile(file, 'utf8'))
if (target !== 'win-x64') throw new Error('Expected win-x64 in downloads.json')
await mkdir(destination, { recursive: true })
await downloadNodeRuntime(target, join(destination, 'node'), cache)
await downloadOfficeSidecar(office, destination, cache)
JS
```

## 3. Build the installer

Use a fresh output directory per delivery and target. For the default local Mac build run the following from the repository root after exporting the inputs above. The package command builds the Electron shell and disables automatic upload.

```sh
mkdir -p apps/team-runner-desktop/release
work=$(mktemp -d "$PWD/apps/team-runner-desktop/release/wework-XXXXXXXX")
export WEWORK_PACKAGE_MODE=local DSH_TEAM_MAC_ARCH=arm64
pnpm --filter @deepseek-ai/dsh-team-runner-desktop run package:wework --mac dmg --arm64 --config.directories.output="$work/installer"
```

The local filename ends in `-local.dmg`. Intel uses `DSH_TEAM_MAC_ARCH=x64` and `--mac dmg --x64`. Windows uses `--win nsis --x64`. For a distribution request, set `WEWORK_PACKAGE_MODE=release`, supply the deployment release public key and signing inputs, and request `dmg zip` on Mac or `nsis` on Windows. A signed release has a separate publication procedure. [Desktop updates](../../apps/team-runner-desktop/README.md#update-an-installed-build)

With the Windows inputs exported, build the NSIS installer in its own directory on the Mac.

```sh
pnpm --filter @deepseek-ai/dsh-team-runner-desktop run package:wework --win nsis --x64 --config.directories.output="$win_work/installer"
```

For a local delivery, keep the installers, checksums and acceptance evidence on the packaging machine. If Apple’s notary service reports a missing or expired agreement, the team’s Account Holder must address it before resubmission. Record the `Accepted` result and validate the stapled tickets on the app and DMG before distributing a notarized build.

## 4. Accept the finished installer

On Mac, mount the new DMG read-only and run the check against its application. Keep `DSH_TEAM_APP_VERSION`, `WEWORK_PLUGINS_ROOT`, `WEWORK_WEBI_VERSION` and the selected build mode in the verification environment. The check uses Playwright Chromium. Set `WEWORK_TEST_BROWSER` to an installed Chrome executable if needed.

```sh
(
  set -eu
  dmg=$(find "$work/installer" -maxdepth 1 -name "*.dmg" -type f)
  mkdir "$work/mount"
  hdiutil attach -readonly -nobrowse -mountpoint "$work/mount" "$dmg"
  trap 'hdiutil detach "$work/mount"' EXIT
  app="$work/mount/WeWork.app"
  codesign --verify --deep --strict "$app"
  pnpm --filter @deepseek-ai/dsh-team-runner-desktop run verify:wework "$app/Contents/Resources" "$work/evidence"
  shasum -a 256 "$dmg"
)
```

The check compares the packaged name, target client version, DSH version reported by the bundled Runner, company directory and login artwork. On Mac it also checks `com.welinkin.work`, the bundle version and the installed icon’s pixels against the pigeon PNG. It fetches the actual company index with the packaged CA, serves those bytes through a temporary test-account service, and signs a disposable member into the packaged Team Runner. It verifies the WebI row and its version in the Install confirmation under **Intranet connectors**. The **Intranet plugin space** listing contains EHS and excludes WebI. The two screenshots go into the evidence directory.

For an upgrade affecting plugin provisioning, also open a disposable copy of a previously provisioned profile with the new package. Verify placement after restart and preserve member-installed plugins and disabled choices. On Windows, run the installer in a test Windows account, verify the application and installer icons and product version, and run `verify:wework` on its installed `resources` directory. For a distribution, verify the platform signature and the Mac notarization ticket or Windows Authenticode status.

When packaging Windows on a Mac, test the NSIS archive and compare its embedded Runner and ripgrep bytes with the selected wheel. Check the installer's size and SHA-512 against `latest.yml`. Record the native Runner workflow result and the test-account installation result separately.

Deliver the installer path and SHA-256 with its version, OS/CPU, source revisions, DSH and company bundle versions, tested WebI version, signing status and evidence. Report any failed or untested check by name and retain its output. Only artifacts that passed the applicable checks qualify as verified installers.
