---
id: 29a0525f-b0e9-4824-9c15-fc363956f55e
class: DECISION
loadGuidance: [ALWAYS]
title: "Q22–Q26: PR #65/#66/#68 review outcomes and dev container choices"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T03:35:08.189Z
metadata: {}
---

### 2026-12-14T22:05-05:00: Decisions Q22–Q26
**By:** Rob McKenna (via Copilot)

- **Q22 (#68 / #15):** No Dev Container Features. Every tool is installed from pinned, checksum-verified downloads that work through a mirror (guardrail 12). Features download from fixed hosts and don't verify checksums.
- **Q23 (#68 / #14):** Install Azure Functions Core Tools from the pinned zip. CI caches the dev container build with the GitHub Actions build cache, and the dev container CI job runs only on `.devcontainer/**` changes, weekly and at release.
- **Q24 (#65):** Security round 4 asked for changes: IDNA CONTEXTO email domains are missed, and U+001E truncates the commit scan. Rob chose "Fix all issues". The reviser is the **AWS Source Builder**, because the Tester, Platform Engineer, Functions Migration Engineer and Security Tooling Engineer are locked out. Security had recommended the Lead; Rob chose to keep the Lead as an independent reviewer.
- **Q25 (#68):** Security asked for changes: HTTPS required for every feed except apt, and the `LAB_BASE_IMAGE` override must be pinned by digest. Rob chose "Fix all issues", which also covers the Lead's notes 2 and 4–9; note 3 (`docs/versions.md`) is a follow-up after #14. The reviser is the **Functions Migration Engineer**, because the Platform Engineer wrote #68 and is locked out.
- **Q26 (#66):** The Lead applies every medium and the cheap lows from the Platform Engineer and Lab Author reviews, then sets the ADR status to Accepted. The landing-zone Terraform changes stay in a separate follow-up PR.
