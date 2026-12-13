---
id: ddf4ad75-1eeb-4da1-8973-2303b18d3b25
class: DECISION
loadGuidance: [ALWAYS]
title: "Product-owner decisions on the M0–M3 plan (19 items)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T06:51:19.377Z
metadata: {}
---

### 2026: Product-owner decisions on the Lead's M0–M3 plan
**By:** Rob McKenna (via Copilot)
**Why:** Answers to the open decisions raised by the Lead's M0–M3 decomposition. Recorded before work starts.

#### Needed before M0
1. **N-01 Destructive-command hook (M0-01, P0, owner tester).** Deny: `terraform destroy`; `-destroy`/`--destroy` on any terraform/tofu subcommand (incl. `plan -destroy`); `terraform apply` without a saved plan file; `az group delete`; `azd down`; `Remove-AzResourceGroup`. Fail closed. Follow-up P1 item: `az resource delete`, Complete-mode deployments, deployment-stack `deleteAll`.
2. **M0-03 bootstrap and runbook edits:** all approved as proposed by the Lead. Add the rule "never run `squad copilot` in this repo".
3. **N-02 (A):** maintainer ADRs in `docs/architecture/adr/NNNN-*.md` (lead). `docs/decisions/` holds decision cards, the card template and participant ADRs. Reference inventory goes in `docs/facilitator/reference-inventory.md` (lab-author).
4. **N-06 check-agnostic:** skip `.squad/**` and Squad skills/templates on main; full scan of the participant-edition output. Allowlist: pattern definitions in the bootstrap and the script, `example.com`, the all-zeros GUID, the Copilot noreply trailer, `Copilot-Session` UUID trailers, and the LICENSE copyright line (see 6).
5. **N-10 (A):** build-time tools (Squad etc.) go in `docs/build/versions-build.md`, excluded from the participant edition. `docs/versions.md` lists only the participant toolchain. Participant-facing docs never mention Squad.
6. **L-10:** MIT licence; keep "Copyright (c) 2026 Rob McKenna" (exempt in check-agnostic). The participant edition ships as a GitHub template repository.
7. **M0-04:** delete `.copilot/mcp-config.json` and add `.copilot/` to the participant-edition removal list. Add the Terraform MCP server as a P2 item with a pinned version.
8. **N-08 (A), M0-19 P1:** update casting-registry roles to the §11.1 names via the CLI, run `squad upgrade` on a branch, keep only the `squad.agent.md` diff, drop the added workflows, then run `squad doctor`.
9. **N-12:** the Lead's own PRs are reviewed by the path's natural specialist plus Rob; Fact Checker is advisory only. **N-03:** all routing exceptions approved (written to `.squad/routing.md`):
   - skill-dry-run.md and skill-gap-log.md → functions-migration-engineer (lab-author reviews)
   - `data/` and M0 test stubs stay with aws-source-builder
   - tester owns gate scripts; platform-engineer owns workflow YAML (tester reviews)
   - `.github/skills/**` narrowed to `functions-migration-standards/**` for functions-migration-engineer; other skills go to the lead
   - `.github/hooks/**` and unlisted `tests/**` → tester
10. **M0-09, Rob's own actions:**
    - create the `LAB_DENYLIST` Actions secret before M0-14 merges
    - enable secret scanning and push protection now
    - protect `main` (PRs plus required CI checks, no force-push) after M0-14 merges
    - Rob also runs the live hook test M0-02 after M0-01 merges

#### Needed during M0, before M1/M2
- **L-04 (A):** Azure Bastion plus a shared Linux jumpbox with Entra ID SSH sign-in, about 1 per 10 participants. Reserve a subnet for future self-hosted runners.
- **L-05 (A):** shared Service Bus Premium namespace and shared Cosmos DB account, with per-participant entities prefixed by participant ID.
- **L-06 (A):** Role Based Access Control Administrator on each participant's RG, with an ABAC condition limiting assignable roles to the data-plane roles the lab needs. Fallback B (roles pre-assigned in Terraform) only if the tenant blocks conditional delegation.
- **L-08:** region `westus3`; Flex Consumption maximum instance count 5 per app. Platform Engineer checks regional support and quota in M2.
- **L-09 (A):** `aws/terraform/` equivalent of the source estate as P1 in M1 (aws-source-builder). Synthetic, never deployed, `terraform validate` only.
- **N-04 (A):** azurerm backend in a separate bootstrap storage account:
  - `use_azuread_auth = true` and shared keys disabled
  - versioning and soft delete on, with a CanNotDelete lock
  - Storage Blob Data Contributor for Rob and the deploy identity
  - created once by Rob via a bootstrap script under guardrail 9
  - local state is the documented fallback only
- **N-05 (A):** the partner/event simulator runs on Azure Container Apps or App Service inside the VNet, not on Azure Functions (guardrail 6; keeps the answer out of the assessment).
- **N-07 (A):** keep `nodejs20.x` in the source estate as a realistic legacy runtime. Suppress the cfn-lint deprecation rule with a written justification.
- **N-11 (A):** golden files are one per end-to-end scenario at `tests/golden/<scenario>.json`, with a section per function touched.
