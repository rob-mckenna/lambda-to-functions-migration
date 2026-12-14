---
id: e7225ecb-4bc7-49e2-8652-90445e8a0bde
class: DECISION
loadGuidance: [ALWAYS]
title: "Q17–Q20: Naming ADR 0001 decisions (#17, PR #66)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-14T20:29:42.036Z
metadata: {}
---

### Q17–Q20: Naming ADR decisions (#17, PR #66)
**By:** Rob McKenna (via Copilot), product owner
**What:**
- Q17 (decision 1, A): the lab prefix is 2–4 characters and the participant alias is 2–10 characters, lowercase alphanumeric.
- Q18 (decision 2, A): the global-uniqueness suffix is 4 hex characters taken from sha256(lower(subscription_id)), with a `name_suffix` override.
- Q19 (decision 3, A): neutral sequential aliases (p01, p02, …) are the documented form. The facilitator keeps the alias-to-person mapping outside the repo, so no personal data goes into resource names.
- Q20 (decision 4, A): as a separate change, clarify bootstrap §5.2/§6 that `func-bx-*` names a role (a logical Function app), not a literal resource name, and link ADR 0001.
**Why:** These answer the Lead's open decisions in ADR 0001 (docs/architecture/adr/0001-naming.md). Each option chosen was the Lead's recommendation.
