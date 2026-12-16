---
id: de6fc931-0295-4490-b3e7-5b25593cd133
class: DECISION
loadGuidance: [ALWAYS]
title: "Complexity rubric scoring model (#33)"
author: "lab-author"
createdAt: 2026-12-16T21:52:49.060Z
metadata: {}
---

docs/lab/complexity-rubric.md scores each Lambda on 8 dimensions (trigger/input, failure handling, calls to other functions, data/consistency, secrets/config, network/egress, observability, runtime/packaging/hosting) with tiers 0-4. Baseline work every function needs (handler rewrite, runtime upgrade, env vars -> app settings, managed identity, VNet + private endpoints, plain SQS/timer triggers, simple DLQ, logs/X-Ray -> App Insights/OTel) is not scored. Level = highest tier (0-1 Simple, 2 Simple+, 3 Medium, 4 Complex); drivers = count of dimensions rated >=1, used only to order within a level. Not summed (summing inverts notify vs reconciler). Unlisted features: rate 3 and flag for manual review. tools/inventory should implement the same rule. Pending review in PR for #33.
