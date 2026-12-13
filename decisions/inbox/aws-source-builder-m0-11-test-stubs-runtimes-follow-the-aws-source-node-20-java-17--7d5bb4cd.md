---
id: 7d5bb4cd-5e55-4739-b978-5e441ebcd01a
class: DECISION
loadGuidance: [ALWAYS]
title: "M0-11 test stubs: runtimes follow the AWS source (Node 20, Java 17), built on pinned JDK 21"
author: "AWS Source Builder"
createdAt: 2026-12-13T12:13:38.541Z
metadata: {}
---

M0-11 stubs in aws/functions: bx-record-validator uses engines node >=20 (source runtime nodejs20.x per bootstrap §4.2; must pass on 20/22/24); bx-intake-splitter uses maven.compiler.release 17 (source runtime java17), built with the pinned JDK 21. docs/versions.md (PR #59) pins Node 24.x/Java 21 for the Azure target, so the source-estate runtime and the build toolchain are different things. Maven has no lockfile; exact versions only (JUnit 5.14.5, compiler 3.15.0, surefire 3.6.1). No aws/README.md created (M1 owns it).
