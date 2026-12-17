import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { generate } from "../../data/generate.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const goldenDir = path.join(root, "tests", "golden");
const schema = JSON.parse(fs.readFileSync(path.join(goldenDir, "schema.json"), "utf8"));
const scenariosText = fs.readFileSync(path.join(root, "tests", "scenarios.md"), "utf8");

const SCENARIOS = [
  "happy-path",
  "malformed-trailer",
  "duplicate-delivery",
  "poison-record",
  "partner-timeout",
  "stuck-batch",
  "ttl-purge",
  "concurrent-last-part",
];
const FUNCTIONS = [
  "bx-intake-splitter",
  "bx-record-validator",
  "bx-status-publisher",
  "bx-release-router",
  "bx-notify-sender",
  "bx-status-reconciler",
];
const HAZARDS = Array.from({ length: 13 }, (_, i) => `H${String(i + 1).padStart(2, "0")}`);

// The golden-file capture issue (#30) commits all eight golden files and sets this to true in the same change, so a
// missing file fails from then on.
const REQUIRE_EVERY_SCENARIO_FILE = false;

// A small JSON Schema validator for exactly the keywords schema.json uses. An unsupported keyword throws, so the
// schema can't grow a constraint that this test silently ignores.
const ANNOTATIONS = new Set(["$schema", "title", "description", "$defs", "$comment"]);

function resolveRef(ref) {
  assert.match(ref, /^#\/\$defs\/[A-Za-z]+$/, `unsupported $ref ${ref}`);
  const target = schema.$defs[ref.slice("#/$defs/".length)];
  assert.ok(target, `unresolved $ref ${ref}`);
  return target;
}

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function check(sch, value, at, errors) {
  const fail = (message) => errors.push(`${at || "/"}: ${message}`);
  if (typeof sch === "boolean") {
    if (!sch) fail("not allowed");
    return;
  }
  for (const [keyword, arg] of Object.entries(sch)) {
    if (ANNOTATIONS.has(keyword)) continue;
    switch (keyword) {
      case "$ref":
        check(resolveRef(arg), value, at, errors);
        break;
      case "type": {
        const actual = typeOf(value);
        if (!(actual === arg || (arg === "number" && actual === "integer"))) fail(`expected ${arg}, got ${actual}`);
        break;
      }
      case "enum":
        if (!arg.some((item) => JSON.stringify(item) === JSON.stringify(value))) fail(`${JSON.stringify(value)} not in enum`);
        break;
      case "const":
        if (JSON.stringify(arg) !== JSON.stringify(value)) fail(`expected ${JSON.stringify(arg)}`);
        break;
      case "pattern":
        if (typeof value === "string" && !new RegExp(arg).test(value)) fail(`"${value}" doesn't match ${arg}`);
        break;
      case "minLength":
        if (typeof value === "string" && value.length < arg) fail("too short");
        break;
      case "minimum":
        if (typeof value === "number" && value < arg) fail(`below ${arg}`);
        break;
      case "minItems":
        if (Array.isArray(value) && value.length < arg) fail(`fewer than ${arg} items`);
        break;
      case "minProperties":
        if (typeOf(value) === "object" && Object.keys(value).length < arg) fail(`fewer than ${arg} properties`);
        break;
      case "required":
        if (typeOf(value) === "object") for (const name of arg) if (!(name in value)) fail(`missing ${name}`);
        break;
      case "properties":
        if (typeOf(value) === "object") {
          for (const [name, sub] of Object.entries(arg)) if (name in value) check(sub, value[name], `${at}/${name}`, errors);
        }
        break;
      case "additionalProperties":
        if (typeOf(value) === "object") {
          for (const name of Object.keys(value)) {
            if (name in (sch.properties ?? {})) continue;
            if (arg === false) fail(`unexpected property ${name}`);
            else if (arg !== true) check(arg, value[name], `${at}/${name}`, errors);
          }
        }
        break;
      case "propertyNames":
        if (typeOf(value) === "object") for (const name of Object.keys(value)) check(arg, name, `${at}/${name}`, errors);
        break;
      case "items":
        if (Array.isArray(value)) value.forEach((item, i) => check(arg, item, `${at}/${i}`, errors));
        break;
      case "oneOf": {
        const matches = arg.filter((sub) => {
          const inner = [];
          check(sub, value, at, inner);
          return inner.length === 0;
        });
        if (matches.length !== 1) fail(`matches ${matches.length} of ${arg.length} oneOf branches`);
        break;
      }
      case "allOf":
        for (const sub of arg) check(sub, value, at, errors);
        break;
      case "if": {
        const inner = [];
        check(arg, value, at, inner);
        const branch = inner.length === 0 ? sch.then : sch.else;
        if (branch) check(branch, value, at, errors);
        break;
      }
      case "then":
      case "else":
        break;
      default:
        assert.fail(`schema.json uses keyword "${keyword}", which this test's validator doesn't support`);
    }
  }
}

function validate(doc) {
  const errors = [];
  check(schema, doc, "", errors);
  return errors;
}

function sectionBetween(heading, nextHeading) {
  const start = scenariosText.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `scenarios.md has no "${heading}" section`);
  const end = nextHeading ? scenariosText.indexOf(`\n${nextHeading}`, start + 1) : scenariosText.length;
  return scenariosText.slice(start, end === -1 ? scenariosText.length : end);
}

