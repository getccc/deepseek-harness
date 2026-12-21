---
description: "The Control Plane's Runner-facing account authentication and device-credential endpoints."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-control-plane-http

English | [中文](README.zh.md)

## Summary

`dsh-team-control-plane-http` serves the endpoints a Team Runner calls to authenticate a device transaction, redeem its code, refresh device credentials, and change the signed-in member's password. The member's browser remains on the Runner origin.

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

The optional `cloud` configuration accepts a trusted Host credential reference and a member delegation lifetime. Cloud sign-in, visit admission, live authorization and sign-out are service-to-service routes. The [cloud profile](../../bundle/team-cloud-agent/README.md) owns the employee-facing login.

```yaml
plugins:
  '@deepseek-ai/dsh-team-control-plane-http':
    organizationId: 019400a1-0000-7000-8000-000000000000
    pathPrefix: /team/device
    maxRequestBodyBytes: 16384
```

The POST paths under `pathPrefix` are `/start`, `/login`, `/redeem`, `/refresh`, `/refresh/rotate`, and `/password`. Configure `organizationId` to select the account namespace. A successful `/login` returns the one-time code and the authenticated account's `loginName` and `displayName`. Invalid account credentials return 401. Device authorization refusals return 403 with a `reason`, and malformed bodies return 400.

`/refresh/rotate` requires a SHA-256 successor digest in canonical base64url, signed together with the refresh token. The device-authorization [rotation result](../../../docs/subsystems/device-authorization.md#refresh-token-families) distinguishes first commits from acknowledgements. `/refresh` serves Runners using server-generated successor tokens.

Both refresh endpoints accept an optional `runnerVersion` string. A missing field preserves the recorded version. A non-string or blank value returns HTTP 400.

`/password` takes `Authorization: Bearer <access token>` and a body of `currentSecret` and `newSecret`. The token says which account and device is asking; the current password, checked again through `accountAuth.authenticate`, says the person holding the Runner is that account's holder. A missing, lapsed, revoked, or other-organization token answers 401; a wrong current password answers 403 `current-secret-incorrect`; an unchanged password answers 400 `secret-unchanged`; a password the deployment's policy refuses answers 400 `weak-secret` with `policy` (`minLength`, `requiredClasses`) so the Runner states the rules in its own language. On success the account's Control Plane browser sessions end and every other active device of that account is revoked; the requesting device stays bound. The attempt is audited as `member.password.change`, allowed or denied. Wrong-password attempts count toward the same lock as a failed sign-in.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Every body is parsed before the seam sees it

The seam's types are a promise its callers keep, and a caller that arrived over HTTP has made no such promise. Each endpoint builds the seam's own request field by field, so a missing `publicKey` or a platform the device word list does not govern is a 400 here rather than a constraint violation deeper in.

### A failure that is not a refusal says nothing about itself

A refusal carries the seam's word. Anything else answers 500 with `{"error":"internal"}`: a Runner learns that this deployment has a problem, and nothing else.

### Source map

| Path | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The four routes, account authentication, body parsing, and refusal mapping |
| [`src/protocol.ts`](src/protocol.ts) | The paths and the protocol version both sides import |

-----

<a id="further-exploration"></a>
## Further Exploration

- [Team-handoff subsystem](../../../docs/subsystems/team-handoff.md) — the whole flow, both sides.
- [`device-authorization`](../../account/device-authorization/README.md) — the seam these endpoints expose.
- [`team-account-client`](../team-account-client/README.md) — the Runner that calls them.

<a id="model-experience"></a>
## Model Experience

None, as these endpoints are server-side and register registers no prompt section, tool, or request context.

#### KV Cache effect

Nothing here joins a model request, so the package has no request prefix and no cache effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These are current constraints of the contract, not a task backlog.

- **No browser-facing member endpoint** — the Runner owns the account form and calls these routes over the configured Control Plane origin.
- **No rate limiting** — the seam refuses a bad code or signature, but nothing here slows a caller down between attempts.
- **The protocol version is sent, not negotiated** — a Runner states which version it speaks and the seam refuses a mismatch.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The endpoints are exercised against a real device-authorization composition rather than a stub, because what is worth testing is that a body arriving over HTTP reaches the seam in the shape the seam requires.

</details>

**Runtime invariant:** No companion is published: the package registers three HTTP routes that parse a body and hand it to the device-authorization seam; every relation worth checking (a code spent once, a signature that verifies, a family revoked on replay) belongs to that seam and its store.
