// Small synthetic stand-ins for the six functions of the estate, written only to drive the recorder in its self-tests and
// to build the fixtures. They are not the migration's functions and make no claim about how those are written. They
// do follow the injection seam of aws/test-support/README.md, which the functions copy: each module exports a
// `create…Handler(deps, env)` factory that returns `async (event, context) => …`. A real function file adds
// `defaultDeps()` (the real SDK clients, built once at module scope) and
// `export const handler = createHandler(defaultDeps(), process.env)`; the stand-ins leave both out because they run
// without the SDK. State that outlives an invocation (the secret cache) lives in the returned instance.

import { createHash } from "node:crypto";

import {
  GetObjectCommand, GetSecretValueCommand, InvokeCommand, PutCommand, PutObjectCommand, QueryCommand, SendMessageCommand, UpdateCommand,
} from "./commands.mjs";

export const NOW = "2026-12-17T00:30:00Z";

// A date as the estate writes timestamps: ISO 8601 UTC, whole seconds.
const stamp = (date) => date.toISOString().replace(".000Z", "Z");

// Opaque environment values: ARN- or URL-shaped, containing ACCOUNT_ID, never a logical name.
export function environment(estate) {
  return {
    STAGED_BUCKET_NAME: estate.name("bucket", "bx-staged"),
    RELEASES_BUCKET_NAME: estate.arn("bucket", "bx-releases"),
    VALIDATE_QUEUE_URL: estate.url("queue", "bx-validate"),
    BATCHES_TABLE_NAME: estate.name("table", "bx-batches"),
    NOTIFY_FUNCTION_ARN: estate.arn("function", "bx-notify-sender"),
    PARTNER_API_SECRET_ARN: estate.arn("secret", "bx/partner-api"),
    PARTNER_API_URL: `${estate.url("partner", "partner-api")}/notify`,
    STUCK_BATCH_HOURS: "24",
  };
}

export const idempotencyKeyFor = (batchId, target) => createHash("sha256").update(`${batchId}|${target}`).digest("hex").slice(0, 32);

const json = (value) => JSON.stringify(value);
const readJson = (bytes) => JSON.parse(Buffer.from(bytes).toString("utf8"));

// ---- intake splitter ---------------------------------------------------------------------------------------------

export function createSplitterHandler({ s3, sqs, dynamo, now }, env) {
  return async function handler(event, _context) {
    const at = stamp(now());
    for (const record of event.Records) {
      const { s3: notification } = JSON.parse(record.body).Records[0];
      const { key, versionId } = notification.object;
      const object = await s3.send(new GetObjectCommand({ Bucket: notification.bucket.name, Key: key, VersionId: versionId }));
      const lines = (await object.Body.transformToString()).trimEnd().split("\n");
      const batchId = `${key.match(/(BX-\d+)/)[1]}-${versionId}`;
      const details = lines.filter((line) => line.startsWith("D|"));
      const trailer = lines.at(-1).split("|");
      const expected = Number(trailer[1]);

      try {
        await dynamo.send(new PutCommand({
          TableName: env.BATCHES_TABLE_NAME,
          Item: { batchId, status: "RECEIVED", version: 0, receivedAt: at, updatedAt: at, partsValidated: 0 },
          ConditionExpression: "attribute_not_exists(batchId)",
        }));
      } catch (error) {
        if (error.name === "ConditionalCheckFailedException") continue;
        throw error;
      }

      if (details.length !== expected) {
        await dynamo.send(new UpdateCommand({
          TableName: env.BATCHES_TABLE_NAME,
          Key: { batchId },
          UpdateExpression: "SET #s = :rejected, rejectReason = :reason, updatedAt = :now, version = version + :one",
          ConditionExpression: "version = :v",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":rejected": "REJECTED", ":reason": `trailer count ${expected} but ${details.length} detail records`, ":now": at, ":one": 1, ":v": 0 },
        }));
        continue;
      }

      const types = ["NEW", "CHANGE", "CLOSE"];
      for (const [index, recordType] of types.entries()) {
        const part = details.filter((line) => line.split("|")[2] === recordType);
        const stagedKey = `${batchId}/part-${index + 1}.dat`;
        await s3.send(new PutObjectCommand({ Bucket: env.STAGED_BUCKET_NAME, Key: stagedKey, Body: `${part.join("\n")}\n`, ContentType: "text/plain" }));
        await sqs.send(new SendMessageCommand({
          QueueUrl: env.VALIDATE_QUEUE_URL,
          MessageBody: json({ schemaVersion: "1", batchId, partNumber: index + 1, partCount: types.length, recordType, stagedObject: { bucket: "bx-staged", key: stagedKey }, detailCount: part.length }),
        }));
      }
    }
  };
}

// ---- release router ----------------------------------------------------------------------------------------------

