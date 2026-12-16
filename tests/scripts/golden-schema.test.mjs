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

test("when the PRD is present, its hazard list has the same length as the matrix", (t) => {
  const prd = path.join(root, "SQUAD_BOOTSTRAP.md");
  if (!fs.existsSync(prd)) return t.skip("SQUAD_BOOTSTRAP.md isn't part of this checkout");
  const text = fs.readFileSync(prd, "utf8");
  const start = text.indexOf("### 4.4 Deliberate migration hazards");
  const end = text.indexOf("### 4.5", start);
  assert.ok(start !== -1 && end !== -1, "can't find section 4.4");
  const items = text.slice(start, end).match(/^\d+\. /gm) ?? [];
  assert.equal(items.length, hazards.length);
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

test("schema accepts a document of the right shape (synthetic, not a golden file)", () => {
  assert.deepEqual(validate(ttlPurge()), []);
  const stuck = {
    schemaVersion: 1,
    scenario: "stuck-batch",
    functions: {
      "bx-status-reconciler": {
        invocations: [
          {
            input: "stuck-batch/bx-status-reconciler/01",
            result: { type: "success" },
            effects: [
              { kind: "item.query", table: "bx-batches", index: "status-index", key: { status: "RELEASED" }, pages: 2, itemCount: 3 },
              { kind: "function.invoke", target: "bx-notify-sender", invocationType: "RequestResponse", payload: {}, response: { receiptId: "<RECEIPT_ID:1>" } },
              { kind: "metric.emit", namespace: "n", name: "m", unit: "Count", value: 1 },
            ],
          },
        ],
      },
      "bx-notify-sender": {
        invocations: [
          {
            input: "stuck-batch/bx-notify-sender/01",
            result: { type: "error", errorType: "TimeoutError" },
            effects: [
              { kind: "secret.read", secretId: "bx/partner-api" },
              { kind: "http.call", target: "partner-api", method: "POST", path: "/notify", headers: { idempotencyKey: "<IDEMPOTENCY_KEY:1>" }, timeoutMs: 1000, attempt: 1, outcome: { type: "timeout" } },
              { kind: "item.write", table: "bx-records", operation: "batch-put", key: { batchId: "b" }, outcome: "applied", items: [] },
              { kind: "item.write", table: "bx-batches", operation: "update", key: { batchId: "b" }, condition: { type: "version_equals", expectedVersion: 1 }, outcome: "condition-failed", attributes: {} },
              { kind: "object.put", store: "bx-staged", key: "b/part-new", content: { byteLength: 1, lineCount: 1, sha256: "0".repeat(64) } },
              { kind: "message.send", queue: "bx-validate", body: {} },
              { kind: "log.entry", level: "INFO", message: "m", correlation: { batchId: "b" } },
            ],
          },
        ],
      },
    },
  };
  assert.deepEqual(validate(stuck), []);
});

test("schema rejects the realistic mistakes", () => {
  const cases = {
    "a scenario that isn't in the catalogue": (d) => { d.scenario = "happy"; },
    "a function section the scenario doesn't touch": (d) => { d.functions["bx-record-validator"] = sectionOf(); },
    "a missing function section": (d) => { d.functions = {}; },
    "an unknown function": (d) => { d.functions["bx-other"] = sectionOf(); },
    "an unknown effect kind": (d) => { d.functions["bx-status-publisher"].invocations[0].effects[0] = { kind: "email.send" }; },
    "an unknown status": (d) => { d.functions["bx-status-publisher"].invocations[0].effects[0].attributes.status = "DONE"; },
    "an input id outside the convention": (d) => { d.functions["bx-status-publisher"].invocations[0].input = "ttl-purge/1"; },
    "an error result without an error type": (d) => { d.functions["bx-status-publisher"].invocations[0].result = { type: "error" }; },
    "an ARN as a resource name": (d) => {
      d.functions["bx-status-publisher"].invocations[0].effects[0] = { kind: "object.put", store: "bx-staged", key: "arn:aws:s3:::x", content: { byteLength: 0, lineCount: 0, sha256: "0".repeat(64) } };
    },
    "a raw idempotency key instead of a token": (d) => {
      d.functions["bx-status-publisher"].invocations[0].effects[0] = { kind: "http.call", target: "partner-api", method: "POST", path: "/n", headers: { idempotencyKey: "abc" }, timeoutMs: 1, attempt: 1, outcome: { type: "timeout" } };
    },
    "a batch write without its items": (d) => {
      d.functions["bx-status-publisher"].invocations[0].effects[0] = { kind: "item.write", table: "bx-records", operation: "batch-put", key: {}, outcome: "applied", attributes: {} };
    },
    "a synchronous invoke without its response": (d) => {
      d.functions["bx-status-publisher"].invocations[0].effects[0] = { kind: "function.invoke", target: "bx-notify-sender", invocationType: "RequestResponse", payload: {} };
    },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const doc = ttlPurge();
    mutate(doc);
    assert.ok(validate(doc).length > 0, `schema accepted ${name}`);
  }
});

function leaks(value) {
  const found = [];
  const walk = (v) => {
    if (typeof v === "string") {
      if (/arn:aws|https?:\/\/|(?<![\w.])\d{12}(?!\w)/i.test(v)) found.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => { walk(k); walk(x); });
  };
  walk(value);
  return found;
}

test("the identifier scan finds ARNs, URLs and account-ID-like numbers anywhere in a golden document", () => {
  assert.deepEqual(leaks(ttlPurge()), []);
  assert.equal(leaks({ a: [{ b: "arn:aws:sqs:us-east-1:ACCOUNT_ID:q" }] }).length, 1);
  assert.equal(leaks({ a: { "https://sqs.example.com/q": 1 } }).length, 1);
  assert.equal(leaks({ a: `queue ${"1".repeat(12)}` }).length, 1);
});

test("every committed golden file is a catalogue scenario, validates, and carries no resource identifiers", () => {
  const files = fs.readdirSync(goldenDir).filter((f) => f.endsWith(".json") && f !== "schema.json");
  for (const file of files) {
    const id = file.slice(0, -".json".length);
    assert.ok(SCENARIOS.includes(id), `${file} isn't a catalogue scenario`);
    const doc = JSON.parse(fs.readFileSync(path.join(goldenDir, file), "utf8"));
    assert.equal(doc.scenario, id, `${file}: scenario field must equal the file name`);
    assert.deepEqual(validate(doc), [], `${file} doesn't validate`);
    assert.deepEqual(leaks(doc), [], `${file} contains resource identifiers`);
    for (const [fn, section] of Object.entries(doc.functions)) {
      const inputIds = section.invocations.map((i) => i.input);
      assert.deepEqual(inputIds, [...inputIds].sort(), `${file}: ${fn} invocations aren't sorted by input id`);
      for (const input of inputIds) assert.ok(inputs.some((i) => i.id === input), `${file}: unknown input ${input}`);
    }
  }
});
