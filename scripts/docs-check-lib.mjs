// Library behind scripts/docs-check.mjs: markdown lint wrapper, relative link check and external link check.
// Node.js built-ins only. Exit codes (same convention as scripts/check-agnostic):
//   0 clean, 1 findings, 2 usage, configuration or tool error.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;

export const MODES = ["markdown", "links:relative", "links:external"];

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TOOLS_DIR = path.join(scriptsDir, "docs-tools");
const LINT_CONFIG_FILE = ".markdownlint-cli2.jsonc";
const LINK_CONFIG_FILE = "scripts/link-check.config.json";

const USAGE = [
  "Usage: node scripts/docs-check.mjs <mode> [--tools-dir <dir>]",
  "",
  "Modes:",
  "  markdown         markdownlint-cli2 (installed from the lockfile in scripts/docs-tools)",
  "  links:relative   relative links and #fragments in tracked markdown files (offline)",
  "  links:external   http(s) links in tracked markdown files (needs network and curl)",
  "",
  "Options:",
  "  --tools-dir <dir>  Directory holding the installed markdownlint-cli2 (default: scripts/docs-tools)",
  "  -h, --help         Show this help",
  "",
  "Exit codes: 0 clean, 1 findings, 2 usage, configuration or tool error.",
].join("\n");

export class DocsCheckError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Configuration

export function stripJsonComments(text) {
  const source = text.replace(/^\uFEFF/, "");
  let out = "";
  let inString = false;
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      i += 1;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      i += 1;
    } else if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) throw new DocsCheckError("Unterminated /* comment");
      i = end + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

export function parseJsonc(text, label) {
  try {
    return JSON.parse(stripJsonComments(text));
  } catch (error) {
    throw new DocsCheckError(`${label} is not valid JSON with comments (trailing commas are not supported): ${error.message}`);
  }
}

