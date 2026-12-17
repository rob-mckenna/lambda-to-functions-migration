// Synthetic end-to-end runs of the reference functions, one builder per fixture. The fixtures in aws/test-support/fixtures
// are the documents these produce; they show that the recorder's output meets the golden-file contract, and the Java
// recorder's self-tests reproduce their sections. They are not the golden files in tests/golden, which the golden-file
// capture produces from the real functions.

import { generate } from "../../../../../data/generate.mjs";
import { EffectsRecorder, InMemoryDynamo } from "../../src/index.mjs";
import {
  NOW, createNotifySenderHandler, createReconcilerHandler, createRouterHandler, createSplitterHandler, environment, idempotencyKeyFor,
} from "./reference-functions.mjs";

export const BATCH_ID = "BX-601104-v-0001";

export function newRecorder(scenario, options) {
  const rec = new EffectsRecorder({ scenario, ...options });
  const env = environment(rec.estate);
  rec.tokens
    .pattern("BATCH_ID", /BX-601104-v-0001/)
    .literal("TIMESTAMP", NOW)
    .literal("IDEMPOTENCY_KEY", idempotencyKeyFor(BATCH_ID, "partner-api"))
    .pattern("RECEIPT_ID", /rcpt-BX-\d+/);
  return { rec, env, clients: rec.clients() };
}

// The deps the functions take: the recorder's clients, a fixed clock, a sleep that doesn't wait and a fixed random.
export function testDeps(clients, overrides = {}) {
  return {
    s3: clients.s3,
    sqs: clients.sqs,
    sns: clients.sns,
    dynamo: clients.dynamoDocument,
    lambda: clients.lambda,
    secretsManager: clients.secretsManager,
    now: () => new Date(NOW),
    sleep: async () => {},
    random: () => 0.5,
    ...overrides,
  };
}

export const batchFile = (records = 10) => generate({ seed: 42, records });

export function splitterEvent(estate) {
  const notification = { Records: [{ s3: { bucket: { name: estate.name("bucket", "bx-landing") }, object: { key: "incoming/BX-601104.dat", versionId: "v-0001" } } }] };
  return { Records: [{ messageId: "msg-in-1", body: JSON.stringify(notification) }] };
}

export function routerEvent() {
  const envelope = { Type: "Notification", Message: JSON.stringify({ schemaVersion: "1", batchId: BATCH_ID, status: "VALIDATED" }), MessageAttributes: { status: { Type: "String", Value: "VALIDATED" } } };
  return { Records: [{ messageId: "msg-in-2", body: JSON.stringify(envelope) }] };
}

export async function runSplitter(rec, clients, env, input, file) {
  clients.s3.seed("bx-landing", "incoming/BX-601104.dat", file);
  const handler = createSplitterHandler(testDeps(clients), env);
  return rec.invoke({ function: "bx-intake-splitter", input }, () => handler(splitterEvent(rec.estate), {}));
}

export async function malformedTrailer() {
  const { rec, env, clients } = newRecorder("malformed-trailer");
  const file = batchFile().replace("T|10|", "T|11|");
  await runSplitter(rec, clients, env, "malformed-trailer/bx-intake-splitter/01", file);
  return { rec, document: rec.document({ complete: true }) };
}

export async function duplicateDelivery() {
  const { rec, env, clients } = newRecorder("duplicate-delivery");
  const file = batchFile();
  await runSplitter(rec, clients, env, "duplicate-delivery/bx-intake-splitter/01", file);
  await runSplitter(rec, clients, env, "duplicate-delivery/bx-intake-splitter/02", file);
  rec.dynamo.seed("bx-batches", [{ batchId: BATCH_ID, status: "VALIDATED", version: 3, updatedAt: "2026-12-16T22:00:00Z" }]);
  const route = createRouterHandler(testDeps(clients), env);
  await rec.invoke({ function: "bx-release-router", input: "duplicate-delivery/bx-release-router/01" }, () => route(routerEvent(), {}));
  await rec.invoke({ function: "bx-release-router", input: "duplicate-delivery/bx-release-router/02" }, () => route(routerEvent(), {}));
  return { rec, document: rec.document({ complete: true }) };
}

export const STUCK_AFTER = "2026-12-16T00:30:00Z";

export async function stuckBatch() {
  const dynamo = new InMemoryDynamo({ pageSize: 1 });
  const { rec, env, clients } = newRecorder("stuck-batch", { dynamo });
  rec.tokens.literal("TIMESTAMP", STUCK_AFTER);
  dynamo.seed("bx-batches", [
    { batchId: "BX-700001", status: "RELEASED", version: 2, updatedAt: "2026-12-14T08:00:00Z" },
    { batchId: "BX-700002", status: "RELEASED", version: 1, updatedAt: "2026-12-15T02:00:00Z" },
    { batchId: "BX-700003", status: "RELEASED", version: 1, updatedAt: "2026-12-16T20:00:00Z" },
    { batchId: "BX-700004", status: "RECEIVED", version: 0, updatedAt: "2026-12-10T08:00:00Z" },
  ]);
  const partner = rec.partnerStub({ timeoutMs: 1000, script: ({ body }) => ({ status: 200, body: { receiptId: `rcpt-${body.batchId}` } }) });
  const sender = createNotifySenderHandler(testDeps(clients, { fetch: partner }), env);
  for (const id of ["BX-700001", "BX-700002"]) rec.tokens.literal("IDEMPOTENCY_KEY", idempotencyKeyFor(id, "partner-api"));
  rec.handoffs({ "bx-notify-sender": { inputs: ["stuck-batch/bx-notify-sender/01", "stuck-batch/bx-notify-sender/02"], handler: sender } });
  const reconcile = createReconcilerHandler(testDeps(clients), env);
  const restore = rec.captureOutput();
  try {
    await rec.invoke({ function: "bx-status-reconciler", input: "stuck-batch/bx-status-reconciler/01" }, () => reconcile({}, {}));
  } finally {
    restore();
  }
  return { rec, document: rec.document({ complete: true }) };
}
