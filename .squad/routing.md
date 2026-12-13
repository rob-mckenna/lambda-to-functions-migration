# Work Routing

How to decide who handles what. Source: `SQUAD_BOOTSTRAP.md` §11.2 and §11.3. The bootstrap wins on conflict.

## Routing Table

Path-based ownership. The first matching row picks the one accountable owner; the "required reviewer" rows add a gate, not a second owner.

| Work Type | Route To | Examples |
|-----------|----------|----------|
| `docs/facilitator/skill-dry-run.md`, `docs/facilitator/skill-gap-log.md` | functions-migration-engineer | M3 dry-run analysis; lab-author reviews (N-03 exception) |
| `.github/skills/functions-migration-standards/**` | functions-migration-engineer | Standards skill (N-03: narrowed from `.github/skills/**`) |
| `.github/skills/**` (everything else, incl. Squad's own skills) | lead | Triage (N-03) |
| `aws/**`, `data/**`, `tests/golden/**`, `tests/scenarios.md`, `samples/**` | aws-source-builder | AWS source estate (incl. `aws/terraform/`, L-09), synthetic data and M0 test stubs (N-03), golden outputs, `samples/estate-60/` |
| `*-azure/**` (on `solution` and checkpoints), `tests/parity/**` | functions-migration-engineer | M3 dry-run kit, solution branch, checkpoints, parity tests |
| `infra/**`, `.github/workflows/**`, `.devcontainer/**` | platform-engineer | Landing-zone and app-layer Terraform, deploy and CI workflow YAML (tester reviews, N-03), runner and jumpbox, dev container |
| `docs/lab/**`, `docs/facilitator/**`, `docs/decisions/**`, `docs/customize.md`, `.github/agents/migration-coach.agent.md`, `.github/prompts/**`, `.github/copilot-instructions.md` | lab-author | Lab guide, facilitator kit (incl. `reference-inventory.md`, N-02), decision cards (with the Lead), coach agent, prompt files |
| `tools/**`, `scripts/**`, `.github/hooks/**`, `tests/**` not matched above | tester | `tools/labcheck/`, `tools/e2e/`, participant-edition build script, CI gate scripts, destructive-command hook (N-01, N-03) |
| `docs/architecture/adr/**` | lead | Maintainer ADRs (N-02) |
| Anything unmatched (including `SQUAD_BOOTSTRAP.md`, `KICKOFF_PROMPT.md`) | lead | Triage; the Lead assigns one owner |
| Approvals: work items, decision-card starting positions, merges, every Azure change, `terraform apply`, `terraform destroy` | Rob McKenna 👤 | Coordinator stops and waits; a request to do the work is not the sign-off |

## Required Reviewers

| Change touches | Required reviewer | Notes |
|----------------|-------------------|-------|
| Any PR | lead | Final technical review |
| The Lead's own PRs | the path's natural specialist (per the routing table) | N-12: e.g. security-identity-reviewer for guardrail text, platform-engineer for naming; Rob approves; Fact Checker advisory only |
| `.github/workflows/**` | tester | N-03: CI gate wiring |
| `docs/facilitator/skill-dry-run.md`, `skill-gap-log.md` | lab-author | N-03 |
| Identity, RBAC, network, secrets, or any file under `infra/**` | security-identity-reviewer | **Required.** Also reviews every `terraform plan` before the product owner approves `terraform apply tfplan` (guardrail 9) |
| Test code or test tooling (`tests/**`, `tools/**`) | tester | |
| Docs (`docs/**`) | lab-author | |
| Source-estate realism (M1, `aws/**`, `data/**`) | functions-migration-engineer | |
| Merge | Rob McKenna 👤 | The human merges |

A rejected author is locked out of that item (strict lockout); a different agent revises.

## Issue Routing

| Label | Action | Who |
|-------|--------|-----|
| `squad` | Triage: analyze issue, assign `squad:{member}` label | lead |
| `squad:{name}` | Pick up issue and complete the work | Named member |

### How Issue Assignment Works

1. When a GitHub issue gets the `squad` label, the **Lead** triages it — analyzing content, assigning the right `squad:{member}` label, and commenting with triage notes.
2. When a `squad:{member}` label is applied, that member picks up the issue in their next session.
3. Members can reassign by removing their label and adding another member's label.
4. The `squad` label is the "inbox" — untriaged issues waiting for Lead review.
5. Every issue has a priority label (`P0`/`P1`/`P2`) and the GitHub milestone `M<n>`; its body states the acceptance criterion it closes.
6. Branches are `squad/<issue>-<slug>`; one PR per issue; PRs say `Closes #<issue>`.

## Rules

1. **One accountable owner per work item**, chosen by the routing table above. Add contributors or reviewers only for a concrete, bounded need. No speculative or anticipatory spawns.
2. **Required reviewers are gates, not owners.** The Security & Identity Reviewer gate on identity, RBAC, network, secrets and `infra/**` cannot be skipped.
3. **Nothing touches Azure before M2**, and from M2 only under guardrail 9: sandbox subscription, Terraform only, saved plan, product-owner approval before apply. `terraform destroy` and `az group delete` are human-only.
4. **Scribe runs in the background** only when accepted durable decisions need merging. Never blocks.
5. **Quick facts → coordinator answers directly.**
6. **Parallelism:** independent work items with distinct owners may run in parallel; run sequentially when the product owner asks (e.g. "run at most 2 agents at once").
7. **Deviations from the bootstrap** are recorded as decisions before acting on them.

## Work Type → Agent

| Work Type | Primary | Secondary |
|-----------|---------|----------|
| Lead / Migration Architect | lead | — |
| AWS Source Builder | aws-source-builder | — |
| Functions Migration Engineer | functions-migration-engineer | — |
| Platform Engineer | platform-engineer | — |
| Security & Identity Reviewer | security-identity-reviewer | — |
| Lab Author | lab-author | — |
| Tester / Lab Validator | tester | — |
| Approvals: work items, starting positions, merges, Azure changes | Rob McKenna 👤 | — |