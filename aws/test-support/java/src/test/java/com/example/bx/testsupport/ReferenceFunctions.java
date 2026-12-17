package com.example.bx.testsupport;

import com.amazonaws.services.lambda.runtime.Context;
import com.amazonaws.services.lambda.runtime.RequestHandler;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import software.amazon.awssdk.services.lambda.LambdaClient;
import software.amazon.awssdk.services.lambda.model.InvokeRequest;
import software.amazon.awssdk.services.lambda.model.InvokeResponse;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.sqs.SqsClient;
import software.amazon.awssdk.services.sqs.model.SendMessageRequest;

/**
 * Small synthetic stand-ins for the intake splitter and the status reconciler, written only to drive the recorder in its
 * self-tests. They are not the migration's functions and make no claim about how those are written. They mirror the
 * Node reference functions, so both recorders can be checked against the same fixtures.
 *
 * <p>They follow the seam the migrated functions use. A public no-arg constructor wires the real clients and
 * {@code System.getenv()}; a package-private constructor takes the clients, the environment and a clock, which is what a
 * test calls. {@code handleRequest(event, Context)} is the same either way. The index name is literal, as in the
 * template's table definition; every other resource (tables, queues, buckets, the topic, the secret, the notify function
 * and the partner endpoint) reaches the function through the environment.
 */
final class ReferenceFunctions {
    static final String NOW = "2026-12-17T00:30:00Z";
    static final String STATUS_INDEX = "status-index";

    record Env(String stagedBucket, String validateQueueUrl, String batchesTable, String notifyFunctionArn, int stuckBatchHours) {
        static Env from(Map<String, String> environment) {
            return new Env(
                    environment.get("STAGED_BUCKET_NAME"),
                    environment.get("VALIDATE_QUEUE_URL"),
                    environment.get("BATCHES_TABLE_NAME"),
                    environment.get("NOTIFY_FUNCTION_ARN"),
                    Integer.parseInt(environment.get("STUCK_BATCH_HOURS")));
        }

        /** The environment the template gives a function, with opaque names. */
        static Map<String, String> environmentOf(Estate estate) {
            return Map.of(
                    "STAGED_BUCKET_NAME", estate.name("bucket", "bx-staged"),
                    "VALIDATE_QUEUE_URL", estate.url("queue", "bx-validate"),
                    "BATCHES_TABLE_NAME", estate.name("table", "bx-batches"),
                    "NOTIFY_FUNCTION_ARN", estate.arn("function", "bx-notify-sender"),
                    "STUCK_BATCH_HOURS", "24");
        }
    }

    private ReferenceFunctions() {
    }

    static Clock fixedClock() {
        return Clock.fixed(Instant.parse(NOW), java.time.ZoneOffset.UTC);
    }

    static String idempotencyKey(String batchId, String target) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest((batchId + "|" + target).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 32);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static AttributeValue s(String value) {
        return AttributeValue.builder().s(value).build();
    }

    private static AttributeValue n(long value) {
        return AttributeValue.builder().n(String.valueOf(value)).build();
    }

    private static RuntimeException unchecked(Exception e) {
        return e instanceof RuntimeException runtime ? runtime : new IllegalStateException(e);
    }

    // ---- intake splitter ----------------------------------------------------------------------------------------

    static final class IntakeSplitter implements RequestHandler<JsonNode, Void> {
        private final S3Client s3;
        private final SqsClient sqs;
        private final DynamoDbClient dynamo;
        private final Env env;
        private final Clock clock;

        public IntakeSplitter() {
            this(S3Client.create(), SqsClient.create(), DynamoDbClient.create(), System.getenv(), Clock.systemUTC());
        }

        IntakeSplitter(S3Client s3, SqsClient sqs, DynamoDbClient dynamo, Map<String, String> environment, Clock clock) {
            this.s3 = s3;
            this.sqs = sqs;
            this.dynamo = dynamo;
            this.env = Env.from(environment);
            this.clock = clock;
        }

        @Override
        public Void handleRequest(JsonNode event, Context context) {
            try {
                split(event);
                return null;
            } catch (Exception e) {
                throw unchecked(e);
            }
        }