// Supports `*`, `**` and `?` only, so the shared ignore list means the same thing to markdownlint-cli2 and here.
export function globToRegExp(glob) {
  if (/[{}[\]()!+@|\\]/.test(glob)) {
    throw new DocsCheckError(`Unsupported glob "${glob}" in ${LINT_CONFIG_FILE} ignores: use only *, ** and ?`);
  }
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i += 1;
      if (glob[i + 1] === "/") {
        i += 1;
        source += "(?:.*/)?";
      } else {
        source += ".*";
      }
    } else if (c === "*") {
      source += "[^/]*";
    } else if (c === "?") {
      source += "[^/]";
    } else {
      source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

export function makeIgnoreFilter(globs) {
  const matchers = globs.map(globToRegExp);
  return (relativePath) => !matchers.some((matcher) => matcher.test(relativePath));
}

function readConfigFile(repoRoot, relativePath) {
  const full = path.join(repoRoot, relativePath);
  if (!existsSync(full)) throw new DocsCheckError(`Missing configuration file: ${relativePath}`);
  return parseJsonc(readFileSync(full, "utf8"), relativePath);
}

function requireReasonEntries(list, key, extraStringKeys = []) {
  if (!Array.isArray(list)) throw new DocsCheckError(`${LINK_CONFIG_FILE}: "${key}" must be an array`);
  return list.map((entry, index) => {
    for (const field of ["pattern", "reason", ...extraStringKeys]) {
      if (typeof entry?.[field] !== "string" || entry[field].trim() === "") {
        throw new DocsCheckError(`${LINK_CONFIG_FILE}: ${key}[${index}] needs a non-empty "${field}"`);
      }
    }
    try {
      return { ...entry, regex: new RegExp(entry.pattern, "i") };
    } catch (error) {
      throw new DocsCheckError(`${LINK_CONFIG_FILE}: ${key}[${index}].pattern is not a valid regular expression: ${error.message}`);
    }
  });
}

const LINK_CONFIG_KEYS = new Set(["placeholderUrls", "externalSkips", "npmPackagePages", "external"]);
const EXTERNAL_NUMBER_KEYS = ["connectTimeoutSeconds", "maxTimeSeconds", "maxRetries", "retryDelaySeconds", "concurrency"];

export function loadConfig(repoRoot) {
  const lint = readConfigFile(repoRoot, LINT_CONFIG_FILE);
  if (!Array.isArray(lint.ignores) || lint.ignores.some((entry) => typeof entry !== "string")) {
    throw new DocsCheckError(`${LINT_CONFIG_FILE}: "ignores" must be an array of glob strings`);
  }
  const ignoreFilter = makeIgnoreFilter(lint.ignores);

  const raw = readConfigFile(repoRoot, LINK_CONFIG_FILE);
  for (const key of Object.keys(raw)) {
    if (!LINK_CONFIG_KEYS.has(key)) throw new DocsCheckError(`${LINK_CONFIG_FILE}: unknown key "${key}"`);
  }
  const external = raw.external ?? {};
  if (typeof external.controlUrl !== "string" || !/^https?:\/\//i.test(external.controlUrl)) {
    throw new DocsCheckError(`${LINK_CONFIG_FILE}: external.controlUrl must be an http(s) URL`);
  }
  for (const key of EXTERNAL_NUMBER_KEYS) {
    if (!Number.isFinite(external[key]) || external[key] < 0) {
      throw new DocsCheckError(`${LINK_CONFIG_FILE}: external.${key} must be a non-negative number`);
    }
  }
  if (typeof external.userAgent !== "string" || external.userAgent === "") {
    throw new DocsCheckError(`${LINK_CONFIG_FILE}: external.userAgent must be a non-empty string`);
  }

  return {
    ignoreFilter,
    placeholderUrls: requireReasonEntries(raw.placeholderUrls ?? [], "placeholderUrls"),
    externalSkips: requireReasonEntries(raw.externalSkips ?? [], "externalSkips"),
    npmPackagePages: requireReasonEntries(raw.npmPackagePages ?? [], "npmPackagePages"),
    external,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Markdown scanning

const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/;

// Blanks the content (and fences) of fenced code blocks, keeping line numbers intact.
export function maskFences(lines) {
  const masked = [];
  let fence = null;
  for (const line of lines) {
    if (fence) {
      const close = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      masked.push("");
      continue;
    }
    const open = line.match(FENCE_OPEN);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { char: open[1][0], length: open[1].length };
      masked.push("");
      continue;
    }
    masked.push(line);
  }
  return masked;
}

function maskInlineCode(line) {
  return line.replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (match) => " ".repeat(match.length));
}

const INLINE_LINK = /\]\(\s*(<[^<>]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REFERENCE_DEFINITION = /^\s{0,3}\[(?!\^)[^\]]+\]:\s*(<[^>]+>|\S+)/;
const AUTOLINK = /<((?:https?:\/\/|mailto:|tel:)[^>\s]+)>/gi;

export function extractLinks(markdown) {
  const lines = maskFences(markdown.split(/\r?\n/));
  const links = [];
  lines.forEach((rawLine, index) => {
    const line = maskInlineCode(rawLine);
    const lineNumber = index + 1;
    for (const match of line.matchAll(INLINE_LINK)) {
      links.push({ target: unwrapAngle(match[1]), line: lineNumber });
    }
    const definition = line.match(REFERENCE_DEFINITION);
    if (definition) links.push({ target: unwrapAngle(definition[1]), line: lineNumber });
    for (const match of line.matchAll(AUTOLINK)) {
      links.push({ target: match[1], line: lineNumber });
    }
  });
  return links;
}

function unwrapAngle(value) {
  return value.startsWith("<") && value.endsWith(">") ? value.slice(1, -1).trim() : value;
}

function stripHeadingMarkup(text) {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/(^|[^\p{L}\p{N}])_+([^_]+?)_+(?![\p{L}\p{N}])/gu, "$1$2");
}