export function createRouterHandler({ s3, dynamo, lambda, now }, env) {
  return async function handler(event, _context) {
    const at = stamp(now());
    for (const record of event.Records) {
      const envelope = JSON.parse(record.body);
      const status = envelope.MessageAttributes.status.Value;
      const { batchId } = JSON.parse(envelope.Message);
      if (status !== "VALIDATED") continue;
      try {
        await dynamo.send(new UpdateCommand({
          TableName: env.BATCHES_TABLE_NAME,
          Key: { batchId },
          UpdateExpression: "SET #s = :released, updatedAt = :now, version = version + :one",
          ConditionExpression: "#s = :validated",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":released": "RELEASED", ":validated": "VALIDATED", ":now": at, ":one": 1 },
        }));
      } catch (error) {
        if (error.name === "ConditionalCheckFailedException") continue;
        throw error;
      }
      const manifestKey = `${batchId}/manifest.json`;
      await s3.send(new PutObjectCommand({ Bucket: env.RELEASES_BUCKET_NAME, Key: manifestKey, Body: json({ schemaVersion: "1", batchId, partCount: 3, detailCount: 10, releasedAt: at }), ContentType: "application/json" }));
      await lambda.send(new InvokeCommand({
        FunctionName: env.NOTIFY_FUNCTION_ARN,
        InvocationType: "Event",
        Payload: json({ schemaVersion: "1", batchId, target: "partner-api", idempotencyKey: idempotencyKeyFor(batchId, "partner-api"), status: "RELEASED", manifest: { bucket: "bx-releases", key: manifestKey } }),
      }));
    }
  };
}

// ---- notify sender -----------------------------------------------------------------------------------------------

const emf = (name, status, value) => `${json({
  _aws: { Timestamp: 0, CloudWatchMetrics: [{ Namespace: "BatchExchange", Dimensions: [["Status", "service"]], Metrics: [{ Name: name, Unit: "Count" }] }] },
  Status: status,
  service: "bx-status-reconciler",
  [name]: value,
})}\n`;

const ATTEMPTS = 3;

// The instance returned is one warm container: the secret is fetched once and cached in it (hazard H08), and a new
// createNotifySenderHandler call is a cold start.
export function createNotifySenderHandler({ secretsManager, fetch, sleep, random }, env) {
  let apiKey;
  return async function handler(payload, _context) {
    if (!apiKey) {
      const secret = await secretsManager.send(new GetSecretValueCommand({ SecretId: env.PARTNER_API_SECRET_ARN }));
      apiKey = secret.SecretString;
    }
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      if (attempt > 1) await sleep(Math.round(200 * 2 ** (attempt - 2) * (1 + random())));
      try {
        const response = await fetch(env.PARTNER_API_URL, {
          method: "POST",
          headers: { "content-type": "application/json", "Idempotency-Key": payload.idempotencyKey, authorization: `Bearer ${apiKey}` },
          body: json({ batchId: payload.batchId, status: payload.status }),
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) return { receiptId: (await response.json()).receiptId };
        if (response.status < 500) throw Object.assign(new Error("partner rejected the notification"), { errorType: "PartnerError" });
      } catch (error) {
        if (error.name !== "TimeoutError") throw error;
      }
    }
    throw Object.assign(new Error("the partner API timed out on every attempt"), { errorType: "PartnerTimeout" });
  };
}

// ---- status reconciler -------------------------------------------------------------------------------------------

async function queryAll(dynamo, input) {
  const items = [];
  let startKey;
  do {
    const page = await dynamo.send(new QueryCommand({ ...input, ExclusiveStartKey: startKey }));
    items.push(...page.Items);
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return items;
}

// The index name is part of the table's definition, so the code names it literally.
export const STATUS_INDEX = "status-index";

export function createReconcilerHandler({ dynamo, lambda, now }, env) {
  return async function handler(_event, _context) {
    const current = now();
    const at = stamp(current);
    const cutoff = stamp(new Date(current.getTime() - Number(env.STUCK_BATCH_HOURS) * 3_600_000));
    const stuck = await queryAll(dynamo, {
      TableName: env.BATCHES_TABLE_NAME,
      IndexName: STATUS_INDEX,
      KeyConditionExpression: "#s = :s AND updatedAt < :cutoff",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":s": "RELEASED", ":cutoff": cutoff },
    });
    for (const batch of stuck) {
      const reply = await lambda.send(new InvokeCommand({
        FunctionName: env.NOTIFY_FUNCTION_ARN,
        InvocationType: "RequestResponse",
        Payload: json({ schemaVersion: "1", batchId: batch.batchId, target: "partner-api", idempotencyKey: idempotencyKeyFor(batch.batchId, "partner-api"), status: "RELEASED", manifest: { bucket: "bx-releases", key: `${batch.batchId}/manifest.json` } }),
      }));
      if (reply.FunctionError) {
        console.log(json({ level: "WARN", message: "Notify failed; the batch stays stuck", batchId: batch.batchId, service: "bx-status-reconciler" }));
        continue;
      }
      const { receiptId } = readJson(reply.Payload);
      await dynamo.send(new UpdateCommand({
        TableName: env.BATCHES_TABLE_NAME,
        Key: { batchId: batch.batchId },
        UpdateExpression: "SET notifyReceipt = :r, updatedAt = :now, version = version + :one",
        ConditionExpression: "version = :v",
        ExpressionAttributeValues: { ":r": receiptId, ":now": at, ":one": 1, ":v": batch.version },
      }));
    }
    const received = await queryAll(dynamo, {
      TableName: env.BATCHES_TABLE_NAME,
      IndexName: STATUS_INDEX,
      KeyConditionExpression: "#s = :s",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":s": "RECEIVED" },
    });
    process.stdout.write(emf("StuckBatches", "RELEASED", stuck.length));
    process.stdout.write(emf("DriftedBatches", "RECEIVED", received.length));
    console.log(json({ level: "INFO", message: "Reconciled", service: "bx-status-reconciler", batchId: stuck[0]?.batchId }));
  };
}

