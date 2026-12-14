# Scripts

Repository checks and helper scripts, run locally and in CI.

*Placeholder — the scripts arrive with the repository's CI.*

| Script | Purpose |
|---|---|
| `check-agnostic` | Fails on customer-specific or sensitive-looking content (for example email addresses, GUIDs and internal host names) |
| `build-participant-edition` | Builds the participant edition of this repository |

Other helpers, such as the link check, are added here as CI needs them.

## `check-agnostic` quick usage

- Run from the repository root: `node scripts/check-agnostic`
- Provide private denylist terms through `LAB_DENYLIST` (comma/newline separated) or `--denylist-file <path>`
- Use `--participant-edition` to scan all files (no N-06 scope skips)
- Use `--commit-messages` (optionally with `--commit-range <rev>`) to scan commit message bodies too
