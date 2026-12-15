---
kind: upgrade-guide
description: "Team members now install the GMO supply chain plugin to use its picker and five query tools."
---

# Enable GMO supply chain in WeWork

English | [中文](guide.zh.md)

## Change

The default Team profile leaves the GMO provider, tools, Remote and composer control disabled. Existing conversations keep their history. On clients with built-in GMO, the plugin reuses the existing entries. Removing it there restores the built-in behavior.

## Migration

1. Open **Plugins → Discover** in WeWork and install **GMO supply chain** (`@wework/gmo-supply-chain`). If you installed it before upgrading, check that it is enabled. Follow any restart prompt.
2. Start a work task and select an authorized category below the composer. Your account's existing role determines which categories you can query.
3. If you maintain a custom Team profile, keep the deployment address and CA on `gmo`. Remove local activation overrides for `gmo`, `tool-gmo`, `api-gmo-controller` and `client-ui-gmo` so the member's plugin selection takes effect.
