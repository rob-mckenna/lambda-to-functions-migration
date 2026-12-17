---
id: b080e9ce-cbea-448b-ac3e-456933f5b295
class: DECISION
loadGuidance: [ALWAYS]
title: "Function injection seam standard; recorder contract in golden README"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T09:37:58.920Z
metadata: {}
---

### 2026-12-17: Function injection seam standard, and where the recorder contract is documented
**By:** Rob McKenna (via Copilot)
**What:**
1. **Seam standard for #24–#29, and for the migrated Azure code where applicable.**
   - **Node:** `export function createHandler(deps, env)` returns `async (event, context) => …`, and `export const handler = createHandler(defaultDeps(), process.env)`. `defaultDeps()` builds the real AWS clients once at module scope, including `DynamoDBDocumentClient.from(new DynamoDBClient({}), …)`, and stays trivially small.
   - **Java:** a public no-arg constructor wires the real clients and `System.getenv()`. A package-private constructor takes the clients and the environment. `handleRequest(event, Context)` is unchanged.
   - `deps` also carries `fetch`, a clock, `sleep` and `random`.
   - State kept between invocations (e.g. the secret cache) lives in the instance `createHandler` returns. A new `createHandler` call is a cold start, and the module-level `handler` is the warm instance.
   - Tests consume the recorder as a `file:` dependency on `bx-test-support`, not through relative `../../` paths.
2. **Where the recorder contract lives.** The choices the Azure parity harness must reproduce go into `tests/golden/README.md` in PR #85 itself: field order = schema property order; the range vocabulary before, atOrBefore, after and atOrAfter; one batch-put per write call plus its retry rounds, with `key` = the shared partition key; `item.query.keys` sorted by canonical JSON; eventType from the SNS Subject; index names literal. The Assumptions section in `aws/test-support/README.md` becomes a pointer.
**Why:** The Lead's review of #85 (comment 7799760704). Six function PRs and the participants' migrated code inherit the seam. #30 captures the golden files from this recorder, so the contract must be written down before then.
