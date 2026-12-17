---
id: e56e2c3f-8c17-4077-9c70-69e1ea222fea
class: DECISION
loadGuidance: [ALWAYS]
title: "Portable lockfiles; CFS through local config (#93)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T22:03:55.158Z
metadata: {}
---

### 2026-12-17: Committed npm lockfiles stay portable (registry.npmjs.org); CFS through local config
**By:** Rob McKenna (via Copilot)
**What:** Committed `package-lock.json` files use `registry.npmjs.org` as the neutral public-package reference. Never commit Microsoft CFS (`packagefeedproxy.microsoft.io`) or private Azure Artifacts feed URLs into this public repo's lockfiles. `https://packagefeedproxy.microsoft.io/npm/` stays the approved default registry for Microsoft development environments, set in local, uncommitted npm configuration, with authorized scoped feeds where necessary. Issue #93's guard must:
1. Reject unauthorized registry hosts in committed lockfiles in CI.
2. Install through CFS in Microsoft environments without direct public-registry access.
3. Let external users install through their own configured registries.
4. Have `npm ci` tested in both environments, verifying actual network destinations, not just lockfile contents.
5. Preserve the existing P0/P1 priorities and bypass no security controls.

Don't assume npm automatically redirects every lockfile URL: validate `replace-registry-host` behaviour against the supported npm versions before closing #93.
**Why:** The repo is public and customer-agnostic. Private feed URLs in PR #88's lockfile broke `npm ci` for participants and leaked an internal hostname. Microsoft policy still requires CFS for Microsoft machines.
