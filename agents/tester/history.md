# tester — History

## Core Context

- **Role:** Tester / Lab Validator
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Focus:** `tools/labcheck/`, `tools/e2e/`, `scripts/` (incl. participant-edition build), parity harness, CI gates, M8 walk-through.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna.

## Learnings

<!-- Append new learnings below -->

- 2026-12-13: Implemented M0-01 destructive-command preToolUse hook (`.github/hooks/deny-destructive.json` + Node script). Added synthetic `node --test` coverage for deny/allow cases, wrappers/chains, Claude-style payload fields, and fail-closed payload parsing.2026-12-13: For ignore-rule evidence, parse `git check-ignore -v` results carefully: negation matches (`!pattern`) can still appear in output and should be treated as trackable, not ignored.2026-12-13: PR #59 revision lockout docs fix—stabilized Copilot CLI minimum to 1.0.125 (stable channel), replaced /mcp status with /mcp list, and documented cross-shell plugin pin workflow (bash/PowerShell/cmd) with explicit per-session COPILOT_HOME + --plugin-dir requirement.