import { canonicalString } from "./canonical.mjs";
import { RecorderViolation } from "./errors.mjs";
import { TABLE_KEYS } from "./names.mjs";

// Expression handling and an in-memory DynamoDB for the offline tests.
//
// Only the expression subset the estate uses is supported; anything else throws UnsupportedExpressionError, so a
// function can't use a construct the recorder would silently misread.
//   condition   attribute_not_exists(x), attribute_exists(x), and x = | < | <= | > | >= :v, joined by AND
//   update      SET x = :v, SET x = x + :n, SET x = x - :n, ADD x :n
//   key         the same comparisons, joined by AND

export class UnsupportedExpressionError extends RecorderViolation {
  constructor(message) {
    super(message);
    this.name = "UnsupportedExpressionError";
  }
}

export class ConditionalCheckFailedException extends Error {
  constructor() {
    super("The conditional request failed");
    this.name = "ConditionalCheckFailedException";
    this.$fault = "client";
    this.$metadata = { httpStatusCode: 400 };
  }
}

export class ValidationException extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationException";
    this.$fault = "client";
    this.$metadata = { httpStatusCode: 400 };
  }
}

const NAME = "[#\\w]+";
const FUNCTION_ATOM = new RegExp(`^(attribute_not_exists|attribute_exists)\\(\\s*(${NAME})\\s*\\)$`);
const COMPARE_ATOM = new RegExp(`^(${NAME})\\s*(<=|>=|=|<|>)\\s*(:\\w+)$`);

function attributeName(token, names) {
  if (!token.startsWith("#")) return token;
  if (!(token in names)) throw new UnsupportedExpressionError(`${token} isn't in ExpressionAttributeNames`);
  return names[token];
}

function attributeValue(token, values) {
  if (!(token in values)) throw new UnsupportedExpressionError(`${token} isn't in ExpressionAttributeValues`);
  return structuredClone(values[token]);
}

function atomsOf(expression, names, values, { allowFunctions }) {
  return expression.split(/\s+AND\s+/i).map((text) => {
    const trimmed = text.trim();
    const fn = FUNCTION_ATOM.exec(trimmed);
    if (fn && allowFunctions) return { fn: fn[1], attr: attributeName(fn[2], names) };
    const compare = COMPARE_ATOM.exec(trimmed);
    if (compare) return { op: compare[2], attr: attributeName(compare[1], names), value: attributeValue(compare[3], values) };
    throw new UnsupportedExpressionError(`unsupported expression "${trimmed}" in "${expression}"`);
  });
}

export function parseCondition(expression, names = {}, values = {}) {
  return atomsOf(expression, names, values, { allowFunctions: true });
}

export function parseKeyCondition(expression, names = {}, values = {}) {
  return atomsOf(expression, names, values, { allowFunctions: false });
}

function compare(op, actual, expected) {
  if (actual === undefined || typeof actual !== typeof expected) return false;
  switch (op) {
    case "=": return actual === expected;
    case "<": return actual < expected;
    case "<=": return actual <= expected;
    case ">": return actual > expected;
    case ">=": return actual >= expected;
    default: throw new UnsupportedExpressionError(`operator ${op}`);
  }
}

export function matches(atoms, item) {
  return atoms.every((atom) => {
    if (atom.fn === "attribute_not_exists") return item === undefined || !(atom.attr in item);
    if (atom.fn === "attribute_exists") return item !== undefined && atom.attr in item;
    return item !== undefined && compare(atom.op, item[atom.attr], atom.value);
  });
}

// The golden-file condition for a write (README, `item.write`): not_exists, version_equals or status_equals.
export function classifyCondition(atoms, table) {
  const keyAttrs = TABLE_KEYS[table];
  const significant = atoms.filter((atom) => !(atom.fn === "attribute_exists" && keyAttrs.includes(atom.attr)));
  const [atom] = significant;
  if (significant.length === 1) {
    if (atom.fn === "attribute_not_exists" && keyAttrs.includes(atom.attr)) return { type: "not_exists" };
    if (atom.op === "=" && atom.attr === "version" && Number.isInteger(atom.value) && atom.value >= 0) return { type: "version_equals", expectedVersion: atom.value };
    if (atom.op === "=" && atom.attr === "status" && typeof atom.value === "string") return { type: "status_equals", expectedStatus: atom.value };
  }
  throw new UnsupportedExpressionError(
    `a write condition on ${table} must be attribute_not_exists on a key attribute, version = :v or status = :s (optionally with attribute_exists on a key attribute)`,
  );
}

