import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";

import { canon, canonicalString } from "./canonical.mjs";
import { CATALOGUE, goldenProblems, sortKey } from "./contract.mjs";
import { buildClients } from "./clients.mjs";
import { InMemoryDynamo } from "./dynamodb.mjs";
import { RecorderViolation } from "./errors.mjs";
import { effectsOfLine, METRIC_POLICY } from "./logs.mjs";
import { Estate, TABLE_KEYS } from "./names.mjs";
import { createPartnerFetch, trackSignalTimeouts } from "./partner.mjs";
import { Numberer, Tokenizer, reduceMarks } from "./tokens.mjs";

const ERROR_TYPES = ["PartnerTimeout", "PartnerError", "Unexpected"];

// Field order of each effect: `kind` first, then the schema's property order. Values inside are canonical (sorted keys).
const FIELD_ORDER = {
  "object.put": ["kind", "store", "key", "contentType", "content"],
  "message.send": ["kind", "queue", "body", "attributes"],
  "event.publish": ["kind", "topic", "eventType", "attributes", "body"],
  "item.write": ["kind", "table", "operation", "key", "condition", "outcome", "attributes", "items", "unprocessedRetryRounds"],
  "item.query": ["kind", "table", "index", "key", "pages", "itemCount", "keys"],
  "secret.read": ["kind", "secretId"],
  "http.call": ["kind", "target", "method", "path", "headers", "body", "timeoutMs", "attempt", "outcome"],
  "handoff.send": ["kind", "target", "mode", "payload", "response", "errorType"],
  "metric.emit": ["kind", "namespace", "name", "unit", "value", "dimensions"],
  "log.entry": ["kind", "level", "message", "correlation"],
};

function ordered(effect) {
  const fields = FIELD_ORDER[effect.kind];
  if (!fields) throw new RecorderViolation(`unknown effect kind ${effect.kind}`);
  const extra = Object.keys(effect).filter((field) => !fields.includes(field));
  if (extra.length > 0) throw new RecorderViolation(`${effect.kind}: unexpected field ${extra.join(", ")}`);
  return Object.fromEntries(fields.filter((field) => effect[field] !== undefined).map((field) => [field, canon(effect[field], field)]));
}

// A contract-level error code for whatever a function threw.
export function errorTypeOf(error) {
  const code = error?.errorType ?? error?.name;
  return ERROR_TYPES.includes(code) ? code : "Unexpected";
}

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function reduceDeep(value) {
  if (typeof value === "string") return reduceMarks(value);
  if (Array.isArray(value)) return value.map(reduceDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [reduceMarks(k), reduceDeep(v)]));
  return value;
}

function resultOf(value, failed, error) {
  if (failed) return { type: "error", errorType: errorTypeOf(error) };
  if (value === undefined || value === null) return { type: "success" };
  if (typeof value !== "object" || Array.isArray(value)) throw new RecorderViolation(`the function returned a ${Array.isArray(value) ? "array" : typeof value}; the golden file records a JSON object`);
  if ("batchItemFailures" in value) {
    const { batchItemFailures, ...rest } = value;
    if (Object.keys(rest).length > 0) throw new RecorderViolation("a partial batch response can't carry other fields; failures go to failedMessages and a return value to returned");
    if (!Array.isArray(batchItemFailures) || batchItemFailures.some((f) => typeof f?.itemIdentifier !== "string" || f.itemIdentifier === "")) {
      throw new RecorderViolation("batchItemFailures must be a list of { itemIdentifier }");
    }
    return batchItemFailures.length === 0 ? { type: "success" } : { type: "success", failedMessages: batchItemFailures.map((f) => f.itemIdentifier) };
  }
  return { type: "success", returned: value };
}

export class EffectsRecorder {
  #als = new AsyncLocalStorage();
  #invocations = [];
  #violations = [];
  #counters = new Map();
  #handoffs = new Map();
  #handoffCalls = new Map();

