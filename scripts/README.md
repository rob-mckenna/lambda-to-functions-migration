# Scripts

Repository checks and helper scripts, run locally and in CI.

| Script | Purpose |
|---|---|
| `check-agnostic` | Fails on customer-specific or sensitive-looking content (email addresses, GUIDs, SharePoint and internal host names, AWS account IDs, ARNs, key and token patterns, and your private denylist) and on npm registry hosts in committed lockfiles and config that are not on its allowlist |
| `build-participant-edition` | Builds a local bare Git repository for the participant edition, with a fresh deterministic history and release checks |
| `docs-check.mjs` | Markdown lint and link checks (see [Documentation quality checks](#documentation-quality-checks)) |
| `verify-npm-registry-hosts.cjs` | Runs `npm ci` on a project through a recording proxy and a local mirror and checks which hosts npm contacts: the registry configured for that project (read in the project directory) is observed on the wire and nothing else is, the mirror receives exactly the lockfile's tarball paths without any other connection, and with `--contrast` that `replace-registry-host=never` goes to the lockfile host. Inherited proxy exclusions are removed so nothing bypasses the recorder; registry URLs are reported by host only. CI runs it for each supported Node and npm |
| `cfn-yaml-lib.mjs` | Dependency-free reader for the YAML subset used by `aws/template.yaml`, shared by the template assertion test |

Other helpers are added here as CI needs them.

## `build-participant-edition`

Node.js built-ins only (plus `git` on `PATH`). Run from inside the source repository:

```shell
node scripts/build-participant-edition --output <absolute-path-to-bare-repo>
```

### What it does

- Builds a **fresh-history** participant repository at the output path (`git init --bare`), never pushing anywhere.
  It reads only committed git objects (`git ls-tree` and `git cat-file`), never the working tree, so untracked files,
  `.git` metadata and local hooks are never copied.
- Keeps only the allowed branches when they exist (`main` required; `solution` and `checkpoint/module-2..5` optional).
- Keeps only release tags matching `v<semver>`.
- Removes the participant-edition exclusions from §10 (including `.squad/`, Squad workflows/skills/agent, `.copilot/`,
  `docs/build/`, `SQUAD_BOOTSTRAP.md`, `KICKOFF_PROMPT.md`, and `.github/hooks/`), the maintainer-only
  `tests/hooks/` and the builder itself (`scripts/build-participant-edition` and its test).
- Drops local-only and secret-bearing files even when they were committed by mistake: `.env` and `.env.*` (except
  `.env.example`, `.env.sample` and `.env.template`), key and certificate files (`*.pem`, `*.key`, `*.pfx`, `*.p12`,
  `*.jks`, `*.keystore`, `*.crt`, `*.cer`), `.devcontainer/extra-ca/` (except `.gitkeep` and `README.md`),
  `*.local.json`, `local.settings.json`, Terraform state, plan and variable files (`*.tfvars.example` stays), `.npmrc`,
  `settings.xml`, `.aws/`, `.azure/` and `.terraform/`. It also drops any tracked file that the snapshot's own
  `.gitignore` rules cover and lists the dropped paths in its output.
- Strips every maintainer-only block, in every text file, between the start and end HTML comment markers shown in the
  root `README.md` skeleton. Each marker must be alone on its own line. A nested, unmatched,
  inline or misspelled marker **fails the build**; nothing is silently truncated or leaked.
- Strips Squad lines/settings from `.gitignore`, `.gitattributes` and `.vscode/settings.json` (deletes `settings.json`
  if it becomes empty). In `.mcp.json` it removes the `squad_state` and `terraform` entries and **fails the build** if
  any other server than `mslearn` remains.
- Rejects symlinks and submodules, and refuses writes outside the output directory.
- Runs release checks unless `--skip-release-check` is set. Any failure fails the build and removes the output:
  - on every published branch and release tag, no path and no file content contains `squad` (case-insensitive), the
    §10 `ls-tree | grep -i squad` and `git grep -il squad` checks across the **whole** output;
  - `node scripts/check-agnostic --participant-edition` passes for every published branch.

### Output safety

`--output` must not be a filesystem root, your home or temp folder, the source repository, a folder containing it or
anything inside it (use a sibling path). The builder writes a `.participant-edition-builder` marker into every output
it creates. `--force` replaces an existing output only if it is empty or carries that marker and holds nothing but
bare-repository entries; any other non-empty folder is refused and left untouched.

### Options

| Option | Meaning |
|---|---|
| `--source <path>` | Source repository path (default current directory) |
| `--output <path>` | Absolute path for the output bare repository (required) |
| `--force` | Replace an existing output the builder created (see [Output safety](#output-safety)) |
| `--skip-release-check` | Build only; skip post-build release checks |

## Documentation quality checks

`scripts/docs-check.mjs` has three modes. Run it from inside the repository.

| Mode | What it checks | Network | CI use (#14) |
|---|---|---|---|
| `markdown` | markdownlint-cli2 over every tracked Markdown file | No | Every `pull_request` and `push`; required check |
| `links:relative` | Relative links resolve to a tracked file or directory; `#fragment`s exist in the target `.md` | No | Every `pull_request` and `push`; required check |
| `links:external` | Every `http(s)` link answers | Yes | Weekly `schedule` and `workflow_dispatch`; not a required PR check |

Exit codes follow `check-agnostic`: `0` clean, `1` findings, `2` usage or configuration error (including a missing or
wrong-version lint tool). Findings go to stderr as `file:line: target (reason)`. With `GITHUB_ACTIONS=true` they are
also emitted as `::error`/`::warning` annotations.

### Prerequisites

- Node.js 22 or later (the lab uses 24.x, see [`docs/versions.md`](../docs/versions.md)). The scripts use built-ins only.
- `markdown` needs the pinned lint tool: `npm ci --prefix scripts/docs-tools` (lockfile-reproducible;
  `scripts/docs-tools/package-lock.json` is committed). Use `--tools-dir <dir>` to point at another install.
- `links:external` needs `curl` 7.71.0 or later and `npm` on `PATH`. It sends no credentials.
- `links:relative` checks against `git ls-files`: `git add` a new file before linking to it. Targets are matched
  case-exactly, so a link that passes locally also passes on Linux.

### How #14 calls them

```shell
npm ci --prefix scripts/docs-tools
node scripts/docs-check.mjs markdown
node scripts/docs-check.mjs links:relative
```

- Run those on every `pull_request` and `push`, with `permissions: contents: read`, `setup-node` pinned by commit SHA
  and the npm cache keyed on `scripts/docs-tools/package-lock.json`. Both are required checks.
- Run `node scripts/docs-check.mjs links:external` on a weekly `schedule` and on `workflow_dispatch`. It must not block
  PRs. On exit code `1`, open or update a single tracking issue (this job needs `issues: write`) that lists the broken
  links; on `2`, fail the job.

### Shared exclude list

`.markdownlint-cli2.jsonc` `ignores` is the single exclude list: the lint and both link checks read it. It covers
`.squad/`, generated and build output, and the files Squad overwrites on `squad upgrade`
(`.github/agents/squad.agent.md` and the 19 Squad-owned directories under `.github/skills/`). Add a path there, with
a comment, and all three modes skip it. Line length (`MD013`) is off by design, and `MD060` (table column style) is
off because it is cosmetic. Every other rule is on, apart from the allowed inline HTML (`details`, `summary`, `br`).

To suppress one lint finding, put `<!-- markdownlint-disable-next-line MDxxx -->` above it with the reason in the same
comment.

### External link policy

- A host that does not resolve **fails**, unless the control host (`learn.microsoft.com`) also does not resolve. Then
  the network is down and the whole run is skipped with a warning (exit `0`).
- A timeout (after curl's retries) is skipped. HTTP 429 from `learn.microsoft.com` is skipped. Any other HTTP status
  of 400 or more, a refused connection or a TLS error fails.
- `https://www.npmjs.com/package/...` answers 403 to curl, so those links are verified with `npm view <package>`
  against the configured registry instead. A missing package fails.
- Every skipped URL is listed by name with its reason and source, so a skip is never silent. Placeholder hosts
  (`example.com` and the like) are listed the same way.

### Add a skip pattern

Edit `scripts/link-check.config.json`. Add an entry to `externalSkips` with a `pattern` (a regular expression matched
against the URL) and a **mandatory** `reason`; the script refuses to start (exit `2`) without one. Keep patterns
narrow, and prefer fixing the link. Placeholder hosts go in `placeholderUrls` in the same way.

### Limits

- HTML `<a href>` and `<img src>` are not checked (MD033 restricts inline HTML to a short allowlist).
- A `#fragment` that points into the same file is left to markdownlint's `MD051`; for other files only `.md`
  targets are checked, and `#L10`-style line anchors are accepted.
- Tests: `node --test tests/scripts` (temporary fixtures, no network).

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
| `--require-denylist` | A missing denylist is an error (exit 2). The main repository's trusted scan (#76) uses this; forks and the participant edition do not |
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

#### Where the denylist scan runs in CI

The `LAB_DENYLIST` secret is never given to a workflow that a pull request can edit, because that code could print
it. `ci.yml` is controlled by the pull request, so it runs the generic rules only and the denylist rule is skipped
there (with the warning described above). Until #76 lands, the only required check is `CI result`. #76 adds a trusted
scan that `workflow_run` starts from `main`, where a pull request cannot change it, and that runs with
`--require-denylist`.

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
- `registryHosts`: the reviewable list of npm registry hosts that committed files may name (see
  [Registry hosts](#registry-hosts)). Each entry has an `id`, a lower-case `host`, `scopes` (`lockfile`, `config` or
  both) and a `reason`, plus an optional `pathRegex` (whole-path match) that limits where the host is allowed. A
  `*.` prefix matches subdomains and is only accepted for `config`. A missing list authorizes nothing. Today it holds
  `registry.npmjs.org` (lockfiles and config) and `*.example.com` (placeholder feeds in example config). A real
  private or organization feed is never listed: it lives only in local, uncommitted npm configuration.
- `builtInIds` (Q15): exactly the ten documented Azure built-in role and policy definition IDs, matched as exact
  full GUIDs in any file. The script hard-codes the approved ten (ID, name, kind and Microsoft Learn link), and the
  allowlist file must list exactly those. An added, removed, substituted or altered entry exits 2, so the file cannot
  extend the set. Changing the set needs a product-owner decision plus edits to the script, the file and the tests.
  Every other GUID still fails.

### Registry hosts

Committed lockfiles are portable: every `resolved` URL names `registry.npmjs.org`, and a private or corporate feed
is set in local, uncommitted npm configuration (see `.npmrc.example`). The guard enforces that with the
`registryHosts` allowlist. Findings carry the rule ID `registry-lockfile-host`, `registry-config-host` or
`registry-dependency-host`. File names are matched case-insensitively, as npm reads them on case-insensitive file
systems. Local files that git ignores (a real `.npmrc`) are not scanned.

- Lockfiles: every tracked `package-lock.json`, `npm-shrinkwrap.json` and `.package-lock.json`, in the `packages` and
  the legacy `dependencies` layouts. Only `https` is allowed: a `resolved` value passes when it is a `file:` link
  without a host, a `./` or `../` path, or an `https` URL whose host (and port) is allowed for `lockfile`. Anything
  else fails: other hosts, look-alike hosts, other ports, other protocols (`http`, `ftp`, `git+https`, `git+ssh`),
  credentials in the URL, network shares (`file://host/...`, `\\host\share`), values with no host (for example
  `owner/repo`) and values that are not strings. **Git dependencies in a lockfile are rejected**, because npm fetches
  them from the named git host and not from the configured registry. Entries with no `resolved` are checked through
  their `version` and dependency specs when those are URLs. A lockfile that is not a JSON object fails as
  `lockfile-unparseable`.
- `package.json`: `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` and `overrides` specs
  that name a URL, a tarball or a git repository are checked like lockfile URLs (`registry-dependency-host`).
  Version ranges, tags, `npm:` aliases, `workspace:` and local `file:` paths pass, and so does an override
  reference to a direct dependency (`"$name"`), whose own spec is checked. A reference to a package that is not a
  direct dependency fails. An unparseable `package.json` fails as `manifest-unparseable`.
- Config: `.npmrc` and `.npmrc.*` (`registry`, `@scope:registry` and `//host[/path/]:` credential scopes), and
  `publishConfig` in `package.json`, read the way npm reads them: inline `#` and `;` comments, quoted keys and `key[]`
  arrays are handled. A `${NAME}` placeholder skips the check only when the host name itself is a placeholder (or the
  whole value is one, or a placeholder is followed by a path); a literal host is always checked, whatever
  placeholders appear in the scheme, user info, port or path. A placeholder directly followed by literal text other
  than a path fails as unverifiable. Credential values (`_authToken`, `_auth`, `_password`,
  `username`) must be a `${NAME}` placeholder, never a literal. Yarn and pnpm configuration and lockfiles are not
  scanned.
- Output: `<file>:<package path or line> [<rule>] <what> uses host <host>, which is not in the registry allowlist`.
  Only the host name is printed, never user info; a host or package name that contains a denylist term is replaced
  by `[redacted-host]` or `[redacted-package]`.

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
