# Scripts

Repository checks and helper scripts, run locally and in CI.

| Script | Purpose |
|---|---|
| `check-agnostic` | Fails on customer-specific or sensitive-looking content (for example email addresses, GUIDs and internal host names) |
| `build-participant-edition` | Builds the participant edition of this repository |
| `docs-check.mjs` | Markdown lint and link checks (see [Documentation quality checks](#documentation-quality-checks)) |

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
