---
description: "Organization-owned Agent drafts, immutable releases and scoped visitor grants."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-agent-apps

English | [中文](README.zh.md)

## Summary

Store an organization’s application instructions, model, knowledge references, tools and named skills. Administrators can preview a draft, publish it and roll back to a recorded version. The application has a service identity bound to a current organization role.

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

Create an Agent application in the [administration console](../team-admin-app/README.md), choose a role and a model reference, then configure its instructions, knowledge and tools. Preview opens one visit using a single-use ticket. Publication gives new public visits the selected version.

<a id="understand-the-implementation"></a>
## Understand the implementation

The SQLite store checks the expected generation on edits, publication and access changes. Each visit stores a hash of its private bearer and its pinned version. Application disablement invalidates visits. Model, knowledge and file access also require the application’s current role at the time of use.

<a id="further-exploration"></a>
## Further Exploration

[Cloud browser ingress](../team-cloud-bff/README.md) · [Administration API](../team-admin-api/README.md)

<a id="model-experience"></a>
## Model Experience

Indirectly, through the published configuration read by the cloud Agent when it opens an application Session.

#### KV Cache effect

This store supplies immutable configuration. Its consumer owns the rendered prompt and tool schemas.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Publishing a new version affects new visits. Existing visits use their pinned definition until they end, expire or lose access.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The service stores role membership under the application service principal. A public application ID is a locator. Private visitor grants are kept server-side.

</details>
