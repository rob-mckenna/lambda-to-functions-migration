#!/usr/bin/env node

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const VALID_COMMANDS = new Set(["markdown", "links:relative", "links:external"]);
const command = process.argv[2];
if (!VALID_COMMANDS.has(command)) {
  console.error("Usage: node scripts/docs-check.mjs <markdown|links:relative|links:external>");
  process.exit(1);
}

const repoRoot = getRepoRoot();
process.chdir(repoRoot);

if (command === "markdown") {
  runMarkdownLint();
} else if (command === "links:relative") {
  runRelativeLinkCheck();
} else {
  await runExternalLinkCheck();
}

function getRepoRoot() {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || "Unable to determine repository root.");
    process.exit(result.status ?? 1);
  }
  return result.stdout.trim();
}

function runMarkdownLint() {
  const result = spawnSync("npx --yes markdownlint-cli2@0.18.1 --config .markdownlint-cli2.yaml", {
    shell: true,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

function runRelativeLinkCheck() {
  const config = readLinkConfig();
  const files = listMarkdownFiles(config);
  const failures = [];

  for (const relativePath of files) {
    const absolutePath = path.join(repoRoot, relativePath);
    const links = extractLinks(readFileSync(absolutePath, "utf8"));
    const baseDir = path.dirname(absolutePath);

    for (const rawLink of links) {
      const link = normalizeLink(rawLink);
      if (!link || isExternalScheme(link) || link.startsWith("#")) {
        continue;
      }

      const target = stripFragmentAndQuery(link);
      if (!target || target.startsWith("{{")) {
        continue;
      }

      if (!relativeTargetExists(target, baseDir, repoRoot)) {
        failures.push({ file: relativePath, link });
      }
    }
  }

  if (failures.length > 0) {
    console.error(`Relative link check failed with ${failures.length} broken link(s):`);
    failures.forEach((failure) => console.error(`  ${failure.file}: ${failure.link}`));
    process.exit(1);
  }

  console.log(`Relative link check passed (${files.length} markdown file(s)).`);
}

async function runExternalLinkCheck() {
  const config = readLinkConfig();
  const files = listMarkdownFiles(config);
  const placeholderPatterns = compilePatterns(config.placeholderOrExampleUrlPatterns);
  const skipPatterns = compilePatterns(config.externalSkipPatterns);
  const authOptionalPatterns = compilePatterns(config.externalAuthOptionalPatterns);
  const transientPatterns = compilePatterns(config.externalTransientErrorPatterns);
  const sourcesByUrl = new Map();
  let skippedByPattern = 0;
  let skippedTransient = 0;

  for (const relativePath of files) {
    const links = extractLinks(readFileSync(path.join(repoRoot, relativePath), "utf8"));
    for (const rawLink of links) {
      const link = normalizeLink(rawLink);
      if (!isHttpLink(link)) {
        continue;
      }

      if (matchesAny(link, placeholderPatterns) || matchesAny(link, skipPatterns)) {
        skippedByPattern += 1;
        continue;
      }

      if (!sourcesByUrl.has(link)) {
        sourcesByUrl.set(link, relativePath);
      }
    }
  }

  const urls = Array.from(sourcesByUrl.keys());
  const failures = [];
  let skippedRateLimited = 0;
  let skippedAuthOptional = 0;
  const concurrency = Math.max(1, Number(config.external?.concurrency ?? 4));
  let index = 0;

  const workers = new Array(Math.min(concurrency, urls.length)).fill(0).map(async () => {
    while (index < urls.length) {
      const currentIndex = index++;
      const url = urls[currentIndex];
      const sourceFile = sourcesByUrl.get(url);
      const result = await checkExternalUrlWithCurl(
        url,
        config.external,
        transientPatterns,
        authOptionalPatterns,
      );
      if (result.status === "ok") {
        continue;
      }

      if (result.status === "skipped-rate-limit") {
        skippedRateLimited += 1;
        continue;
      }

      if (result.status === "skipped-transient") {
        skippedTransient += 1;
        continue;
      }

      if (result.status === "skipped-auth-optional") {
        skippedAuthOptional += 1;
        continue;
      }

      failures.push({ sourceFile, url, details: result.details });
    }
  });

  await Promise.all(workers);

  console.log(`External link check scanned ${urls.length} unique URL(s).`);
  if (skippedByPattern > 0) {
    console.log(`Skipped by pattern: ${skippedByPattern}.`);
  }
  if (skippedRateLimited > 0) {
    console.warn(`Skipped for learn.microsoft.com rate-limits: ${skippedRateLimited}.`);
  }
  if (skippedTransient > 0) {
    console.warn(`Skipped for transient network resolution failures: ${skippedTransient}.`);
  }
  if (skippedAuthOptional > 0) {
    console.warn(`Skipped for auth-optional endpoints returning 401/403: ${skippedAuthOptional}.`);
  }

  if (failures.length > 0) {
    console.error(`External link check failed with ${failures.length} broken link(s):`);
    failures.forEach((failure) => {
      console.error(`  ${failure.sourceFile}: ${failure.url} (${failure.details})`);
    });
    process.exit(1);
  }

  console.log("External link check passed.");
}

function readLinkConfig() {
  return JSON.parse(readFileSync(path.join(repoRoot, "scripts", "link-check.config.json"), "utf8"));
}

function listMarkdownFiles(config) {
  const output = spawnSync("git", ["ls-files", "--", "*.md"], { encoding: "utf8" });
  if (output.status !== 0) {
    console.error(output.stderr || "Failed to enumerate markdown files.");
    process.exit(output.status ?? 1);
  }

  const prefixes = (config.excludePathPrefixes ?? []).map((value) => value.replaceAll("\\", "/"));
  const contains = (config.excludePathContains ?? []).map((value) => value.replaceAll("\\", "/"));
  return output.stdout
    .split(/\r?\n/)
    .map((value) => value.trim().replaceAll("\\", "/"))
    .filter(Boolean)
    .filter((entry) => !prefixes.some((prefix) => entry.startsWith(prefix)))
    .filter((entry) => !contains.some((fragment) => entry.includes(fragment)));
}

function extractLinks(markdown) {
  const stripped = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]+`/g, "");

  const links = [];
  const inlinePattern = /!?\[[^\]]*]\(([^)]+)\)/g;
  const referencePattern = /^\s{0,3}\[[^\]]+]:\s*(\S+)/gm;
  const autolinkPattern = /<((?:https?:\/\/|mailto:|tel:)[^>\s]+)>/g;

  for (const match of stripped.matchAll(inlinePattern)) {
    links.push(match[1]);
  }
  for (const match of stripped.matchAll(referencePattern)) {
    links.push(match[1]);
  }
  for (const match of stripped.matchAll(autolinkPattern)) {
    links.push(match[1]);
  }

  return links;
}

function normalizeLink(rawLink) {
  if (!rawLink) {
    return "";
  }

  let link = rawLink.trim();
  if (link.startsWith("<") && link.endsWith(">")) {
    link = link.slice(1, -1).trim();
  }

  const withTitle = link.match(/^(\S+)\s+["'(].*$/);
  if (withTitle) {
    link = withTitle[1];
  }

  return link.replace(/\\([()])/g, "$1");
}

function isExternalScheme(link) {
  return /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:)/.test(link);
}

function isHttpLink(link) {
  return /^https?:\/\//i.test(link);
}

function stripFragmentAndQuery(link) {
  const fragmentIndex = link.indexOf("#");
  const queryIndex = link.indexOf("?");
  let end = link.length;
  if (fragmentIndex >= 0) {
    end = Math.min(end, fragmentIndex);
  }
  if (queryIndex >= 0) {
    end = Math.min(end, queryIndex);
  }
  return link.slice(0, end);
}

function relativeTargetExists(target, baseDir, rootDir) {
  const decoded = decodeSafely(target);
  const resolvedPath = decoded.startsWith("/")
    ? path.join(rootDir, decoded.slice(1))
    : path.resolve(baseDir, decoded);

  return (
    pathExists(resolvedPath) ||
    pathExists(`${resolvedPath}.md`) ||
    pathExists(path.join(resolvedPath, "README.md"))
  );
}

function pathExists(candidatePath) {
  if (!existsSync(candidatePath)) {
    return false;
  }

  try {
    const stats = statSync(candidatePath);
    return stats.isFile() || stats.isDirectory();
  } catch {
    return false;
  }
}

function decodeSafely(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function compilePatterns(patterns) {
  return (patterns ?? []).map((pattern) => new RegExp(pattern, "i"));
}

function matchesAny(value, patterns) {
  return patterns.some((pattern) => pattern.test(value));
}

async function checkExternalUrlWithCurl(
  url,
  externalConfig = {},
  transientPatterns = [],
  authOptionalPatterns = [],
) {
  const commandName = process.platform === "win32" ? "curl.exe" : "curl";
  const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";
  const args = [
    "--silent",
    "--show-error",
    "--location",
    "--output",
    nullDevice,
    "--write-out",
    "%{http_code}",
    "--connect-timeout",
    String(Number(externalConfig.connectTimeoutSeconds ?? 20)),
    "--max-time",
    String(Number(externalConfig.maxTimeSeconds ?? 75)),
    "--retry",
    String(Number(externalConfig.maxRetries ?? 3)),
    "--retry-all-errors",
    "--retry-delay",
    String(Number(externalConfig.retryDelaySeconds ?? 3)),
    "--user-agent",
    String(externalConfig.userAgent ?? "docs-link-check"),
    url,
  ];

  const result = await runProcess(commandName, args);
  const statusCode = Number.parseInt(result.stdout.trim().slice(-3), 10);
  if (matchesAny(result.stderr, transientPatterns)) {
    return { status: "skipped-transient", details: result.stderr };
  }

  if (!Number.isFinite(statusCode)) {
    return { status: "failed", details: result.stderr || `curl exit ${result.exitCode}` };
  }

  if (statusCode >= 200 && statusCode < 400) {
    return { status: "ok", details: `HTTP ${statusCode}` };
  }

  const isLearn = new URL(url).hostname.toLowerCase().endsWith("learn.microsoft.com");
  if (statusCode === 429 && isLearn) {
    return { status: "skipped-rate-limit", details: "HTTP 429 from learn.microsoft.com" };
  }
  if ((statusCode === 401 || statusCode === 403) && matchesAny(url, authOptionalPatterns)) {
    return { status: "skipped-auth-optional", details: `HTTP ${statusCode}` };
  }

  const details = result.stderr ? `HTTP ${statusCode}; ${result.stderr}` : `HTTP ${statusCode}`;
  if (statusCode === 0) {
    return { status: "failed", details: `curl exit ${result.exitCode}; ${result.stderr || "no response"}` };
  }

  return { status: "failed", details };
}

function runProcess(commandName, args) {
  return new Promise((resolve) => {
    const child = spawn(commandName, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      resolve({ exitCode: 1, stdout, stderr: error.message });
    });
    child.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? 1, stdout, stderr: stderr.trim() });
    });
  });
}
