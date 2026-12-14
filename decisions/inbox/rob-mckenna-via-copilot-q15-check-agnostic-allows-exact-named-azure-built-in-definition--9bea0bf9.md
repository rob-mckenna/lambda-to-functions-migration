---
id: 9bea0bf9-eb36-433a-8eb6-60b82a8b3620
class: DECISION
loadGuidance: [ALWAYS]
title: "Q15: check-agnostic allows exact named Azure built-in definition IDs (deviation: guardrail 1 / N-06)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-14T16:29:05.965Z
metadata: {}
---

### Q15: check-agnostic exception for Azure built-in definition IDs
**By:** Rob McKenna (product owner, via Copilot) — option A
**Context:** PR #65 (#8). On main, `scripts/check-agnostic` fails on 10 GUIDs in SQUAD_BOOTSTRAP.md (lines 589, 601–606, 622–624). All are public Azure built-in role definition IDs (f58310d9… ABAC-conditioned role, Storage Blob Data Owner b7e6dc6d…, Storage Table Data Contributor 0a9a7e1f…, Storage Blob Data Contributor ba92f5b4…, Storage Blob Data Reader 2a2b9908…, Key Vault Secrets User 4633458b…, Monitoring Metrics Publisher 3913510d…) and built-in policy definition IDs (8c6a50c6… storage prevent shared key, b2982f36… storage disable public network access, 12d4fa5e… Key Vault RBAC permission model). Identical in every tenant; not customer data.
**What:** check-agnostic allows exactly these built-in definition IDs, matched as exact full GUIDs, in any file (not path-scoped, because M2 Terraform needs the same IDs). Each allowlist entry carries name, kind (role/policy) and Microsoft Learn link. Every other GUID still fails. Adding an ID requires the same evidence and Security review.
**Deviation:** Extends SQUAD_BOOTSTRAP.md guardrail 1 and N-06 (which enumerate the only allowed matches). The one-line amendment to both lands in PR #65.
**Why:** Lead and Security-identity-reviewer recommendation; main must pass before #14 enforces the check in CI.
**Rejected:** B (bootstrap-only path scope) — M2 code would fail later; C (remove IDs) — loses verifiable IDs.
