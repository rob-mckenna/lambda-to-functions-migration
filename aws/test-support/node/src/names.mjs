import { RecorderViolation } from "./errors.mjs";

// Logical names and their opaque environment values (tests/scenarios.md, hazard H10 and decision DP-6).
//
// The tests set every resource variable to an opaque value that never equals a logical name. The recorder maps each
// value back to its logical name and fails on a value it can't map, so a function that hard-codes a name can't pass.
// Index names are the exception: an index is part of its table's definition and the code names it literally, so the
// literal name is accepted and an opaque alias stays optional.

export const LOGICAL = Object.freeze({
  bucket: ["bx-landing", "bx-staged", "bx-releases"],
  queue: ["bx-intake", "bx-validate", "bx-release", "bx-audit", "bx-notify-dlq"],
  topic: ["bx-batch-status"],
  table: ["bx-batches", "bx-records"],
  index: ["status-index"],
  secret: ["bx/partner-api"],
  function: [
    "bx-intake-splitter",
    "bx-record-validator",
    "bx-status-publisher",
    "bx-release-router",
    "bx-notify-sender",
    "bx-status-reconciler",
  ],
  partner: ["partner-api"],
});

export const KINDS = Object.freeze(Object.keys(LOGICAL));

const LITERAL_KINDS = new Set(["index"]);

// Key attributes of each table in the source estate; the golden file records an item's key, not its whole item.
export const TABLE_KEYS = Object.freeze({
  "bx-batches": ["batchId"],
  "bx-records": ["batchId", "recordId"],
});

export class UnmappedResourceError extends RecorderViolation {
  constructor(message) {
    super(message);
    this.name = "UnmappedResourceError";
  }
}

const ACCOUNT_LIKE = /(?<![\w.])\d{12}(?!\w)/;

export class Estate {
  #maps = new Map(KINDS.map((kind) => [kind, new Map()]));
  #forms = new Map();

  constructor({ region = "us-east-1" } = {}) {
    for (const logical of LOGICAL.bucket) this.#add("bucket", logical, { name: `opaque-${logical}`, arn: `arn:aws:s3:::opaque-${logical}` });
    for (const logical of LOGICAL.queue) {
      this.#add("queue", logical, {
        name: `opaque-${logical}`,
        url: `https://sqs.${region}.example.test/ACCOUNT_ID/opaque-${logical}`,
        arn: `arn:aws:sqs:${region}:ACCOUNT_ID:opaque-${logical}`,
      });
    }
    for (const logical of LOGICAL.topic) this.#add("topic", logical, { name: `opaque-${logical}`, arn: `arn:aws:sns:${region}:ACCOUNT_ID:opaque-${logical}` });
    for (const logical of LOGICAL.table) {
      this.#add("table", logical, { name: `opaque-${logical}`, arn: `arn:aws:dynamodb:${region}:ACCOUNT_ID:table/opaque-${logical}` });
    }
    for (const logical of LOGICAL.index) this.#add("index", logical, { name: logical });
    for (const logical of LOGICAL.secret) {
      const flat = logical.replace("/", "-");
      this.#add("secret", logical, {
        name: `opaque/${flat}`,
        arn: `arn:aws:secretsmanager:${region}:ACCOUNT_ID:secret:opaque/${flat}-a1B2c3`,
      });
    }
    for (const logical of LOGICAL.function) {
      this.#add("function", logical, { name: `opaque-${logical}`, arn: `arn:aws:lambda:${region}:ACCOUNT_ID:function:opaque-${logical}` });
    }
    for (const logical of LOGICAL.partner) this.#add("partner", logical, { url: `https://${logical}.example.test` });
  }

  #add(kind, logical, forms) {
    this.#forms.set(`${kind}:${logical}`, forms);
    for (const value of Object.values(forms)) this.alias(kind, logical, value);
  }

  // An extra opaque value for a resource, when a function's tests choose their own.
  alias(kind, logical, value) {
    if (!LOGICAL[kind]?.includes(logical)) throw new Error(`unknown ${kind} "${logical}"`);
    if (LOGICAL[kind].includes(value) && !LITERAL_KINDS.has(kind)) throw new Error(`opaque ${kind} value "${value}" equals a logical name`);
    if (ACCOUNT_LIKE.test(value)) throw new Error(`opaque ${kind} value "${value}" contains a 12-digit number; use the ACCOUNT_ID placeholder`);
    this.#maps.get(kind).set(value, logical);
  }

  forms(kind, logical) {
    const forms = this.#forms.get(`${kind}:${logical}`);
    if (!forms) throw new Error(`unknown ${kind} "${logical}"`);
    return forms;
  }

  name(kind, logical) {
    return this.forms(kind, logical).name;
  }

  arn(kind, logical) {
    return this.forms(kind, logical).arn;
  }

  url(kind, logical) {
    return this.forms(kind, logical).url;
  }

  // The logical name of an opaque value. Throws UnmappedResourceError for anything else, including a logical name.
  resolve(kind, value, what = kind) {
    if (typeof value !== "string" || value === "") throw new UnmappedResourceError(`${what}: expected a ${kind} name, got ${JSON.stringify(value)}`);
    const logical = this.#maps.get(kind)?.get(value);
    if (logical) return logical;
    if (LOGICAL[kind]?.includes(value)) {
      throw new UnmappedResourceError(`${what}: "${value}" is a logical ${kind} name used as a resource name. The function hard-codes it instead of reading its environment value (hazard H10)`);
    }
    throw new UnmappedResourceError(`${what}: can't map "${value}" to a ${kind} logical name (hazard H10)`);
  }
}
