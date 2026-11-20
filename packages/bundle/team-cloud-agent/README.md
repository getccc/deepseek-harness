---
description: "Cloud employee Web and application Chatbox profile for a governed team deployment."
kind: "package-bundle"
---

# @deepseek-ai/dsh-team-cloud-agent

English | [中文](README.zh.md)

## Summary

Run the employee Web and embedded application Chatbox on a cloud Host. One process owns browser admission and native Agent Sessions. The organization Control Plane owns accounts, published applications, resource grants and upstream credentials.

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

Start with an organization configured for the [Team Control Plane](../team-control-plane/README.md). Set `DSH_TEAM_ORGANIZATION_ID` and `DSH_CLOUD_PUBLIC_ORIGIN` on that server. Provision the same `DSH_CLOUD_SERVICE_SECRET` in the credential stores or server environments on both sides. Keep separate `DSH_HOME` directories for the two profiles.

From the repository root, apply the cloud access patch after the deployment's company-resource patch. It installs a local credential provider. A deployment with an existing provider can disable the `cloud-local-credentials` row in a final patch.

```sh
pnpm dsh --profile team-control-plane --patch /etc/dsh/company.patch.yml --patch packages/bundle/team-control-plane/cloud-members.patch.yml
```

In the cloud Host environment, set `DSH_CLOUD_CONTROL_PLANE` to the trusted Control Plane origin, `DSH_CLOUD_PUBLIC_ORIGIN` to the employee-facing HTTPS origin and `DSH_CLOUD_MODEL` to an authorized employee catalog model. Build the [document worker image](../../team/team-cloud-worker/README.md#use-this-package) when enabling file tools. Start the cloud profile in a second process.

```sh
pnpm dsh --profile team-cloud-agent
```

The cloud listener defaults to `127.0.0.1:3096`. Route `/cloud/` and `/chatbox/` to it with WebSocket upgrades and streaming enabled. Employees sign in at `/cloud/`. An authorized administrator publishes an Agent in the existing console at `/team/admin/` and copies its Chatbox link or iframe.

In the employee workspace, use the sidebar to start or revisit a chat. The message box includes the knowledge selector and the file controls available to the signed-in member.

On a published Chatbox link or in an embedded Chatbox, choose **Start chat** to ask the application a question as a visitor. Refreshing the tab resumes the current visit. **End chat** lets you start a separate conversation.

<a id="understand-the-implementation"></a>
## Understand the implementation

The [bundle patch](cordis.patch.yml) selects the native Session controller, persistence, Agent loop, governed model and knowledge transports, and the isolated [browser ingress](../../team/team-cloud-bff/README.md). Conversation logs and files persist beneath the cloud home. Resource decisions and publication records persist on the Control Plane.

The `cloud-employee` preset supplies the personal assistant's tools. `cloud-application` loads a visitor's pinned release. Session checkpoints persist accepted prompts and the request prefix before model or tool dispatch. After a process interruption, the next history subscription reports the unfinished turn. A browser reconnecting to a live process receives its current stream.

<a id="further-exploration"></a>
## Further Exploration

[Application publication and visitor sessions](../../team/team-agent-apps/README.md) · [Control Plane cloud overlay](../team-control-plane/cloud-members.patch.yml)

<a id="model-experience"></a>
## Model Experience

Indirectly, through the governed model adapters, application instructions and tools selected by this profile.

#### KV Cache effect

The runtime assembles the prefix from the active Agent configuration. The profile adds no separate request text.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Run a single writer for each cloud home. Independent cloud Hosts require a routing and storage arrangement that preserves Session ownership.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The public listener has an isolated Cordis Web server. Only the employee and application ingress plugins register public routes there.

To verify a test WeKnora deployment, set `DSH_CLOUD_E2E_WEKNORA_CONFIG` to a private JSON file with its `origin`, space `key`, employee document base ID `handbook`, and public FAQ base ID `faq`. Supply one `query` that matches both bases and distinct `employeeMarker` and `publicMarker` phrases from the expected passages. After building, run `DSH_EXAMPLE_MODE=lib pnpm exec vitest run --config vitest.e2e.config.ts apps/cli/tests/profiles/team-cloud-agent/tests/deployment.e2e.ts`. The test reads the source and starts disposable Control Plane and cloud data stores. Its local model quotes the matching phrase from the actual tool result.

</details>
