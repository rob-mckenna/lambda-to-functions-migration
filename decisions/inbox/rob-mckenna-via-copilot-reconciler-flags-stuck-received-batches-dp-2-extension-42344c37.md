---
id: 42344c37-b32b-4b7f-9271-b5c446fe3263
class: DECISION
loadGuidance: [ALWAYS]
title: "Reconciler flags stuck RECEIVED batches (DP-2 extension)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T20:53:55.366Z
metadata: {}
---

### 2026-12-17: Reconciler flags stuck RECEIVED batches (extends DP-2)
**By:** Rob McKenna (via Copilot)
**What:** `bx-status-reconciler` (#29) also treats `RECEIVED` batches older than `STUCK_BATCH_HOURS` as stuck and alerts on them (same notify path as stuck `RELEASED`), in addition to the existing counter-drift check on `RECEIVED`. The age test goes in the `status-index` key condition, as for `RELEASED`. DP-2 and the `stuck-batch` scenario in `tests/scenarios.md` must be updated, either in #29's PR or before #30 captures golden files.
**Why:** A crash or transient AWS error after the splitter's conditional create (`IntakeSplitterHandler.java` ~104-162) leaves a `RECEIVED` batch that redelivery ignores, as the duplicate-delivery contract requires. Without this, the source estate has a silent loss path that the hourly reconciler misses. The splitter stays unchanged. (PR #89 Lead review, issuecomment-7820196173.)
