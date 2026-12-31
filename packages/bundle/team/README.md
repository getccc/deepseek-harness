---
description: "The dsh Team Edition surface: the shared local Runner layered over dsh-web-app on its own loopback port, for deployments composing the team profile."
kind: "package-bundle"
---

# @deepseek-ai/dsh-team

English | [中文](README.zh.md)

## Summary

`dsh-team` turns the local web surface into a Team Runner. It stacks on [`dsh-base`](../base/README.md) and [`dsh-web-app`](../web-app/README.md), keeps workspaces and execution on the member's computer, and owns port `3090`, the local login at `/team/login`, the device credential, and the company model and web search transports. Company models default to the `built-in` route; a member's own DeepSeek key still serves `deepseek-official`, and page fetching stays local.

It refuses to bind unconfigured: with no Control Plane or Runner version named in the account-client row, the Runner fails to load rather than send a public key to a stranger.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

You do not mount this bundle directly. Select the profile that stacks it:

```sh
dsh --profile team
```

The profile composes `dsh-base`, then `dsh-web-app`, then this layer, and opens `http://127.0.0.1:3090/team/open`. A locked browser sees the local account form; it is never sent to the Control Plane administration origin.

The five shipped Team presets start automatic compaction at 650,000 estimated tokens in the default 1,000,000-token window. Output reservations and headroom can lower the threshold. A confirmed context overflow goes to compaction recovery.

Set `DSH_TEAM_IMPLICIT_THINKING_MODELS` to the comma-separated model refs that start inside a thinking block. The list defaults to empty.

For transient model failures, Team retries up to eight times. Local delays start at 2 seconds and double up to 15 seconds, with 20% jitter and a hard cap of 15 seconds per delay. Even at minimum jitter the waits total 71.2 seconds. A provider’s `Retry-After` can change that schedule. Reconnecting retries the interrupted request in the same turn. Stop cancels the wait.

In WeWork, members use the `@wework/webi-charts` connector from Plugins to query WebI. The Team profile leaves BI project selection and chart queries to separately installed plugins.

Install **GMO supply chain** (`@wework/gmo-supply-chain`) from **Plugins → Discover** to choose an authorized category in a work task. The Team profile ships the four GMO modules disabled. The plugin enables them together and sets the query limits. The deployment supplies the Control Plane address and trusted CA.

A packaged carrier can supply `DSH_TEAM_PTC_NODE` and `DSH_TEAM_PTC_BOOTSTRAP` together to select a real Node executable and self-contained PTC process file. The `ptc-runtime` row passes them as its validated `launch` configuration; user profile edits retain precedence, including persistent execution settings. With neither variable set, the Node provider selects its normal local launch. An incomplete pair fails configuration validation.

### Running alongside `dsh web`

Both are ordinary loopback servers, so they cannot share a port: whichever binds second fails. Keeping the Team Runner on its own default means you can leave a development `dsh web` on `3080` running while the Team Runner serves `3090`, with no configuration edit on either side.

### Choosing another port

`--port` still wins over the composed default:

```sh
dsh --profile team --port 8080
```

A deployment that needs a different fixed port overrides the `webserver` row from the profile's own `cordis.patch.yml`, restating every key it keeps. The port is deliberately fixed rather than scanned: a company entry point navigates the browser to a known address, so a Runner that silently relocated would be unreachable rather than merely absent.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Composition mechanics

The package's substance is `cordis.patch.yml`, named by the `dsh.bundle.patch` manifest field. The profile composer applies each bundle's patch in the order the profile lists them, so this layer sees the rows `dsh-base` and `dsh-web-app` already inserted and overrides them by id.

A patch replaces the targeted row's whole `config`, so the `webserver` and `web-runtime` overrides restate every key they own. The runtime entry is `/team/open`, which deliberately receives no standalone Web process token because local account authentication owns Team unlock. The layer also turns off the `session-log-deepseek` contribution that `dsh-base` enables by default, so model requests, including those the Control Plane carries to the company provider, never attach the Session log.

Team enables `tool-knowledge.citations` so answers can cite individual passages across multiple knowledge searches in a Turn. Select a citation to read the source without leaving the conversation.

The composer hides the web-access switch while new conversations retain the preset’s default enabled web access. Members use the company route and the Team account launcher. The layer disables the DeepSeek account service, route, Remote, and settings section. Members can open Knowledge base search and Plugins from the sidebar. Business plugins can add their launchers to the shared More menu. The layer marks the developer welcome notice as acknowledged.

### Source map

| Path | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | The layer itself: the rows this bundle overrides |
| [`src/index.ts`](src/index.ts) | Module identity only; the bundle exposes no runtime API |

### Invariant ownership

The package is a static patch-list carrier: it mounts no service, emits no events, and owns no mutable relation to check, so its companion installs nothing. The `webserver` row it overrides carries its own bind invariants in [`dsh-host-webserver`](../../host/webserver/README.md).

-----

<a id="further-exploration"></a>
## Further Exploration

- [app-boot profile section](../../boot/app-boot/README.md) — how profiles resolve, layer, and reload.
- [`dsh-web-app`](../web-app/README.md) — the browser surface this layer extends.
- [Bundle package map](../README.md) — the other surfaces built on `dsh-base`.
- [CLI profiles](../../../apps/cli/README.md#profiles) — inspect the composed plugin tree with `--dump-config`.

-----

<a id="model-experience"></a>
## Model Experience

None, as this bundle adds no prompt section, tool, or request context of its own.

#### KV Cache effect

The bundle adds nothing to the request prefix; every model-facing row belongs to `dsh-base` and `dsh-web-app`.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These are current constraints of this layer, not a task backlog.

- **One Team Runner per machine at a time** — the loopback port is a machine-wide resource, so a second Runner started by another operating-system user fails to bind rather than relocating. Concurrent multi-user machines are out of scope for this layer.
- **Overrides replace whole settings blocks** — a later patch that changes one `webserver` key must restate the rest; nothing merges automatically.
- **Desktop distribution has a fixed deployment** — the [Team Runner desktop shell](../../../apps/team-runner-desktop/README.md) writes one Control Plane origin into the profile patch it launches. Changing deployments requires another enterprise build rather than a member-editable server address.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The profile keeps `patchReload: live`, matching `web`, because it serves the same browser surface. A background service that recomposes on a user patch edit is the same behavior the web profile already ships; revisit only if service-managed deployments need the startup-only variant.

</details>

**Runtime invariant:** No companion is published: the package is a static patch-list carrier that mounts no service, emits no events, and owns no mutable relation; the webserver row it overrides carries its own bind invariants in `dsh-host-webserver`.
