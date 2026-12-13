# security-identity-reviewer — History

## Core Context

- **Role:** Security & Identity Reviewer
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Focus:** guardrails 1–3, 7–9, 15; RBAC matrix; network posture; every Terraform plan before apply.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna.
- **Known gap:** `--deny-tool='shell(terraform destroy)'` / `shell(az group delete)` don't match; replacement is a repo `preToolUse` hook (M0 P0).

## Learnings

<!-- Append new learnings below -->

- **2026-12-13 — PR #54 hygiene review:** Reject when `.gitignore` leaves realistic secret-bearing Terraform JSON tfvars/crash/plan artifacts, package-manager credentials, Maven settings, private keys, or `.aws/`/`.azure/` committable. Verify examples, lockfiles, and Squad metadata remain trackable.
