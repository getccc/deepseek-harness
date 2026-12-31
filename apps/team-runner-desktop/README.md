---
description: "The Windows and Apple silicon macOS desktop shell that keeps one local Team Runner resident and points it at one deployment's Control Plane."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-runner-desktop

English | [中文](README.zh.md)

## Summary

This Electron application installs the Team Runner as a member-owned desktop process. It starts the bundled `dsh --profile team` on loopback port `3090`, opens the local browser application in a hardened window, remains available from the system tray after that window closes, starts in the background at operating-system login, and restarts an unexpectedly exited Runner after ten seconds. Explicitly choosing Quit stops both processes.

The desktop build belongs to one enterprise deployment. Its package metadata carries the Control Plane HTTPS origin and the Runner version; it carries no member password, device credential, refresh token, access token, or upstream model credential. The Runner stores its generated device key and issued credentials under Electron's per-user application-data directory.

## Table of Contents

- [Build installers](#build-installers)
- [Deployment inputs](#deployment-inputs)
- [Update an installed build](#update-an-installed-build)
- [Runtime behavior](#runtime-behavior)
- [Platform support](#platform-support)
- [Known limitations](#known-limitations)

-----

<a id="build-installers"></a>
## Build installers

For “WeWork 打包”, follow the [WeWork desktop packaging guide](../../docs/cookbook/packaging-wework.md) for the branded build and checks on the finished installer.

Build the Runner executable and its sidecars first, then supply the executable and deployment origin to the platform packaging command:

```sh
DSH_TEAM_APP_VERSION=1.0.0 \
DSH_TEAM_CUA_HELPER=/absolute/path/to/cua-payload \
DSH_TEAM_RUNNER_EXECUTABLE=/absolute/path/to/dsh \
DSH_TEAM_CONTROL_PLANE_URL=https://control.example.com \
pnpm --filter @deepseek-ai/dsh-team-runner-desktop package:mac
```

`package:mac` produces an Apple silicon DMG and the zip an update installs from. `package:mac:x64` produces the Intel pair; it needs an Intel Runner executable (`node24-macos-x64`), an Intel Office sidecar, and an Intel plugin tree, because the Runner, sidecar, and shell must share one architecture (`DSH_TEAM_MAC_ARCH` states it and is checked against the executable's `-macos-<arch>` name). Neither produces Universal artifacts. `package:win` produces an x64 NSIS installer and expects the Windows Runner executable, its ripgrep sidecar, and a Windows Office sidecar.

Pass the release version in the environment and nowhere else: an `--config.extraMetadata.version` override on the electron-builder command line replaces the validated value, and would silently restore a suffix that breaks updating.

The packaging configuration copies the Runner binaries into Electron resources and records the validated Control Plane origin in application metadata. At runtime the shell writes a deployment patch under its own application-data directory, starts the Team profile with that patch, and gives the child a private `DSH_HOME` in the same directory.

<a id="deployment-inputs"></a>
## Deployment inputs

Every deployment-varying fact is a packaging environment variable, so one source tree produces each enterprise's installer without an edit.

| Variable | Required | What it carries |
|---|---|---|
| `DSH_TEAM_APP_VERSION` | yes | The release this build is: `MAJOR.MINOR.PATCH`, with no prerelease tag and no build metadata, incremented once per release. |
| `DSH_TEAM_UPDATE_ORIGIN` | no | Where release artifacts are fetched from, when that is not the Control Plane itself: object storage or a CDN, for a deployment whose own bandwidth a few hundred megabytes per member would exhaust. |
| `DSH_TEAM_RUNNER_EXECUTABLE` | yes | The built Runner executable; its ripgrep and macOS spawn-helper sidecars are read from the neighbouring `-rg` and `-spawn-helper` names. |
| `DSH_TEAM_OFFICE_SIDECAR` | yes | The prepared Office sidecar directory: a Node runtime at `node/bin/node` (`node.exe` on Windows) and the `@deepseek-ai/libreoffice-kit` packages, including this platform's engine, under `node_modules`. Packaging fails when any is missing. See Preparing the Office sidecar below. |
| `DSH_TEAM_CUA_HELPER` | macOS | Extracted official `cua-helper.tgz` artifact containing `native/bin` and `cua-helper.json`, built from the current helper sources; both CPU variants and all application bytes are verified. Windows ignores it. |
| `DSH_TEAM_CONTROL_PLANE_URL` | yes | The Control Plane origin this build belongs to. |
| `DSH_TEAM_IMPLICIT_THINKING_MODELS` | no | Comma-separated company model refs that omit the opening `<think>` tag when thinking is enabled. Leave unset for an empty list. |
| `DSH_TEAM_CONTROL_PLANE_CA` | no | The certificate that signed the Control Plane's TLS certificate. |
| `DSH_TEAM_RELEASE_KEY` | no | Base64url DER SPKI of the Ed25519 release public key. A build without it never checks for an update, because it has no trust root for one. |
| `DSH_TEAM_PLUGIN_TREE` | no | An installed profile's `node_modules`, carrying the out-of-tree plugins. |
| `DSH_TEAM_PRODUCT_NAME`, `DSH_TEAM_APP_ID` | no | The installed application's name and bundle identifier. |
| `DSH_TEAM_APP_ICON`, `DSH_TEAM_TRAY_ICON` | no | The application icon, and the menu bar template image whose `@2x` neighbour is staged with it. |
| `DSH_TEAM_PPT_TEMPLATE` | no | The PowerPoint template the office picker's `ppt` kind imports; staged beside the Runner and pathed at runtime. |
| `DSH_TEAM_SKILLS` | no | A directory of skill folders staged beside the Runner; the deployment patch re-enables the host skill scanner for this directory alone, so every preset's catalog carries them beside the member's own skills. |
| `DSH_TEAM_PPT_SKILL`, `DSH_TEAM_WORD_SKILL`, `DSH_TEAM_EXCEL_SKILL` | no | The skill each office kind loads first; each must be a folder inside `DSH_TEAM_SKILLS`. |
| `DSH_TEAM_APPLE_TEAM_ID` | no | Apple Developer Team ID; when set (with `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` in the environment) the macOS build is notarized. |

### Pinning a private certificate authority

The Runner is a Node process and ignores the operating-system trust store, so a Control Plane behind a company's own certificate authority is unreachable until the build carries that authority's certificate: installing it in a keychain fixes the browser only. `DSH_TEAM_CONTROL_PLANE_CA` stages the certificate beside the Runner, and the deployment patch pins it on every row that speaks to the Control Plane — the account client, the model transport, knowledge, and web search. It is trusted for that origin alone. A publicly trusted Control Plane omits the variable and the patch omits the pin.

The shell also writes a registry-scoped `cafile` entry for the Control Plane's `/npm/` endpoint in the private Team profile's `.npmrc`. Package lookups and downloads use the staged company certificate without changing other registry settings or global TLS trust.

### Carrying out-of-tree plugins

Plugins outside the Runner's own installation ship as a real directory rather than inside the packaged executable, because their native addons cannot be loaded from a packaged executable's virtual filesystem and their runtime dependency copying expects real files. Install them into a profile with `dsh plugin --profile <name> add <package>`, then point `DSH_TEAM_PLUGIN_TREE` at that profile's `node_modules`. The layer list mounts `dsh-univer-office` and `@dsh-external/dsh-echarts` from that tree, so the tree must carry both; a pnpm patch recorded in the staging profile ships with the patched files. The Runner skips a bundle whose `@deepseek-ai/dsh-*` peer ranges exclude its own version, and this profile carries no `compatibility.json` exemption, so the tree must carry plugin releases that declare the Runner's version line.

For DSH `0.2.3-alpha.3`, the staging profile uses `dsh-univer-office@0.6.2`. The plugin uses the Runner's React DOM and reads embedded images from the document's Gateway during Office export. When upgrading from `0.4.0`, remove its [image export patch](patches/dsh-univer-office@0.4.0.patch) entry from `patchedDependencies` in the staging profile's `pnpm-workspace.yaml`.

The shell initializes the private profile's manifest once. Plugin selections, dependencies and the member's `cordis.patch.yml` survive restarts and upgrades. Shipped plugins are copied into a writable, fingerprinted directory under `DSH_HOME/desktop-plugins`, with copy-on-write where supported; only their top-level package links are projected into the profile. Their dependencies resolve from that private directory, separately from member-installed packages. A profile-declared dependency takes precedence over the shipped projection. Legacy copied trees migrate without replacing other packages. Completed generations remain available for existing local references.

An enterprise plugin tree can also carry `@wework/company-plugins`. Packaging requires version 0.1.3 or later when this package is present. It registers the company index so published connectors appear under Connectors and ordinary plugins appear under Discover. The shell selects the company entry and the custom plugin indexes bundle for new profiles, and initializes the index bundle once when upgrading an existing company profile. Later launches retain disabled selections; other bundles, dependencies and patches are preserved. The company entry reads the account server's directory directly with its configured certificate. Plugin installation and update checks use that server's `/npm/` registry without public fallbacks. Business plugins such as EHS reports remain member-installed.

Missing profile package-manager settings are initialized with the hoisted linker and peer auto-installation disabled, so plugins share the Runner’s bundled services. Existing workspace settings are retained. When shipped plugins are available and the profile has neither declared dependencies nor a root `pnpm-lock.yaml`, copied pnpm metadata is moved into `.dsh-pnpm-backup-*` under the profile. Package files and links remain in place; pnpm creates local installation metadata on the first member install instead of using the build machine's store paths and directory-length settings. A failed move stops startup; the next launch retries remaining files and retains completed backups.

The installer also carries the repository-pinned pnpm distribution in `runner/pnpm`. The shell passes its entry as `DSH_BUNDLED_PLUGIN_PNPM`; the private Runner dispatcher supplies the Office sidecar’s standalone Node for plugin installation and build scripts. Members do not need Node or pnpm on their `PATH`. Ordinary tools keep their original `PATH`, and explicitly selected primary runtimes retain precedence.

### Preparing the Office sidecar

Converting a Word, Excel, or PowerPoint file for preview runs LibreOffice under a Node runtime of its own, and neither can run from the packaged executable's virtual filesystem. The executable reads them from the directory `DSH_OFFICE_SIDECAR` names, or else from a resource cache that a member's computer does not have, so the installer carries a prepared copy as `runner/dsh-office` and the shell passes that path to the Runner on every start. A Runner started without one logs `office-to-pdf ... Cannot find package '@deepseek-ai/libreoffice-kit'` and previews no Office document.

Publish the sidecar with the Runner executable itself, from a machine that can reach nodejs.org and the npm registry, then point `DSH_TEAM_OFFICE_SIDECAR` at the directory it prints:

```sh
DSH_RESOURCE_CACHE=/absolute/cache DSH_RUNTIME_DOWNLOAD=office /absolute/path/to/dsh
```

The archives are the ones pinned in the `downloads.json` beside the executable, so a new executable can need a new sidecar. The Windows sidecar must be prepared for Windows x64; the macOS Runner cannot publish it.

<a id="preparing-computer-use"></a>
### Preparing Computer Use

Build the signed and notarized helper with the [official helper producer](../../scripts/cua-helper/package.ts), using the macOS release credentials described in [Desktop packaging](../desktop/README.md). Extract its artifact before building either Team desktop architecture:

```sh
node --import tsx/esm scripts/cua-helper/package.ts --out /absolute/path/to/cua-artifact
mkdir /absolute/path/to/cua-payload
tar -xzf /absolute/path/to/cua-artifact/cua-helper.tgz -C /absolute/path/to/cua-payload
```

Set `DSH_TEAM_CUA_HELPER` to that extracted directory. Packaging rejects missing, stale or altered artifacts, selects the matching CPU application, and stages it as `runner/cua/DSH Computer Use.app`. Electron signing excludes that application; a post-sign check verifies its bytes remain intact. The Runner receives its executable through `DSH_BUNDLED_CUA_HELPER`, which the built-in macOS provider uses when Computer Use is enabled. Installed users need no Swift compiler or developer signing setup.

Computer Use requires macOS 14 or later and a PTC session. Enable it in Plugins, then use its permission page to grant Accessibility and Screen Recording to `DSH Computer Use.app`. These grants remain user-controlled. Voice input uses the WeWork microphone permission; the macOS shell declares its usage and carries the audio-input entitlement. Its models are prepared on first use. GitHub, Codex and Claude Code integrations still need their respective host tools and authentication.

The installer carries the self-contained Node PTC bootstrap as `runner/ptc/process.mjs`. The shell supplies its path and the Office sidecar's standalone Node through `DSH_TEAM_PTC_BOOTSTRAP` and `DSH_TEAM_PTC_NODE`. The Team bundle uses these files for a `node-script` launch, so switching to retained execution works in a packaged client and remains editable in the member's profile.

### Signing and notarizing the macOS build

Without a signing identity the DMG is ad-hoc signed, and Gatekeeper blocks it until a user clears the quarantine attribute — fine for internal testing, not for distribution. To sign and notarize:

1. Import the `Developer ID Application` certificate into the login keychain (double-click the `.p12` and enter its password), then confirm `security find-identity -v -p codesigning` lists it.
2. Create an app-specific password for your Apple ID (or an App Store Connect API key).
3. Build with the notarization environment set; electron-builder then signs with the keychain identity under the hardened runtime and `build/entitlements.mac.plist`, notarizes, and staples:

```sh
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
DSH_TEAM_APPLE_TEAM_ID="YOURTEAMID" \
DSH_TEAM_APP_VERSION=1.0.0 \
DSH_TEAM_CUA_HELPER=/absolute/path/to/cua-payload \
DSH_TEAM_RUNNER_EXECUTABLE=/absolute/path/to/dsh \
DSH_TEAM_CONTROL_PLANE_URL=https://control.example.com \
pnpm --filter @deepseek-ai/dsh-team-runner-desktop package:mac
```

The bundled `dsh` executable and the native addons under `runner/` are signed with the app; the entitlements disable library validation so the hardened-runtime child may load them.

-----

<a id="update-an-installed-build"></a>
## Update an installed build

An installed application asks its own Control Plane for a newer release. The packaging configuration points `electron-updater` at `<control plane origin>/updates/`, so the update address follows the deployment this build belongs to and needs no second address of its own.

The member decides when. The shell checks a minute after launch and then every six hours with up to half an hour of spread, publishes what it found to the page, and downloads only when the page asks for it. After the download the Runner is stopped and waited for — its port, and on Windows the files the installer replaces, have to be free — and the application restarts into the new version. A failed check or download leaves the installed build running.

`window.dshTeamDesktop` is the bridge the page uses: a context-isolated preload script exposing `check`, `install`, and a state subscription, and nothing else. The same page opened in a plain browser finds no such object and shows no update control.

Electron's network stack reads the operating system's trust store, so a Control Plane behind a company authority would refuse these requests even though the Runner accepts it. The shell verifies that one host itself against the staged `DSH_TEAM_CONTROL_PLANE_CA`, accepting a certificate that authority issued and leaving every other host to Chromium's own verdict.

What may be installed is decided by the deployment's signed release manifest at `<control plane origin>/updates/manifest.json`, not by the metadata beside the artifacts. The shell reads that document over the same pinned connection, checks its Ed25519 signature against the key this build carries, and refuses everything the key did not vouch for: a release no newer than the installed build, a version the metadata announced but the manifest does not cover, a platform this release has no artifact for, and an upgrade across a gap the release refuses. The refusal reaches the member's tooltip and the shell log.

After the download the file is hashed again and compared with the digest inside the signed manifest. The updater already checked the hash its own metadata carried; this is the one an attacker who replaced both the artifact and that metadata could not choose. A mismatch leaves the installed build running.

The release directory holds what the updater reads: `latest-mac.yml` or `latest.yml`, the artifacts, and their `.blockmap` files, which let an upgrade fetch only the blocks that changed. The macOS build produces both a disk image and a zip, because Squirrel.Mac replaces an application from a zip while the disk image stays the manual download; both are produced after notarization so the bundle that lands is the notarized one.

Each release takes the next `MAJOR.MINOR.PATCH`: patch for a fix, minor for a new capability or a changed Runner or plugin tree, major for a change a member has to act on. A suffix is refused at packaging time, and a staged rollout is the Control Plane's decision per device rather than a release channel, so the version line stays one increasing sequence.
### Publish a release

On the release machine, once the build is signed, notarized, and stapled:

```sh
node scripts/publish-release.mjs \
  --directory release/<build> --version 1.0.0 --minimum-from 1.0.0 \
  --base-url https://<control plane>/updates/ --key <release private key>
```

It reads the update metadata electron-builder wrote, refuses a directory that describes another version, hashes the artifact each platform installs from, and writes `manifest.json` beside them. `--minimum-from` names the oldest installed version this release may be applied on top of: a build below it refuses the update instead of installing across a gap the release does not support.

Copy the artifacts, their `.blockmap` files, and `latest-mac.yml` or `latest.yml` into the directory the deployment serves at `/updates/`, and serve them as static files — differential download issues `Range` requests, which an application-layer proxy in front of the directory would have to answer itself.

The signed manifest does not go there. It is registered in the console, which is what decides who is offered the release; a manifest served as a static file would hand every build the same answer and step around the staged channel. The release private key stays on the release machine: the deployment serves what it is given and holds no key, so a compromised host cannot publish a release.

A minimal nginx location for that directory, beside the console's own:

```nginx
location /updates/ {
    alias /opt/deepseek-harness/updates/;
    add_header Cache-Control "no-cache";
    limit_rate 4m;
}
```

`no-cache` keeps the manifest fresh; an artifact's name carries its version, so the files themselves never need revalidating. The rate limit is what keeps one release from saturating a host that also answers model calls.

-----

<a id="runtime-behavior"></a>
## Runtime behavior

- Closing the application window hides it; the tray menu opens it again.
- The operating-system login item starts Electron with `--background`, so the Runner is available without opening the window.
- An unexpected Runner exit schedules one restart after ten seconds. A launch failure keeps Electron alive, reports the failure, and uses the same delayed retry.
- The window shows a localized starting notice and waits up to five minutes for the Runner's first answer, because a first launch materializes the plugin tree and heals module links before listening. The child must announce its entry URL before the shell accepts an HTTP answer; another process on the same port cannot authorize navigation or update-manifest reads. Only the login redirect, the route's refusal of a non-navigation probe, or a signed-in page counts as ready. A page that fails to load or answers `404` or `5xx` sends the window back to polling. Other `4xx` responses retain their rendered feedback, including an incorrect account or password; an aborted navigation, such as a download, leaves the page in place, and a renderer that crashes loads the page again.
- A Runner left by a previous instance — the application was replaced while running, or force-quit — is stopped before the new one starts. The process id is trusted only while that process still runs this build's own executable; Windows skips this step. If another service owns the port, the shell reports the conflict and waits for the member to close that service and choose Retry.
- The login item is registered on the first packaged launch only, so later launches neither wait on that registration nor announce it again.
- `shell.log` beside `runner.log` records each launch, Runner start and exit, the readiness probe outcome, and page-load failures with timestamps.
- A second desktop launch activates the existing instance instead of starting a second Runner on port `3090`.
- Navigation outside the local Runner opens in the system browser only for `http` and `https` addresses; any other scheme is refused and logged. Renderer Node integration is disabled and context isolation and the Chromium sandbox remain enabled.
- Choosing the WebI plugin’s authorization action opens the WebI sign-in window directly. The employee signs in to WebI in an isolated temporary window. The shell passes the 30-day personal token to the authenticated local Runner. The plugin page receives only the connection result. Employees can revoke access in WebI’s personal token settings. A browser connected to this desktop’s Runner can request the same window when its signed-in device family matches the desktop session. The private process channel returns a status to the browser.
- A WebI connector configured for IP sign-in opens `/login` at that IP. The desktop verifies the endpoint’s TLS certificate against the configured WebI DNS name over a direct IP connection. The isolated sign-in view and its WebI API calls must present that same certificate. The sign-in form appears over a dimmed WeWork window. To cancel, click the × in the upper right of the form, click the backdrop, or press Escape.
- Quitting stops the Runner and removes the tray icon. On Windows the Runner's whole process tree ends, so its shells and helpers do not outlive it, and a shutdown or sign-out closes the window instead of hiding it.
- The tray labels, the Runner-local login pages, and the composer permission and office pickers follow the operating system's language, in English or Chinese.
- The beta-disclaimer welcome notice never opens: the Team bundle composes it as already acknowledged.

-----

<a id="platform-support"></a>
## Platform support

| Platform | Installer target | Architecture |
|---|---|---|
| macOS 12 or later | DMG to install, zip to update | Apple silicon (`arm64`), Intel (`x64`) |
| Windows | NSIS | x64 |

Linux desktop packaging and macOS Universal builds are outside this application's platform set.

-----

<a id="known-limitations"></a>
## Known limitations

- An update replaces the whole application. Neither the Runner, the plugin tree, nor the shell is replaced on its own, so every release carries all three.
- The release manifest lists the macOS zip of each architecture that was built, and `latest-mac.yml` must list both zips for both to update. Build both architectures in one electron-builder run, or merge the `files` of the two metadata files before publishing; a second `latest-mac.yml` overwrites the first.
- The Runner executable is built per platform on that platform: its native addon staging refuses a cross-platform target, so a Windows installer needs the Runner built on Windows x64 first. The one cross-platform exception is the macOS CPU: `build-exe-for-python-sdk --targets node24-macos-x64` on an Apple silicon Mac installs the Intel platform packages for the deploy itself and builds an Intel Runner.
- Automatic login startup is per operating-system user, not a privileged system service. The Runner therefore executes work with that member's permissions.
- The Runner log, shell log, and deployment patch live under the per-user application-data directory; support tooling must collect them from the affected computer.
