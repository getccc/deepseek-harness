---
description: "The Team Runner's local account login, application entry, and sign-out routes."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-local-login

English | [中文](README.zh.md)

## Summary

`dsh-team-local-login` keeps the ordinary-member browser on the Team Runner origin. It serves the responsive account-and-password form at `/team/login`, sends a locked `/team/open` browser there, and hands a successful sign-in to the local browser-session service. Inside the application it replaces the Settings trigger with the signed-in member launcher. The browser never navigates to the Control Plane administration origin.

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

```yaml
plugins:
  '@deepseek-ai/dsh-team-local-login':
    applicationPath: /
    maxRequestBodyBytes: 16384
    locale: en-US
```

Compose it with `client-connection`, `host-authentication-token`, and `team-account-client`. Connection gates the Host authority. The login handler checks browser origin before reading credentials. Configure the Web runtime to open `/team/open`; unlike the standalone Web root, this entry must not receive a process-token URL. An installer also sets `productVersion` to the release it installed; without it, Settings shows the DSH version the client was built from.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

### Login stays local; authentication remains authoritative

The HTML form is served by the loopback Runner. On submission, the Runner opens a device transaction and sends the credentials to the configured Control Plane through `team-account-client`. The Control Plane verifies the password, approves that transaction, and the Runner redeems it using its PKCE verifier and device-key signature. The local page never stores the password, but the deployment must still protect the Control Plane connection with TLS.

The form requires browser same-origin metadata before it reads credentials. A normal `Origin` must name the request's authority. The login page's `Referrer-Policy: no-referrer` can instead produce `Origin: null`; that submission is accepted only when the browser-controlled `Sec-Fetch-Site` header says `same-origin`.

The login document is a standalone responsive page with bilingual copy, keyboard focus treatment, password-manager metadata, reduced-motion handling, and no external assets. It remains independent of the application bundle because it must render while that application is locked.

### Entry does not silently reuse a stored team credential

`/team/open` enters the application only when this browser already holds a valid local session. A locked browser returns to `/team/login`, even if the process still holds a team credential, so a newly opened browser cannot inherit an account without authenticating.

<a id="sign-out-clears-both-layers"></a>
### Sign-out clears both layers

`/team/logout` accepts an authenticated local navigation, forgets the process's team credential, expires the browser cookie, and redirects directly to `/team/login`. An unauthenticated navigation only returns to the login page and cannot clear the process credential.

When the account client confirms that its credential is invalid, the open application detects the unbound state and navigates to `/team/open`. The entry route checks the current binding before expiring the cookie and redirecting to the login form with an expiry notice. The application checks binding availability with `HEAD /team/account` at startup, on credential changes, and when the connection resumes.

### The application footer shows the local member

The browser half occupies the Settings shell's optional `settings.launcher` slot. It reads `/team/account` with the local browser cookie, shows the returned display name and text avatar, and opens a menu containing Settings, Change password, and Sign out. Settings calls the shell-owned panel action; Sign out navigates to `/team/logout`; Change password opens a dialog described below. The identity response contains only `loginName` and `displayName`.

### Members change their own password

The dialog asks for the current password, the new password, and its confirmation, and checks only that all three are filled and the two new entries match. It posts the two passwords as JSON to `/team/account/password`. The route requires an authenticated local browser and the same-origin facts the login form requires, then calls `teamAccountClient.changePassword`. The Control Plane decides whether the current password is right and whether the new one satisfies the deployment's rules; the route passes its words on as `current-secret-incorrect`, `secret-unchanged`, `weak-secret` (with `policy`, so the dialog states the rules in the member's language), `unauthorized` for any other refusal or an unbound Runner, `unreachable`, `update-required`, and `unsupported` (501) for a Control Plane build that predates the endpoint. Anything else answers `500 internal`. On success this Runner stays signed in, while the member's other devices must sign in again. The dialog shows each error in red under the field it is about: a wrong current password under the current field, a repeated or too-weak password under the new field, a mismatch under the confirmation. A failure about no field, such as an unreachable or outdated service, appears above the buttons. An error disappears as soon as its field is edited. The dialog clears the typed passwords when it closes.

### Settings names the installed release

The browser half registers a row in the Settings shell's `settings.general.item` list under the General section's own `current-version` id, one priority rank lower, so it replaces that row. It reads `/team/product` with the local browser cookie and shows the `productVersion` the deployment configured, which is the release a member reports and updates. The route answers `404` when the deployment names none, and the row then shows the client build's DSH version, as the General row would. The row renders nothing until the Runner answers, so it never shows one version and then another.

### The blank conversation greets the member by their own clock

The same browser half fills the Conversation shell's `conversation.hero.headline` slot from the same `/team/account` read. The headline is 小微's whole figure over two lines: a greeting in which the assistant addresses the display name, and a tagline under it. The greeting belongs to the part of the day the member's browser clock is in — late night, early morning, the morning gathering, the rest of the morning, midday, afternoon, evening — and the tagline to the half hour, with the part boundaries in [`day-parts.ts`](src/client/day-parts.ts) and the copy in [`locales.ts`](src/client/locales.ts). A conversation left open crosses into the next half hour on its own. Until the identity arrives the headline stays empty rather than greeting nobody.

Every turn in the transcript then opens with a header from the same figure — hanging in the gutter left of the content column where the column leaves room — with the name, an `Agent` tag, and the turn's clock, through the Chat view's `conversation.chat.assistant-identity` slot; the header sits above the first row of the reply, whether that is the process control, injected context, or the first step.

### Source map

The employee Web entry uses `@deepseek-ai/dsh-team-local-login/appearance` for the sign-in style and labels, 小微 artwork and member greeting. The Client build emits this browser module. Sign-in uses the cloud Host.

The visitor Chatbox uses the same artwork and welcome card before starting a published application conversation.

| Path | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Request validation and the six local routes |
| [`src/pages.ts`](src/pages.ts) | Standalone HTML rendered before the application is unlocked |
| [`src/paths.ts`](src/paths.ts) | Fixed local paths |
| [`src/client/`](src/client/) | Localized member launcher, account menu, password dialog, hero greeting, and Settings version row |
| [`src/xiaowei-avatar.ts`](src/xiaowei-avatar.ts) | 小微's whole figure, inlined for the hero and the reply row |

-----

<a id="further-exploration"></a>
## Further Exploration

- [Team sign-in subsystem](../../../docs/subsystems/team-handoff.md) — both sides of member authentication and device binding.
- [`team-account-client`](../team-account-client/README.md) — device-key and credential custody.
- [`team-admin-api`](../team-admin-api/README.md) — the separate administrator-only browser API.

<a id="model-experience"></a>
## Model Experience

None, as the routes and account launcher register no model input.

#### KV Cache effect

Nothing here joins a model request, so there is no cache effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One active account per Runner process** — signing in again replaces the process credential for every browser using that Runner.
- **Password changes need the Control Plane** — there is no offline path; an unreachable Control Plane is reported and nothing changes. A member who forgot the current password still needs an administrator to replace it in the Control Plane, which revokes every browser session and device credential family for that account.
- **Two pre-application locales** — the server-rendered form currently supports `en-US` and `zh-CN`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Route tests pin the clean local entry, same-origin form requirement, generic authentication refusal, session issuance, authenticated identity response, and sign-out ordering. Browser tests pin the localized account launcher, its Settings, password, and sign-out actions, and the password dialog's states. The account client tests drive the password flow against a real Control Plane endpoint and device-authorization provider.

</details>

**Runtime invariant:** No companion is published: route tests directly prove the package's request-local relations, and no independent mutable relationship remains to inspect.
