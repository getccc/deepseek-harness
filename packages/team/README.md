---
description: "Organization access, local member sessions, hosted conversations, and published applications."
kind: "package-group"
---

# Team access and hosted conversations

English | [中文](README.zh.md)

## Summary

The Team packages connect local Runners and a separately hosted conversation service to organization resources. Local workspaces and Session logs stay on the member’s computer. Hosted employee and visitor conversations have their own storage on the cloud Host.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Each package below names its deployment and service.

| Package | Side | Role | ctx key |
|---|---|---|---|
| [`team-control-plane-http/`](team-control-plane-http/README.md) | Control Plane | Runner-facing account authentication and device-credential endpoints | — |
| [`agent-team/`](agent-team/README.md) | Host | Coordinates subagents on a shared task board | `ctx.agentTeams` |
| [`tool-agent-team/`](tool-agent-team/README.md) | Host | Registers task board tools for Agents | — |
| [`team-account-client/`](team-account-client/README.md) | Runner | The device key, the credential, and the calls to the Control Plane | `ctx.teamAccountClient` |
| [`team-local-login/`](team-local-login/README.md) | Runner | Default local member login, entry, and sign-out | — |
| [`team-desktop-update/`](team-desktop-update/README.md) | Runner | The sidebar update control over the desktop shell's update bridge | — |
| [`team-local-handoff/`](team-local-handoff/README.md) | Runner | Optional company-site browser handoff | — |
| [`team-release/`](team-release/README.md) | Control Plane | The published releases, who each is offered to, and the version floor | `ctx.teamReleases` |
| [`team-release-http/`](team-release-http/README.md) | Control Plane | The Runner-facing route answering which release a member is offered | — |
| [`team-update-source/`](team-update-source/README.md) | Runner | The loopback route the desktop shell reads its release from | — |
| [`team-admin-api/`](team-admin-api/README.md) | Control Plane | The administration console's JSON API: session, authorization, audit | — |
| [`team-admin-app/`](team-admin-app/README.md) | Control Plane | Serving the built administration console | — |
| [`team-agent-apps/`](team-agent-apps/README.md) | Control Plane | Application versions, publication and visitor authorization | `ctx.agentApps` |
| [`team-cloud-bff/`](team-cloud-bff/README.md) | Cloud Host | Employee and visitor authentication and Session ownership | `ctx.cloudAccess` |
| [`team-cloud-worker/`](team-cloud-worker/README.md) | Cloud Host | Session files and isolated document jobs | `ctx.cloudFiles` |
| [`team-console-menu/`](team-console-menu/README.md) | Control Plane | The console's navigation tree and the permission each entry names | `ctx.consoleMenu` |
| [`team-console-menu-sqlite/`](team-console-menu-sqlite/README.md) | Control Plane | SQLite-backed navigation, seeded from the tree this build ships | `ctx.consoleMenu` |
| [`team-browser-session/`](team-browser-session/README.md) | Control Plane | The session cookie, its CSRF value, and the same-origin decision | — |
| [`team-shell/`](team-shell/README.md) | Control Plane | Optional browser confirmation for `team-local-handoff` | — |
| [`team-update/`](team-update/README.md) | Runner | Whether an offered release may be installed, and the service definition an installer writes | — |
| [`team-governed-wire/`](team-governed-wire/README.md) | Both | Library: the request opening and the call the knowledge, BI, and GMO endpoints share | — |

-----

<a id="related-documentation"></a>
## Related documentation

- [Team sign-in subsystem](../../docs/subsystems/team-handoff.md) — the 3090 member flow and the administrator-only 3095 boundary.
- [Device-authorization subsystem](../../docs/subsystems/device-authorization.md) — the seam these endpoints expose and this client drives.
- [`client/connection`](../client/connection/README.md) — owns the local browser session these endpoints hand out.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The default Team bundle composes `team-local-login`, not the optional handoff and shell. If a deployment deliberately restores browser handoff, its `/team/callback` must keep the self-navigating 200 response documented by that package.

</details>
