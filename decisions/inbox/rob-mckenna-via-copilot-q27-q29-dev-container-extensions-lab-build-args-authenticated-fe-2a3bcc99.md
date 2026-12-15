---
id: 2a3bcc99-9d4c-4d20-9361-b38a1f7c9511
class: DECISION
loadGuidance: [ALWAYS]
title: "Q27–Q29: dev container extensions, LAB_* build args, authenticated feeds"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T06:17:59.709Z
metadata: {}
---

### 2026-12-14T22:50-05:00: Decisions Q27–Q29 (PR #68 dev container)
**By:** Rob McKenna (via Copilot)

- **Q27:** The dev container ships with no VS Code extensions for now; revisit after M3. If any are added later, pin each one by version and turn off auto-update.
- **Q28:** Keep the `LAB_*` prefix on build arguments (e.g. `LAB_PIP_INDEX_URL`, `LAB_BASE_IMAGE_REPOSITORY`), so the host's own `PIP_INDEX_URL`/npm settings can't silently change the build.
- **Q29:** Authenticated build-time package feeds aren't supported in v1. The dev container README documents two alternatives: an anonymous proxy feed, or prebuilding the image in the organization's own pipeline with BuildKit secrets. No credentials reach the image build.
