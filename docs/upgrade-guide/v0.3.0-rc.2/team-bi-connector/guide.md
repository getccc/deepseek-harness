---
kind: upgrade-guide
description: "The Team profile drops the built-in BI project picker and chart tools."
---

# Use the WebI connector in WeWork

English | [中文](guide.zh.md)

## Change

The default `team` profile no longer loads the BI analysis picker, its Remote, or the `bi_list_charts` and `bi_query_chart` tools. Existing conversations retain their history. Selecting a project in an earlier session does not authorize the WebI connector.

## Migration

1. If you maintain a custom Team deployment, remove overrides for `bi`, `tool-bi`, `api-bi-controller`, and `client-ui-bi` from your deployment patches and `profiles/team/cordis.patch.yml`. WeWork regenerates its desktop deployment patch at startup.
2. In WeWork, open **Plugins → Connectors** and find `@wework/webi-charts` in the company catalog. Install it if needed and check your WebI authorization.
3. Open a new conversation. Check that the BI analysis picker is gone and ask the connector to list the dashboards available to your WebI account.