        private void split(JsonNode event) throws Exception {
            String now = clock.instant().toString();
            for (JsonNode record : event.get("Records")) {
                JsonNode notification = Canonical.MAPPER.readTree(record.get("body").asText()).get("Records").get(0).get("s3");
                String key = notification.get("object").get("key").asText();
                String versionId = notification.get("object").get("versionId").asText();
                byte[] bytes = s3.getObjectAsBytes(GetObjectRequest.builder().bucket(notification.get("bucket").get("name").asText()).key(key).versionId(versionId).build()).asByteArray();
                String[] lines = new String(bytes, StandardCharsets.UTF_8).stripTrailing().split("\n");
                Matcher id = Pattern.compile("(BX-\\d+)").matcher(key);
                if (!id.find()) {
                    throw new IllegalArgumentException("no batch id in " + key);
                }
                String batchId = id.group(1) + "-" + versionId;
                List<String> details = new ArrayList<>();
                for (String line : lines) {
                    if (line.startsWith("D|")) {
                        details.add(line);
                    }
                }
                int expected = Integer.parseInt(lines[lines.length - 1].split("\\|")[1]);

                try {
                    dynamo.putItem(PutItemRequest.builder()
                            .tableName(env.batchesTable())
                            .item(Map.of("batchId", s(batchId), "status", s("RECEIVED"), "version", n(0), "receivedAt", s(now), "updatedAt", s(now), "partsValidated", n(0)))
                            .conditionExpression("attribute_not_exists(batchId)")
                            .build());
                } catch (ConditionalCheckFailedException duplicate) {
                    continue;
                }

                if (details.size() != expected) {
                    dynamo.updateItem(UpdateItemRequest.builder()
                            .tableName(env.batchesTable())
                            .key(Map.of("batchId", s(batchId)))
                            .updateExpression("SET #s = :rejected, rejectReason = :reason, updatedAt = :now, version = version + :one")
                            .conditionExpression("version = :v")
                            .expressionAttributeNames(Map.of("#s", "status"))
                            .expressionAttributeValues(Map.of(
                                    ":rejected", s("REJECTED"),
                                    ":reason", s("trailer count " + expected + " but " + details.size() + " detail records"),
                                    ":now", s(now), ":one", n(1), ":v", n(0)))
                            .build());
                    continue;
                }

                List<String> types = List.of("NEW", "CHANGE", "CLOSE");
                for (int index = 0; index < types.size(); index++) {
                    String recordType = types.get(index);
                    List<String> part = details.stream().filter(line -> line.split("\\|")[2].equals(recordType)).toList();
                    String stagedKey = batchId + "/part-" + (index + 1) + ".dat";
                    s3.putObject(PutObjectRequest.builder().bucket(env.stagedBucket()).key(stagedKey).contentType("text/plain").build(),
                            RequestBody.fromString(String.join("\n", part) + "\n"));
                    ObjectNode body = Canonical.object();
                    body.put("schemaVersion", "1");
                    body.put("batchId", batchId);
                    body.put("partNumber", index + 1);
                    body.put("partCount", types.size());
                    body.put("recordType", recordType);
                    body.putObject("stagedObject").put("bucket", "bx-staged").put("key", stagedKey);
                    body.put("detailCount", part.size());
                    sqs.sendMessage(SendMessageRequest.builder().queueUrl(env.validateQueueUrl()).messageBody(body.toString()).build());
                }
            }
        }
    }

    // ---- status reconciler --------------------------------------------------------------------------------------

    private static List<Map<String, AttributeValue>> queryAll(DynamoDbClient dynamo, QueryRequest.Builder request) {
        List<Map<String, AttributeValue>> items = new ArrayList<>();
        Map<String, AttributeValue> startKey = null;
        do {
            QueryRequest.Builder page = request.copy();
            if (startKey != null) {
                page.exclusiveStartKey(startKey);
            }
            QueryResponse response = dynamo.query(page.build());
            items.addAll(response.items());
            startKey = response.hasLastEvaluatedKey() ? response.lastEvaluatedKey() : null;
        } while (startKey != null);
        return items;
    }

