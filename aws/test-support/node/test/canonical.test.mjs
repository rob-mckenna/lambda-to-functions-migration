import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { NotJsonError, canon, canonicalString, contentDigest, readBody } from "../src/canonical.mjs";
import { Numberer, Tokenizer, reduceMarks } from "../src/tokens.mjs";

test("canonical JSON sorts keys, rounds to 6 places and keeps integers", () => {
  assert.equal(canonicalString({ b: 1, a: { d: 0.1234567891, c: [3, 2.5] } }), '{"a":{"c":[3,2.5],"d":0.123457},"b":1}');
  assert.equal(canonicalString({ a: undefined, b: -0 }), '{"b":0}');
});

test("canonical JSON refuses what the golden file can't hold", () => {
  assert.throws(() => canon(NaN), NotJsonError);
  assert.throws(() => canon({ a: Infinity }), NotJsonError);
  assert.throws(() => canon(1e21), /exponent/);
  assert.throws(() => canon(new Date()), /Date isn't JSON/);
  assert.throws(() => canon({ a: () => 1 }), NotJsonError);
});

test("content digest: UTF-8 bytes with LF line ends, line count, sha256", () => {
  const lf = contentDigest(Buffer.from("a\nb\n"));
  assert.deepEqual(lf, { byteLength: 4, lineCount: 2, sha256: createHash("sha256").update("a\nb\n").digest("hex") });
  assert.deepEqual(contentDigest(Buffer.from("a\r\nb\r\n")), lf, "CRLF is normalized to LF first");
  assert.equal(contentDigest(Buffer.from("a\nb")).lineCount, 2, "a last line without a line end still counts");
  assert.deepEqual(contentDigest(Buffer.from("")), { byteLength: 0, lineCount: 0, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" });
  assert.equal(contentDigest(Buffer.from("é\n")).byteLength, 3, "bytes are UTF-8");
  assert.throws(() => contentDigest(Buffer.from([0xff, 0xfe])), TypeError);
});

test("readBody reads strings, bytes and async iterables", async () => {
  assert.equal((await readBody("héllo")).toString("utf8"), "héllo");
  assert.equal((await readBody(new Uint8Array([104, 105]))).toString(), "hi");
  async function* chunks() { yield Buffer.from("ab"); yield "cd"; }
  assert.equal((await readBody(chunks())).toString(), "abcd");
  await assert.rejects(() => readBody(42), NotJsonError);
});

test("tokens: marks reduce to their kind for sorting and are numbered by first appearance", () => {
  const tokens = new Tokenizer().literal("BATCH_ID", "B-9").literal("BATCH_ID", "B-3").pattern("TIMESTAMP", /\d{4}-\d{2}-\d{2}T[\d:]+Z/);
  const marked = tokens.mark({ k: "B-9/x", list: ["B-3", "at 2026-12-17T00:30:00Z", "B-9"], "B-3": 1 });
  assert.equal(reduceMarks(marked.k), "<BATCH_ID>/x");
  const numbered = new Numberer().visit(marked);
  assert.deepEqual(numbered, { k: "<BATCH_ID:1>/x", list: ["<BATCH_ID:2>", "at <TIMESTAMP:1>", "<BATCH_ID:1>"], "<BATCH_ID:2>": 1 });
});

test("tokens: the longest literal wins, and a literal inside a token isn't marked twice", () => {
  const tokens = new Tokenizer().literal("BATCH_ID", "B-1").literal("BATCH_ID", "B-10");
  const numbered = new Numberer().visit(tokens.mark("B-10 and B-1"));
  assert.equal(numbered, "<BATCH_ID:1> and <BATCH_ID:2>");
});

test("tokens: only the known kinds are accepted", () => {
  assert.throws(() => new Tokenizer().literal("ACCOUNT", "x"), /unknown token kind/);
  assert.throws(() => new Tokenizer().literal("BATCH_ID", ""), /non-empty/);
});
