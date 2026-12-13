---
id: 82aa15ba-7854-4739-8741-72b596d40e20
class: DECISION
loadGuidance: [ALWAYS]
title: "#58 fixes: no --yolo after Azure sign-in; Event Grid system-assigned identity; RBAC delegation constrained to app principals"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T22:00:44.722Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — #58 security fixes (refines Q1 and Q4)
**By:** Rob McKenna (via Copilot)
**What:** Fix all of Security's #58 findings:
1. `--yolo` is allowed only before Azure sign-in. Azure-authenticated sessions start/resume in manual or assisted permission mode with explicit approval for change-capable shell or MCP calls; document org-managed `permissions.disableBypassPermissionsMode=true`.
2. Event Grid → Service Bus delivery uses the system topic's system-assigned identity (Service Bus Data Sender on the participant's `intake` queue, staged platform-owned assignment). Per-participant user-assigned identities: 3 (one per app), not 4.
3. Participants' conditional RBAC Administrator is constrained to an exact list of role-definition IDs AND to the three function-app identity principal IDs (assign and remove). Participant troubleshooting/read access is a separate facilitator-controlled, time-boxed grant.
**Why:** Learn: Event Grid delivery to a firewalled Service Bus namespace supports only system-assigned identity; unconstrained recipients defeat least privilege; the hook can't see MCP/script paths, so the human permission prompt must stay on once signed in to Azure.
