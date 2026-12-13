# aws-source-builder — History

## Core Context

- **Role:** AWS Source Builder
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Stack:** Java 21 + Maven, Node.js, AWS SAM/CloudFormation-style source estate, synthetic data only.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna.

## Learnings

<!-- Append new learnings below -->

### 2026-12-13: M0-10 data generator (PR #55)
- Bootstrap §4 gives no field-level batch format; I defined v1 in data/README.md (H/D/T, pipe-delimited, LF). M1 functions (splitter, validator) must parse this format or the README must change in a deliberate, hash-updating PR.
- Verified the committed SHA-256 on Windows (Node 26) and WSL Ubuntu (Node 18): identical. WSL is handy for cross-OS checks.
- Worktree files created by the create tool can land CRLF in the working copy; .gitattributes normalizes to LF on commit.
