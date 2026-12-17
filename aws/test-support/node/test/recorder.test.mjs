import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { EffectsRecorder, InMemoryDynamo, RecorderViolation, errorTypeOf } from "../src/index.mjs";
import {
  BatchWriteCommand, GetCommand, InvokeCommand, PublishCommand, PutCommand, PutItemCommand, PutObjectCommand,
  QueryCommand, ScanCommand, SendMessageBatchCommand, SendMessageCommand, UpdateCommand, UpdateItemCommand,
} from "./support/commands.mjs";
import { NOW, STATUS_INDEX, createNotifySenderHandler, idempotencyKeyFor } from "./support/reference-functions.mjs";
import { BATCH_ID, newRecorder, testDeps } from "./support/scenarios.mjs";

const SENDER = "bx-notify-sender";
const PUBLISHER = { function: "bx-status-publisher", input: "ttl-purge/bx-status-publisher/01" };
const validator = (scenario, n = 1) => ({ function: "bx-record-validator", input: `${scenario}/bx-record-validator/0${n}` });
const senderPayload = () => ({ schemaVersion: "1", batchId: BATCH_ID, target: "partner-api", idempotencyKey: idempotencyKeyFor(BATCH_ID, "partner-api"), status: "RELEASED" });
const effectsOf = (doc, fn, index = 0) => doc.functions[fn].invocations[index].effects;

async function runSender(scenario, script, input) {
  const { rec, env, clients } = newRecorder(scenario);
  const sender = createNotifySenderHandler(testDeps(clients, { fetch: rec.partnerStub({ timeoutMs: 1000, script }) }), env);
  const outcome = await rec.invoke({ function: SENDER, input }, () => sender(senderPayload(), {})).then((value) => ({ value }), (error) => ({ error }));
  return { rec, ...outcome };
}

test("partner timeout on every attempt: one http.call per attempt, one idempotency token, an error result", async () => {
  const { rec, error } = await runSender("partner-timeout", [{ timeout: true }], "partner-timeout/bx-notify-sender/01");
  assert.equal(error.errorType, "PartnerTimeout");
  const doc = rec.document();
  const invocation = doc.functions[SENDER].invocations[0];
  assert.deepEqual(invocation.result, { type: "error", errorType: "PartnerTimeout" });
  const [secret, ...calls] = invocation.effects;
  assert.equal(secret.kind, "secret.read");
  assert.deepEqual(calls.map((c) => [c.kind, c.attempt, c.outcome.type, c.timeoutMs]), [1, 2, 3].map((n) => ["http.call", n, "timeout", 1000]));
  assert.deepEqual(new Set(calls.map((c) => c.headers.idempotencyKey)), new Set(["<IDEMPOTENCY_KEY:1>"]));
  assert.equal(calls[0].target, "partner-api");
});

test("partner timeout then success: attempt 2 is the response", async () => {
  const { rec, value } = await runSender("partner-timeout", [{ timeout: true }, { status: 200, body: { receiptId: "rcpt-BX-1" } }], "partner-timeout/bx-notify-sender/02");
  assert.equal(value.receiptId, "rcpt-BX-1");
  const invocation = rec.document().functions[SENDER].invocations[0];
  assert.deepEqual(invocation.result, { type: "success", returned: { receiptId: "<RECEIPT_ID:1>" } });
  assert.deepEqual(invocation.effects.slice(1).map((c) => [c.attempt, c.outcome]), [[1, { type: "timeout" }], [2, { type: "response", status: 200 }]]);
});

test("the partner stub refuses a host the estate doesn't map", async () => {
  const { rec } = newRecorder("partner-timeout");
  const stub = rec.partnerStub({ script: [{ status: 200 }] });
  await assert.rejects(rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, () => stub("https://partner-api.contoso.example/notify", { method: "POST", body: "{}", signal: AbortSignal.timeout(500) })), RecorderViolation);
  assert.match(rec.violations[0], /can't map/);
  assert.throws(() => rec.partnerStub({ timeoutMs: 0, script: [] }), /positive integer/);
});

