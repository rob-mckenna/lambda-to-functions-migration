import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkRelativeLinks,
  classifyCurlRun,
  classifyNpmViewRun,
  collectAnchors,
  extractLinks,
  githubSlug,
  globToRegExp,
  loadConfig,
  main,
  parseJsonc,
} from "../../scripts/docs-check-lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = path.join(repoRoot, "scripts", "docs-check.mjs");
const realLintConfig = fs.readFileSync(path.join(repoRoot, ".markdownlint-cli2.jsonc"), "utf8");
const realLinkConfig = fs.readFileSync(path.join(repoRoot, "scripts", "link-check.config.json"), "utf8");

// A throwaway git repository holding the real configuration plus the given files (all added to the index).
function makeRepo(t, files, { lintConfig = realLintConfig, linkConfig = realLinkConfig } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const all = { ".markdownlint-cli2.jsonc": lintConfig, "scripts/link-check.config.json": linkConfig, ...files };
  for (const [relative, content] of Object.entries(all)) {
    const full = path.join(dir, ...relative.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  return dir;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() } });
  assert.equal(result.status, 0, result.stderr);
}

function runCli(cwd, args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir(), GITHUB_ACTIONS: "" },
  });
}

async function runMain(cwd, args, fetchers, env = {}) {
  const out = [];
  const err = [];
  const code = await main(args, { cwd, env, out: (line) => out.push(line), err: (line) => err.push(line), fetchers });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const dnsFailure = { kind: "error", category: "dns", detail: "Could not resolve host" };
const ok = { kind: "http", status: 200 };

test("the committed configuration loads and its globs are supported", () => {
  const config = loadConfig(repoRoot);
  assert.equal(config.ignoreFilter(".github/agents/squad.agent.md"), false);
  assert.equal(config.ignoreFilter(".github/skills/squad/SKILL.md"), false);
  assert.equal(config.ignoreFilter("generated/out.md"), false);
  assert.equal(config.ignoreFilter("docs/versions.md"), true);
  assert.ok(config.npmPackagePages.every((entry) => entry.reason));
});

test("links:relative", async (t) => {
  await t.test("passes for good links, directories, line anchors and ignored files", (t) => {
    const dir = makeRepo(t, {
      "README.md": "[a](docs/a.md) [d](docs/) [d2](docs) [x](docs/a.md#intro) [l](docs/a.md#L3) [s](#local)\n",
      "docs/a.md": "# Intro\n\n[up](../README.md)\n",
      ".squad/notes.md": "[bad](nowhere.md)\n",
      "generated/out.md": "[bad](nowhere.md)\n",
      ".github/skills/squad/SKILL.md": "[bad](nowhere.md)\n",
    });
    const result = runCli(dir, ["links:relative"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed \(2 markdown/);
  });

  await t.test("a missing target fails with file and line", (t) => {
    const dir = makeRepo(t, { "README.md": "ok\n\n[gone](docs/missing.md)\n" });
    const result = runCli(dir, ["links:relative"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /README\.md:3: docs\/missing\.md/);
  });

  await t.test("a link without the .md extension fails (GitHub 404s it)", (t) => {
    const dir = makeRepo(t, { "README.md": "[a](docs/a)\n", "docs/a.md": "# A\n" });
    assert.equal(runCli(dir, ["links:relative"]).status, 1);
  });

  await t.test("a link with the wrong case or to an untracked file fails", (t) => {
    const dir = makeRepo(t, { "README.md": "[a](Docs/A.md) [b](docs/b.md)\n", "docs/A.md": "# A\n" });
    fs.writeFileSync(path.join(dir, "docs", "b.md"), "# B\n");
    const result = runCli(dir, ["links:relative"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Docs\/A\.md/);
    assert.match(result.stderr, /docs\/b\.md/);
  });

  await t.test("links inside code, and footnotes, are not links", (t) => {
    const dir = makeRepo(t, {
      "README.md": "`[x](nope.md)`\n\n```text\n[y](nope.md)\n```\n\n[^1]: note text\n",
    });
    assert.equal(runCli(dir, ["links:relative"]).status, 0);
  });

  await t.test("a missing #fragment in another file fails; a duplicate heading's -1 suffix passes", (t) => {
    const dir = makeRepo(t, {
      "README.md": "[ok](docs/a.md#setup-1) [ok2](docs/a.md#whats-new) [bad](docs/a.md#nope)\n",
      "docs/a.md": "# Setup\n\n## Setup\n\n## What's new?\n",
    });
    const result = runCli(dir, ["links:relative"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /#nope/);
    assert.doesNotMatch(result.stderr, /setup-1|whats-new/);
  });

  await t.test("a link that leaves the repository fails", (t) => {
    const dir = makeRepo(t, { "README.md": "[x](../../outside.md)\n" });
    assert.equal(runCli(dir, ["links:relative"]).status, 1);
  });
});

test("exit code 2 for usage and configuration errors", async (t) => {
  await t.test("no mode, unknown mode, unknown option", (t) => {
    const dir = makeRepo(t, { "README.md": "ok\n" });
    assert.equal(runCli(dir, []).status, 2);
    assert.equal(runCli(dir, ["bogus"]).status, 2);
    assert.equal(runCli(dir, ["links:relative", "--nope"]).status, 2);
  });

  await t.test("invalid JSON, unknown key and a skip without a reason", (t) => {
    const broken = makeRepo(t, { "README.md": "ok\n" }, { linkConfig: "{ not json" });
    assert.equal(runCli(broken, ["links:relative"]).status, 2);
    const unknown = makeRepo(t, { "README.md": "ok\n" }, { linkConfig: JSON.stringify({ externalSkipPatterns: ["x"], external: {} }) });
    assert.match(runCli(unknown, ["links:relative"]).stderr, /unknown key "externalSkipPatterns"/);
    const noReason = JSON.parse(realLinkConfig);
    noReason.externalSkips = [{ pattern: "^https://example\\.net/" }];
    const missing = makeRepo(t, { "README.md": "ok\n" }, { linkConfig: JSON.stringify(noReason) });
    const result = runCli(missing, ["links:relative"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /needs a non-empty "reason"/);
  });

  await t.test("an unsupported glob in the shared ignore list", (t) => {
    const dir = makeRepo(t, { "README.md": "ok\n" }, { lintConfig: '{ "ignores": ["docs/{a,b}/**"] }' });
    assert.equal(runCli(dir, ["links:relative"]).status, 2);
  });

  await t.test("outside a git repository", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-check-nogit-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    assert.equal(runCli(dir, ["links:relative"]).status, 2);
  });

  await t.test("markdown mode without the installed tool", (t) => {
    const dir = makeRepo(t, { "README.md": "ok\n" });
    const result = runCli(dir, ["markdown", "--tools-dir", path.join(dir, "no-tools")]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /npm ci --prefix scripts\/docs-tools/);
  });
});

test("links:external (stubbed fetchers, no network)", async (t) => {
  const readme = (links) => ({ "README.md": links.join("\n") + "\n" });
  const stub = (handler) => {
    const calls = [];
    const http = async (url) => {
      calls.push(url);
      return url === "https://learn.microsoft.com/" ? ok : handler(url);
    };
    return { calls, fetchers: { http, npm: async (name) => (name === "no-such-pkg" ? { kind: "http", status: 404 } : ok) } };
  };

  await t.test("an unresolvable host fails when the control host resolves", async (t) => {
    const dir = makeRepo(t, readme(["[x](https://no-such-host.invalid/page)"]));
    const { fetchers } = stub(async () => dnsFailure);
    const result = await runMain(dir, ["links:external"], fetchers);
    assert.equal(result.code, 1);
    assert.match(result.err, /README\.md:1: https:\/\/no-such-host\.invalid\/page \(host does not resolve/);
  });

  await t.test("when the control host also fails to resolve, the run is skipped, and every URL is listed", async (t) => {
    const dir = makeRepo(t, readme(["[a](https://one.invalid/a) [b](https://two.invalid/b)"]));
    const { fetchers } = stub(async () => dnsFailure);
    fetchers.http = async () => dnsFailure;
    const result = await runMain(dir, ["links:external"], fetchers, { GITHUB_ACTIONS: "true" });
    assert.equal(result.code, 0);
    assert.match(result.out, /network appears to be down/);
    assert.match(result.out, /https:\/\/one\.invalid\/a\n\s+reason: network appears down/);
    assert.match(result.out, /https:\/\/two\.invalid\/b/);
    assert.match(result.out, /::warning file=README\.md,line=1::Link not verified: https:\/\/one\.invalid\/a/);
  });

  await t.test("a timeout is skipped and listed with its reason; a 404 fails", async (t) => {
    const dir = makeRepo(t, readme(["[a](https://slow.invalid/a) [b](https://gone.invalid/b)"]));
    const { fetchers } = stub(async (url) =>
      url.startsWith("https://slow") ? { kind: "error", category: "timeout", detail: "Operation timed out" } : { kind: "http", status: 404 },
    );
    const result = await runMain(dir, ["links:external"], fetchers);
    assert.equal(result.code, 1);
    assert.match(result.out, /Skipped, NOT verified \(1\)[\s\S]*https:\/\/slow\.invalid\/a\n\s+reason: timed out after retries/);
    assert.match(result.err, /gone\.invalid\/b \(HTTP 404\)/);
  });

  await t.test("a timeout alone does not fail the run", async (t) => {
    const dir = makeRepo(t, readme(["[a](https://slow.invalid/a)"]));
    const { fetchers } = stub(async () => ({ kind: "error", category: "timeout", detail: "Operation timed out" }));
    const result = await runMain(dir, ["links:external"], fetchers);
    assert.equal(result.code, 0);
    assert.match(result.out, /1 skipped/);
  });

  await t.test("fragments are deduplicated into one request and all sources are reported", async (t) => {
    const dir = makeRepo(t, { ...readme(["[a](https://site.invalid/p#one)"]), "docs/b.md": "[b](https://site.invalid/p#two)\n" });
    const { fetchers, calls } = stub(async () => ({ kind: "http", status: 500 }));
    const result = await runMain(dir, ["links:external"], fetchers);
    assert.equal(calls.filter((url) => url === "https://site.invalid/p").length, 1);
    assert.match(result.err, /README\.md:1 \(\+1 more: docs\/b\.md:1\)/);
  });

  await t.test("npm package pages are verified through the npm fetcher; placeholders are listed as skipped", async (t) => {
    const dir = makeRepo(
      t,
      readme([
        "[a](https://www.npmjs.com/package/@scope/pkg) [b](https://www.npmjs.com/package/no-such-pkg) [c](https://example.com/x)",
      ]),
    );
    const { fetchers, calls } = stub(async () => ok);
    const result = await runMain(dir, ["links:external"], fetchers);
    assert.equal(result.code, 1);
    assert.match(result.err, /no-such-pkg \(HTTP 404 \[package "no-such-pkg" checked with npm view/);
    assert.match(result.out, /https:\/\/example\.com\/x\n\s+reason: reserved example domain/);
    assert.ok(!calls.some((url) => url.includes("npmjs.com")));
  });

  await t.test("a malformed URL fails instead of crashing", async (t) => {
    const dir = makeRepo(t, readme(["[a](https://exa mple.invalid/)", "[b](http://[bad/)"]));
    const result = await runMain(dir, ["links:external"], stub(async () => ok).fetchers);
    assert.equal(result.code, 1);
  });
});

test("link extraction", () => {
  const links = extractLinks(
    [
      "[![badge](img.png)](target.md)",
      "[t](<spaced name.md> \"title\") [ref][r]",
      "[r]: ref.md",
      "<https://auto.invalid/x>",
      "text `[no](code.md)`",
      "```md",
      "[no](fenced.md)",
      "```",
      "[wiki](a_(b).md)",
    ].join("\n"),
  );
  assert.deepEqual(
    links.map((link) => link.target),
    ["img.png", "target.md", "spaced name.md", "ref.md", "https://auto.invalid/x", "a_(b).md"],
  );
  assert.equal(links[1].line, 1);
});

test("heading anchors follow GitHub's slugs", () => {
  assert.equal(githubSlug("What's `new` in [v2](x.md)? & more"), "whats-new-in-v2--more");
  assert.equal(githubSlug("snake_case_word"), "snake_case_word");
  const anchors = collectAnchors("# A\n\nSetext\n======\n\n## A\n\n```\n# not a heading\n```\n\n<a id=\"Custom\"></a>\n");
  assert.deepEqual([...anchors].sort(), ["a", "a-1", "custom", "setext"]);
});

test("shared ignore globs, JSONC and tool-output classification", () => {
  assert.ok(globToRegExp("**/generated/**").test("generated/x.md"));
  assert.ok(globToRegExp("**/generated/**").test("a/b/generated/x.md"));
  assert.ok(!globToRegExp("**/generated/**").test("a/degenerated/x.md"));
  assert.ok(globToRegExp(".github/skills/squad/**").test(".github/skills/squad/SKILL.md"));
  assert.ok(!globToRegExp(".github/skills/squad/**").test(".github/skills/squad-help/SKILL.md"));
  assert.throws(() => globToRegExp("a/{b,c}"), /Unsupported glob/);
  assert.deepEqual(parseJsonc('{ // c\n "a": "x//y", /* b */ "b": 1 }', "t"), { a: "x//y", b: 1 });

  assert.equal(classifyCurlRun({ exitCode: 0, stdout: "200", stderr: "" }).status, 200);
  assert.equal(classifyCurlRun({ exitCode: 6, stdout: "000", stderr: "curl: (6) Could not resolve host: x" }).category, "dns");
  assert.equal(classifyCurlRun({ exitCode: 28, stdout: "000", stderr: "Resolving timed out" }).category, "timeout");
  assert.equal(classifyCurlRun({ exitCode: 7, stdout: "000", stderr: "refused" }).category, "connect");
  assert.throws(() => classifyCurlRun({ exitCode: 2, stdout: "", stderr: "" }), /7\.71\.0/);
  assert.equal(classifyNpmViewRun({ exitCode: 1, stderr: "npm error code E404" }).status, 404);
  assert.equal(classifyNpmViewRun({ exitCode: 1, stderr: "npm error code ENOTFOUND" }).category, "dns");
});

test("checkRelativeLinks works on plain lists (no git)", () => {
  const files = { "a.md": "[b](b.md#top)\n", "b.md": "# Top\n" };
  const findings = checkRelativeLinks({ markdownFiles: ["a.md"], trackedFiles: ["a.md", "b.md"], readText: (file) => files[file] ?? null });
  assert.deepEqual(findings, []);
});
