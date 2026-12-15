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
    previous: "2026-11-25-latest-reminder-source"
    after: "82cc8dd076f189279991f035038305478bab126d7f3586825e99e0a90bfad942"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "f755354dd946189b103f31f42f8c9518c95130716241b5a4241fd01ca6b80b59"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "fbcfb87ab4dd1af0c1575a91087f37b2c1f0929c4fa7106c019c7df35d742d34"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "5109cbd862ef8bde035713ab9ceee5936e08a9ece94f7fc28697ad641b427891"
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