function partnerCall(makeSignal, options = {}) {
  const { rec } = newRecorder("partner-timeout");
  const stub = rec.partnerStub({ script: [{ status: 200 }], ...options });
  const run = rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, async () => {
    await stub(`${rec.estate.url("partner", "partner-api")}/notify`, { method: "POST", body: "{}", signal: makeSignal() });
  });
  return { rec, run };
}

test("the partner timeout is the one the code set on its request, read from the signal", async () => {
  const { rec, run } = await partnerCall(() => AbortSignal.timeout(2500));
  await run;
  assert.equal(effectsOf(rec.document(), SENDER)[0].timeoutMs, 2500);
  const matching = await partnerCall(() => AbortSignal.timeout(2500), { timeoutMs: 2500 });
  await matching.run;
  assert.equal(matching.rec.violations.length, 0);
});

test("a partner request with no signal has no timeout: a violation (H09)", async () => {
  const { rec, run } = await partnerCall(() => undefined, { timeoutMs: 1000 });
  await assert.rejects(run, /no timeout/);
  assert.match(rec.violations[0], /no timeout/);
  assert.throws(() => rec.document(), RecorderViolation);
});

test("a timeout that differs from the one the test declares is a violation", async () => {
  const { rec, run } = await partnerCall(() => AbortSignal.timeout(5000), { timeoutMs: 1000 });
  await assert.rejects(run, /sets a 5000 ms timeout but the test declares 1000 ms/);
  assert.equal(rec.violations.length, 1);
});

test("a signal whose timeout can't be read is a violation: a manual abort, or a signal made outside the invocation", async () => {
  const manual = await partnerCall(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1000).unref();
    return controller.signal;
  });
  await assert.rejects(manual.run, /no timeout the recorder can read/);
  const early = AbortSignal.timeout(1000);
  const outside = await partnerCall(() => early);
  await assert.rejects(outside.run, /no timeout the recorder can read/);
});

test("AbortSignal.any: the timeout is the smallest among the timed inputs; no timed input is a violation", async () => {
  const combined = await partnerCall(() => AbortSignal.any([AbortSignal.timeout(3000), new AbortController().signal, AbortSignal.timeout(800)]));
  await combined.run;
  assert.equal(effectsOf(combined.rec.document(), SENDER)[0].timeoutMs, 800);
  const untimed = await partnerCall(() => AbortSignal.any([new AbortController().signal]));
  await assert.rejects(untimed.run, /no timeout the recorder can read/);
});

test("the original AbortSignal.timeout and AbortSignal.any are back after an invocation, even one that throws", async () => {
  const { timeout, any } = AbortSignal;
  const { rec } = newRecorder("partner-timeout");
  let inside;
  await assert.rejects(rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, async () => {
    inside = AbortSignal.timeout;
    throw new Error("boom");
  }), /boom/);
  assert.notEqual(inside, timeout, "wrapped while the function runs");
  assert.equal(AbortSignal.timeout, timeout);
  assert.equal(AbortSignal.any, any);
});

test("a new createHandler call is a cold start: the secret is read once per instance, not once per invocation", async () => {
  const secretReads = (rec) => rec.document().functions[SENDER].invocations.map((i) => i.effects.filter((e) => e.kind === "secret.read").length);
  const ok = (rec) => rec.partnerStub({ script: [{ status: 200, body: { receiptId: "rcpt-BX-1" } }] });
  const first = newRecorder("partner-timeout");
  const warm = createNotifySenderHandler(testDeps(first.clients, { fetch: ok(first.rec) }), first.env);
  await first.rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, () => warm(senderPayload(), {}));
  await first.rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/02" }, () => warm(senderPayload(), {}));
  assert.deepEqual(secretReads(first.rec), [1, 0]);
  const second = newRecorder("partner-timeout");
  const cold = createNotifySenderHandler(testDeps(second.clients, { fetch: ok(second.rec) }), second.env);
  await second.rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, () => cold(senderPayload(), {}));
  assert.deepEqual(secretReads(second.rec), [1]);
});

