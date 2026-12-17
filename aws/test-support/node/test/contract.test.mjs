import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { CATALOGUE, EFFECT_KINDS, INPUT_IDS, SORT_IDENTITY, goldenProblems, leaks, sortKey } from "../src/contract.mjs";
import { duplicateDelivery, malformedTrailer } from "./support/scenarios.mjs";

test("the catalogue is read from tests/scenarios.md: eight scenarios, functions in the documented order", () => {
  assert.deepEqual(Object.keys(CATALOGUE), ["happy-path", "malformed-trailer", "duplicate-delivery", "poison-record", "partner-timeout", "stuck-batch", "ttl-purge", "concurrent-last-part"]);
  assert.deepEqual(CATALOGUE["stuck-batch"], ["bx-status-reconciler", "bx-notify-sender"]);
  assert.equal(INPUT_IDS.length, 25);
});

test("effect kinds and sort identities are read from the golden README", () => {
  assert.deepEqual(EFFECT_KINDS, ["object.put", "message.send", "event.publish", "item.write", "item.query", "secret.read", "http.call", "handoff.send", "metric.emit", "log.entry"]);
  assert.deepEqual(SORT_IDENTITY["item.query"], ["table", "index", "key"]);
  assert.deepEqual(SORT_IDENTITY["log.entry"], []);
  assert.ok(sortKey({ kind: "object.put", store: "b", key: "k" })[0] < sortKey({ kind: "log.entry", level: "INFO", message: "m" })[0]);
});

test("the golden-file contract rejects effects out of canonical order and values that leak identifiers", async () => {
  const accountId = ["1234", "56789012"].join("");
  const { document } = await malformedTrailer();
  const duplicate = await duplicateDelivery();
  assert.deepEqual(goldenProblems(document, true), []);

  const reordered = structuredClone(duplicate.document);
  reordered.functions["bx-intake-splitter"].invocations[0].effects.reverse();
  assert.ok(goldenProblems(reordered, true).length > 0, "a reversed effect list is not canonical");

  const leaking = structuredClone(document);
  leaking.functions["bx-intake-splitter"].invocations[0].effects[0].attributes.receivedAt = `arn:aws:sqs:us-east-1:${accountId}:q`;
  assert.ok(goldenProblems(leaking, true).length > 0);
  assert.ok(leaks(`account ${accountId}`).length > 0);
  assert.deepEqual(leaks("ACCOUNT_ID"), []);

  const partial = structuredClone(document);
  delete partial.functions["bx-intake-splitter"];
  assert.ok(goldenProblems(partial, true).length > 0);
});

test("the fixtures directory is checked in and names every fixture once", () => {
  const dir = new URL("../../fixtures/", import.meta.url);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["duplicate-delivery.json", "malformed-trailer.json", "stuck-batch.json"]);
});
