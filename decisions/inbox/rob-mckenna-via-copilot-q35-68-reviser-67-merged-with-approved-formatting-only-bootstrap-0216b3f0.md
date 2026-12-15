---
id: 0216b3f0-6372-4658-ac43-ce84eaa37905
class: DECISION
loadGuidance: [ALWAYS]
title: "Q35 #68 reviser; #67 merged with approved formatting-only bootstrap/runbook edits"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T16:41:47.257Z
metadata: {}
---

### 2026-12-15: Q35, #68 round 4, and the #67 merge with formatting-only edits to the source of truth
**By:** Rob McKenna (via Copilot)

**Fix all, #68 round 3:** Security round 3 asked for changes on PR #68 (MEDIUM: raw extra-ca/*.crt entered the BuildKit context and cache before validation); the product owner chose "Fix all".

**Q35:** the AWS Source Builder revises #68 round 4 (Security's recommendation). The Lead's approval stands. The revision is at add6d8d:
- extra-ca/ is excluded from the build context;
- a host-side prepare-extra-ca.sh produces a canonical bundle;
- the bundle is passed as the optional BuildKit secret extra_ca_bundle and re-validated in the build.

**#67:** the product owner knowingly approved PR #67's formatting-only edits to the source-of-truth files:
- SQUAD_BOOTSTRAP.md: bare URLs wrapped in <…>, and one line rewrapped so "#63" doesn't start a line;
- KICKOFF_PROMPT.md: the §4 bold labels become ### headings, with the prompt text unchanged.

These edits don't change meaning, so this isn't a deviation. PR #67 was squash-merged at 84a9f0f as main 75e51c8, closing issue #13.