function tableRows(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("|") && !/^\|[-| ]+\|$/.test(line))
    .map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()))
    .slice(1);
}

function names(cell) {
  return [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

const catalogue = tableRows(sectionBetween("## Scenario catalogue", "## Hazard matrix")).map(([id, name, fns, golden]) => ({
  id: names(id)[0],
  name,
  functions: names(fns),
  golden: names(golden)[0],
}));

const hazards = tableRows(sectionBetween("## Hazard matrix", "## Scenarios and inputs")).map(
  ([id, text, scenarios, fns, status, notes]) => ({ id: names(id)[0], text, scenarios: names(scenarios), functions: names(fns), status, notes }),
);

const inputs = [];
for (const match of scenariosText.matchAll(/^\| `([^`]+\/[^`]+\/[0-9]{2})` \| `([^`]+)` \|/gm)) {
  inputs.push({ id: match[1], function: match[2] });
}

const goldenReadme = fs.readFileSync(path.join(goldenDir, "README.md"), "utf8");
const readmeEffectRows = tableRows(goldenReadme.slice(goldenReadme.indexOf("\n## Effects\n"), goldenReadme.indexOf("\n## Parity rules")));
const EFFECT_KINDS = readmeEffectRows.map((row) => names(row[0])[0]);
const sortIdentity = Object.fromEntries(
  tableRows(goldenReadme.slice(goldenReadme.indexOf("| `kind` | Sort identity |"), goldenReadme.indexOf("\n## Checks"))).map(
    (row) => [names(row[0])[0], row[1].startsWith("none") ? [] : names(row[1])],
  ),
);

test("catalogue lists exactly the eight scenarios, known functions and the golden file path", () => {
  assert.deepEqual(catalogue.map((s) => s.id), SCENARIOS);
  for (const scenario of catalogue) {
    assert.ok(scenario.functions.length > 0, `${scenario.id} touches no function`);
    for (const fn of scenario.functions) assert.ok(FUNCTIONS.includes(fn), `${scenario.id} lists unknown function ${fn}`);
    assert.equal(scenario.golden, `tests/golden/${scenario.id}.json`);
  }
  for (const fn of FUNCTIONS) assert.ok(catalogue.some((s) => s.functions.includes(fn)), `${fn} is in no scenario`);
});

test("hazard matrix covers H01 to H13 once each, with known scenarios and functions", () => {
  assert.deepEqual(hazards.map((h) => h.id), HAZARDS);
  for (const hazard of hazards) {
    assert.ok(hazard.scenarios.length > 0 && hazard.functions.length > 0, `${hazard.id} needs a scenario and a function`);
    for (const id of hazard.scenarios) assert.ok(SCENARIOS.includes(id), `${hazard.id} lists unknown scenario ${id}`);
    for (const fn of hazard.functions) assert.ok(FUNCTIONS.includes(fn), `${hazard.id} lists unknown function ${fn}`);
    assert.ok(["Covered", "Partial"].includes(hazard.status), `${hazard.id} has status "${hazard.status}"`);
    if (hazard.status === "Partial") assert.ok(hazard.notes.length > 40, `${hazard.id} is Partial without saying what isn't covered`);
    for (const fn of hazard.functions) {
      const touching = hazard.scenarios.filter((id) => catalogue.find((s) => s.id === id).functions.includes(fn));
      assert.ok(touching.length > 0, `${hazard.id}: none of its scenarios touches ${fn}`);
    }
    for (const id of hazard.scenarios) {
      const touched = catalogue.find((s) => s.id === id).functions;
      assert.ok(hazard.functions.some((fn) => touched.includes(fn)), `${hazard.id}: scenario ${id} touches none of its functions`);
    }
  }
});

