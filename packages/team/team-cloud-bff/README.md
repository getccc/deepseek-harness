---
description: "Browser admission, Session ownership and scoped resource calls for employee and application conversations."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-cloud-bff

English | [中文](README.zh.md)

## Summary

Serve employee conversations and public application visits through the cloud listener. Browser cookies and visitor bearers identify the caller to this Host. Private delegations authorize its model, knowledge and file-tool calls at the organization Control Plane.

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

Mount this package through the [cloud Agent profile](../../bundle/team-cloud-agent/README.md). Employees sign in, select authorized knowledge, start or reopen a conversation, send a message and follow its reply. An application Chatbox exchanges a published application ID or a one-use preview ticket for its own visitor bearer.

<a id="understand-the-implementation"></a>
## Understand the implementation

An employee Session is owned by an organization and account. An application Session is owned by an organization, application, visitor and pinned version. The BFF checks ownership for submission, history, live events and file access. A repeated prompt request ID is handled by native [Session admission](../../api/session-controller/README.md). Employee follow uses WebSocket and a durable opening snapshot. Visitors receive filtered text, filenames and turn status over a streaming HTTP response.

<a id="further-exploration"></a>
## Further Exploration

[Isolated document execution](../team-cloud-worker/README.md) · [Application definitions](../team-agent-apps/README.md)

<a id="model-experience"></a>
## Model Experience

### Published application instructions

#### What the model sees

For a visitor, the pinned application instructions and its named skill instructions enter the system prompt. The `published-application` section carries these instructions. The released tool list restricts the tools available to that Agent.

#### Token effect

The instructions contribute their text length on each request for the same visit. Granted tool schemas add their normal per-request cost.

#### KV Cache effect

The pinned instructions remain stable within the visit. A new visit on a different release can use a different prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Each live stream belongs to a single cloud Host. Reopening it requires a valid browser credential and the owning Host’s durable Session data.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The ownership database stores subject bindings. Conversation history and tool results are owned by native Session persistence.

</details>
