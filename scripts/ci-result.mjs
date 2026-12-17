#!/usr/bin/env node
// Aggregates the `needs` results of the `CI result` job in .github/workflows/ci.yml. Fails closed: every job in
// REQUIRED_JOBS must be present and must have succeeded, except for the two designed skips below.
// Input: NEEDS (the toJSON(needs) context) and EVENT_NAME (github.event_name) in the environment.
// Exit codes: 0 every required job passed, 1 a required job did not pass, 2 unusable input.

import { fileURLToPath } from "node:url";

export const REQUIRED_JOBS = [
  "node-tests",
  "hook-tests",
  "java-tests",
  "generator-determinism",
  "markdown-lint",
  "link-check",
  "check-agnostic",
  "npm-registry-hosts",
  "terraform",
  "devcontainer-changes",
  "devcontainer",
  "links-external",
];

const EXTERNAL_LINK_EVENTS = new Set(["schedule", "workflow_dispatch"]);

// The only skips that are by design. Each returns a reason when the skip is allowed and "" when it is not.
const DESIGNED_SKIPS = {
  // Skipped only when the change detection itself succeeded and said `false`; an empty or missing output is not enough.
  devcontainer: (needs) =>
    needs["devcontainer-changes"]?.result === "success" && needs["devcontainer-changes"]?.outputs?.run === "false"
      ? "no change under .devcontainer/ on this event"
      : "",
  // Weekly and on demand only; on pull requests, pushes and releases it never runs.
  "links-external": (_needs, eventName) =>
    EXTERNAL_LINK_EVENTS.has(eventName) ? "" : "the external link check runs only on schedule and dispatch",
};

export function evaluate(needs, eventName) {
  const lines = [];
  const errors = [];
  const names = [...new Set([...REQUIRED_JOBS, ...Object.keys(needs)])];

  for (const name of names) {
    const entry = needs[name];
    if (entry === undefined) {
      lines.push(`${name}: MISSING`);
      errors.push(`${name} is required but is not in the needs list.`);
      continue;
    }
    const result = String(entry.result);
    if (result === "success") {
      lines.push(`${name}: success`);
    } else if (result === "skipped" && DESIGNED_SKIPS[name]?.(needs, eventName)) {
      lines.push(`${name}: skipped (designed: ${DESIGNED_SKIPS[name](needs, eventName)})`);
    } else {
      lines.push(`${name}: ${result}`);
      errors.push(`${name} ended as "${result}"; only "success" or a designed skip passes.`);
    }
  }
  return { ok: errors.length === 0, lines, errors };
}

export function main(env = process.env, out = process.stdout, err = process.stderr) {
  let needs;
  try {
    needs = JSON.parse(env.NEEDS ?? "");
  } catch {
    err.write("::error title=CI::NEEDS is missing or is not valid JSON.\n");
    return 2;
  }
  if (needs === null || typeof needs !== "object" || Array.isArray(needs)) {
    err.write("::error title=CI::NEEDS must be a JSON object keyed by job id.\n");
    return 2;
  }

  const { ok, lines, errors } = evaluate(needs, env.EVENT_NAME ?? "");
  out.write(`${lines.join("\n")}\n`);
  if (!ok) {
    for (const message of errors) out.write(`::error title=CI::${message}\n`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
