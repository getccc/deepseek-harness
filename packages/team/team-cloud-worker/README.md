---
description: "Session-scoped attachments and isolated document jobs for the cloud Host."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-cloud-worker

English | [中文](README.zh.md)

## Summary

Employees and application visitors can upload files, use them in prompts, preview results and download original documents. Each request resolves its file handle inside the caller’s Session. File generation and Office rendering run in disposable offline containers.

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

Build the worker on the container engine used by the cloud Host. Run this command from the repository root. Set `DSH_CLOUD_WORKER_IMAGE` to the local image name when using a different tag.

```sh
docker build -t dsh-cloud-worker:1 packages/team/team-cloud-worker/image
```

Grant the required cloud document operations to the employee or application role in the console. For a Chatbox, also select the corresponding tools in the published application. Office creation supports Word, Excel and PowerPoint. A preview of an Office file is a PDF. Uploading, downloading and plain-text previews use the native attachment store.

<a id="understand-the-implementation"></a>
## Understand the implementation

The ledger records a Session owner, opaque browser file ID, native attachment reference and retry key. One job at a time per Session receives only selected input bytes. The Host starts each container as an unprivileged user with a read-only root, private bounded scratch space, CPU, memory, process and time limits. The worker accepts one output file. Removal is checked on completion and cancellation.

<a id="further-exploration"></a>
## Further Exploration

[Browser file access](../../client/cloud-files/README.md) · [Worker image](image/Dockerfile)

<a id="model-experience"></a>
## Model Experience

### Conversation files and document tools

#### What the model sees

The model receives the file name and Session file address for each selected attachment. An attachment address starts with `/session-files/`. Five governed tools can list files, read a page of text, create an Office document, transform selected files with Python or run a supported text command. Tool results contain bounded text or an output file handle.

#### Token effect

Only authorized tools contribute schemas. Extracted pages contribute their text to the Session. The model receives references to generated binaries.

#### KV Cache effect

File selection and tool results append to conversation history. Changing role or publication permissions can change the set of schemas on the next model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The Host requires a local container image and a reachable Docker-compatible CLI for document processing. File size, Session storage, concurrency and scratch limits apply independently.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The image receives JSON on standard input. Generated output returns on standard output. The container has no network, host directory mounts or provider credentials.

</details>
