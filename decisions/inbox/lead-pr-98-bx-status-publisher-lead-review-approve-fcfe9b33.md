---
id: fcfe9b33-cb32-4ba9-8c23-30172981ae3d
class: DECISION
loadGuidance: [ALWAYS]
title: "PR #98 bx-status-publisher Lead review: APPROVE"
author: "Lead"
createdAt: 2026-12-18T15:05:29.485Z
metadata: {}
---

Lead approved PR #98 (bx-status-publisher, closes #26) at 8f9c75ca with no blocking items. Hazard 3 is realistic: the AWS-native TTL REMOVE check (Service plus dynamodb.amazonaws.com) is correct, and the Cosmos latest-version feed has no deletes or old image, which breaks PURGED, previousStatus and the skip-unchanged rule. Local tests passed 14/14, and a mutation that removed the TTL check failed 2 tests. Lockfile uses npmjs only, and the wording grep was clean. Non-blocking: at #30, MODIFY inputs should use the catalogue IDs rather than ttl-purge. Facilitator material should cover whole-batch retry (no bisect or retry cap, and the 24h age-out drops records). expiresAt is not yet written (#28). The wire check covers only the validator (#95). Comment: issuecomment-7844325783.
