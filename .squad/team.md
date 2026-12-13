# Squad Team

> lambda-to-functions-migration

## Coordinator

| Name | Role | Notes |
|------|------|-------|
| Squad | Coordinator | Routes work, enforces handoffs and reviewer gates. |

## Members

| Name | Role | Charter | Status |
|------|------|---------|--------|
| lead | Lead / Migration Architect | `.squad/agents/lead/charter.md` | ✅ Active |
| aws-source-builder | AWS Source Builder | `.squad/agents/aws-source-builder/charter.md` | ✅ Active |
| platform-engineer | Platform Engineer | `.squad/agents/platform-engineer/charter.md` | ✅ Active |
| security-identity-reviewer | Security & Identity Reviewer | `.squad/agents/security-identity-reviewer/charter.md` | ✅ Active |
| lab-author | Lab Author | `.squad/agents/lab-author/charter.md` | ✅ Active |
| tester | Tester / Lab Validator | `.squad/agents/tester/charter.md` | ✅ Active |
| functions-migration-engineer | Functions Migration Engineer | `.squad/agents/functions-migration-engineer/charter.md` | ✅ Active |
| Rob McKenna | Product Owner — final approver for work items, decision-card starting positions, merges and every Azure change; drives the M3 dry-run; only one who runs `terraform destroy` | — | 👤 Human |

## Built-in Support Agents

| Name | Role | Charter | Status |
|------|------|---------|--------|
| Scribe | Decision Merger | `.squad/agents/scribe/charter.md` | 📋 Silent |
| Ralph | Work Monitor | `.squad/agents/ralph/charter.md` | 🔄 Monitor |
| Rai | RAI Reviewer | `.squad/agents/rai/charter.md` | 🛡️ RAI |
| Fact Checker | Devil's Advocate & Verification Agent | `.squad/agents/fact-checker/charter.md` | 🔍 Verifier |

## Project Context

- **Project:** lambda-to-functions-migration — customer-agnostic hands-on lab and guided migration toolkit: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) to Azure Functions Flex Consumption with managed identity and private networking, following the Microsoft Learn migration guide with decision checkpoints D1–D12.
- **Stack:** Java 21 + Maven, Node.js, Azure Functions, Terraform, GitHub Actions, GitHub Copilot CLI + Azure Skills plugin.
- **PRD / source of truth:** `SQUAD_BOOTSTRAP.md`
- **Product owner:** Rob McKenna
- **State backend:** two-layer
- **Created:** 2026-12-11