test("hazard matrix: every Partial hazard cites the issue that owns its deferred check", () => {
  for (const hazard of hazards.filter((h) => h.status === "Partial")) {
    assert.match(hazard.notes, /#\d+/, `${hazard.id} is Partial without an owning issue`);
  }
});

test("the Azure counterparts section has one row for each of H01 to H13", () => {
  const rows = tableRows(sectionBetween("## Azure counterparts", "## Checks"));
  assert.deepEqual(rows.map((r) => names(r[0])[0]), HAZARDS);
  for (const row of rows) assert.ok(row.every((cell) => cell.length > 0), `${row[0]} has an empty cell`);
});

test("the design decisions section records DP-1 to DP-6, and the four bodies and their shared fields", () => {
  const section = sectionBetween("## Design decisions", "## Azure counterparts");
  const decisions = tableRows(section).filter((r) => /^DP-\d$/.test(r[0]));
  assert.deepEqual(decisions.map((r) => r[0]), ["DP-1", "DP-2", "DP-3", "DP-4", "DP-5", "DP-6"]);
  for (const row of decisions) assert.ok(row.every((cell) => cell.length > 0), `${row[0]} has an empty cell`);
  const bodies = tableRows(section).filter((r) => /^(Part message|Batch status event|Release manifest|Notify payload)$/.test(r[0]));
  assert.equal(bodies.length, 4);
  assert.match(section, /Fields besides `schemaVersion` and `batchId`/);
  assert.match(bodies.find((r) => r[0] === "Notify payload")[2], /idempotencyKey/);
});

test("every input id names its scenario's function, and each touched function has inputs numbered from 01", () => {
  assert.ok(inputs.length > 0);
  for (const input of inputs) {
    const [scenarioId, fn, nn] = input.id.split("/");
    const scenario = catalogue.find((s) => s.id === scenarioId);
    assert.ok(scenario, `input ${input.id} names unknown scenario`);
    assert.equal(fn, input.function, `input ${input.id} is listed under ${input.function}`);
    assert.ok(scenario.functions.includes(fn), `input ${input.id}: ${scenarioId} doesn't touch ${fn}`);
    assert.match(nn, /^[0-9]{2}$/);
  }
  for (const scenario of catalogue) {
    for (const fn of scenario.functions) {
      const numbers = inputs.filter((i) => i.id.startsWith(`${scenario.id}/${fn}/`)).map((i) => Number(i.id.split("/")[2]));
      assert.ok(numbers.length > 0, `${scenario.id} has no input for ${fn}`);
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), `${scenario.id}/${fn} inputs aren't 01, 02, ...`);
    }
  }
});

test("the happy-path file has all three record types, so the splitter writes three parts", () => {
  const lines = generate({ seed: 42, records: 10 }).trimEnd().split("\n");
  const trailer = lines.at(-1);
  assert.equal(trailer, "T|10|5|4|1|52435");
  assert.ok(scenariosText.includes("node data/generate.mjs --seed 42 --records 10"));
  assert.ok(scenariosText.includes(`\`${trailer}\``));
});