// Key condition as the golden file writes it: { status: "RELEASED", updatedAt: { before: "<TIMESTAMP:1>" } }.
const RANGE_WORDS = { "<": "before", "<=": "atOrBefore", ">": "after", ">=": "atOrAfter" };

export function keyConditionObject(atoms) {
  const key = {};
  for (const atom of atoms) {
    if (atom.op === "=") {
      if (atom.attr in key) throw new UnsupportedExpressionError(`${atom.attr} appears twice in the key condition`);
      key[atom.attr] = atom.value;
    } else {
      const bound = (key[atom.attr] ??= {});
      if (typeof bound !== "object" || RANGE_WORDS[atom.op] in bound) throw new UnsupportedExpressionError(`unsupported key condition on ${atom.attr}`);
      bound[RANGE_WORDS[atom.op]] = atom.value;
    }
  }
  return key;
}

export function parseUpdate(expression, names = {}, values = {}) {
  const parts = expression.trim().split(/\b(SET|ADD|REMOVE|DELETE)\b/i);
  if (parts[0].trim() !== "") throw new UnsupportedExpressionError(`unsupported update expression "${expression}"`);
  const ops = [];
  for (let i = 1; i < parts.length; i += 2) {
    const clause = parts[i].toUpperCase();
    if (clause === "REMOVE" || clause === "DELETE") throw new UnsupportedExpressionError(`${clause} isn't a recordable update; the golden file has only set and increment`);
    for (const entry of parts[i + 1].split(",").map((e) => e.trim())) {
      if (clause === "ADD") {
        const add = new RegExp(`^(${NAME})\\s+(:\\w+)$`).exec(entry);
        if (!add) throw new UnsupportedExpressionError(`unsupported ADD "${entry}"`);
        ops.push({ op: "add", attr: attributeName(add[1], names), n: attributeValue(add[2], values) });
        continue;
      }
      const assign = new RegExp(`^(${NAME})\\s*=\\s*(:\\w+)$`).exec(entry);
      const arithmetic = new RegExp(`^(${NAME})\\s*=\\s*(${NAME})\\s*([+-])\\s*(:\\w+)$`).exec(entry);
      if (assign) {
        ops.push({ op: "set", attr: attributeName(assign[1], names), value: attributeValue(assign[2], values) });
      } else if (arithmetic && attributeName(arithmetic[1], names) === attributeName(arithmetic[2], names)) {
        const n = attributeValue(arithmetic[4], values);
        ops.push({ op: "add", attr: attributeName(arithmetic[1], names), n: arithmetic[3] === "-" ? -n : n });
      } else {
        throw new UnsupportedExpressionError(`unsupported SET "${entry}"`);
      }
    }
  }
  for (const op of ops) {
    if (op.op === "add" && typeof op.n !== "number") throw new UnsupportedExpressionError(`${op.attr}: an increment must be a number`);
  }
  const attrs = ops.map((op) => op.attr);
  if (new Set(attrs).size !== attrs.length) throw new UnsupportedExpressionError(`an attribute appears twice in "${expression}"`);
  if (ops.length === 0) throw new UnsupportedExpressionError("an empty update");
  return ops;
}

// The intent of an update: assigned values and counter increments (README, `item.write`).
export function updateIntent(ops) {
  const intent = {};
  for (const op of ops) {
    if (op.op === "set") (intent.set ??= {})[op.attr] = op.value;
    else (intent.increment ??= {})[op.attr] = op.n;
  }
  return intent;
}

export const DEFAULT_INDEXES = Object.freeze({ "status-index": { table: "bx-batches", hash: "status", range: "updatedAt" } });

const keyString = (attrs, item) => canonicalString(Object.fromEntries(attrs.map((a) => [a, item[a]])));

export class InMemoryDynamo {
  #tables = new Map(Object.keys(TABLE_KEYS).map((t) => [t, new Map()]));
  #indexes;
  #pageSize;
  #unprocessed = new Map();
  #hooks = [];

  constructor({ pageSize = 25, indexes = DEFAULT_INDEXES } = {}) {
    this.#indexes = indexes;
    this.#pageSize = pageSize;
  }