  constructor({ scenario, estate = new Estate(), dynamo = new InMemoryDynamo(), metricPolicy = METRIC_POLICY, secretValue = "placeholder-secret", s3ChunkSize } = {}) {
    if (!CATALOGUE[scenario]) throw new Error(`unknown scenario "${scenario}"; the catalogue has ${Object.keys(CATALOGUE).join(", ")}`);
    this.scenario = scenario;
    this.estate = estate;
    this.dynamo = dynamo;
    this.tokens = new Tokenizer();
    this.metricPolicy = metricPolicy;
    this.secretValue = secretValue;
    this.asyncHandoffs = [];
    this.fakes = buildClients(this, { s3ChunkSize });
  }

  // The fake SDK clients to inject into a function.
  clients() {
    return this.fakes;
  }

  // A fetch-compatible stub of the partner API; see partner.mjs.
  partnerStub(options) {
    return createPartnerFetch(this, options);
  }

  // Targets of synchronous hand-offs: { "bx-notify-sender": { inputs: [<input id>, ...], handler: (payload) => response } }.
  // The handler runs as its own invocation, in the order of `inputs`.
  handoffs(map) {
    for (const [target, config] of Object.entries(map)) this.#handoffs.set(target, config);
    return this;
  }

  // ---- used by the fake clients -------------------------------------------------------------------------------

  nextNumber(name) {
    const n = (this.#counters.get(name) ?? 0) + 1;
    this.#counters.set(name, n);
    return n;
  }

  newId(kind) {
    const id = `${kind}-${String(this.nextNumber(kind)).padStart(4, "0")}`;
    if (kind === "message") this.tokens.literal("MESSAGE_ID", id);
    return id;
  }

  nextAttempt(method, requestPath) {
    const ctx = this.#current("an HTTP call");
    const key = `${method} ${requestPath}`;
    const attempt = (ctx.attempts.get(key) ?? 0) + 1;
    ctx.attempts.set(key, attempt);
    return attempt;
  }

  #current(what) {
    const ctx = this.#als.getStore();
    if (!ctx) {
      const message = `${what} happened outside an invocation; run the function inside recorder.invoke()`;
      this.#violations.push(message);
      throw new RecorderViolation(message);
    }
    return ctx;
  }

