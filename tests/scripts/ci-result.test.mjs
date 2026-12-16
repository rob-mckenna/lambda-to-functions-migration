import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { REQUIRED_JOBS, evaluate } from "../../scripts/ci-result.mjs";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "ci-result.mjs");

function allSucceeded(overrides = {}) {
  const needs = {};
  for (const name of REQUIRED_JOBS) needs[name] = { result: "success", outputs: {} };
  needs["devcontainer-changes"].outputs = { run: "true" };
  return { ...needs, ...overrides };
}

test("passes when every required job succeeded", () => {
  assert.equal(evaluate(allSucceeded(), "pull_request").ok, true);
});

test("fails on failure and cancellation", () => {
  assert.equal(evaluate(allSucceeded({ "node-tests": { result: "failure" } }), "push").ok, false);
  assert.equal(evaluate(allSucceeded({ terraform: { result: "cancelled" } }), "push").ok, false);
});

test("rejects an unexpected skip of every blocking job", () => {
  for (const name of REQUIRED_JOBS.filter((job) => job !== "devcontainer" && job !== "links-external")) {
    const verdict = evaluate(allSucceeded({ [name]: { result: "skipped" } }), "pull_request");
    assert.equal(verdict.ok, false, `${name} skipped must fail`);
  }
});

test("rejects a job missing from needs and an unknown job that did not succeed", () => {
  const needs = allSucceeded();
  delete needs["check-agnostic"];
  assert.equal(evaluate(needs, "push").ok, false);
  assert.equal(evaluate(allSucceeded({ "new-job": { result: "skipped" } }), "push").ok, false);
});

test("allows the dev-container skip only when the change detection succeeded and said false", () => {
  const unchanged = { "devcontainer-changes": { result: "success", outputs: { run: "false" } }, devcontainer: { result: "skipped" } };
  assert.equal(evaluate(allSucceeded({ ...unchanged, "links-external": { result: "skipped" } }), "pull_request").ok, true);

  const changed = { ...unchanged, "devcontainer-changes": { result: "success", outputs: { run: "true" } } };
  assert.equal(evaluate(allSucceeded({ ...changed, "links-external": { result: "skipped" } }), "pull_request").ok, false);

  for (const detection of [{ result: "failure", outputs: {} }, { result: "success", outputs: {} }, { result: "skipped", outputs: { run: "false" } }]) {
    const verdict = evaluate(allSucceeded({ "devcontainer-changes": detection, devcontainer: { result: "skipped" }, "links-external": { result: "skipped" } }), "pull_request");
    assert.equal(verdict.ok, false, JSON.stringify(detection));
  }
});

test("allows the external link skip only outside schedule and dispatch", () => {
  const skipped = allSucceeded({ "links-external": { result: "skipped" } });
  for (const event of ["pull_request", "push", "release"]) assert.equal(evaluate(skipped, event).ok, true, event);
  for (const event of ["schedule", "workflow_dispatch"]) assert.equal(evaluate(skipped, event).ok, false, event);
});

test("the CLI exits 0 on success, 1 on an unexpected skip and 2 on unusable input", () => {
  const run = (needs, env = {}) =>
    spawnSync(process.execPath, [cli], { encoding: "utf8", env: { ...process.env, NEEDS: needs, EVENT_NAME: "pull_request", ...env } });

  assert.equal(run(JSON.stringify(allSucceeded())).status, 0);
  const skipped = run(JSON.stringify(allSucceeded({ "link-check": { result: "skipped" } })));
  assert.equal(skipped.status, 1);
  assert.match(skipped.stdout, /link-check ended as "skipped"/);
  assert.equal(run("not json").status, 2);
  assert.equal(run("[]").status, 2);
});
