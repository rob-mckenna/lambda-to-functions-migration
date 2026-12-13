# lab-author — History

## Core Context

- **Role:** Lab Author
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Audience:** participants using Copilot CLI and VS Code with the Azure Skills plugin, following the Microsoft Learn migration guide.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna.

## Learnings

<!-- Append new learnings below -->

### 2026-12-13 — Reviews of PR #58 (M0-03 bootstrap/kickoff, N-12) and PR #59 (M0-16 versions docs)
- Both REJECTED. #58 reviser: platform-engineer. #59 reviser: tester.
- #58 blocking issues: §6 not updated for Q1 (c0b0fc5d: the landing zone pre-assigns shared-entity data roles; participants get RBAC Admin on their own resource group only; name the principals and add them to the outputs). Guardrail 9 hook text lags behind #57 (write_bash/write_powershell, tofu, TF_CLI_ARGS, tfplan naming, fail-closed nuance, false positives). The KICKOFF M0-02 test contradicts #57's README procedure.
- #59 blocking issues: the Copilot CLI minimum is a pre-release above the latest stable. The pinning steps are bash-only (`~`, grep, env vars). It's unclear which plugin route participants use, and COPILOT_HOME must be set on every start.
- Learnings:
  - (1) Flex `maximumInstanceCount` applies per per-function scale group (Learn). The D1 card must say "per scale group".
  - (2) Copilot CLI 1.0.126 `/mcp` has no `status` subcommand (`list` shows connected/failed), but the Learn skill page uses `/mcp status`. Verify live.
  - (3) Use `$HOME/...` rather than `~/...` in cross-shell participant commands, because PowerShell doesn't expand `~` for native exes.
  - (4) The hook denies any text that *mentions* a blocked command, so always use `--body-file` / `git commit -F`.

### 2026-12-13 — Re-reviews #58 and #59
- #58 (b3a0a4e): APPROVE WITH NOTES. B1–B3 and N1–N7 fixed. Notes: L-08 formula ambiguity ("per app"); Q3 az rest delete not named; Q4 (#61, no --yolo while signed in) and Q5 (VS Code extension in M3) not yet reflected; drift with #57 README (pre/post-merge timing, hook-text pass criterion, run_program); KICKOFF marketplace install vs pinned build-session plugin; participant debugging read roles under Q1.
- #59 (73da358): APPROVE WITH NOTES. Stable 1.0.125 minimum, 3-shell commands, pinned route, /mcp list all fixed. Notes: Q5 plain wording, resume example, clean-profile login/resume behaviour, marketplace fallback commands, move --from-github evaluation to build doc.