    private static String emf(String name, String status, int value) {
        ObjectNode line = Canonical.object();
        ObjectNode aws = line.putObject("_aws");
        aws.put("Timestamp", 0);
        ObjectNode block = aws.putArray("CloudWatchMetrics").addObject();
        block.put("Namespace", "BatchExchange");
        block.putArray("Dimensions").addArray().add("Status").add("service");
        block.putArray("Metrics").addObject().put("Name", name).put("Unit", "Count");
        line.put("Status", status);
        line.put("service", "bx-status-reconciler");
        line.put(name, value);
        return line.toString();
    }

    static final class StatusReconciler implements RequestHandler<Object, Void> {
        private final DynamoDbClient dynamo;
        private final LambdaClient lambda;
        private final Env env;
        private final Clock clock;

        public StatusReconciler() {
            this(DynamoDbClient.create(), LambdaClient.create(), System.getenv(), Clock.systemUTC());
        }

        StatusReconciler(DynamoDbClient dynamo, LambdaClient lambda, Map<String, String> environment, Clock clock) {
            this.dynamo = dynamo;
            this.lambda = lambda;
            this.env = Env.from(environment);
            this.clock = clock;
        }

        @Override
        public Void handleRequest(Object event, Context context) {
            try {
                reconcile();
                return null;
            } catch (Exception e) {
                throw unchecked(e);
            }
        }

        private void reconcile() throws Exception {
            Instant now = clock.instant();
            String cutoff = now.minus(env.stuckBatchHours(), ChronoUnit.HOURS).toString();
            List<Map<String, AttributeValue>> stuck = queryAll(dynamo, QueryRequest.builder()
                    .tableName(env.batchesTable())
                    .indexName(STATUS_INDEX)
                    .keyConditionExpression("#s = :s AND updatedAt < :cutoff")
                    .expressionAttributeNames(Map.of("#s", "status"))
                    .expressionAttributeValues(Map.of(":s", s("RELEASED"), ":cutoff", s(cutoff))));
            for (Map<String, AttributeValue> batch : stuck) {
                String batchId = batch.get("batchId").s();
                ObjectNode payload = Canonical.object();
                payload.put("schemaVersion", "1");
                payload.put("batchId", batchId);
                payload.put("target", "partner-api");
                payload.put("idempotencyKey", idempotencyKey(batchId, "partner-api"));
                payload.put("status", "RELEASED");
                payload.putObject("manifest").put("bucket", "bx-releases").put("key", batchId + "/manifest.json");
                InvokeResponse reply = lambda.invoke(InvokeRequest.builder()
                        .functionName(env.notifyFunctionArn())
                        .invocationType("RequestResponse")
                        .payload(SdkBytes.fromUtf8String(payload.toString()))
                        .build());
                if (reply.functionError() != null) {
                    ObjectNode warning = Canonical.object();
                    warning.put("level", "WARN").put("message", "Notify failed; the batch stays stuck").put("batchId", batchId).put("service", "bx-status-reconciler");
                    System.out.println(warning);
                    continue;
                }
                String receiptId = Canonical.MAPPER.readTree(reply.payload().asUtf8String()).get("receiptId").asText();
                dynamo.updateItem(UpdateItemRequest.builder()
                        .tableName(env.batchesTable())
                        .key(Map.of("batchId", s(batchId)))
                        .updateExpression("SET notifyReceipt = :r, updatedAt = :now, version = version + :one")
                        .conditionExpression("version = :v")
                        .expressionAttributeValues(Map.of(":r", s(receiptId), ":now", s(now.toString()), ":one", n(1), ":v", batch.get("version")))
                        .build());
            }
            List<Map<String, AttributeValue>> received = queryAll(dynamo, QueryRequest.builder()
                    .tableName(env.batchesTable())
                    .indexName(STATUS_INDEX)
                    .keyConditionExpression("#s = :s")
                    .expressionAttributeNames(Map.of("#s", "status"))
                    .expressionAttributeValues(Map.of(":s", s("RECEIVED"))));
            System.out.println(emf("StuckBatches", "RELEASED", stuck.size()));
            System.out.println(emf("DriftedBatches", "RECEIVED", received.size()));
            ObjectNode done = Canonical.object();
            done.put("level", "INFO").put("message", "Reconciled").put("service", "bx-status-reconciler");
            if (!stuck.isEmpty()) {
                done.put("batchId", stuck.get(0).get("batchId").s());
            }
            System.out.println(done);
        }
    }
}