test("concurrent last part: interleaved invocations on one double, emission order kept", async () => {
  const scenario = "concurrent-last-part";
  const { rec, env, clients } = newRecorder(scenario);
  rec.dynamo.seed("bx-batches", [{ batchId: BATCH_ID, version: 1, partsValidated: 1 }]);
  const complete = async () => {
    for (;;) {
      const { Item } = await clients.dynamoDocument.send(new GetCommand({ TableName: env.BATCHES_TABLE_NAME, Key: { batchId: BATCH_ID } }));
      try {
        await clients.dynamoDocument.send(new UpdateCommand({
          TableName: env.BATCHES_TABLE_NAME,
          Key: { batchId: BATCH_ID },
          UpdateExpression: "SET updatedAt = :now, version = version + :one ADD partsValidated :one",
          ConditionExpression: "version = :v",
          ExpressionAttributeValues: { ":now": NOW, ":one": 1, ":v": Item.version },
        }));
        return;
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
      }
    }
  };
  let interleaved = false;
  rec.dynamo.beforeCall(async ({ operation }) => {
    if (operation !== "update" || interleaved) return;
    interleaved = true;
    await rec.invoke(validator(scenario, 2), complete);
  });
  await rec.invoke(validator(scenario, 1), complete);
  const doc = rec.document();
  const [first, second] = doc.functions["bx-record-validator"].invocations;
  assert.deepEqual(first.effects.map((e) => e.outcome), ["condition-failed", "applied"], "01 lost the race, then retried");
  assert.deepEqual(first.effects.map((e) => e.condition), [{ type: "version_equals", expectedVersion: 1 }, { type: "version_equals", expectedVersion: 2 }]);
  assert.deepEqual(second.effects.map((e) => e.outcome), ["applied"]);
  assert.equal(rec.dynamo.get("bx-batches", { batchId: BATCH_ID }).partsValidated, 3);
});

test("batch write: separate parts of one batch in one invocation are separate effects, retries stay with their own call", async () => {
  const scenario = "concurrent-last-part";
  const dynamo = new InMemoryDynamo().leaveUnprocessed("bx-records", [1, 0, 0]);
  const { rec, clients } = newRecorder(scenario, { dynamo });
  const table = rec.estate.name("table", "bx-records");
  const put = (recordIds) => recordIds.map((recordId) => ({ PutRequest: { Item: { batchId: BATCH_ID, recordId, status: "VALID" } } }));
  const write = (request) => clients.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [table]: request } }));
  await rec.invoke(validator(scenario), async () => {
    const first = await write(put(["r1", "r2"]));
    await write(put(["r3", "r4", "r5"]));
    await write(Object.values(first.UnprocessedItems).flat());
  });
  const writes = effectsOf(rec.document(), "bx-record-validator");
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.map((w) => [w.operation, w.key]), [["batch-put", { batchId: "<BATCH_ID:1>" }], ["batch-put", { batchId: "<BATCH_ID:1>" }]]);
  assert.deepEqual(writes.map((w) => w.items.map((i) => i.recordId)), [["r1", "r2"], ["r3", "r4", "r5"]]);
  assert.deepEqual(writes.map((w) => w.unprocessedRetryRounds), [1, undefined]);
});

test("batch write: one call over two partition keys, and a retry that mixes new items, are refused", async () => {
  const scenario = "concurrent-last-part";
  const mixed = async (second) => {
    const { rec, clients } = newRecorder(scenario, { dynamo: new InMemoryDynamo().leaveUnprocessed("bx-records", [1]) });
    const table = rec.estate.name("table", "bx-records");
    const put = (batchId, recordId) => ({ PutRequest: { Item: { batchId, recordId } } });
    return assert.rejects(rec.invoke(validator(scenario), async () => {
      await clients.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [table]: [put("BX-1", "r1"), put("BX-1", "r2")] } }));
      await clients.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [table]: second(put) } }));
    }), RecorderViolation);
  };
  await mixed((put) => [put("BX-1", "r2"), put("BX-2", "r9")]);
  await mixed((put) => [put("BX-1", "r2"), put("BX-1", "r9")]);
});

