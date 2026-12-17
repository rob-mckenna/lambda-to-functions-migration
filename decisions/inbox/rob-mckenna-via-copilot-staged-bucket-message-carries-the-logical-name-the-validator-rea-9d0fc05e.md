---
id: 9d0fc05e-19c4-438f-9175-f37ac5cdaf6f
class: DECISION
loadGuidance: [ALWAYS]
title: "Staged bucket: message carries the logical name; the validator reads STAGED_BUCKET_NAME from its env"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T20:07:14.611Z
metadata: {}
---

### 2026-12-17: Staged bucket resolution between bx-intake-splitter and bx-record-validator
**By:** Rob McKenna (via Copilot)
**What:** Option (a). The part message keeps `stagedObject.bucket` = logical `bx-staged`, per the golden contract (tests/scenarios.md, schema.json, reference functions). bx-record-validator gets `STAGED_BUCKET_NAME: !Ref StagedBucket` in aws/template.yaml and reads the staged object from that env bucket, using `stagedObject.key` from the message. Neither the recorder nor the schema changes. The same pattern applies to other logical names carried inside payloads (for example `manifest.bucket` = `bx-releases`): the consumer resolves the physical resource from its own env.
**Why:** The recorder stores message bodies as sent, so the golden files need logical names in bodies. At runtime and in the recorder, S3 calls need the physical (opaque) name. (b), mapping names in the recorder, would reopen the merged #22; (c) would change the schema.
