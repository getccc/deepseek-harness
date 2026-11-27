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
    previous: "2026-11-19-cua-input-notices"
    after: "b2111a76d206ea4779013b0297e67690b357f06bc71d413339e6ca7aaae1dba7"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-19-cua-input-notices"
    after: "5a282f6011fc86c33ed1ee6bf527d0ffd574cd0383a60a05a65b8bf75e1c418e"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-19-cua-input-notices"
    after: "83d09870bbd11381917e2106e7339b86f8e8ef2b4e626039c0a75eea36da8bec"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-19-cua-input-notices"
    after: "fe098f60b4beb8b2476b34c17534074854c4dfd4a23781d09fef760732b3e074"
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