test("batch write: unprocessed items are retried and counted, items sorted by recordId", async () => {
  const scenario = "concurrent-last-part";
  const dynamo = new InMemoryDynamo().leaveUnprocessed("bx-records", [2, 1]);
  const { rec, env, clients } = newRecorder(scenario, { dynamo });
  await rec.invoke(validator(scenario), async () => {
    let request = ["r3", "r1", "r4", "r2"].map((recordId) => ({ PutRequest: { Item: { batchId: BATCH_ID, recordId, status: "VALID" } } }));
    while (request.length > 0) {
      const out = await clients.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [rec.estate.name("table", "bx-records")]: request } }));
      request = Object.values(out.UnprocessedItems).flat();
    }
  });
  const [write] = effectsOf(rec.document(), "bx-record-validator");
  assert.equal(write.operation, "batch-put");
  assert.deepEqual(write.key, { batchId: "<BATCH_ID:1>" });
  assert.deepEqual(write.items.map((i) => i.recordId), ["r1", "r2", "r3", "r4"]);
  assert.equal(write.unprocessedRetryRounds, 2);
  assert.ok(env);
});

test("batch write: unprocessed items that are dropped are a violation", async () => {
  const scenario = "concurrent-last-part";
  const { rec, clients } = newRecorder(scenario, { dynamo: new InMemoryDynamo().leaveUnprocessed("bx-records", [1]) });
  const items = ["r1", "r2"].map((recordId) => ({ PutRequest: { Item: { batchId: BATCH_ID, recordId } } }));
  await assert.rejects(rec.invoke(validator(scenario), () => clients.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [rec.estate.name("table", "bx-records")]: items } }))), /1 unprocessed bx-records items were dropped/);
});

