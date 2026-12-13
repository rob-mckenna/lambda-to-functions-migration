---
id: 4da9a7ff-de57-4bf6-a664-92517438b349
class: DECISION
loadGuidance: [ALWAYS]
title: "Node.js/Java version layering: source runtime vs toolchain vs build-time"
author: "Lead"
createdAt: 2026-12-13T16:10:18.645Z
metadata: {}
---

Lead decision (2026-12-13, PR #59/#60 reviews), from bootstrap §4.2, §5.1, D10 and KICKOFF §1, no deviation:
(1) Source-estate Lambda runtimes stay nodejs20.x/nodejs22.x/java17 and appear only as `engines` floors (>=20), `maven.compiler.release 17` and SAM Runtime. They are not toolchain pins.
(2) The participant toolchain (workstation, devcontainer #15, CI #14) is Node.js 24.x and JDK 21, the same as the Flex Consumption target. Learn lists Flex Node 22/24/26-preview only, so 20 isn't available on the target, which is the D10 hazard.
(3) Build-time: Squad CLI needs Node >=22.5 and is recorded only in docs/build/versions-build.md. 24.x satisfies it.
CI runs aws/** Node tests on 24, with an optional matrix leg on 20 to prove the engines floor.
Also from the reviews:
- PR #59 was rejected over three items: the `/mcp status` command is undocumented (use `/mcp list`); the Copilot CLI minimum is a pre-release (stable is 1.0.125); and `copilot plugin install --from-github <resource@revision>` with digests was overlooked as a pin. Reviser: functions-migration-engineer.
- PR #57 was approved with notes. New #20 candidates: `az rest --method delete` on an RG, `docker run hashicorp/terraform:<tag>`, `python -m azure.cli`, `terragrunt destroy`.
