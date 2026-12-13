---
id: c0b0fc5d-4c0f-45f7-9dad-403a29d4f3fa
class: DECISION
loadGuidance: [ALWAYS]
title: "Shared-resource RBAC: landing zone pre-assigns per-participant data roles (resolves L-05/L-06 conflict)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T15:50:56.609Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — L-05/L-06 conflict (Q1)
**By:** Rob McKenna (via Copilot)
**What:** Option A. The landing-zone Terraform pre-assigns each participant's data-plane roles on that participant's own entities in the shared Service Bus Premium namespace and shared Cosmos DB account (queues/topics/subscriptions, containers). Participants keep conditional RBAC Administrator (L-06) on their own resource group only and do their own role assignments there. §6 wording ("their own entity scopes") must be updated to say the shared-entity roles are pre-assigned by the landing zone.
**Why:** Shared resources (L-05) live in the shared resource group, where participants have no role-assignment rights; conditional RBAC Admin on shared resources (B) adds complexity (Cosmos DB data-plane RBAC is a separate system) and per-participant resources (C) reverse L-05 at high cost.
**Affects:** SQUAD_BOOTSTRAP.md §6 (PR #58 / issue #3), M2 landing-zone RBAC work items.
