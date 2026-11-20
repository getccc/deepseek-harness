---
description: "Shared browser controls for uploading, selecting, previewing and downloading authorized conversation files."
kind: "package-library"
---

# @deepseek-ai/dsh-client-cloud-files

English | [中文](README.zh.md)

## Summary

Render a file panel inside an employee Web conversation or an application Chatbox. The caller supplies the authorized HTTP endpoint, credentials, locale and selection callback.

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

Render the `ConversationFiles` component exported by this package and import its stylesheet. An employee caller supplies the Session collection and its CSRF header. A Chatbox supplies the application file endpoint and visitor bearer. The selection callback provides file IDs for the next prompt submission.

<a id="understand-the-implementation"></a>
## Understand the implementation

Each file request uses the owning conversation’s endpoint. Upload retries keep their operation ID. Preview and download load authenticated responses before creating a browser object URL. Switching conversation or closing a preview releases superseded requests and object URLs.

<a id="further-exploration"></a>
## Further Exploration

[Cloud file routes](../../team/team-cloud-bff/README.md) · [Document worker](../../team/team-cloud-worker/README.md)

<a id="model-experience"></a>
## Model Experience

Indirectly, through the native attachments selected for a submitted prompt.

#### KV Cache effect

The component renders browser state. The Agent’s attachment projection determines the corresponding request text.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Preview supports text and PDF responses. Original bytes are available through download for other formats.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

Browser types are shared by both frontends. The Host rechecks conversation ownership and the effective role for every operation.

</details>
