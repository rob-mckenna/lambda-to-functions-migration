---
id: 2b11b406-9de6-490e-b99c-681d1997ab4e
class: DECISION
loadGuidance: [ALWAYS]
title: "#85: eventType from SNS Subject only; index names literal"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T09:34:57.013Z
metadata: {}
---

### 2026-12-17: SNS eventType comes from Subject only; index names are literal
**By:** Rob McKenna (via Copilot)
**What:**
1. In the effects recorder (PR #85, #22), an `sns.publish` effect's `eventType` comes from the SNS `Subject` only. An `eventType` message attribute is recorded as an ordinary attribute, with no fallback. On Azure the equivalent is the Service Bus message `subject`.
2. DynamoDB index names (e.g. `status-index`) are part of the table definition and may appear literally in code and golden files. They are not subject to the opaque-name rule for hard-coded names (H10), which still applies to table, queue, bucket and topic names. Opaque aliases remain optional. The SAM template hard-codes `IndexName: status-index` and has no index environment variable.
**Why:** The Lead's review of #85 (comment 7799760704): one wire format gives clean Azure parity, and an index name is part of the schema, not something that varies by environment. Treating it as opaque would make the reconciler (#29) fail H10 or need an environment variable the template doesn't define.