  #table(table) {
    const rows = this.#tables.get(table);
    if (!rows) throw new ValidationException(`unknown table ${table}`);
    return rows;
  }

  #keyOf(table, item) {
    const attrs = TABLE_KEYS[table];
    for (const attr of attrs) if (item[attr] === undefined) throw new ValidationException(`${table}: the item has no ${attr}`);
    return keyString(attrs, item);
  }

  // Pre-state for a scenario.
  seed(table, items) {
    for (const item of items) this.#table(table).set(this.#keyOf(table, item), structuredClone(item));
    return this;
  }

  items(table) {
    return [...this.#table(table).values()].map((item) => structuredClone(item));
  }

  get(table, key) {
    const item = this.#table(table).get(this.#keyOf(table, key));
    return item === undefined ? undefined : structuredClone(item);
  }

  // Makes the next BatchWriteItem calls on a table leave that many items unprocessed, one entry per call.
  leaveUnprocessed(table, counts) {
    this.#unprocessed.set(table, [...counts]);
    return this;
  }

  // `fn({ table, operation, input })` runs before each call is applied; a test uses it to interleave two invocations.
  beforeCall(fn) {
    this.#hooks.push(fn);
    return this;
  }

  async gate(info) {
    for (const hook of this.#hooks) await hook(info);
  }

  put(table, item, atoms) {
    const rows = this.#table(table);
    const key = this.#keyOf(table, item);
    if (atoms && !matches(atoms, rows.get(key))) return { applied: false };
    rows.set(key, structuredClone(item));
    return { applied: true };
  }

  update(table, key, ops, atoms) {
    const rows = this.#table(table);
    const attrs = TABLE_KEYS[table];
    if (Object.keys(key).length !== attrs.length) throw new ValidationException(`${table}: the key must be exactly ${attrs.join(", ")}`);
    const id = this.#keyOf(table, key);
    const current = rows.get(id);
    if (atoms && !matches(atoms, current)) return { applied: false };
    const next = current === undefined ? structuredClone(key) : structuredClone(current);
    for (const op of ops) {
      if (op.op === "set") next[op.attr] = op.value;
      else if (next[op.attr] !== undefined && typeof next[op.attr] !== "number") throw new ValidationException(`${table}: ${op.attr} isn't a number`);
      else next[op.attr] = (next[op.attr] ?? 0) + op.n;
    }
    rows.set(id, next);
    return { applied: true };
  }

  batchPut(table, items) {
    const leave = Math.min(this.#unprocessed.get(table)?.shift() ?? 0, items.length);
    const processed = items.slice(0, items.length - leave);
    for (const item of processed) this.put(table, item);
    return { processed, unprocessed: items.slice(items.length - leave) };
  }

  query(table, indexName, atoms, { limit, startKey } = {}) {
    const rows = [...this.#table(table).values()];
    const index = indexName === undefined ? undefined : this.#indexes[indexName];
    if (indexName !== undefined && index?.table !== table) throw new ValidationException(`${table} has no index ${indexName}`);
    const rangeAttr = index ? index.range : TABLE_KEYS[table][1];
    const tableKeys = TABLE_KEYS[table];
    const projected = (item) => structuredClone(item);
    const eligible = rows.filter((item) => (index ? item[index.hash] !== undefined && item[index.range] !== undefined : true) && matches(atoms, item));
    eligible.sort((a, b) => {
      if (rangeAttr !== undefined && a[rangeAttr] !== b[rangeAttr]) return a[rangeAttr] < b[rangeAttr] ? -1 : 1;
      const [ka, kb] = [keyString(tableKeys, a), keyString(tableKeys, b)];
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    let from = 0;
    if (startKey !== undefined) {
      const wanted = keyString(tableKeys, startKey);
      const at = eligible.findIndex((item) => keyString(tableKeys, item) === wanted);
      if (at === -1) throw new ValidationException("The provided starting key is invalid");
      from = at + 1;
    }
    const size = Math.min(limit ?? Infinity, this.#pageSize);
    const page = eligible.slice(from, from + size);
    const more = from + size < eligible.length;
    const last = page.at(-1);
    const lastKey = more && last ? Object.fromEntries([...tableKeys, ...(index ? [index.hash, index.range] : [])].map((a) => [a, last[a]])) : undefined;
    return { items: page.map(projected), lastKey };
  }
}
