# Scripts

Repository checks and helper scripts, run locally and in CI.

| Script | Purpose | Command |
|---|---|---|
| `check-agnostic` | Fails on customer-specific or sensitive-looking content (for example email addresses, GUIDs and internal host names) | *(added in its owning issue)* |
| `build-participant-edition` | Builds the participant edition of this repository | *(added in its owning issue)* |
| `docs-check.mjs` | Runs markdown lint and link checks with pinned tooling/configuration | `node scripts/docs-check.mjs <markdown\|links:relative\|links:external>` |

## Documentation quality checks

Use the commands below from the repository root:

```powershell
node scripts/docs-check.mjs markdown
node scripts/docs-check.mjs links:relative
node scripts/docs-check.mjs links:external
```

`links:relative` is intended for every PR. `links:external` is for scheduled CI runs (or local preflight).
External checks run with retries/timeouts, skip configured placeholder/example URLs, and tolerate transient DNS
resolution failures plus `learn.microsoft.com` rate-limits (HTTP 429). Configured auth-optional endpoints (for
example npm package pages that can return 403 without sign-in) are reported as skipped, not failed.
