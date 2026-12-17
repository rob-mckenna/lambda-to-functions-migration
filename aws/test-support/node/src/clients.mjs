import { Readable } from "node:stream";

import { NotJsonError, contentDigest, parseJsonObject, readBody, toBytes } from "./canonical.mjs";
import {
  ConditionalCheckFailedException,
  classifyCondition,
  keyConditionObject,
  parseCondition,
  parseKeyCondition,
  parseUpdate,
  updateIntent,
} from "./dynamodb.mjs";
import { RecorderViolation } from "./errors.mjs";
import { TABLE_KEYS } from "./names.mjs";

// Fake AWS SDK v3 clients. A function under test receives them instead of real clients and calls `send(command)` as it
// would on AWS. A command is recognised by its class name and its `input`, so the functions' own @aws-sdk imports work
// unchanged. Anything the recorder doesn't know throws a RecorderViolation: a function can't use a call whose effect
// would go unrecorded.

const commandOf = (command) => {
  const name = command?.constructor?.name;
  if (typeof name !== "string" || command.input === undefined) throw new RecorderViolation(`send() needs an AWS SDK v3 command, got ${name ?? typeof command}`);
  return { name, input: command.input };
};

const unsupported = (service, name, known) =>
  new RecorderViolation(`${service}: ${name} isn't supported by the recorder (supported: ${known.join(", ")}). A call that isn't recorded would hide an effect`);

// An SDK v3 streaming body: a Readable with the helpers the SDK adds.
export class SdkStream extends Readable {
  #bytes;
  constructor(bytes, chunkSize) {
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) chunks.push(bytes.subarray(i, i + chunkSize));
    super({ read() {} });
    this.#bytes = bytes;
    for (const chunk of chunks) this.push(chunk);
    this.push(null);
  }

  async transformToString(encoding = "utf-8") {
    return Buffer.from(this.#bytes).toString(encoding);
  }

  async transformToByteArray() {
    return new Uint8Array(this.#bytes);
  }
}

export function marshall(value) {
  if (value === null || value === undefined) return { NULL: true };
  if (typeof value === "string") return { S: value };
  if (typeof value === "number") return { N: String(value) };
  if (typeof value === "boolean") return { BOOL: value };
  if (Array.isArray(value)) return { L: value.map(marshall) };
  if (typeof value === "object") return { M: Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, marshall(v)])) };
  throw new NotJsonError(`can't marshall a ${typeof value}`);
}

export function unmarshall(av) {
  const [type, value] = Object.entries(av ?? {})[0] ?? [];
  switch (type) {
    case "S": return value;
    case "N": return Number(value);
    case "BOOL": return value;
    case "NULL": return null;
    case "L": return value.map(unmarshall);
    case "M": return unmarshallMap(value);
    default: throw new NotJsonError(`unsupported attribute value type ${type}`);
  }
}

export const unmarshallMap = (map) => Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k, unmarshall(v)]));
export const marshallMap = (obj) => Object.fromEntries(Object.entries(obj ?? {}).map(([k, v]) => [k, marshall(v)]));

const stringAttributes = (attributes, what) =>
  Object.fromEntries(
    Object.entries(attributes ?? {}).map(([name, attribute]) => {
      if (attribute?.DataType !== "String" || typeof attribute.StringValue !== "string") {
        throw new RecorderViolation(`${what}: message attribute ${name} must be a String attribute`);
      }
      return [name, attribute.StringValue];
    }),
  );

function keyOf(table, item) {
  return Object.fromEntries(TABLE_KEYS[table].map((attr) => [attr, item[attr]]));
}

