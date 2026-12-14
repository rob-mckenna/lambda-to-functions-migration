---
id: 76c2b508-126b-4db6-8ba4-34609a1b92af
class: DECISION
loadGuidance: [ALWAYS]
title: "#58 follow-ups — Q11–Q14 decisions"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-14T06:04:49.514Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: #58 Security round 3 / Lead review follow-ups (Q11–Q14)
**By:** Rob McKenna (via Copilot)
**What:**
- Q11=B: The pre-sign-in bypass gate prefers the organization-managed setting `permissions.disableBypassPermissionsMode = "disable"`. A user-level settings.json value is accepted only as a recorded product-owner decision for that environment and must still pass the live check before Azure sign-in. Manual permission mode remains the primary control.
- Q12=A: Add a third mandatory DENY policy on participant RGs: built-in "Azure Key Vault should use RBAC permission model" (ID to be verified on Learn), alongside the two storage Deny policies; enforces guardrail 7's Key Vault RBAC mode against Contributor switching to access policies.
- Q13=A: Add M3 hypothesis H13 — skill-generated IaC complies with the mandatory Deny policies (no Shared Key, storage public network access Disabled, Key Vault RBAC mode) — and an M6 troubleshooting entry. Runbook M3 prompts reference H1–H13.
- Q14=B: New issue M2-18 "Platform stage-2: Event Grid Data Sender assignment" (P0, squad:platform-engineer, milestone M2, depends on #42 and #44, blocks #53). After #58 merges, coordinator updates acceptance criteria/scope of #38, #42, #44, #45, #53, #61 and aligns #46, #48, #49 per the Lead's review.
**Why:** Security round-3 APPROVE WITH NOTES and Lead APPROVE WITH NOTES on PR #58 (head d64631e).