test("schema parses, and its scenario list and per-scenario sections match the catalogue", () => {
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.deepEqual(schema.properties.scenario.enum, SCENARIOS);
  assert.deepEqual(Object.keys(schema.properties.functions.properties), FUNCTIONS);
  assert.equal(schema.allOf.length, SCENARIOS.length);
  for (const rule of schema.allOf) {
    const id = rule.if.properties.scenario.const;
    const section = rule.then.properties.functions;
    const expected = catalogue.find((s) => s.id === id).functions;
    assert.deepEqual([...section.required].sort(), [...expected].sort(), `${id}: required sections differ from the catalogue`);
    assert.deepEqual([...section.propertyNames.enum].sort(), [...expected].sort(), `${id}: allowed sections differ from the catalogue`);
  }
  assert.ok(validate({ schemaVersion: 1, scenario: "ttl-purge", functions: {} }).length > 0);
});

const publish = { kind: "event.publish", topic: "bx-batch-status", eventType: "batch.status.changed", attributes: { status: "PURGED" }, body: {} };
const sectionOf = (...effects) => ({ invocations: [{ input: "ttl-purge/bx-status-publisher/01", result: { type: "success" }, effects }] });
const ttlPurge = () => ({
  schemaVersion: 1,
  scenario: "ttl-purge",
  functions: { "bx-status-publisher": sectionOf(publish) },
});

const stuckDoc = () => ({
  schemaVersion: 1,
  scenario: "stuck-batch",
  functions: {
    "bx-status-reconciler": {
      invocations: [
        {
          input: "stuck-batch/bx-status-reconciler/01",
          result: { type: "success" },
          effects: [
            { kind: "item.write", table: "bx-batches", operation: "update", key: { batchId: "b" }, condition: { type: "version_equals", expectedVersion: 1 }, outcome: "condition-failed", attributes: { set: { status: "RELEASED" }, increment: { version: 1 } } },
            { kind: "item.query", table: "bx-batches", index: "status-index", key: { status: "RELEASED" }, pages: 2, itemCount: 3 },
            { kind: "handoff.send", target: "bx-notify-sender", mode: "sync", payload: {}, response: { receiptId: "<RECEIPT_ID:1>" } },
            { kind: "metric.emit", namespace: "n", name: "m", unit: "Count", value: 1.5 },
          ],
        },
      ],
    },
    "bx-notify-sender": {
      invocations: [
        {
          input: "stuck-batch/bx-notify-sender/01",
          result: { type: "error", errorType: "PartnerTimeout" },
          effects: [
            { kind: "object.put", store: "bx-staged", key: "b/part-new", content: { byteLength: 1, lineCount: 1, sha256: "0".repeat(64) } },
            { kind: "message.send", queue: "bx-validate", body: {} },
            { kind: "item.write", table: "bx-batches", operation: "update", key: { batchId: "b" }, condition: { type: "version_equals", expectedVersion: 1 }, outcome: "condition-failed", attributes: { set: { status: "NOTIFIED" } } },
            { kind: "item.write", table: "bx-records", operation: "batch-put", key: { batchId: "b" }, outcome: "applied", items: [{ recordId: "r1" }, { recordId: "r2" }] },
            { kind: "secret.read", secretId: "bx/partner-api" },
            { kind: "http.call", target: "partner-api", method: "POST", path: "/notify", headers: { idempotencyKey: "<IDEMPOTENCY_KEY:1>" }, timeoutMs: 1000, attempt: 1, outcome: { type: "timeout" } },
            { kind: "http.call", target: "partner-api", method: "POST", path: "/notify", headers: { idempotencyKey: "<IDEMPOTENCY_KEY:1>" }, timeoutMs: 1000, attempt: 2, outcome: { type: "timeout" } },
            { kind: "log.entry", level: "INFO", message: "m", correlation: { batchId: "b" } },
          ],
        },
      ],
    },
  },
});

test("schema accepts a document of the right shape (synthetic, not a golden file)", () => {
  assert.deepEqual(validate(ttlPurge()), []);
  assert.deepEqual(validate(stuckDoc()), []);
  const withFailures = ttlPurge();
  withFailures.functions["bx-status-publisher"].invocations[0].result = { type: "success", failedMessages: ["m-1", "m-2"] };
  assert.deepEqual(validate(withFailures), []);
  const failedHandoff = ttlPurge();
  failedHandoff.functions["bx-status-publisher"].invocations[0].effects = [{ kind: "handoff.send", target: "bx-notify-sender", mode: "sync", payload: {}, errorType: "PartnerError" }];
  assert.deepEqual(validate(failedHandoff), []);
});

