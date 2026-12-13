---
id: 75c5e651-c171-4a19-81de-ea42138efbe3
class: DECISION
loadGuidance: [ALWAYS]
title: "M0-05 layout scaffold: placeholder convention and maintainer-only README block"
author: "lead"
createdAt: 2026-12-13T22:25:48.722Z
metadata: {}
---

M0-05 (#5, branch squad/5-layout-scaffold). (1) Placeholder convention: each top-level §3 folder without an owner PR in flight gets a README.md describing its subfolders (aws, tests, samples, docs, infra, tools, scripts); each empty leaf folder gets an empty .gitkeep. The item that adds real content to a leaf deletes its .gitkeep in the same PR. Placeholder text names no issue numbers or milestones codes that would go stale in the participant edition, and never mentions Squad (N-10). (2) No .github/README.md (it would override the root README on GitHub) and no placeholder in .github/skills/functions-migration-standards/ (a skill folder without SKILL.md can confuse skill discovery); that folder is created by its M7 item. .github/copilot-instructions.md is not created (written after the M1 freeze). (3) Root README: line-ending and Git long-path notes apply to everyone; the build-time hook note sits between <!-- maintainer-only:start --> and <!-- maintainer-only:end --> markers, which scripts/build-participant-edition (#18) must strip, because .github/hooks/ is removed from the participant edition. Trade-off: one more rule for #18 versus a dead link and maintainer-only text in a participant-facing file.
