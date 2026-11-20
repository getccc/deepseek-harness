---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-20-cloud-message-principals

English | [中文](2026-11-20-cloud-message-principals.zh.md)

## Summary

Records the organization employee or published application visitor who submitted a cloud prompt in the existing message source.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-cloud-message-principals
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-27-retry-control-input"
    after: "bffb6e416ff5566a91042dea675d97ab94c8af7311a4201d0219bc9146ed6e39"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-27-retry-control-input"
    after: "340ac2d6450e358f09debc3de4496c79cf84f3a59bd6de6181ec73145bc26978"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-27-retry-control-input"
    after: "7259ecd4ed1b1f1e82f4dc9e19bfe5b838f4e68f524b1738b611c7bf82c3441b"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-27-retry-control-input"
    after: "341412d04785f4d95516c8438edb9e319167dcced65cc5c2692501479d8c417b"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The outer user and retry source tags, message content and provider requests keep their existing interpretations. The optional principal adds cloud-member and cloud-visitor for attribution. Readers resolve resource permissions from the authenticated connection and current grants. Existing histories, including owner messages without a principal, retain their meaning. Older readers preserve these nested fields when reconstructing messages. The Session format remains at version 4.

<a id="verification"></a>
## Verification

The version 4 reader from before the cloud principal declarations decoded the employee-knowledge fixture with an absent principal, a cloud-member principal and a cloud-visitor principal. In each case the inbox entry and user message retained their attribution and yielded two replayable model calls. The remote-access, subagent control and cold Session controller suites passed 50 tests. The employee-knowledge snapshot exercises the current reader through the cloud profile.

<a id="dev-note"></a>
## Dev Note

None.