test("schema rejects the realistic mistakes", () => {
  const publisher = (d) => d.functions["bx-status-publisher"].invocations[0];
  const cases = {
    "a scenario that isn't in the catalogue": (d) => { d.scenario = "happy"; },
    "a function section the scenario doesn't touch": (d) => { d.functions["bx-record-validator"] = sectionOf(); },
    "a missing function section": (d) => { d.functions = {}; },
    "an unknown function": (d) => { d.functions["bx-other"] = sectionOf(); },
    "an unknown effect kind": (d) => { publisher(d).effects[0] = { kind: "email.send" }; },
    "an AWS-shaped invoke effect": (d) => { publisher(d).effects[0] = { kind: "function.invoke", target: "bx-notify-sender", invocationType: "Event", payload: {} }; },
    "an unknown status": (d) => { publisher(d).effects[0].attributes.status = "DONE"; },
    "an input id outside the convention": (d) => { publisher(d).input = "ttl-purge/1"; },
    "an error result without an error type": (d) => { publisher(d).result = { type: "error" }; },
    "an error type outside the closed list": (d) => { publisher(d).result = { type: "error", errorType: "TimeoutError" }; },
    "a result in the SQS partial-batch shape": (d) => { publisher(d).result = { type: "success", returned: { batchItemFailures: [{ itemIdentifier: "m" }] }, batchItemFailures: [] }; },
    "an empty failed message identifier": (d) => { publisher(d).result = { type: "success", failedMessages: [""] }; },
    "an ARN as a resource name": (d) => {
      publisher(d).effects[0] = { kind: "object.put", store: "bx-staged", key: "arn:aws:s3:::x", content: { byteLength: 0, lineCount: 0, sha256: "0".repeat(64) } };
    },
    "a raw idempotency key instead of a token": (d) => {
      publisher(d).effects[0] = { kind: "http.call", target: "partner-api", method: "POST", path: "/n", headers: { idempotencyKey: "abc" }, timeoutMs: 1, attempt: 1, outcome: { type: "timeout" } };
    },
    "a batch write without its items": (d) => {
      publisher(d).effects[0] = { kind: "item.write", table: "bx-records", operation: "batch-put", key: {}, outcome: "applied", attributes: {} };
    },
    "a DynamoDB condition name": (d) => {
      publisher(d).effects[0] = { kind: "item.write", table: "bx-batches", operation: "put", key: {}, condition: { type: "attribute_not_exists" }, outcome: "applied", attributes: {} };
    },
    "an update that isn't an intent": (d) => {
      publisher(d).effects[0] = { kind: "item.write", table: "bx-batches", operation: "update", key: {}, outcome: "applied", attributes: { status: "RELEASED" } };
    },
    "a synchronous hand-off without its response": (d) => {
      publisher(d).effects[0] = { kind: "handoff.send", target: "bx-notify-sender", mode: "sync", payload: {} };
    },
    "a hand-off to an unknown target": (d) => {
      publisher(d).effects[0] = { kind: "handoff.send", target: "bx-notify-sender-arn", mode: "async", payload: {} };
    },
    "an asynchronous hand-off that carries an error": (d) => {
      publisher(d).effects[0] = { kind: "handoff.send", target: "bx-notify-sender", mode: "async", payload: {}, errorType: "PartnerTimeout" };
    },
    "a synchronous hand-off with both a response and an error": (d) => {
      publisher(d).effects[0] = { kind: "handoff.send", target: "bx-notify-sender", mode: "sync", payload: {}, response: {}, errorType: "PartnerTimeout" };
    },
    "the retired MalformedFile error type": (d) => { publisher(d).result = { type: "error", errorType: "MalformedFile" }; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const doc = ttlPurge();
    mutate(doc);
    assert.ok(validate(doc).length > 0, `schema accepted ${name}`);
  }
});

test("the schema's effect kinds are the README's effect kinds, in the same order", () => {
  const kinds = schema.$defs.effect.oneOf.map((branch) => resolveRef(branch.$ref).properties.kind.const);
  assert.deepEqual(kinds, EFFECT_KINDS);
  assert.deepEqual(Object.keys(sortIdentity), EFFECT_KINDS);
});

function leaks(value) {
  const found = [];
  const walk = (v) => {
    if (typeof v === "string") {
      if (/arn:aws|https?:\/\/|(?<![\w.])\d{12}(?!\w)/i.test(v)) found.push(v);
    } else if (typeof v === "number") {
      if (Number.isInteger(v) && String(Math.abs(v)).length === 12) found.push(String(v));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => { walk(k); walk(x); });
  };
  walk(value);
  return found;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// The sort key of an effect: kind rank, then its identity with tokens reduced to their kind (README rule 5).
function sortKey(effect) {
  const identity = sortIdentity[effect.kind]
    .map((field) => (typeof effect[field] === "string" ? effect[field] : effect[field] === undefined ? "" : canonicalJson(effect[field])))
    .join("\n")
    .replace(/<([A-Z_]+):\d+>/g, "<$1>");
  return [EFFECT_KINDS.indexOf(effect.kind), identity];
}

const outOfOrder = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

function numbers(value, found = []) {
  if (typeof value === "number") found.push(value);
  else if (Array.isArray(value)) value.forEach((v) => numbers(v, found));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => numbers(v, found));
  return found;
}

// Everything the golden-file contract says about one file, beyond the schema's shape.
function goldenProblems(doc, requireComplete = true) {
  const problems = validate(doc).map((e) => `schema: ${e}`);
  if (problems.length > 0) return problems;
  const strictlyAscending = (list) => list.every((x, i) => i === 0 || list[i - 1] < x);
  for (const [fn, section] of Object.entries(doc.functions)) {
    const inputIds = section.invocations.map((i) => i.input);
    const prefix = `${doc.scenario}/${fn}/`;
    for (const input of inputIds) {
      if (!input.startsWith(prefix)) problems.push(`${fn}: input ${input} doesn't belong to this section`);
      else if (!inputs.some((i) => i.id === input)) problems.push(`${fn}: unknown input ${input}`);
    }
    if (!strictlyAscending(inputIds)) problems.push(`${fn}: invocations aren't sorted by input id`);
    if (requireComplete) {
      for (const input of inputs.filter((i) => i.id.startsWith(prefix))) {
        if (!inputIds.includes(input.id)) problems.push(`${fn}: missing input ${input.id}`);
      }
    }
    for (const invocation of section.invocations) {
      const failed = invocation.result.failedMessages ?? [];
      if (!strictlyAscending(failed)) problems.push(`${invocation.input}: failedMessages aren't sorted`);
      const keys = invocation.effects.map(sortKey);
      keys.forEach((key, i) => {
        if (i > 0 && outOfOrder(keys[i - 1], key)) problems.push(`${invocation.input}: effect ${i} (${invocation.effects[i].kind}) is out of canonical order`);
      });
      for (const effect of invocation.effects) {
        const ids = (effect.items ?? []).map((item) => String(item.recordId));
        if (ids.some((id, i) => i > 0 && ids[i - 1] > id)) problems.push(`${invocation.input}: batch-put items aren't sorted by recordId`);
      }
    }
  }
  for (const n of numbers(doc)) {
    if (!Number.isFinite(n) || Number(n.toFixed(6)) !== n) problems.push(`number ${n} isn't rounded to 6 decimal places`);
  }
  for (const found of leaks(doc)) problems.push(`resource identifier ${found}`);
  return problems;
}

test("the identifier scan finds ARNs, URLs and account-ID-like values anywhere in a golden document", () => {
  assert.deepEqual(leaks(ttlPurge()), []);
  assert.equal(leaks({ a: [{ b: "arn:aws:sqs:us-east-1:ACCOUNT_ID:q" }] }).length, 1);
  assert.equal(leaks({ a: { "https://sqs.example.com/q": 1 } }).length, 1);
  assert.equal(leaks({ a: `queue ${"1".repeat(12)}` }).length, 1);
  assert.equal(leaks({ a: Number("1".repeat(12)) }).length, 1);
});

test("the golden-file checks accept a canonical document and reject documents that break the contract", () => {
  assert.deepEqual(goldenProblems(stuckDoc(), false), []);
  const mutations = {
    "effects out of kind order": (d) => { d.functions["bx-notify-sender"].invocations[0].effects.reverse(); },
    "effects out of identity order within a kind": (d) => { d.functions["bx-notify-sender"].invocations[0].effects.splice(2, 2, ...d.functions["bx-notify-sender"].invocations[0].effects.slice(2, 4).reverse()); },
    "batch-put items out of order": (d) => { d.functions["bx-notify-sender"].invocations[0].effects[3].items.reverse(); },
    "failed messages out of order": (d) => { d.functions["bx-notify-sender"].invocations[0].result = { type: "success", failedMessages: ["m-2", "m-1"] }; },
    "an input id from another function's section": (d) => { d.functions["bx-notify-sender"].invocations[0].input = "stuck-batch/bx-status-reconciler/01"; },
    "an input id the catalogue doesn't list": (d) => { d.functions["bx-notify-sender"].invocations[0].input = "stuck-batch/bx-notify-sender/09"; },
    "a number with more than 6 decimal places": (d) => { d.functions["bx-status-reconciler"].invocations[0].effects[3].value = 0.1234567; },
    "a 12-digit account number": (d) => { d.functions["bx-status-reconciler"].invocations[0].effects[3].value = Number("7".repeat(12)); },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const doc = stuckDoc();
    mutate(doc);
    assert.ok(goldenProblems(doc, false).length > 0, `the checks accepted ${name}`);
  }
  const reordered = stuckDoc();
  reordered.functions["bx-notify-sender"].invocations[0].effects.reverse();
  assert.ok(goldenProblems(reordered, false).some((p) => p.includes("out of canonical order")));
  const incomplete = {
    schemaVersion: 1,
    scenario: "concurrent-last-part",
    functions: { "bx-record-validator": { invocations: [{ input: "concurrent-last-part/bx-record-validator/01", result: { type: "success" }, effects: [] }] } },
  };
  assert.deepEqual(goldenProblems(incomplete, false), []);
  assert.ok(goldenProblems(incomplete, true).some((p) => p.includes("missing input concurrent-last-part/bx-record-validator/02")));
});

test("tokens don't change the sort order, and equal identities keep their emission order", () => {
  const write = (id, version) => ({ kind: "item.write", table: "bx-batches", operation: "put", key: { batchId: id }, outcome: "applied", attributes: { version } });
  const doc = ttlPurge();
  doc.functions["bx-status-publisher"].invocations[0].effects = [write("<BATCH_ID:2>", 1), write("<BATCH_ID:1>", 2)];
  assert.deepEqual(goldenProblems(doc, false), []);
  const attempts = stuckDoc().functions["bx-notify-sender"].invocations[0].effects.filter((e) => e.kind === "http.call");
  assert.deepEqual(attempts.map((e) => e.attempt), [1, 2]);
});

test("every committed golden file is a catalogue scenario and meets the golden-file contract", () => {
  const files = fs.readdirSync(goldenDir).filter((f) => f.endsWith(".json") && f !== "schema.json");
  for (const file of files) {
    const id = file.slice(0, -".json".length);
    assert.ok(SCENARIOS.includes(id), `${file} isn't a catalogue scenario`);
    const doc = JSON.parse(fs.readFileSync(path.join(goldenDir, file), "utf8"));
    assert.equal(doc.scenario, id, `${file}: scenario field must equal the file name`);
    assert.deepEqual(goldenProblems(doc), [], `${file} breaks the golden-file contract`);
  }
  if (REQUIRE_EVERY_SCENARIO_FILE) {
    for (const id of SCENARIOS) assert.ok(files.includes(`${id}.json`), `no golden file for ${id}`);
  }
});
