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
  `unreadable-file`, `invalid-text-encoding`), because the scanner cannot inspect them. Known binary formats (PDF,
  images, archives, Office documents, executables and so on) are rejected by extension or magic bytes even when the
  content looks like text. Invalid UTF-8 is a finding, as are a tracked file that is missing from the working tree, one
  that cannot be read, and a tracked path that is not a regular file. A reviewed binary can be pinned in the allowlist
  (`binaryFiles`: path, sha256, reason). UTF-16 files with a BOM are decoded and scanned.
- Text is normalised before matching (NFKC, zero-width and other format characters removed). Denylist matching is also
  case- and accent-insensitive. A term whose separators were changed (`Foo Bar` written as `Foo-Bar`) or that is split
  across up to eight lines is found when the match starts and ends on word boundaries, so a short term does not match
  the end of one word plus the start of the next.
- N-06 scope: `.squad/` and the nineteen Squad-owned skill directories under `.github/skills/` are skipped. The lab's
  own skills and every other file are scanned. `--participant-edition` disables all skips.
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
In CI, check out with `fetch-depth: 0` so the base branch is available. Messages are read as NUL-delimited
`git log -z` output (NUL cannot occur in a commit message), so every byte of every message is scanned, including
control characters such as U+001E and U+001F. Unexpected log output exits 2 rather than skipping a commit.

### Allowlist (`check-agnostic.allowlist.json`, version 2)

- `rules`: each entry has a generic `ruleId` and a `matchRegex` that must match the whole matched text, and optionally
  `sourceKind` (`file`, `commit` or `path`) and a reason. Unknown keys, unknown rule IDs and denylist rule IDs are
  rejected. There are no path-wide or file-wide suppressions.
  - `example.com` and its subdomains in email addresses (anchored: look-alike domains that merely start or end with
    that name still fail).
  - The all-zeros GUID, which `tests/hooks/deny-destructive.test.cjs` uses.
  - The Copilot noreply and `Copilot-Session` commit trailers (commit messages only).
- `builtInIds` (Q15): exactly the ten documented Azure built-in role and policy definition IDs, matched as exact
  full GUIDs in any file. The script hard-codes the approved ten (ID, name, kind and Microsoft Learn link), and the
  allowlist file must list exactly those. An added, removed, substituted or altered entry exits 2, so the file cannot
  extend the set. Changing the set needs a product-owner decision plus edits to the script, the file and the tests.
  Every other GUID still fails.

### Stricter than guardrail 1

Guardrail 1 lists four generic patterns (email addresses, GUIDs, SharePoint hosts, internal host names) plus the
denylist. The script deliberately goes further, and the extra checks are not described in the bootstrap:

- Extra rules: AWS account IDs and ARNs, AWS access keys and secret keys, Azure connection-string and SAS credentials,
  private-key blocks and GitHub tokens.
- Binary and encoding checks: binary files, invalid UTF-8, symlinks and submodules are findings, with the SHA-pinned
  `binaryFiles` exception for a reviewed binary.

Both are stricter than the guardrail, never looser. Anything that adds a pin or an allowlist entry needs review.

### Performance

Every pattern is bounded to protocol limits (email local part 64 characters, domain labels 63, domain 253), so a
hostile single-line file of several megabytes scans in linear time. The test suite includes a 1 MB single-line
regression for every rule.

### Known limitations

- Homoglyphs: look-alike letters from other scripts (for example Cyrillic letters in a denylisted name) are not
  detected in the denylist. This is an accepted residual risk. Unicode letters in email domains are matched.
- A term split across lines is matched only when it starts and ends on word boundaries, so a term glued to other
  letters across a line break is not found. Terms on one line are still matched as substrings.
- A bare two-label host (a name followed by `corp`, `lan` or `intra`) is flagged, even when the first label looks like a
  code object. Only syntax-aware JS property forms are not flagged: the token starts with `this.`, or is followed by
  `(`, `[` or `.name`. A plain property assignment on another object is flagged; use a reviewed allowlist entry for
  a genuine false positive.
- `package` and `import` lines are exempt only for the exact Java qualified name ending in `;`. Hosts in URLs, string
  literals or comments on the same line are still scanned.
- Email domains are extracted as any delimiter-free run of dot-separated labels (whitespace, quotes, brackets, angle
  brackets, commas, semicolons, colons and slashes end a candidate), then validated and normalised with
  `url.domainToASCII()` (IDNA/punycode), which decides which characters are allowed. That includes IDNA
  context-dependent punctuation such as the Catalan middle dot, Hebrew geresh/gershayim and the Katakana middle dot.
  A candidate whose domain does not convert to a plausible ASCII domain (letters, digits and hyphens in labels, an
  alphabetic or punycode TLD) is not flagged. Where `domainToASCII()` accepts a domain that violates an IDNA
  context rule (for example `a·l.cat`), it is flagged conservatively, as a deliberate false positive.
- Email candidates may overlap: scanning resumes right after each candidate's `@`, so a valid address that follows
  a rejected or allowlisted one with no separator is still found.
- Distinctive denylist terms work best: very short terms are matched as plain substrings within a line.

### Output and exit codes

Each finding prints as `<file or [redacted-path #n]>:<line or locator> [rule ids]`, never the matched text.

- `0` clean
- `1` findings
- `2` usage, configuration or I/O error

### Tests

`node --test tests/scripts/check-agnostic.test.cjs`. Fixtures live under the operating system's temporary directory and
are removed afterwards. Synthetic denylist terms are generated at runtime.
