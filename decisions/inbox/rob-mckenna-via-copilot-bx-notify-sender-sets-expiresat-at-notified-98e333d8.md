---
id: 98e333d8-12d3-4e1c-b870-e98d3a304946
class: DECISION
loadGuidance: [ALWAYS]
title: "bx-notify-sender sets expiresAt at NOTIFIED"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T21:23:25.735Z
metadata: {}
---

### 2026-12-17: bx-notify-sender sets expiresAt when it records NOTIFIED
**By:** Rob McKenna (via Copilot)
**What:** `bx-notify-sender` (#28) sets `expiresAt` (epoch seconds) = now + `BATCH_RETENTION_DAYS` in the same update that records the receipt and `NOTIFIED`. `BATCH_RETENTION_DAYS` is a new env var on the notify sender in `aws/template.yaml` (and the Terraform equivalent, #35). `REJECTED` and stuck batches never get `expiresAt`; they are kept for audit and investigation. The splitter and validator are unchanged. #30 captures the attribute in golden files (clock-normalized).
**Why:** `bx-batches` has TTL on `expiresAt` and the lifecycle ends in `PURGED`, but nothing set it, so a deployed estate never purged. Setting it at `NOTIFIED` matches the only TTL scenario (`ttl-purge` uses the old image of a NOTIFIED batch) and needs no rework of merged (#89) or in-review (#88) code. (PR #89 Lead review, issuecomment-7820196173.)
