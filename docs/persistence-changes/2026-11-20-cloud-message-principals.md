---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-20-cloud-message-principals

English | [中文](2026-11-20-cloud-message-principals.zh.md)

## Summary

Record the employee or published application visitor who submitted a cloud prompt alongside the automatic resume and latest reminder sources.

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
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "fe6cae0168d2783150108018d78136a81dbe3d07e00064c5cc8a36764e478a24"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "e27139294e7ca306f5b380206d8d5c22cf4adf61c14920cca899db567662fcc9"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "7219caaa6d882b122072e9b8a266621bb2c66d1333367b1d8dae5d9a3004dbe5"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-16-browser-screenshot-css-viewport"
    after: "d82d21f2a8305347c8c6951fe3c37d5a2eb95a69cb8ef75f486c9d8644ed3d17"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The optional principal on user and retry sources also accepts cloud-member and cloud-visitor. The message, inbox, and title request records retain the existing outer source tags and payloads. Messages without a principal, IM relay messages, automatic resumes and latest reminders keep their earlier meanings. Version 4 readers retain the nested attribution when restoring messages. The Host checks access against the authenticated connection and current grants. Restoring attribution grants no permissions.

<a id="verification"></a>
## Verification

Replayed the employee-knowledge Session with its cloud-member identity, a cloud-visitor identity and no principal. Each version 4 log restored matching attribution on the inbox insertion and user message and yielded two model calls. The team-cloud-agent employee-knowledge snapshot also passed against the composed cloud Host, including its checks for published and restricted knowledge.

<a id="dev-note"></a>
## Dev Note

None.
