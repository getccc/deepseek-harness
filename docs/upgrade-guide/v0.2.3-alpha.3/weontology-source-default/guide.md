---
kind: upgrade-guide
description: "WeOntology business questions and observation queries prefer the configured Studio service."
---

# WeOntology business queries use Studio by default

English | [中文](guide.zh.md)

## Change

In profiles with both `endpoint` and `snapshotPath`, `weontology` formerly used the snapshot when a call omitted `source`. The `ask` operation and `inspect` with `resource: observations` now use Studio first and report the snapshot time if Studio is temporarily unavailable.

The WeWork intranet package uses live Studio data for every query and ships its answer engine. Upgrading the intranet package from 0.2.x also changes the source for existing catalog queries to Studio.

## Migration

1. For DSH profiles configured with snapshots, set `source: snapshot` on these calls to keep using only the export. To require a fresh Studio response, set `source: live`.
2. For the WeWork intranet package, omit `source` or set `source: live`.
3. Run a query and check its `source` and data timestamp.