// GitHub's heading anchor: lower case, drop everything except letters, marks, numbers, "_", "-" and spaces,
// then spaces become hyphens. Repeated headings get -1, -2, ... suffixes.
export function githubSlug(headingText) {
  return stripHeadingMarkup(headingText)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

export function collectAnchors(markdown) {
  const lines = maskFences(markdown.split(/\r?\n/));
  const anchors = new Set();
  const occurrences = new Map();
  const addHeading = (text) => {
    const base = githubSlug(text);
    let slug = base;
    while (occurrences.has(slug)) {
      occurrences.set(base, occurrences.get(base) + 1);
      slug = `${base}-${occurrences.get(base)}`;
    }
    occurrences.set(slug, 0);
    anchors.add(slug);
  };

  lines.forEach((line, index) => {
    const atx = line.match(/^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/);
    if (atx) {
      addHeading(atx[1]);
      return;
    }
    const previous = index > 0 ? lines[index - 1] : "";
    if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(line) && previous.trim() !== "" && !/^\s*(?:[#>|*+-]|\d+[.)])/.test(previous)) {
      addHeading(previous.trim());
    }
    for (const match of line.matchAll(/\b(?:id|name)=["']([^"']+)["']/gi)) {
      anchors.add(match[1].toLowerCase());
    }
  });
  return anchors;
}

function decodeSafely(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isNonRelative(target) {
  return /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/)/.test(target);
}

function splitTarget(target) {
  const hash = target.indexOf("#");
  const fragment = hash >= 0 ? target.slice(hash + 1) : "";
  const withoutFragment = hash >= 0 ? target.slice(0, hash) : target;
  const query = withoutFragment.indexOf("?");
  return { pathPart: query >= 0 ? withoutFragment.slice(0, query) : withoutFragment, fragment };
}

// ---------------------------------------------------------------------------------------------------------------
// links:relative

// Checks against the tracked file list, as GitHub would see the repository: the target must be tracked, spelled
// exactly (case included) and carry its extension, so `[x](target)` does not pass because `target.md` exists.
export function checkRelativeLinks({ markdownFiles, trackedFiles, readText }) {
  const fileSet = new Set(trackedFiles);
  const dirSet = new Set(["."]);
  for (const file of trackedFiles) {
    const parts = file.split("/");
    for (let end = 1; end < parts.length; end += 1) dirSet.add(parts.slice(0, end).join("/"));
  }
  const anchorCache = new Map();
  const anchorsFor = (file) => {
    if (!anchorCache.has(file)) {
      const text = readText(file);
      anchorCache.set(file, text === null ? null : collectAnchors(text));
    }
    return anchorCache.get(file);
  };

  const findings = [];
  for (const file of markdownFiles) {
    const text = readText(file);
    if (text === null) continue;
    for (const { target, line } of extractLinks(text)) {
      if (isNonRelative(target)) continue;
      const { pathPart, fragment } = splitTarget(target);
      if (pathPart === "" || pathPart.includes("{{")) continue;

      const decoded = decodeSafely(pathPart);
      const resolved = decoded.startsWith("/")
        ? path.posix.normalize(decoded.slice(1) || ".")
        : path.posix.normalize(path.posix.join(path.posix.dirname(file), decoded));
      const problem = (reason) => findings.push({ file, line, link: target, reason });

      if (resolved === ".." || resolved.startsWith("../")) {
        problem("link leaves the repository");
        continue;
      }
      const lookup = resolved.replace(/\/$/, "") || ".";
      const wantsDirectory = decoded.endsWith("/");
      const isFile = fileSet.has(lookup);
      const isDir = dirSet.has(lookup);
      if ((wantsDirectory && !isDir) || (!wantsDirectory && !isFile && !isDir)) {
        problem("target is not a tracked path (GitHub returns 404: check spelling, case and the file extension)");
        continue;
      }

      if (fragment && isFile && lookup.endsWith(".md")) {
        const wanted = decodeSafely(fragment).toLowerCase();
        if (/^l\d+(?:c\d+)?(?:-l\d+(?:c\d+)?)?$/.test(wanted)) continue;
        const anchors = anchorsFor(lookup);
        if (anchors && !anchors.has(wanted)) {
          problem(`no heading or anchor "#${fragment}" in ${lookup}`);
        }
      }
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------------------------
// links:external

export function collectExternalLinks({ markdownFiles, readText }) {
  const sources = new Map();
  const invalid = [];
  for (const file of markdownFiles) {
    const text = readText(file);
    if (text === null) continue;
    for (const { target, line } of extractLinks(text)) {
      if (!/^https?:\/\//i.test(target)) continue;
      const hash = target.indexOf("#");
      const url = hash >= 0 ? target.slice(0, hash) : target;
      try {
        new URL(url);
      } catch {
        invalid.push({ file, line, url: target, reason: "not a valid URL" });
        continue;
      }
      if (!sources.has(url)) sources.set(url, []);
      sources.get(url).push({ file, line });
    }
  }
  return { sources, invalid };
}

function describeSources(entries) {
  const [first, ...rest] = entries;
  const more = rest.length > 0 ? ` (+${rest.length} more: ${rest.map((s) => `${s.file}:${s.line}`).join(", ")})` : "";
  return `${first.file}:${first.line}${more}`;
}

const NPM_PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;

// An npm package page is verified with the `npm` fetcher (the package name is capture group 1 of the pattern).
function matchNpmPackage(url, entries) {
  for (const entry of entries) {
    const match = url.match(entry.regex);
    if (match) return { name: decodeSafely(match[1] ?? ""), reason: entry.reason };
  }
  return null;
}

// Classification of a fetcher result (see curlFetcher): returns "ok", "skipped" or "failed" plus a reason.
export function classifyResult(result, url) {
  if (result.kind === "http") {
    if (result.status >= 200 && result.status < 400) return { outcome: "ok", reason: `HTTP ${result.status}` };
    if (result.status === 429 && new URL(url).hostname.toLowerCase().endsWith("learn.microsoft.com")) {
      return { outcome: "skipped", reason: "rate-limited by learn.microsoft.com (HTTP 429)" };
    }
    return { outcome: "failed", reason: `HTTP ${result.status}` };
  }
  if (result.category === "timeout") {
    return { outcome: "skipped", reason: `timed out after retries (${result.detail})` };
  }
  if (result.category === "dns") {
    return { outcome: "failed", reason: `host does not resolve (${result.detail})`, dns: true };
  }
  return { outcome: "failed", reason: `${result.category} error (${result.detail})` };
}

export async function checkExternalLinks({ sources, invalid = [], config, fetchers }) {
  const ok = [];
  const failed = invalid.map((entry) => ({ sources: [{ file: entry.file, line: entry.line }], url: entry.url, reason: entry.reason }));
  const skipped = [];
  const toFetch = [];

  for (const [url, entries] of sources) {
    const pattern = [...config.placeholderUrls, ...config.externalSkips].find((entry) => entry.regex.test(url));
    if (pattern) {
      skipped.push({ sources: entries, url, reason: pattern.reason });
    } else {
      toFetch.push({ url, entries });
    }
  }

  const networkDownReason = `network appears down: control host ${config.external.controlUrl} does not resolve`;
  const probeControl = async () => {
    const result = await fetchers.http(config.external.controlUrl);
    return result.kind === "error" && result.category === "dns";
  };

  if (toFetch.length > 0 && (await probeControl())) {
    for (const { url, entries } of toFetch) skipped.push({ sources: entries, url, reason: networkDownReason });
    return { ok, failed, skipped, networkDown: true };
  }

  let next = 0;
  const worker = async () => {
    while (next < toFetch.length) {
      const { url, entries } = toFetch[next++];
      const npm = matchNpmPackage(url, config.npmPackagePages);
      let result;
      let via = "";
      if (npm && NPM_PACKAGE_NAME.test(npm.name)) {
        result = await fetchers.npm(npm.name);
        via = ` [package "${npm.name}" checked with npm view: ${npm.reason}]`;
      } else if (npm) {
        result = { kind: "http", status: 404 };
        via = ` [invalid npm package name "${npm.name}"]`;
      } else {
        result = await fetchers.http(url);
      }
      const verdict = classifyResult(result, url);
      const record = { sources: entries, url, reason: `${verdict.reason}${via}`, dns: verdict.dns === true };
      if (verdict.outcome === "ok") ok.push(record);
      else if (verdict.outcome === "skipped") skipped.push(record);
      else failed.push(record);
    }
  };
  const workers = Math.max(1, Math.min(config.external.concurrency, toFetch.length));
  await Promise.all(Array.from({ length: workers }, worker));

  // The network may have dropped mid-run: if DNS failures were seen, the control host decides whether they count.
  let networkDown = false;
  if (failed.some((entry) => entry.dns) && (await probeControl())) {
    networkDown = true;
    for (let i = failed.length - 1; i >= 0; i -= 1) {
      if (failed[i].dns) skipped.push({ ...failed.splice(i, 1)[0], reason: networkDownReason });
    }
  }
  return { ok, failed, skipped, networkDown };
}

const CURL_TLS_EXIT_CODES = new Set([35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91]);

// Maps a finished curl run to the fetcher result shape.
export function classifyCurlRun({ exitCode, stdout, stderr }) {
  const detail = (stderr || "").trim().split(/\r?\n/).filter((line) => !/^WARNING:/.test(line)).join(" ").slice(0, 200)
    || `curl exit ${exitCode}`;
  if (exitCode === 0) {
    const status = Number.parseInt(stdout.trim().slice(-3), 10);
    return Number.isFinite(status) ? { kind: "http", status } : { kind: "error", category: "other", detail: "no HTTP status" };
  }
  if (exitCode === 2) {
    throw new DocsCheckError("curl rejected its arguments; curl 7.71.0 or later is required (--retry-all-errors)");
  }
  if (exitCode === 6) return { kind: "error", category: "dns", detail };
  if (exitCode === 28) return { kind: "error", category: "timeout", detail };
  if (exitCode === 7) return { kind: "error", category: "connect", detail };
  if (CURL_TLS_EXIT_CODES.has(exitCode)) return { kind: "error", category: "tls", detail };
  return { kind: "error", category: "other", detail };
}

// Maps a finished `npm view` run to the fetcher result shape.
export function classifyNpmViewRun({ exitCode, stderr }) {
  if (exitCode === 0) return { kind: "http", status: 200 };
  const detail = (stderr || "").trim().split(/\r?\n/).slice(0, 2).join(" ").slice(0, 200) || `npm exit ${exitCode}`;
  if (/\bE404\b|404 Not Found/i.test(stderr)) return { kind: "http", status: 404 };
  if (/ENOTFOUND|EAI_AGAIN/.test(stderr)) return { kind: "error", category: "dns", detail };
  if (/ETIMEDOUT|ESOCKETTIMEDOUT|timed? ?out/i.test(stderr)) return { kind: "error", category: "timeout", detail };
  return { kind: "error", category: "other", detail };
}

// Uses the registry configured for npm (.npmrc), so restricted package feeds keep working (guardrail 12).
export function npmViewFetcher(external) {
  const windows = process.platform === "win32";
  return (name) =>
    new Promise((resolve, reject) => {
      const args = ["view", name, "name", "--fetch-retries", String(external.maxRetries)];
      const options = { stdio: ["ignore", "ignore", "pipe"], timeout: external.maxTimeSeconds * 1000 };
      // npm is npm.cmd on Windows and needs a shell; the name is validated before it reaches this point.
      const child = windows ? spawn(`npm ${args.join(" ")}`, { ...options, shell: true }) : spawn("npm", args, options);
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", (error) => reject(new DocsCheckError(`Cannot run npm: ${error.message}`)));
      child.on("close", (exitCode, signal) => {
        if (signal) resolve({ kind: "error", category: "timeout", detail: `npm view ${name} killed after ${external.maxTimeSeconds}s` });
        else resolve(classifyNpmViewRun({ exitCode: exitCode ?? 1, stderr }));
      });
    });
}

export function curlFetcher(external) {
  const curl = process.platform === "win32" ? "curl.exe" : "curl";
  const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";
  return (url) =>
    new Promise((resolve, reject) => {
      const args = [
        "--silent", "--show-error", "--location", "--max-redirs", "10",
        "--proto", "=http,https", "--proto-redir", "=http,https",
        "--output", nullDevice, "--write-out", "%{http_code}",
        "--connect-timeout", String(external.connectTimeoutSeconds),
        "--max-time", String(external.maxTimeSeconds),
        "--retry", String(external.maxRetries), "--retry-all-errors", "--retry-delay", String(external.retryDelaySeconds),
        "--user-agent", external.userAgent,
        url,
      ];
      const child = spawn(curl, args, { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", (error) => reject(new DocsCheckError(`Cannot run ${curl}: ${error.message}. Install curl 7.71.0 or later.`)));
      child.on("close", (exitCode) => {
        try {
          resolve(classifyCurlRun({ exitCode: exitCode ?? 1, stdout, stderr }));
        } catch (error) {
          reject(error);
        }
      });
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Reporting

function annotationEscape(value) {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function annotate(env, level, entry, message) {
  if (env.GITHUB_ACTIONS !== "true") return "";
  const where = entry.file ? `file=${annotationEscape(entry.file)}${entry.line ? `,line=${entry.line}` : ""}` : "";
  return `::${level} ${where}::${annotationEscape(message)}`;
}

export function reportExternal(result, { env, out, err }) {
  const { ok, failed, skipped, networkDown } = result;
  const total = ok.length + failed.length + skipped.length;
  out(`External link check: ${total} unique URL(s): ${ok.length} ok, ${failed.length} failed, ${skipped.length} skipped.`);

  if (networkDown) {
    const line = "WARNING: the network appears to be down (the control host does not resolve). DNS failures were not counted; re-run when the network is back.";
    out(line);
    if (env.GITHUB_ACTIONS === "true") out(`::warning::${annotationEscape(line)}`);
  }

  if (skipped.length > 0) {
    out(`Skipped, NOT verified (${skipped.length}):`);
    for (const entry of skipped.sort((a, b) => a.url.localeCompare(b.url))) {
      out(`  ${entry.url}\n    reason: ${entry.reason}\n    in: ${describeSources(entry.sources)}`);
      const note = annotate(env, "warning", entry.sources[0], `Link not verified: ${entry.url} (${entry.reason})`);
      if (note) out(note);
    }
  }

  if (failed.length > 0) {
    err(`External link check FAILED (${failed.length}):`);
    for (const entry of failed.sort((a, b) => a.url.localeCompare(b.url))) {
      err(`  ${describeSources(entry.sources)}: ${entry.url} (${entry.reason})`);
      const note = annotate(env, "error", entry.sources[0], `Broken link: ${entry.url} (${entry.reason})`);
      if (note) out(note);
    }
    return EXIT_FINDINGS;
  }
  out("External link check passed.");
  return EXIT_OK;
}

export function reportRelative(findings, fileCount, { env, out, err }) {
  if (findings.length === 0) {
    out(`Relative link check passed (${fileCount} markdown file(s)).`);
    return EXIT_OK;
  }
  err(`Relative link check FAILED: ${findings.length} broken link(s) in ${fileCount} markdown file(s).`);
  for (const finding of findings) {
    err(`  ${finding.file}:${finding.line}: ${finding.link} (${finding.reason})`);
    const note = annotate(env, "error", finding, `Broken link ${finding.link}: ${finding.reason}`);
    if (note) out(note);
  }
  return EXIT_FINDINGS;
}

// ---------------------------------------------------------------------------------------------------------------
// Entry point

function gitOutput(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new DocsCheckError(`git ${args.join(" ")} failed: ${(result.stderr || result.error?.message || "").trim()}`);
  }
  return result.stdout;
}

function runMarkdown({ repoRoot, toolsDir, out }) {
  const toolPackage = path.join(toolsDir, "node_modules", "markdownlint-cli2", "package.json");
  const manifest = path.join(toolsDir, "package.json");
  const installHint = "Run: npm ci --prefix scripts/docs-tools";
  if (!existsSync(toolPackage) || !existsSync(manifest)) {
    throw new DocsCheckError(`markdownlint-cli2 is not installed in ${toolsDir}. ${installHint}`);
  }
  const installed = JSON.parse(readFileSync(toolPackage, "utf8"));
  const pinned = JSON.parse(readFileSync(manifest, "utf8")).devDependencies?.["markdownlint-cli2"];
  if (installed.version !== pinned) {
    throw new DocsCheckError(`Installed markdownlint-cli2 ${installed.version} does not match the pinned ${pinned}. ${installHint}`);
  }
  const bin = typeof installed.bin === "string" ? installed.bin : installed.bin["markdownlint-cli2"];
  out(`markdownlint-cli2 ${installed.version}`);
  const run = spawnSync(process.execPath, [path.join(path.dirname(toolPackage), bin)], { cwd: repoRoot, stdio: "inherit" });
  if (run.error) throw new DocsCheckError(`Cannot run markdownlint-cli2: ${run.error.message}`);
  if (run.status === 0) return EXIT_OK;
  return run.status === 1 ? EXIT_FINDINGS : EXIT_ERROR;
}

function parseArgs(argv) {
  const args = [...argv];
  const options = { toolsDir: DEFAULT_TOOLS_DIR, help: false };
  let mode = null;
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "--tools-dir") {
      const value = args.shift();
      if (!value) throw new DocsCheckError("--tools-dir needs a directory");
      options.toolsDir = path.resolve(value);
    } else if (arg.startsWith("-")) {
      throw new DocsCheckError(`Unknown option: ${arg}`);
    } else if (mode === null) {
      mode = arg;
    } else {
      throw new DocsCheckError(`Unexpected argument: ${arg}`);
    }
  }
  if (!options.help && !MODES.includes(mode)) {
    throw new DocsCheckError(mode === null ? "Missing mode" : `Unknown mode: ${mode}`);
  }
  return { mode, ...options };
}

export async function main(argv, { cwd = process.cwd(), env = process.env, out = console.log, err = console.error, fetchers } = {}) {
  try {
    const { mode, toolsDir, help } = parseArgs(argv);
    if (help) {
      out(USAGE);
      return EXIT_OK;
    }
    const repoRoot = path.resolve(gitOutput(cwd, ["rev-parse", "--show-toplevel"]).trim());

    if (mode === "markdown") {
      loadConfig(repoRoot);
      return runMarkdown({ repoRoot, toolsDir, out });
    }

    const config = loadConfig(repoRoot);
    const trackedFiles = gitOutput(repoRoot, ["ls-files", "-z", "--cached"]).split("\0").filter(Boolean);
    const markdownFiles = trackedFiles.filter((file) => file.endsWith(".md")).filter(config.ignoreFilter);
    const readText = (relativePath) => {
      try {
        return readFileSync(path.join(repoRoot, relativePath), "utf8");
      } catch {
        return null;
      }
    };

    if (mode === "links:relative") {
      const findings = checkRelativeLinks({ markdownFiles, trackedFiles, readText });
      return reportRelative(findings, markdownFiles.length, { env, out, err });
    }

    const { sources, invalid } = collectExternalLinks({ markdownFiles, readText });
    const result = await checkExternalLinks({
      sources,
      invalid,
      config,
      fetchers: fetchers ?? { http: curlFetcher(config.external), npm: npmViewFetcher(config.external) },
    });
    return reportExternal(result, { env, out, err });
  } catch (error) {
    if (!(error instanceof DocsCheckError)) {
      err(`docs-check: unexpected error: ${error?.stack ?? error}`);
      return EXIT_ERROR;
    }
    err(`docs-check: ${error.message}`);
    if (/^(Missing mode|Unknown (mode|option)|Unexpected argument|--tools-dir)/.test(error.message)) err(USAGE);
    return EXIT_ERROR;
  }
}
