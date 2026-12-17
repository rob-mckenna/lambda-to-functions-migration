---
id: d3777fe5-6a1d-406d-9a9d-c8a5457f3d95
class: DECISION
loadGuidance: [ALWAYS]
title: "PR #94 lead review: request changes (CFS example-config allowance, evidence on #93)"
author: "lead"
createdAt: 2026-12-17T23:09:54.087Z
metadata: {}
---

Lead reviewed PR #94 (closes #93) at c400b6a and requested changes. Blocking: (1) remove the registryHosts entry that allows packagefeedproxy.microsoft.io in committed .npmrc.example/.sample/.template files, because decision e56e2c3f keeps CFS in local, uncommitted config only and example config keeps placeholder hosts; rework the "CFS in an allowed config location" test to use an untracked, gitignored .npmrc. (2) Post the AC4/AC5 npm-destination evidence on issue #93 before merge. Guardrail 12 ("nothing hard-codes a public registry") conflicts with npmjs lockfile URLs in its literal wording but not its intent; the PRD rewording is pending a product-owner decision. Comment: https://github.com/rob-mckenna/lambda-to-functions-migration/pull/94#issuecomment-7824111694
