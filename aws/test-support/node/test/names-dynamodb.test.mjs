import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryDynamo, UnsupportedExpressionError, classifyCondition, keyConditionObject, matches, parseCondition, parseKeyCondition, parseUpdate, updateIntent } from "../src/dynamodb.mjs";
import { Estate, UnmappedResourceError } from "../src/names.mjs";

test("estate: every logical name has opaque forms that contain ACCOUNT_ID, never a 12-digit number, never the logical name", () => {
  const estate = new Estate();
  assert.equal(estate.url("queue", "bx-validate"), "https://sqs.us-east-1.example.test/ACCOUNT_ID/opaque-bx-validate");
  assert.equal(estate.arn("queue", "bx-validate"), "arn:aws:sqs:us-east-1:ACCOUNT_ID:opaque-bx-validate");
  for (const [kind, logical] of [["queue", "bx-intake"], ["bucket", "bx-landing"], ["table", "bx-records"], ["function", "bx-notify-sender"], ["secret", "bx/partner-api"], ["topic", "bx-batch-status"]]) {
    for (const value of [estate.name(kind, logical), estate.arn(kind, logical), estate.forms(kind, logical).url].filter(Boolean)) {
      assert.notEqual(value, logical);
      assert.doesNotMatch(value, /\d{12}/);
      assert.equal(estate.resolve(kind, value), logical, `${value} resolves to ${logical}`);
    }
  }
});

