---
id: afddde6c-4731-43e6-b4f7-470a3211682e
class: DECISION
loadGuidance: [ALWAYS]
title: "#58 Security round 2 — Q7–Q10 design decisions"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-14T02:58:01.442Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: #58 Security round 2 decisions (Q7–Q10)
**By:** Rob McKenna (via Copilot)
**What:**
- Q7=A: Azure-authenticated Copilot sessions use MANUAL permission mode only (assisted mode can auto-approve). Switch to manual and verify it BEFORE Azure sign-in, or do not resume an allow-all session after sign-in. Keep the managed setting `permissions.disableBypassPermissionsMode` = "disable" with a pre-sign-in live check; if it fails, do not sign in.
- Q8=A: Participants keep Contributor on their own RG, but the landing zone enforces Azure Policy in DENY effect (not audit) for "storage accounts disable Shared Key access" and "storage public network access Disabled" on participant RGs; policy exemptions are reserved to the platform team.
- Q9=A: Keep Storage Blob Data Owner (Learn minimum for identity-based AzureWebJobsStorage) and add Storage Table Data Contributor (host diagnostic events) to the exact assignable-role allowlist (six roles), still constrained to the three app principals.
- Q10=A: Guardrail 7 wording: "Service Bus public network access is Disabled; trusted-services bypass is enabled solely for Event Grid managed-identity delivery; all participant/app access uses private endpoints." No architecture change.
**Why:** Security & Identity Reviewer round-2 REJECT on PR #58 (HIGH: assisted mode/resume window; HIGH: Contributor storage-key bypass). Sources: GitHub docs (allowing-safe-commands, enterprise-managed-settings#permissions), Learn storage authorization-resource-provider and shared-key-authorization-prevent, functions manage-connections, service-bus private-link trusted services.
