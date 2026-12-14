# Scripts

Repository checks and helper scripts, run locally and in CI.

| Script | Purpose |
|---|---|
| `check-agnostic` | Fails on customer-specific or sensitive-looking content (email addresses, GUIDs, SharePoint and internal host names, AWS account IDs, ARNs, key and token patterns, and your private denylist) |
| `build-participant-edition` | Builds the participant edition of this repository (placeholder: arrives with the repository's CI) |

Other helpers, such as the link check, are added here as CI needs them.

## `check-agnostic`

Node.js built-ins only. Run from inside the repository: `node scripts/check-agnostic`.

### What it scans

- **Tracked files only** (`git ls-files`), plus file names. Untracked files (`.env`, `node_modules`, scratch fixtures) are
  not scanned until you `git add` them. Outside a git repository it walks the file system instead.
- Binary files, symlinks, submodules and unreadable files are findings (`binary-file`, `symlink`, `submodule`,
  `unreadable-file`), because the scanner cannot inspect them. A reviewed binary can be pinned in the allowlist
  (`binaryFiles`: path, sha256, reason). UTF-16 files with a BOM are decoded and scanned.
- Text is normalised before matching (NFKC, zero-width and other format characters removed). Denylist matching is also
  case- and accent-insensitive and catches a term split across up to eight lines. Look-alike letters from other
  scripts (homoglyphs) are not detected.
- N-06 scope: `.squad/`, `.squad-templates/` and the nineteen Squad-owned skill directories under `.github/skills/` are
  skipped. The lab's own skills and every other file are scanned. `--participant-edition` disables all skips.
- `--commit-messages` also scans commit message bodies; see below.

### Options

| Option | Meaning |
|---|---|
| `--participant-edition` | Scan everything, with no N-06 skips |
| `--denylist-file <path>` | Read denylist terms from a file (also `LAB_DENYLIST_FILE`). The file must be outside the repository |
| `--denylist-env <name>` | Read terms from another environment variable (default `LAB_DENYLIST`) |
| `--require-denylist` | A missing denylist is an error (exit 2). The main repository's CI uses this; forks and the participant edition do not |
| `--allowlist <path>` | Use another allowlist file (default `scripts/check-agnostic.allowlist.json`) |
| `--commit-messages` | Also scan commit messages in the default range |
| `--commit-range <a>..<b>` | Scan messages in an explicit two-dot range. Implies `--commit-messages` |

### Denylist

Terms come from `LAB_DENYLIST` (comma or newline separated) or a denylist file outside the repository. Never write a
term into the repository.

- Not set: the denylist rule is skipped with a prominent warning (and a `::warning::` annotation in GitHub Actions).
  All generic rules still run and can fail.
- Set but with no usable terms (only commas, whitespace or comments): exit 2.
- With `--require-denylist` and no denylist: exit 2.
- Denylist hits can never be allowlisted. Output never shows a term or the matched text, and a denylisted path is
  printed as `[redacted-path #n]`.

### Commit messages

Commit mode never scans full history. `--commit-range a..b` must be an explicit two-dot range. With only
`--commit-messages` the range defaults to `origin/${GITHUB_BASE_REF:-main}..HEAD`, which must resolve, otherwise exit 2.
In CI, check out with `fetch-depth: 0` so the base branch is available.

### Allowlist (`check-agnostic.allowlist.json`, version 2)

- `rules`: each entry has a generic `ruleId` and a `matchRegex` that must match the whole matched text, and optionally
  `sourceKind` (`file`, `commit` or `path`) and a reason. Unknown keys, unknown rule IDs and denylist rule IDs are
  rejected. There are no path-wide or file-wide suppressions.
  - `example.com` and its subdomains in email addresses (anchored: look-alike domains that merely start or end with
    that name still fail).
  - The all-zeros GUID, which `tests/hooks/deny-destructive.test.cjs` uses.
  - The Copilot noreply and `Copilot-Session` commit trailers (commit messages only).
- `builtInIds` (Q15): exactly the ten documented Azure built-in role and policy definition IDs, matched as exact
  full GUIDs in any file. Each entry needs a name, a kind (`role` or `policy`) and a Microsoft Learn link. Every other
  GUID still fails.

### Output and exit codes

Each finding prints as `<file or [redacted-path #n]>:<line or locator> [rule ids]`, never the matched text.

- `0` clean
- `1` findings
- `2` usage, configuration or I/O error

### Tests

`node --test tests/scripts/check-agnostic.test.cjs`. Fixtures live under the operating system's temporary directory and
are removed afterwards. Synthetic denylist terms are generated at runtime.
