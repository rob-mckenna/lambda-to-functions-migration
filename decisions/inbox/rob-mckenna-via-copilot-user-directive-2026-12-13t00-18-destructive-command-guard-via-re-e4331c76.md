---
id: e4331c76-f403-40e4-bdfd-f083da9f50e9
class: DECISION
loadGuidance: [ALWAYS]
title: "User directive - 2026-12-13T00:18 - destructive-command guard via repo hook"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T05:24:07.240Z
metadata: {}
---

### 2026-12-13T00:18:43-05:00: User directive — destructive-command guard
**By:** Rob McKenna (via Copilot)
**What:** Replace the `--deny-tool` rules in kickoff step 5 with a repository `preToolUse` hook in `.github/hooks/` that denies `terraform destroy`, `terraform apply ... -destroy` and `az group delete` for every shell command. Build it as a P0 M0 work item (one PR, with tests proving the three commands are refused and `terraform plan`/`apply` still run). Keep `--yolo` for squad sessions. Exclude the hook from the participant edition (bootstrap §10).
**Why:** Verified on Copilot CLI 1.0.126-2: shell deny rules match only a command plus its first subcommand, and only for recognised tools. `shell(az group delete)` can never match, and `shell(terraform destroy)` did not block `terraform destroy -help` in a session started with both flags plus `--yolo`. The step 5 flags give no protection.
**Interim constraint:** No `az login` / `azd auth login` in a `--yolo` squad session until the hook is merged and tested (nothing touches Azure before M2 anyway).
**Follow-ups for the Lead:** update SQUAD_BOOTSTRAP.md step 5 / guardrails and KICKOFF_PROMPT.md to match; the hook does not cover Azure MCP tool calls, so guardrail 9 still applies to those.
