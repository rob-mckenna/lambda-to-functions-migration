package com.example.bx.intake;

import com.amazonaws.services.lambda.runtime.Context;
import com.amazonaws.services.lambda.runtime.RequestHandler;
import com.amazonaws.services.lambda.runtime.events.SQSEvent;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.util.Map;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.sqs.SqsClient;
import software.amazon.awssdk.services.sqs.model.SendMessageRequest;

/**
 * Splits a partner batch file that landed in the landing bucket into one part per record type.
 *
 * <p>The queue delivers S3 object-created notifications, one per invocation. For each object the function records the
 * batch in the batches table, reads the file as a stream, writes the parts to the staged bucket and sends one message
 * per part to the validate queue. A file whose counts do not add up is recorded as rejected and nothing is staged.
 *
 * <p>Configuration comes from the environment: {@code BATCHES_TABLE_NAME}, {@code STAGED_BUCKET_NAME} and
 * {@code VALIDATE_QUEUE_URL}.
 */
public class IntakeSplitterHandler implements RequestHandler<SQSEvent, Void> {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String SCHEMA_VERSION = "1";
    // The part messages name the staged bucket the way the rest of the estate refers to it.
    private static final String STAGED_BUCKET_LABEL = "bx-staged";

    private final S3Client s3;
    private final SqsClient sqs;
    private final DynamoDbClient dynamo;
    private final Clock clock;
    private final String batchesTable;
    private final String stagedBucket;
    private final String validateQueueUrl;

    public IntakeSplitterHandler() {
        this(S3Client.create(), SqsClient.create(), DynamoDbClient.create(), System.getenv(), Clock.systemUTC());
    }

    IntakeSplitterHandler(S3Client s3, SqsClient sqs, DynamoDbClient dynamo, Map<String, String> environment, Clock clock) {
        this.s3 = s3;
        this.sqs = sqs;
        this.dynamo = dynamo;
        this.clock = clock;
        this.batchesTable = required(environment, "BATCHES_TABLE_NAME");
        this.stagedBucket = required(environment, "STAGED_BUCKET_NAME");
        this.validateQueueUrl = required(environment, "VALIDATE_QUEUE_URL");
    }

    @Override
    public Void handleRequest(SQSEvent event, Context context) {
        for (SQSEvent.SQSMessage message : event.getRecords()) {
            try {
                handle(message);
            } catch (IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        }
        return null;
    }

    private void handle(SQSEvent.SQSMessage message) throws IOException {
        JsonNode records = MAPPER.readTree(message.getBody()).path("Records");
        if (!records.isArray()) {
            System.out.println("Skipping message " + message.getMessageId() + ": not an object-created notification");
            return;
        }
        for (JsonNode record : records) {
            JsonNode s3Entity = record.path("s3");
            String bucket = s3Entity.path("bucket").path("name").asText();
            String key = URLDecoder.decode(s3Entity.path("object").path("key").asText(), StandardCharsets.UTF_8);
            String versionId = s3Entity.path("object").path("versionId").asText("null");
            split(bucket, key, versionId);
        }
    }

    private void split(String bucket, String key, String versionId) throws IOException {
        String batchId = batchId(key, versionId);
        String now = clock.instant().toString();

        // The first delivery to create the batch owns the work; a redelivery finds the item and stops.
        try {
            dynamo.putItem(PutItemRequest.builder()
                    .tableName(batchesTable)
                    .item(Map.of(
                            "batchId", string(batchId),
                            "status", string("RECEIVED"),
                            "version", number(0),
                            "receivedAt", string(now),
                            "updatedAt", string(now),
                            "partsValidated", number(0)))
                    .conditionExpression("attribute_not_exists(batchId)")
                    .build());
        } catch (ConditionalCheckFailedException alreadyReceived) {
            System.out.println("Batch " + batchId + " was already received; nothing to do");
            return;
        }

        Path workDir = Files.createTempDirectory("bx-intake-");
        try {
            BatchFileSplitter.Result result;
            try (InputStream file = s3.getObject(GetObjectRequest.builder().bucket(bucket).key(key).versionId(versionId).build())) {
                result = BatchFileSplitter.split(file, workDir);
            }
            if (result.rejected()) {
                reject(batchId, result, now);
                return;
            }
            for (BatchFileSplitter.Part part : result.parts()) {
                String stagedKey = batchId + "/part-" + part.number() + ".dat";
                s3.putObject(
                        PutObjectRequest.builder().bucket(stagedBucket).key(stagedKey).contentType("text/plain").build(),
                        RequestBody.fromFile(part.file()));
                ObjectNode body = MAPPER.createObjectNode();
                body.put("schemaVersion", SCHEMA_VERSION);
                body.put("batchId", batchId);
                body.put("partNumber", part.number());
                body.put("partCount", result.parts().size());
                body.put("recordType", part.recordType().name());
                body.putObject("stagedObject").put("bucket", STAGED_BUCKET_LABEL).put("key", stagedKey);
                body.put("detailCount", part.detailCount());
                sqs.sendMessage(SendMessageRequest.builder().queueUrl(validateQueueUrl).messageBody(body.toString()).build());
            }
            System.out.println("Batch " + batchId + " split into " + result.parts().size() + " parts");
        } finally {
            deleteTree(workDir);
        }
    }

    private void reject(String batchId, BatchFileSplitter.Result result, String now) {
        dynamo.updateItem(UpdateItemRequest.builder()
                .tableName(batchesTable)
                .key(Map.of("batchId", string(batchId)))
                .updateExpression("SET #s = :rejected, rejectReason = :reason, updatedAt = :now, version = version + :one")
                .conditionExpression("version = :v")
                .expressionAttributeNames(Map.of("#s", "status"))
                .expressionAttributeValues(Map.of(
                        ":rejected", string("REJECTED"),
                        ":reason", string(result.rejectReason()),
                        ":now", string(now),
                        ":one", number(1),
                        ":v", number(0)))
                .build());
        System.out.println("Batch " + batchId + " rejected: " + result.rejectReason() + " (" + result.rejectDetail() + ")");
    }

    /** The batch is identified by the object's name and version, so the same upload always maps to the same batch. */
    static String batchId(String key, String versionId) {
        String name = key.substring(key.lastIndexOf('/') + 1);
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        if (stem.isEmpty()) {
            throw new IllegalArgumentException("Object key has no file name: " + key);
        }
        return stem + "-" + versionId;
    }

    private static String required(Map<String, String> environment, String name) {
        String value = environment.get(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing environment variable " + name);
        }
        return value;
    }

    private static AttributeValue string(String value) {
        return AttributeValue.builder().s(value).build();
    }

    private static AttributeValue number(long value) {
        return AttributeValue.builder().n(String.valueOf(value)).build();
    }

    private static void deleteTree(Path directory) throws IOException {
        Files.walkFileTree(directory, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path dir, IOException exception) throws IOException {
                Files.delete(dir);
                return FileVisitResult.CONTINUE;
            }
        });
    }
}