test("estate: a logical name or an unknown value is refused (hazard H10)", () => {
  const estate = new Estate();
  assert.throws(() => estate.resolve("queue", "bx-validate", "SQS QueueUrl"), (e) => e instanceof UnmappedResourceError && /logical queue name.*H10/.test(e.message));
  assert.throws(() => estate.resolve("queue", "https://sqs.us-east-1.example.test/ACCOUNT_ID/other"), /can't map/);
  assert.throws(() => estate.resolve("queue", undefined), UnmappedResourceError);
  assert.throws(() => estate.resolve("bucket", estate.url("queue", "bx-validate")), /can't map/, "a queue URL isn't a bucket");
});

test("estate: an alias may not equal a logical name or look like an account number", () => {
  const estate = new Estate();
  assert.throws(() => estate.alias("queue", "bx-validate", "bx-intake"), /equals a logical name/);
  assert.throws(() => estate.alias("queue", "bx-validate", `arn:aws:sqs:us-east-1:${["1234", "56789012"].join("")}:q`), /12-digit/);
  estate.alias("queue", "bx-validate", "arn:aws:sqs:us-east-1:ACCOUNT_ID:custom");
  assert.equal(estate.resolve("queue", "arn:aws:sqs:us-east-1:ACCOUNT_ID:custom"), "bx-validate");
});

const names = { "#s": "status" };

test("conditions: not_exists, version and status are classified; anything else is refused", () => {
  const classify = (expr, values = {}) => classifyCondition(parseCondition(expr, names, values), "bx-batches");
  assert.deepEqual(classify("attribute_not_exists(batchId)"), { type: "not_exists" });
  assert.deepEqual(classify("version = :v", { ":v": 4 }), { type: "version_equals", expectedVersion: 4 });
  assert.deepEqual(classify("#s = :s AND attribute_exists(batchId)", { ":s": "VALIDATED" }), { type: "status_equals", expectedStatus: "VALIDATED" });
  assert.throws(() => classify("version < :v", { ":v": 4 }), /must be/);
  assert.throws(() => classify("attribute_not_exists(status)"), /must be/);
  assert.throws(() => parseCondition("begins_with(batchId, :p)"), UnsupportedExpressionError);
  assert.throws(() => parseCondition("a = :a OR b = :b", {}, { ":a": 1, ":b": 2 }), UnsupportedExpressionError);
  assert.throws(() => parseCondition("#x = :a", {}, { ":a": 1 }), /ExpressionAttributeNames/);
});

test("updates: SET and ADD become an intent of assigned values and increments", () => {
  const ops = parseUpdate("SET #s = :s, updatedAt = :t, version = version + :one ADD partsValidated :one", names, { ":s": "VALIDATED", ":t": "x", ":one": 1 });
  assert.deepEqual(updateIntent(ops), { set: { status: "VALIDATED", updatedAt: "x" }, increment: { version: 1, partsValidated: 1 } });
  assert.deepEqual(updateIntent(parseUpdate("SET c = c - :n", {}, { ":n": 2 })), { increment: { c: -2 } });
  for (const bad of ["REMOVE a", "SET a = if_not_exists(a, :v)", "SET a = b + :v", "SET a = :v, a = :v", "SET partsValidated = partsValidated + :s", "garbage"]) {
    assert.throws(() => updateIntent(parseUpdate(bad, {}, { ":v": 1, ":s": "x" })), UnsupportedExpressionError, bad);
  }
});

test("key conditions: a range test on the sort key is part of the key", () => {
  const key = keyConditionObject(parseKeyCondition("#s = :s AND updatedAt < :t", names, { ":s": "RELEASED", ":t": "T" }));
  assert.deepEqual(key, { status: "RELEASED", updatedAt: { before: "T" } });
  assert.deepEqual(keyConditionObject(parseKeyCondition("a = :a AND b >= :b AND b < :c", {}, { ":a": 1, ":b": 2, ":c": 3 })), { a: 1, b: { atOrAfter: 2, before: 3 } });
  assert.throws(() => parseKeyCondition("begins_with(a, :a)", {}, { ":a": 1 }), UnsupportedExpressionError);
  assert.throws(() => keyConditionObject(parseKeyCondition("a = :a AND a = :b", {}, { ":a": 1, ":b": 2 })), /twice/);
});

test("the double: conditional put, version-checked update, counters, upsert", () => {
  const db = new InMemoryDynamo();
  const notExists = parseCondition("attribute_not_exists(batchId)");
  assert.equal(db.put("bx-batches", { batchId: "b1", status: "RECEIVED", version: 0 }, notExists).applied, true);
  assert.equal(db.put("bx-batches", { batchId: "b1", status: "OTHER" }, notExists).applied, false, "a create over an existing item fails");
  const bump = parseUpdate("SET #s = :s, version = version + :one", names, { ":s": "VALIDATED", ":one": 1 });
  assert.equal(db.update("bx-batches", { batchId: "b1" }, bump, parseCondition("version = :v", {}, { ":v": 1 })).applied, false);
  assert.equal(db.update("bx-batches", { batchId: "b1" }, bump, parseCondition("version = :v", {}, { ":v": 0 })).applied, true);
  assert.deepEqual(db.get("bx-batches", { batchId: "b1" }), { batchId: "b1", status: "VALIDATED", version: 1 });
  db.update("bx-batches", { batchId: "b2" }, parseUpdate("ADD partsValidated :n", {}, { ":n": 2 }));
  assert.equal(db.get("bx-batches", { batchId: "b2" }).partsValidated, 2, "an update upserts, and a missing counter starts at zero");
  assert.equal(matches(parseCondition("attribute_exists(batchId)"), undefined), false);
});

test("the double: status-index queries page by size and follow the last evaluated key", () => {
  const db = new InMemoryDynamo({ pageSize: 2 });
  db.seed("bx-batches", ["a", "b", "c", "d", "e"].map((id, i) => ({ batchId: id, status: i === 4 ? "RECEIVED" : "RELEASED", updatedAt: `2026-12-1${i}T00:00:00Z`, version: 0 })));
  const atoms = parseKeyCondition("#s = :s AND updatedAt < :t", names, { ":s": "RELEASED", ":t": "2026-12-13T00:00:00Z" });
  const first = db.query("bx-batches", "status-index", atoms);
  assert.deepEqual(first.items.map((i) => i.batchId), ["a", "b"]);
  assert.ok(first.lastKey);
  const second = db.query("bx-batches", "status-index", atoms, { startKey: first.lastKey });
  assert.deepEqual(second.items.map((i) => i.batchId), ["c"]);
  assert.equal(second.lastKey, undefined);
  assert.equal(db.query("bx-batches", "status-index", atoms, { limit: 1 }).items.length, 1);
  assert.throws(() => db.query("bx-records", "status-index", atoms), /no index/);
  assert.throws(() => db.query("bx-batches", "status-index", atoms, { startKey: { batchId: "zz" } }), /starting key/);
});

test("the double: batch writes can leave items unprocessed, round by round", () => {
  const db = new InMemoryDynamo().leaveUnprocessed("bx-records", [2, 1]);
  const items = ["r1", "r2", "r3", "r4"].map((recordId) => ({ batchId: "b", recordId }));
  const round1 = db.batchPut("bx-records", items);
  assert.deepEqual(round1.unprocessed.map((i) => i.recordId), ["r3", "r4"]);
  const round2 = db.batchPut("bx-records", round1.unprocessed);
  assert.deepEqual(round2.unprocessed.map((i) => i.recordId), ["r4"]);
  assert.equal(db.batchPut("bx-records", round2.unprocessed).unprocessed.length, 0);
  assert.equal(db.items("bx-records").length, 4);
});
