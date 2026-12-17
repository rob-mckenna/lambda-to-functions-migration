---
id: 5780d54f-f225-4f9d-bf94-90d37e0e9697
class: DECISION
loadGuidance: [ALWAYS]
title: "#93 registry guard: registryHosts allowlist design"
author: "platform-engineer"
createdAt: 2026-12-17T22:53:34.861Z
metadata: {}
---

Issue #93 / PR #94: check-agnostic gets a fail-closed registryHosts allowlist (allowlist JSON stays version 2). registry.npmjs.org is allowed in lockfiles and config; *.example.com in config only; packagefeedproxy.microsoft.io only in .npmrc.example/sample/template files, never in lockfiles or live committed .npmrc. Private Azure Artifacts hosts are not allowlisted. A CI matrix job (Node 20/22/24.24.0) runs scripts/verify-npm-registry-hosts.cjs to prove replace-registry-host behavior for npm ci. Supersedes guardrail 12 wording for lockfiles per decision e56e2c3f.
