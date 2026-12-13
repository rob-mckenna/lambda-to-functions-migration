---
id: 390547d5-15fb-487c-91eb-210659b6bcb8
class: DECISION
loadGuidance: [ALWAYS]
title: "M0-03: bootstrap and kickoff aligned with approved decisions (PR #58)"
author: "Lead"
createdAt: 2026-12-13T07:29:02.022Z
metadata: {}
---

Lead updated SQUAD_BOOTSTRAP.md and KICKOFF_PROMPT.md (draft PR #58, Closes #3, merge after #1).
- Guardrail 9 now documents the repo preToolUse hook (.github/hooks/, N-01) as the enforcement, with limits (trusted folder only; disableAllHooks/disabledHooks; timeout allows; shell command lines only). --deny-tool dropped (first-subcommand matching). Kickoff starts with `copilot --agent squad --yolo`; Azure sign-in only after the product owner's live hook test (M0-02) and only from M2.
- Roster: 7 specialists + Scribe, Ralph, Rai, Fact Checker (Rai/FC advisory, not gates). Pins per .squad/config.json; FC/Rai/Ralph pins marked as the approved deviation.
- Routing mirrors .squad/routing.md (N-03); N-12 own-PR review rule. New rule: never run `squad copilot` in this repo.
- §12: L-04, L-05, L-06, L-08 (westus3, max 5), L-09, L-10 (MIT, template repo) Decided; L-01, L-02, L-03, L-07 Open; N-01/02/03/06/10/12 table added.
Open questions for the product owner:
1. L-06 grants RBAC Admin on each participant's RG, but L-05 puts the shared Service Bus namespace and Cosmos DB account in the shared RG, so RG-scoped delegation can't assign data-plane roles on the participant's entities there. §6 still says "at their own entity scopes" — needs reconciling (M2).
2. L-08: Flex max instance count applies per per-function scale group, not per app, so the quota math (5 × apps) undercounts (M2-11).
