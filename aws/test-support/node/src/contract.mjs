// The golden-file contract, read from the files the product owner approved: tests/golden/schema.json, tests/golden/README.md
// and tests/scenarios.md. Nothing here is a second copy of a table; the catalogue, the effect order and the sort
// identities are parsed from those files, so a change there reaches the recorder without an edit here.
//
// The validator, the identifier scan and the canonical-order checks follow tests/scripts/golden-schema.test.mjs (M1-01),
// which doesn't export them. The recorder's self-tests run both and compare their verdicts on the same documents.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), "utf8");

export const schema = JSON.parse(read("tests", "golden", "schema.json"));
const scenariosText = read("tests", "scenarios.md");
const goldenReadme = read("tests", "golden", "README.md");

function sectionBetween(text, heading, nextHeading) {
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) throw new Error(`missing section "${heading}"`);
  const end = nextHeading ? text.indexOf(`\n${nextHeading}`, start + 1) : text.length;
  return text.slice(start, end === -1 ? text.length : end);
}

function tableRows(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("|") && !/^\|[-| ]+\|$/.test(line))
    .map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()))
    .slice(1);
}

const names = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

// Scenario id -> the functions it touches, in catalogue order. That order drives token numbering.
export const CATALOGUE = Object.fromEntries(
  tableRows(sectionBetween(scenariosText, "## Scenario catalogue", "## Hazard matrix")).map(([id, , fns]) => [names(id)[0], names(fns)]),
);

export const INPUT_IDS = [...scenariosText.matchAll(/^\| `([^`]+\/[^`]+\/[0-9]{2})` \| `([^`]+)` \|/gm)].map((m) => m[1]);

const effectRows = tableRows(goldenReadme.slice(goldenReadme.indexOf("\n## Effects\n"), goldenReadme.indexOf("\n## Parity rules")));
export const EFFECT_KINDS = effectRows.map((row) => names(row[0])[0]);

export const SORT_IDENTITY = Object.fromEntries(
  tableRows(goldenReadme.slice(goldenReadme.indexOf("| `kind` | Sort identity |"), goldenReadme.indexOf("\n## Checks"))).map((row) => [
    names(row[0])[0],
    row[1].startsWith("none") ? [] : names(row[1]),
  ]),
);

// A small JSON Schema validator for exactly the keywords schema.json uses. An unsupported keyword throws, so the
// schema can't grow a constraint that is silently ignored.
const ANNOTATIONS = new Set(["$schema", "title", "description", "$defs", "$comment"]);

function resolveRef(ref) {
  if (!/^#\/\$defs\/[A-Za-z]+$/.test(ref)) throw new Error(`unsupported $ref ${ref}`);
  const target = schema.$defs[ref.slice("#/$defs/".length)];
  if (!target) throw new Error(`unresolved $ref ${ref}`);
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
        const matching = arg.filter((sub) => {
          const inner = [];
          check(sub, value, at, inner);
          return inner.length === 0;
        });
        if (matching.length !== 1) fail(`matches ${matching.length} of ${arg.length} oneOf branches`);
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
        throw new Error(`schema.json uses keyword "${keyword}", which this validator doesn't support`);
    }
  }
}

export function validate(doc) {
  const errors = [];
  check(schema, doc, "", errors);
  return errors;
}

export function leaks(value) {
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

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// The sort key of an effect: kind rank, then its identity with tokens reduced to their kind (README, Normalization 5).
export function sortKey(effect) {
  const identity = SORT_IDENTITY[effect.kind]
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

// Everything the golden-file contract says about one document, beyond the schema's shape.
export function goldenProblems(doc, requireComplete = true) {
  const problems = validate(doc).map((e) => `schema: ${e}`);
  if (problems.length > 0) return problems;
  const strictlyAscending = (list) => list.every((x, i) => i === 0 || list[i - 1] < x);
  for (const [fn, section] of Object.entries(doc.functions)) {
    const inputIds = section.invocations.map((i) => i.input);
    const prefix = `${doc.scenario}/${fn}/`;
    for (const input of inputIds) {
      if (!input.startsWith(prefix)) problems.push(`${fn}: input ${input} doesn't belong to this section`);
      else if (!INPUT_IDS.includes(input)) problems.push(`${fn}: unknown input ${input}`);
    }
    if (!strictlyAscending(inputIds)) problems.push(`${fn}: invocations aren't sorted by input id`);
    if (requireComplete) {
      for (const input of INPUT_IDS.filter((id) => id.startsWith(prefix))) {
        if (!inputIds.includes(input)) problems.push(`${fn}: missing input ${input}`);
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