export function buildClients(rec, options = {}) {
  const chunkSize = options.s3ChunkSize ?? 64;

  // Runs one client call: the violation is recorded wherever it is thrown, even if the function swallows the error.
  const guard = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RecorderViolation || error instanceof NotJsonError) rec.violate(error.message);
      throw error;
    }
  };

  const objects = new Map();

  const s3 = {
    seed(bucket, key, body) {
      rec.estate.name("bucket", bucket);
      objects.set(`${bucket}\n${key}`, toBytes(body, "seed"));
      return s3;
    },
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        const bucket = rec.estate.resolve("bucket", input.Bucket, `S3 ${name} Bucket`);
        if (name === "PutObjectCommand") {
          const bytes = await readBody(input.Body, "S3 PutObject Body");
          rec.emit({
            kind: "object.put",
            store: bucket,
            key: input.Key,
            ...(input.ContentType ? { contentType: input.ContentType } : {}),
            content: contentDigest(bytes),
          });
          objects.set(`${bucket}\n${input.Key}`, bytes);
          return { ETag: `"etag-${rec.nextNumber("etag")}"`, $metadata: { httpStatusCode: 200 } };
        }
        if (name === "GetObjectCommand") {
          const bytes = objects.get(`${bucket}\n${input.Key}`);
          if (!bytes) {
            const error = new Error("The specified key does not exist.");
            error.name = "NoSuchKey";
            throw error;
          }
          return { Body: new SdkStream(bytes, chunkSize), ContentLength: bytes.length, VersionId: "v-0001", $metadata: { httpStatusCode: 200 } };
        }
        throw unsupported("S3", name, ["PutObjectCommand", "GetObjectCommand"]);
      }),
  };

  const messageEffect = (input, what) => {
    const queue = rec.estate.resolve("queue", input.QueueUrl, `${what} QueueUrl`);
    const attributes = stringAttributes(input.MessageAttributes, what);
    return {
      kind: "message.send",
      queue,
      body: parseJsonObject(input.MessageBody, `${what} MessageBody`),
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    };
  };

  const sqs = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        if (name === "SendMessageCommand") {
          rec.emit(messageEffect(input, "SQS SendMessage"));
          return { MessageId: rec.newId("message"), $metadata: { httpStatusCode: 200 } };
        }
        if (name === "SendMessageBatchCommand") {
          const successful = (input.Entries ?? []).map((entry) => {
            rec.emit(messageEffect({ ...entry, QueueUrl: input.QueueUrl }, "SQS SendMessageBatch"));
            return { Id: entry.Id, MessageId: rec.newId("message") };
          });
          return { Successful: successful, Failed: [], $metadata: { httpStatusCode: 200 } };
        }
        throw unsupported("SQS", name, ["SendMessageCommand", "SendMessageBatchCommand"]);
      }),
  };

  const sns = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        if (name !== "PublishCommand") throw unsupported("SNS", name, ["PublishCommand"]);
        rec.estate.resolve("topic", input.TopicArn, "SNS Publish TopicArn");
        const { eventType: fromAttribute, ...attributes } = stringAttributes(input.MessageAttributes, "SNS Publish");
        const eventType = input.Subject ?? fromAttribute;
        if (!eventType) throw new RecorderViolation("SNS Publish: the event type must be the Subject or an eventType message attribute");
        rec.emit({ kind: "event.publish", topic: "bx-batch-status", eventType, attributes, body: parseJsonObject(input.Message, "SNS Publish Message") });
        return { MessageId: rec.newId("message"), $metadata: { httpStatusCode: 200 } };
      }),
  };

  const secretsManager = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        if (name !== "GetSecretValueCommand") throw unsupported("Secrets Manager", name, ["GetSecretValueCommand"]);
        const logical = rec.estate.resolve("secret", input.SecretId, "Secrets Manager GetSecretValue SecretId");
        rec.emit({ kind: "secret.read", secretId: logical });
        return { SecretString: rec.secretValue, Name: rec.estate.name("secret", logical), ARN: rec.estate.arn("secret", logical), $metadata: { httpStatusCode: 200 } };
      }),
  };

  const lambda = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        if (name !== "InvokeCommand") throw unsupported("Lambda", name, ["InvokeCommand"]);
        const target = rec.estate.resolve("function", input.FunctionName, "Lambda Invoke FunctionName");
        if (target !== "bx-notify-sender") throw new RecorderViolation(`Lambda Invoke: ${target} isn't a hand-off target; the golden file records hand-offs to bx-notify-sender`);
        const invocationType = input.InvocationType ?? "RequestResponse";
        if (invocationType !== "Event" && invocationType !== "RequestResponse") {
          throw new RecorderViolation(`Lambda Invoke: InvocationType ${invocationType} isn't Event or RequestResponse`);
        }
        const mode = invocationType === "Event" ? "async" : "sync";
        const text = Buffer.from(toBytes(input.Payload ?? "{}", "Lambda Invoke Payload")).toString("utf8");
        const payload = parseJsonObject(text, "Lambda Invoke Payload");
        if (mode === "async") {
          rec.emit({ kind: "handoff.send", target, mode, payload });
          rec.asyncHandoffs.push({ target, payload });
          return { StatusCode: 202, Payload: new Uint8Array(), $metadata: { httpStatusCode: 202 } };
        }
        const outcome = await rec.runSyncHandoff(target, payload);
        const effect = { kind: "handoff.send", target, mode, payload };
        let reply;
        if (outcome.ok) {
          if (outcome.value === null || typeof outcome.value !== "object" || Array.isArray(outcome.value)) {
            throw new RecorderViolation("Lambda Invoke: a synchronous hand-off needs a JSON object response from the sender");
          }
          effect.response = outcome.value;
          reply = { StatusCode: 200, Payload: new TextEncoder().encode(JSON.stringify(outcome.value)), $metadata: { httpStatusCode: 200 } };
        } else {
          effect.errorType = outcome.errorType;
          reply = {
            StatusCode: 200,
            FunctionError: "Unhandled",
            Payload: new TextEncoder().encode(JSON.stringify({ errorType: outcome.errorName, errorMessage: outcome.message })),
            $metadata: { httpStatusCode: 200 },
          };
        }
        rec.emit(effect);
        return reply;
      }),
  };

  // The DynamoDB operations on plain JavaScript values; the two client flavours below translate to and from them.
  const table = (input, what) => rec.estate.resolve("table", input.TableName, `DynamoDB ${what} TableName`);

  const dynamo = {
    async put(input) {
      const logical = table(input, "Put");
      await rec.dynamo.gate({ table: logical, operation: "put", input });
      const atoms = input.ConditionExpression ? parseCondition(input.ConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues) : undefined;
      const condition = atoms ? classifyCondition(atoms, logical) : undefined;
      const { applied } = rec.dynamo.put(logical, input.Item, atoms);
      rec.emit({ kind: "item.write", table: logical, operation: "put", key: keyOf(logical, input.Item), ...(condition ? { condition } : {}), outcome: applied ? "applied" : "condition-failed", attributes: input.Item });
      if (!applied) throw new ConditionalCheckFailedException();
      return {};
    },

    async update(input) {
      const logical = table(input, "Update");
      await rec.dynamo.gate({ table: logical, operation: "update", input });
      const names = input.ExpressionAttributeNames;
      const values = input.ExpressionAttributeValues;
      const ops = parseUpdate(input.UpdateExpression, names, values);
      const atoms = input.ConditionExpression ? parseCondition(input.ConditionExpression, names, values) : undefined;
      const condition = atoms ? classifyCondition(atoms, logical) : undefined;
      const { applied } = rec.dynamo.update(logical, input.Key, ops, atoms);
      rec.emit({ kind: "item.write", table: logical, operation: "update", key: input.Key, ...(condition ? { condition } : {}), outcome: applied ? "applied" : "condition-failed", attributes: updateIntent(ops) });
      if (!applied) throw new ConditionalCheckFailedException();
      if (input.ReturnValues === "ALL_NEW") return { Attributes: rec.dynamo.get(logical, input.Key) };
      if (input.ReturnValues !== undefined && input.ReturnValues !== "NONE") throw new RecorderViolation(`DynamoDB Update: ReturnValues ${input.ReturnValues} isn't supported`);
      return {};
    },

    async batchWrite(input) {
      const unprocessed = {};
      for (const [tableName, requests] of Object.entries(input.RequestItems ?? {})) {
        const logical = table({ TableName: tableName }, "BatchWrite");
        const items = requests.map((request) => {
          if (!request.PutRequest || Object.keys(request).length !== 1) throw new RecorderViolation("DynamoDB BatchWrite: only PutRequest is supported");
          return request.PutRequest.Item;
        });
        await rec.dynamo.gate({ table: logical, operation: "batch-put", input });
        const { processed, unprocessed: left } = rec.dynamo.batchPut(logical, items);
        rec.noteBatch(logical, items, processed, left);
        if (left.length > 0) unprocessed[tableName] = left.map((Item) => ({ PutRequest: { Item } }));
      }
      return { UnprocessedItems: unprocessed };
    },

    async query(input) {
      const logical = table(input, "Query");
      if (input.FilterExpression) {
        throw new RecorderViolation("DynamoDB Query: a FilterExpression isn't supported; the age or status test belongs in the key condition (DP-2)");
      }
      const index = input.IndexName === undefined ? undefined : rec.estate.resolve("index", input.IndexName, "DynamoDB Query IndexName");
      const atoms = parseKeyCondition(input.KeyConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
      await rec.dynamo.gate({ table: logical, operation: "query", input });
      const { items, lastKey } = rec.dynamo.query(logical, index, atoms, { limit: input.Limit, startKey: input.ExclusiveStartKey });
      rec.noteQuery({ table: logical, index, key: keyConditionObject(atoms), startKey: input.ExclusiveStartKey, items, lastKey });
      return { Items: items, Count: items.length, ...(lastKey ? { LastEvaluatedKey: lastKey } : {}) };
    },

    async get(input) {
      const logical = table(input, "Get");
      await rec.dynamo.gate({ table: logical, operation: "get", input });
      const item = rec.dynamo.get(logical, input.Key);
      return item === undefined ? {} : { Item: item };
    },
  };

  // Document client (@aws-sdk/lib-dynamodb): plain JavaScript values.
  const documentCommands = { PutCommand: "put", UpdateCommand: "update", BatchWriteCommand: "batchWrite", QueryCommand: "query", GetCommand: "get" };
  const dynamoDocument = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        const operation = documentCommands[name];
        if (!operation) throw unsupported("DynamoDB document client", name, Object.keys(documentCommands));
        return { ...(await dynamo[operation](input)), $metadata: { httpStatusCode: 200 } };
      }),
  };

  // Low-level client (@aws-sdk/client-dynamodb): attribute values are marshalled.
  const nativeCommands = { PutItemCommand: "put", UpdateItemCommand: "update", BatchWriteItemCommand: "batchWrite", QueryCommand: "query", GetItemCommand: "get" };
  const unmarshallInput = (input) => ({
    ...input,
    ...(input.Item ? { Item: unmarshallMap(input.Item) } : {}),
    ...(input.Key ? { Key: unmarshallMap(input.Key) } : {}),
    ...(input.ExclusiveStartKey ? { ExclusiveStartKey: unmarshallMap(input.ExclusiveStartKey) } : {}),
    ...(input.ExpressionAttributeValues ? { ExpressionAttributeValues: unmarshallMap(input.ExpressionAttributeValues) } : {}),
    ...(input.RequestItems
      ? { RequestItems: Object.fromEntries(Object.entries(input.RequestItems).map(([t, reqs]) => [t, reqs.map((r) => (r.PutRequest ? { PutRequest: { Item: unmarshallMap(r.PutRequest.Item) } } : r))])) }
      : {}),
  });
  const marshallOutput = (out) => ({
    ...out,
    ...(out.Item ? { Item: marshallMap(out.Item) } : {}),
    ...(out.Items ? { Items: out.Items.map(marshallMap) } : {}),
    ...(out.Attributes ? { Attributes: marshallMap(out.Attributes) } : {}),
    ...(out.LastEvaluatedKey ? { LastEvaluatedKey: marshallMap(out.LastEvaluatedKey) } : {}),
    ...(out.UnprocessedItems
      ? { UnprocessedItems: Object.fromEntries(Object.entries(out.UnprocessedItems).map(([t, reqs]) => [t, reqs.map((r) => ({ PutRequest: { Item: marshallMap(r.PutRequest.Item) } }))])) }
      : {}),
  });
  const dynamoNative = {
    send: (command) =>
      guard(async () => {
        const { name, input } = commandOf(command);
        const operation = nativeCommands[name];
        if (!operation) throw unsupported("DynamoDB client", name, Object.keys(nativeCommands));
        return { ...marshallOutput(await dynamo[operation](unmarshallInput(input))), $metadata: { httpStatusCode: 200 } };
      }),
  };

  return { s3, sqs, sns, secretsManager, lambda, dynamoDocument, dynamoNative };
}
