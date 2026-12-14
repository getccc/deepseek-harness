---
description: "Team identities, DeepSeek account sign-in, and request authentication."
kind: "package-group"
---

# account/ — Account services

English | [中文](README.zh.md)

## Summary

Team Edition uses this group to store organizations and member accounts, verify passwords, and link devices to a browser sign-in. Separate providers own account storage, lockout policy, and device binding.

DeepSeek uses browser sign-in and stores the grant in [`credentials/`](../credentials/README.md). Model and Web providers obtain destination-bound request credentials from `ctx.deepseekAuth`; clients receive account status through the `account` Remote namespace.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`account-store/`](account-store/README.md) | Service Definition: organizations, member accounts, and sign-in state | `ctx.accountStore` |
| [`account-store-sqlite/`](account-store-sqlite/README.md) | Stores them in one SQLite database file | registers `ctx.accountStore` |
| [`account-auth/`](account-auth/README.md) | Service Definition: turn a login name and a secret into an account | `ctx.accountAuth` |
| [`account-auth-password/`](account-auth-password/README.md) | Verifies against a stored hash and owns the lockout policy | registers `ctx.accountAuth` |
| [`device-authorization/`](device-authorization/README.md) | Service Definition: bind a browser session to one computer, and the values both sides derive | `ctx.deviceAuthorization` |
| [`device-authorization-sqlite/`](device-authorization-sqlite/README.md) | Runs the binding state machine and holds the device registry | registers `ctx.deviceAuthorization` |
| [`deepseek-account/`](deepseek-account/README.md) | Browser sign-in, the stored grant, Platform profile, balance, and notification reads, and Host-only request credentials for allowed destinations | `ctx.deepseekAccount` |
| [`deepseek-auth/`](deepseek-auth/README.md) | Request authentication for every DeepSeek API consumer: orders the API key and the account sign-in by billing, binds each to its deployment, and releases request headers | `ctx.deepseekAuth` |
| [`deepseek-chat-import/`](deepseek-chat-import/README.md) | Import of DeepSeek website chats from General settings, from the signed-in account or an uploaded export, stored as Sessions in a chosen Workspace | `ctx.deepseekChatImport` |

-----

<a id="related-documentation"></a>
## Related documentation

- [Account subsystem](../../docs/subsystems/account.md) — the identity model, the credential format, and how a sign-in is answered.
- [Device-authorization subsystem](../../docs/subsystems/device-authorization.md) — how a browser session becomes a credential on one computer.
- [Capability seams](../../docs/capability-seams.md) — the Service Definition / Service Provider / Consumer split this family follows.
- [`team-control-plane/`](../bundle/team-control-plane/README.md) — the server profile these packages are composed into.
- [Credentials subsystem reference](../../docs/subsystems/credentials.md) — the credential records the grant is stored in.
- [Generated configuration catalog](../../docs/config-catalog.md#deepseek-aidsh-deepseek-account) — every accepted field of the account service.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
