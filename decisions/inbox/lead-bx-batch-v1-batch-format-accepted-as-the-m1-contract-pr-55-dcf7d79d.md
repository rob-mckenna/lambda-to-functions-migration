---
id: dcf7d79d-7f77-4ffc-ae6f-671f47f6009a
class: DECISION
loadGuidance: [ALWAYS]
title: "BX-BATCH v1 batch format accepted as the M1 contract (PR #55)"
author: "Lead"
createdAt: 2026-12-13T07:37:06.286Z
metadata: {}
---

The Lead accepts the BX-BATCH v1 layout from PR #55 (issue #10) as the M1 source-estate contract. It freezes with the aws-source-v1 tag. Layout: H|BX-BATCH|1|fileId|partnerId|createdAt|detailCount / D|recordId|action|accountId|effectiveDate|segment|units|note / T|detailCount|new|change|close|unitsTotal.
- The splitter writes one part per detail action (NEW/CHANGE/CLOSE) and uses the trailer's per-action counts to set the expected parts and records.
- batchId comes from the S3 key plus version ID, not from fileId. recordId is the DynamoDB sort key, which keeps writes idempotent.
- The validator checks each record on its own. It never checks account state or ordering across parts, because parts are validated concurrently.
No product-owner decision is needed. Rob can veto by not merging #55.
