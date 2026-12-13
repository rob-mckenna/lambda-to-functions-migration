# lead — History

## Core Context

- **Role:** Lead / Migration Architect
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Stack:** Java 21 + Maven, Node.js, Azure Functions, Terraform, GitHub Actions, Copilot CLI + Azure Skills plugin.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna.
- **Setup decisions already recorded:** destructive-command guard becomes a repo `preToolUse` hook (P0 M0, excluded from participant edition) because `--deny-tool` flags don't match terraform/az; Rai and Fact Checker are on the roster (deviation from §11.1).

## Learnings

<!-- Append new learnings below -->

## 2026-12-13 — M0-03 (#3, PR #58)
- Copilot CLI `--deny-tool` shell rules match only command + first subcommand for recognised tools; use a repo preToolUse hook in `.github/hooks/` instead. Repo hooks load only in trusted folders; `/env` lists them; `disableAllHooks` and `disabledHooks` switch them off; a failing hook denies, a timeout allows.
- `squad copilot` writes a Squad section into `.github/copilot-instructions.md` (participant-facing) — never run it in this repo.
- Flex Consumption max instance count applies per per-function scale group, not per app (affects quota math).
- L-06 (RBAC Admin on participant RG) conflicts with L-05 shared namespace/account in the shared RG — open question for the product owner.

- 2026-12-13 — Reviewed PRs #54–#57. Learning: review guard hooks by probing them in-process with a table of bypass forms, not just the author's tests. PR #57 let through `-destroy=true`, multi-line commands, `TF_CLI_ARGS*`, `$(…)`, `az.cmd`, and az global flags. The CLI matcher is anchored (`^(?:…)$`), and CLI 1.0.126 also has `write_bash`/`write_powershell` (field `input`), so those tool names have to be matched explicitly. Verdicts: #54 REJECT (with security; reviser tester), #55 and #56 APPROVE WITH NOTES, #57 REJECT (reviser platform-engineer).

### 2026-12-13: re-reviews of #54 and #57, reviews of #59 and #60
- #54: APPROVE WITH NOTES. Verified the patterns with `git check-ignore -v --no-index` on 26 paths. The revision comment's PowerShell table had broken interpolation, so always re-derive evidence instead of trusting it.
- #57: APPROVE WITH NOTES. 17/17 tests pass. My in-process probe table (54 deny, 31 allow) missed only the array form of Start-Process, which is already deferred to #20. Residual forms (az rest DELETE, a tagged docker image, python -m azure.cli, backslash/concat obfuscation) go to #20 and the README.
- #59: REJECT. Check CLI slash commands against fetch_copilot_cli_documentation: `/mcp status` doesn't exist. Check "minimum" versions against `gh release list`, because pre-releases can't be participant minimums. `plugin install --from-github` with digests is a revision pin.
- #60: APPROVE WITH NOTES. A Docker Maven run showed that unpinned default lifecycle plugins (resources 3.4.0) come from Maven's super-POM.
- Node layering: source runtime (20/22) ≠ toolchain (24) ≠ Squad build-time (>=22.5).
