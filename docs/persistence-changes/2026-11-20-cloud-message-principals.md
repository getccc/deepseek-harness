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
    previous: "2026-11-24-todo-reminder-source"
    after: "18c31b5f669150c2c7f3979ee0626f1e0095a30f7e134c0e699d9d4f058159b7"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "6dea172f4fce040ffe448871dccc652e7621c9f6c4994bd742a72f1bcd8360e8"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-todo-reminder-source"
    after: "2f65dd1e1e7f5b3a0ec077a53fa2094964b797118196a4a179d8807e43fd2e4d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "34cee0c4b7929a7b148b21ffe4cb37bd281ebb540dca3004b4b94cbbd3cabe9a"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The outer user and retry source tags, message content and provider requests keep their existing interpretations. The optional principal adds cloud-member and cloud-visitor for attribution. Readers resolve resource permissions from the authenticated connection and current grants. Existing histories, including owner messages without a principal, retain their meaning. Older readers preserve these nested fields when reconstructing messages. The Session format remains at version 4. The IM relay source remains readable alongside both cloud principals.

<a id="verification"></a>
## Verification

The version 4 reader from before the cloud principal declarations decoded the employee-knowledge fixture with an absent principal, a cloud-member principal and a cloud-visitor principal. In each case the inbox entry and user message retained their attribution and yielded two replayable model calls. The remote-access, subagent control and cold Session controller suites passed 50 tests. The employee-knowledge snapshot exercises the current reader through the cloud profile. The IM persistence tests and the employee knowledge Session replay also passed with both declarations loaded.

<a id="dev-note"></a>
## Dev Note

None.