  violate(message) {
    const ctx = this.#als.getStore();
    if (ctx && !ctx.violations.includes(message)) ctx.violations.push(message);
    if (!this.#violations.includes(message)) this.#violations.push(message);
  }

  emit(effect) {
    const ctx = this.#current(`a ${effect.kind} effect`);
    ordered(effect);
    ctx.effects.push(effect);
  }

  // One BatchWriteItem call is one `batch-put` effect. A call made only of items that an earlier call left unprocessed
  // is a retry round of that call's effect and adds to it, so separate parts of a batch stay separate effects.
  noteBatch(table, requested, processed, left) {
    const ctx = this.#current("a batch write");
    if (requested.length === 0) return;
    const partition = TABLE_KEYS[table][0];
    const partitions = new Set(requested.map((item) => canonicalString(item[partition])));
    if (partitions.size > 1) {
      throw new RecorderViolation(`DynamoDB BatchWriteItem on ${table}: one call writes items of ${partitions.size} ${partition} values; the golden file records a batch put under one ${partition}`);
    }
    const pending = ctx.pending.get(table) ?? new Map();
    ctx.pending.set(table, pending);
    const owners = new Set(requested.map((item) => pending.get(canonicalString(item))).filter(Boolean));
    let effect;
    if (owners.size === 0) {
      effect = { kind: "item.write", table, operation: "batch-put", key: { [partition]: requested[0][partition] }, outcome: "applied", items: [], unprocessedRetryRounds: 0 };
      ctx.effects.push(effect);
    } else if (owners.size === 1 && requested.every((item) => pending.has(canonicalString(item)))) {
      [effect] = owners;
      effect.unprocessedRetryRounds += 1;
    } else {
      throw new RecorderViolation(`DynamoDB BatchWriteItem on ${table}: a retry must resend only the unprocessed items of one earlier call`);
    }
    for (const item of processed) {
      effect.items.push(item);
      pending.delete(canonicalString(item));
    }
    for (const item of left) pending.set(canonicalString(item), effect);
  }

  noteQuery({ table, index, key, startKey, items, lastKey }) {
    const ctx = this.#current("a query");
    const signature = `${table}\n${index ?? ""}\n${canonicalString(key)}`;
    let effect;
    if (startKey === undefined) {
      effect = { kind: "item.query", table, ...(index ? { index } : {}), key, pages: 0, keyList: [] };
      ctx.effects.push(effect);
    } else {
      const continuation = `${signature}\n${canonicalString(startKey)}`;
      effect = ctx.openQueries.get(continuation);
      if (!effect) throw new RecorderViolation(`DynamoDB Query on ${table}: ExclusiveStartKey doesn't continue an earlier page of the same query`);
      ctx.openQueries.delete(continuation);
    }
    effect.pages += 1;
    for (const item of items) effect.keyList.push(Object.fromEntries(TABLE_KEYS[table].map((attr) => [attr, item[attr]])));
    if (lastKey) ctx.openQueries.set(`${signature}\n${canonicalString(lastKey)}`, effect);
  }

  async runSyncHandoff(target, payload) {
    const config = this.#handoffs.get(target);
    if (!config) throw new RecorderViolation(`a synchronous hand-off to ${target} has no handler; register one with recorder.handoffs()`);
    const n = (this.#handoffCalls.get(target) ?? 0) + 1;
    this.#handoffCalls.set(target, n);
    const input = config.inputs[n - 1];
    if (!input) throw new RecorderViolation(`hand-off ${n} to ${target} has no input id; ${config.inputs.length} were registered`);
    try {
      return { ok: true, value: await this.invoke({ function: target, input }, () => config.handler(payload)) };
    } catch (error) {
      return { ok: false, errorType: errorTypeOf(error), errorName: error?.name ?? "Error", message: error?.message ?? "" };
    }
  }

  // ---- logs and metrics ----------------------------------------------------------------------------------------

  // One line of function output; a structured log line or an EMF line is an effect, anything else is ignored.
  logLine(line) {
    const ctx = this.#als.getStore();
    if (!ctx) return false;
    const { effects, problems } = effectsOfLine(line, { metricPolicy: this.metricPolicy });
    for (const problem of problems) this.violate(problem);
    for (const effect of effects) this.emit(effect);
    return effects.length > 0 || problems.length > 0;
  }

  // Routes what the function writes to stdout and stderr (Powertools writes JSON lines there). Returns the restore function.
  captureOutput() {
    const restores = [];
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write;
      stream.write = (chunk, ...rest) => {
        if (typeof chunk === "string" && chunk.startsWith("{") && this.#als.getStore()) {
          const consumed = chunk.split("\n").filter((line) => line !== "").map((line) => this.logLine(line));
          if (consumed.length > 0 && consumed.every(Boolean)) {
            rest.find((arg) => typeof arg === "function")?.();
            return true;
          }
        }
        return original.call(stream, chunk, ...rest);
      };
      restores.push(() => { stream.write = original; });
    }
    return () => restores.forEach((restore) => restore());
  }

  // ---- invocations ---------------------------------------------------------------------------------------------

  // Runs one invocation of a function. `fn` calls the handler with its event. The handler's return value is returned;
  // a thrown error is rethrown after it is recorded. Violations always throw, even when the function caught the error.
  async invoke({ function: fn, input }, run) {
    const parent = this.#als.getStore();
    const fail = (message) => {
      this.violate(message);
      throw new RecorderViolation(message);
    };
    if (!CATALOGUE[this.scenario].includes(fn)) fail(`${fn} isn't a function of scenario ${this.scenario} (${CATALOGUE[this.scenario].join(", ")})`);
    if (typeof input !== "string" || !input.startsWith(`${this.scenario}/${fn}/`)) fail(`input id ${JSON.stringify(input)} must start with ${this.scenario}/${fn}/`);
    if (this.#invocations.some((i) => i.fn === fn && i.input === input)) fail(`${input} was already recorded`);

    const ctx = { fn, input, effects: [], violations: [], attempts: new Map(), pending: new Map(), openQueries: new Map() };
    let value;
    let thrown;
    let failed = false;
    const stopTracking = trackSignalTimeouts();
    try {
      value = await this.#als.run(ctx, run);
    } catch (error) {
      failed = true;
      thrown = error;
    } finally {
      stopTracking();
    }
    const complain = (message) => {
      this.violate(message);
      ctx.violations.push(message);
    };
    for (const effect of ctx.openQueries.values()) complain(`${input}: a ${effect.table} query wasn't followed to its last page`);
    if (!failed) {
      for (const [table, pending] of ctx.pending) if (pending.size > 0) complain(`${input}: ${pending.size} unprocessed ${table} items were dropped`);
    }
    let result;
    try {
      result = resultOf(value, failed, thrown);
    } catch (error) {
      complain(`${input}: ${error.message}`);
      result = { type: "success" };
    }
    this.#invocations.push({ fn, input, result, effects: ctx.effects });
    if (parent) parent.violations.push(...ctx.violations.filter((v) => !parent.violations.includes(v)));
    if (ctx.violations.length > 0) throw new RecorderViolation(ctx.violations.join("\n"));
    if (failed) throw thrown;
    return value;
  }

  get violations() {
    return [...this.#violations];
  }

  // ---- the document --------------------------------------------------------------------------------------------

  #build(invocation) {
    const effects = invocation.effects.map((effect) => {
      const { keyList, unprocessedRetryRounds, ...rest } = effect;
      const full = { ...rest };
      if (keyList) {
        full.itemCount = keyList.length;
        full.keys = keyList.map((k) => canon(k)).sort((a, b) => compareText(JSON.stringify(a), JSON.stringify(b)));
      }
      if (unprocessedRetryRounds > 0) full.unprocessedRetryRounds = unprocessedRetryRounds;
      if (full.items) full.items = [...full.items].sort((a, b) => compareText(String(a.recordId), String(b.recordId)));
      return this.tokens.mark(ordered(full));
    });
    const keyed = effects.map((effect, index) => ({ effect, index, key: sortKey(reduceDeep(effect)) }));
    keyed.sort((a, b) => a.key[0] - b.key[0] || compareText(a.key[1], b.key[1]) || a.index - b.index);
    const result = this.tokens.mark(canon(invocation.result));
    if (result.failedMessages) result.failedMessages = [...result.failedMessages].sort((a, b) => compareText(reduceMarks(a), reduceMarks(b)));
    return { input: invocation.input, result, effects: keyed.map((k) => k.effect) };
  }

  // The golden document of everything recorded. It throws on any violation, and when the document doesn't meet the
  // schema or the golden-file contract (canonical order, no identifiers, rounded numbers). `complete` also requires
  // every input id the catalogue lists for each recorded function.
  document({ complete = false } = {}) {
    if (this.#violations.length > 0) throw new RecorderViolation(`the recording has ${this.#violations.length} violation(s):\n- ${this.#violations.join("\n- ")}`);
    if (this.#invocations.length === 0) throw new RecorderViolation("nothing was recorded");
    const functions = {};
    for (const fn of CATALOGUE[this.scenario]) {
      const invocations = this.#invocations.filter((i) => i.fn === fn).sort((a, b) => compareText(a.input, b.input));
      if (invocations.length > 0) functions[fn] = { invocations: invocations.map((i) => this.#build(i)) };
    }
    const doc = new Numberer().visit({ schemaVersion: 1, scenario: this.scenario, functions });
    const problems = goldenProblems(doc, complete);
    if (problems.length > 0) throw new RecorderViolation(`the recording doesn't meet the golden-file contract:\n- ${problems.join("\n- ")}`);
    return doc;
  }

  toJson(options) {
    return `${JSON.stringify(this.document(options), null, 2)}\n`;
  }

  writeTo(file, options) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, this.toJson(options), "utf8");
  }
}