test("the document and native clients record the same effects", async () => {
  const run = async (flavour) => {
    const { rec, env, clients } = newRecorder("concurrent-last-part");
    await rec.invoke(validator("concurrent-last-part"), async () => {
      if (flavour === "document") {
        await clients.dynamoDocument.send(new PutCommand({ TableName: env.BATCHES_TABLE_NAME, Item: { batchId: BATCH_ID, status: "RECEIVED", version: 0, updatedAt: NOW }, ConditionExpression: "attribute_not_exists(batchId)" }));
        await clients.dynamoDocument.send(new UpdateCommand({ TableName: env.BATCHES_TABLE_NAME, Key: { batchId: BATCH_ID }, UpdateExpression: "SET #s = :s, version = version + :one", ConditionExpression: "version = :v", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "VALIDATED", ":one": 1, ":v": 0 } }));
        await clients.dynamoDocument.send(new QueryCommand({ TableName: env.BATCHES_TABLE_NAME, IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "VALIDATED" } }));
      } else {
        await clients.dynamoNative.send(new PutItemCommand({ TableName: env.BATCHES_TABLE_NAME, Item: { batchId: { S: BATCH_ID }, status: { S: "RECEIVED" }, version: { N: "0" }, updatedAt: { S: NOW } }, ConditionExpression: "attribute_not_exists(batchId)" }));
        await clients.dynamoNative.send(new UpdateItemCommand({ TableName: env.BATCHES_TABLE_NAME, Key: { batchId: { S: BATCH_ID } }, UpdateExpression: "SET #s = :s, version = version + :one", ConditionExpression: "version = :v", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": { S: "VALIDATED" }, ":one": { N: "1" }, ":v": { N: "0" } } }));
        const page = await clients.dynamoNative.send(new QueryCommand({ TableName: env.BATCHES_TABLE_NAME, IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": { S: "VALIDATED" } } }));
        assert.equal(page.Items[0].batchId.S, BATCH_ID);
      }
    });
    return effectsOf(rec.document(), "bx-record-validator");
  };
  const document = await run("document");
  assert.deepEqual(await run("native"), document);
  assert.deepEqual(document.map((e) => e.kind), ["item.write", "item.write", "item.query"]);
  assert.deepEqual(document[2], { kind: "item.query", table: "bx-batches", index: "status-index", key: { status: "VALIDATED" }, pages: 1, itemCount: 1, keys: [{ batchId: "<BATCH_ID:1>" }] });
});

test("a synchronous hand-off that fails records errorType, and the reconciler's WARN log sorts after it", async () => {
  const { rec, env, clients } = newRecorder("stuck-batch");
  rec.handoffs({ [SENDER]: { inputs: ["stuck-batch/bx-notify-sender/01"], handler: async () => { throw Object.assign(new Error("boom"), { errorType: "PartnerTimeout" }); } } });
  await rec.invoke({ function: "bx-status-reconciler", input: "stuck-batch/bx-status-reconciler/01" }, async () => {
    const reply = await clients.lambda.send(new InvokeCommand({ FunctionName: env.NOTIFY_FUNCTION_ARN, InvocationType: "RequestResponse", Payload: JSON.stringify(senderPayload()) }));
    assert.equal(reply.FunctionError, "Unhandled");
    rec.logLine(JSON.stringify({ level: "WARNING", message: "Notify failed", batchId: BATCH_ID }));
  });
  const doc = rec.document();
  const reconcile = doc.functions["bx-status-reconciler"].invocations[0];
  assert.deepEqual(reconcile.effects.map((e) => e.kind), ["handoff.send", "log.entry"]);
  assert.equal(reconcile.effects[0].errorType, "PartnerTimeout");
  assert.equal(reconcile.effects[0].response, undefined);
  assert.deepEqual(reconcile.effects[1], { kind: "log.entry", level: "WARN", message: "Notify failed", correlation: { batchId: "<BATCH_ID:1>" } });
  assert.deepEqual(doc.functions[SENDER].invocations[0].result, { type: "error", errorType: "PartnerTimeout" });
});

test("an asynchronous hand-off is recorded and kept for the test to run", async () => {
  const { rec, env, clients } = newRecorder("partner-timeout");
  await rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, async () => {
    const reply = await clients.lambda.send(new InvokeCommand({ FunctionName: env.NOTIFY_FUNCTION_ARN, InvocationType: "Event", Payload: Buffer.from(JSON.stringify(senderPayload())) }));
    assert.equal(reply.StatusCode, 202);
  });
  assert.equal(rec.asyncHandoffs.length, 1);
  assert.equal(rec.asyncHandoffs[0].target, SENDER);
  const [handoff] = effectsOf(rec.document(), SENDER);
  assert.deepEqual([handoff.mode, handoff.target, handoff.payload.batchId], ["async", SENDER, "<BATCH_ID:1>"]);
});

test("S3, SQS and SNS effects: CRLF digest, batch entries, event type from the Subject only", async () => {
  const { rec, env, clients } = newRecorder("ttl-purge");
  const queue = env.VALIDATE_QUEUE_URL;
  await rec.invoke({ function: "bx-status-publisher", input: "ttl-purge/bx-status-publisher/01" }, async () => {
    await clients.s3.send(new PutObjectCommand({ Bucket: env.STAGED_BUCKET_NAME, Key: "k", Body: "a\r\nb\r\n", ContentType: "text/plain" }));
    await clients.sqs.send(new SendMessageBatchCommand({ QueueUrl: queue, Entries: [{ Id: "1", MessageBody: '{"n":1}' }, { Id: "2", MessageBody: '{"n":2}', MessageAttributes: { kind: { DataType: "String", StringValue: "x" } } }] }));
    const topic = rec.estate.arn("topic", "bx-batch-status");
    await clients.sns.send(new PublishCommand({ TopicArn: topic, Subject: "BatchValidated", Message: '{"batchId":"BX-1"}', MessageAttributes: { status: { DataType: "String", StringValue: "VALIDATED" } } }));
    await clients.sns.send(new PublishCommand({ TopicArn: topic, Subject: "BatchRejected", Message: '{"batchId":"BX-2"}', MessageAttributes: { eventType: { DataType: "String", StringValue: "Other" }, status: { DataType: "String", StringValue: "REJECTED" } } }));
  });
  const effects = effectsOf(rec.document(), "bx-status-publisher");
  const put = effects.find((e) => e.kind === "object.put");
  assert.deepEqual(put.content, { byteLength: 4, lineCount: 2, sha256: createHash("sha256").update("a\nb\n").digest("hex") });
  assert.equal(put.store, "bx-staged");
  assert.deepEqual(effects.filter((e) => e.kind === "message.send").map((e) => [e.queue, e.attributes]), [["bx-validate", undefined], ["bx-validate", { kind: "x" }]]);
  assert.deepEqual(effects.filter((e) => e.kind === "event.publish").map((e) => [e.eventType, e.attributes]).sort(), [["BatchRejected", { eventType: "Other", status: "REJECTED" }], ["BatchValidated", { status: "VALIDATED" }]]);
});

test("an eventType message attribute is no substitute for the Subject", async () => {
  const { rec, clients } = newRecorder("ttl-purge");
  const publish = () => clients.sns.send(new PublishCommand({ TopicArn: rec.estate.arn("topic", "bx-batch-status"), Message: "{}", MessageAttributes: { eventType: { DataType: "String", StringValue: "BatchRejected" } } }));
  await assert.rejects(rec.invoke(PUBLISHER, publish), /event type is the Subject/);
});

test("a function that hard-codes a logical name fails even when it swallows the error (H10)", async () => {
  const { rec, clients } = newRecorder("happy-path");
  const run = rec.invoke({ function: "bx-status-publisher", input: "happy-path/bx-status-publisher/01" }, async () => {
    try {
      await clients.s3.send(new PutObjectCommand({ Bucket: "bx-staged", Key: "k", Body: "x" }));
    } catch {
      // swallowed on purpose
    }
  });
  await assert.rejects(run, /logical bucket name/);
  assert.throws(() => rec.document(), /1 violation/);
});

test("index names are literal; table names still must not be (H10)", async () => {
  const { rec, env, clients } = newRecorder("stuck-batch");
  const query = (extra) => clients.dynamoDocument.send(new QueryCommand({ TableName: env.BATCHES_TABLE_NAME, IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "RELEASED" }, ...extra }));
  await rec.invoke({ function: "bx-status-reconciler", input: "stuck-batch/bx-status-reconciler/01" }, () => query());
  assert.equal(STATUS_INDEX, "status-index");
  assert.equal(rec.violations.length, 0);

  const bad = newRecorder("stuck-batch");
  const literalTable = () => bad.clients.dynamoDocument.send(new QueryCommand({ TableName: "bx-batches", IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "RELEASED" } }));
  await assert.rejects(bad.rec.invoke({ function: "bx-status-reconciler", input: "stuck-batch/bx-status-reconciler/01" }, literalTable), /logical table name/);
});

test("anything the recorder can't record is refused", async () => {
  const cases = {
    "an unsupported command": (c, env) => c.dynamoDocument.send(new ScanCommand({ TableName: env.BATCHES_TABLE_NAME })),
    "a FilterExpression": (c, env) => c.dynamoDocument.send(new QueryCommand({ TableName: env.BATCHES_TABLE_NAME, IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", FilterExpression: "version > :v", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "A", ":v": 1 } })),
    "a SQS body that isn't JSON": (c, env) => c.sqs.send(new SendMessageCommand({ QueueUrl: env.VALIDATE_QUEUE_URL, MessageBody: "plain text" })),
    "an unknown hand-off target": (c) => c.lambda.send(new InvokeCommand({ FunctionName: "opaque-bx-other", InvocationType: "Event", Payload: "{}" })),
    "a SNS publish without an event type": (c, env, rec) => c.sns.send(new PublishCommand({ TopicArn: rec.estate.arn("topic", "bx-batch-status"), Message: "{}" })),
    "a batch write of a delete request": (c, env) => c.dynamoDocument.send(new BatchWriteCommand({ RequestItems: { [env.BATCHES_TABLE_NAME]: [{ DeleteRequest: { Key: { batchId: "x" } } }] } })),
    "an update expression outside the subset": (c, env) => c.dynamoDocument.send(new UpdateCommand({ TableName: env.BATCHES_TABLE_NAME, Key: { batchId: "x" }, UpdateExpression: "REMOVE a" })),
    "a command that isn't an SDK command": (c) => c.sqs.send({ input: {} }),
    "a hand-off with no handler": (c, env) => c.lambda.send(new InvokeCommand({ FunctionName: env.NOTIFY_FUNCTION_ARN, InvocationType: "RequestResponse", Payload: "{}" })),
  };
  for (const [name, act] of Object.entries(cases)) {
    const { rec, env, clients } = newRecorder("happy-path");
    await assert.rejects(rec.invoke({ function: "bx-status-publisher", input: "happy-path/bx-status-publisher/01" }, () => act(clients, env, rec)), RecorderViolation, name);
    assert.equal(rec.violations.length >= 1, true, name);
    assert.throws(() => rec.document(), RecorderViolation, name);
  }
});

test("a query that isn't followed to its last page is a violation", async () => {
  const dynamo = new InMemoryDynamo({ pageSize: 1 });
  const { rec, env, clients } = newRecorder("stuck-batch", { dynamo });
  dynamo.seed("bx-batches", [{ batchId: "BX-1", status: "RELEASED", updatedAt: "a" }, { batchId: "BX-2", status: "RELEASED", updatedAt: "b" }]);
  const query = (startKey) => clients.dynamoDocument.send(new QueryCommand({ TableName: env.BATCHES_TABLE_NAME, IndexName: STATUS_INDEX, KeyConditionExpression: "#s = :s", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":s": "RELEASED" }, ExclusiveStartKey: startKey }));
  await assert.rejects(rec.invoke({ function: "bx-status-reconciler", input: "stuck-batch/bx-status-reconciler/01" }, () => query()), /wasn't followed to its last page/);
});

test("metrics: DP-4 is enforced and the Powertools service dimension is dropped", async () => {
  const line = (over = {}) => JSON.stringify({ _aws: { Timestamp: 0, CloudWatchMetrics: [{ Namespace: "BatchExchange", Dimensions: [["Status", "service"]], Metrics: [{ Name: "StuckBatches", Unit: "Count" }] }] }, Status: "RELEASED", service: "x", StuckBatches: 2, ...over });
  const bad = {
    namespace: line({ _aws: { CloudWatchMetrics: [{ Namespace: "Other", Dimensions: [["Status"]], Metrics: [{ Name: "StuckBatches", Unit: "Count" }] }] } }),
    "dimension FunctionName": line({ _aws: { CloudWatchMetrics: [{ Namespace: "BatchExchange", Dimensions: [["Status", "FunctionName"]], Metrics: [{ Name: "StuckBatches", Unit: "Count" }] }] }, FunctionName: "f" }),
    unit: line({ _aws: { CloudWatchMetrics: [{ Namespace: "BatchExchange", Dimensions: [["Status"]], Metrics: [{ Name: "StuckBatches", Unit: "Milliseconds" }] }] } }),
    "non-integer": line({ StuckBatches: 1.5 }),
    "log level": JSON.stringify({ level: "CRITICAL", message: "x" }),
  };
  for (const [name, text] of Object.entries(bad)) {
    const { rec } = newRecorder("ttl-purge");
    await assert.rejects(rec.invoke(PUBLISHER, async () => { rec.logLine(text); }), RecorderViolation, name);
  }
  const { rec } = newRecorder("ttl-purge");
  await rec.invoke(PUBLISHER, async () => { rec.logLine(line()); });
  assert.deepEqual(effectsOf(rec.document(), "bx-status-publisher"), [{ kind: "metric.emit", namespace: "BatchExchange", name: "StuckBatches", unit: "Count", value: 2, dimensions: { Status: "RELEASED" } }]);
});

test("captureOutput routes function log lines and passes everything else through", async () => {
  const { rec } = newRecorder("ttl-purge");
  const seen = [];
  const original = process.stdout.write;
  process.stdout.write = (chunk) => { seen.push(String(chunk)); return true; };
  const restore = rec.captureOutput();
  try {
    await rec.invoke(PUBLISHER, async () => {
      process.stdout.write(`${JSON.stringify({ level: "INFO", message: "Reconciled" })}\n`);
      process.stdout.write("plain output\n");
      process.stdout.write(`${JSON.stringify({ other: true })}\n`);
    });
  } finally {
    restore();
    process.stdout.write = original;
  }
  assert.deepEqual(seen, ["plain output\n", `${JSON.stringify({ other: true })}\n`]);
  assert.equal(effectsOf(rec.document(), "bx-status-publisher").length, 1);
});

test("results: failed messages sorted, a returned object kept, errors mapped to the closed list", async () => {
  const cases = [
    [{ batchItemFailures: [{ itemIdentifier: "msg-2" }, { itemIdentifier: "msg-1" }] }, { type: "success", failedMessages: ["msg-1", "msg-2"] }],
    [{ batchItemFailures: [] }, { type: "success" }],
    [{ receiptId: "x" }, { type: "success", returned: { receiptId: "x" } }],
    [undefined, { type: "success" }],
  ];
  for (const [value, expected] of cases) {
    const { rec } = newRecorder("concurrent-last-part");
    await rec.invoke(validator("concurrent-last-part"), async () => value);
    assert.deepEqual(effectsOf(rec.document(), "bx-record-validator"), []);
    assert.deepEqual(rec.document().functions["bx-record-validator"].invocations[0].result, expected);
  }
  assert.equal(errorTypeOf({ errorType: "PartnerError" }), "PartnerError");
  assert.equal(errorTypeOf({ name: "PartnerTimeout" }), "PartnerTimeout");
  assert.equal(errorTypeOf(new TypeError("x")), "Unexpected");
  const { rec } = newRecorder("concurrent-last-part");
  await assert.rejects(rec.invoke(validator("concurrent-last-part"), async () => { throw new TypeError("x"); }), TypeError);
  assert.deepEqual(rec.document().functions["bx-record-validator"].invocations[0].result, { type: "error", errorType: "Unexpected" });
});

test("invalid results and invocations are refused", async () => {
  for (const value of [[1], "text", 5, { batchItemFailures: [{ itemIdentifier: "a" }], extra: 1 }, { batchItemFailures: [{}] }]) {
    const { rec } = newRecorder("concurrent-last-part");
    await assert.rejects(rec.invoke(validator("concurrent-last-part"), async () => value), RecorderViolation, JSON.stringify(value));
  }
  const { rec, env, clients } = newRecorder("poison-record");
  await assert.rejects(clients.sqs.send(new SendMessageCommand({ QueueUrl: env.VALIDATE_QUEUE_URL, MessageBody: "{}" })), /outside an invocation/);
  await assert.rejects(rec.invoke({ function: "bx-release-router", input: "poison-record/bx-release-router/01" }, async () => {}), /isn't a function of scenario/);
  await assert.rejects(rec.invoke({ function: "bx-record-validator", input: "happy-path/bx-record-validator/01" }, async () => {}), /must start with/);
  await rec.invoke(validator("poison-record", 1), async () => {});
  await assert.rejects(rec.invoke(validator("poison-record", 1), async () => {}), /already recorded/);
  assert.throws(() => new EffectsRecorder({ scenario: "unknown" }), /unknown scenario/);
});

test("token numbers follow first appearance, not sort order; ties keep emission order", async () => {
  const { rec, env, clients } = newRecorder("ttl-purge");
  rec.tokens.pattern("BATCH_ID", /BX-60\d{4}-v-000\d/);
  await rec.invoke(PUBLISHER, async () => {
    for (const id of ["BX-602000-v-0002", "BX-601000-v-0001"]) {
      await clients.sqs.send(new SendMessageCommand({ QueueUrl: env.VALIDATE_QUEUE_URL, MessageBody: JSON.stringify({ batchId: id, n: id }) }));
    }
  });
  const bodies = effectsOf(rec.document(), "bx-status-publisher").map((e) => e.body.batchId);
  assert.deepEqual(bodies, ["<BATCH_ID:1>", "<BATCH_ID:2>"], "same identity, so emission order stays, and ids are numbered as they appear");
});

test("document: complete requires every input id of each recorded function", async () => {
  const { rec } = newRecorder("partner-timeout");
  await rec.invoke({ function: SENDER, input: "partner-timeout/bx-notify-sender/01" }, async () => {});
  assert.ok(rec.document());
  assert.throws(() => rec.document({ complete: true }), /bx-notify-sender\/02/);
});
