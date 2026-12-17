package com.example.bx.testsupport;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.DeleteItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.lambda.model.InvokeRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.sqs.model.SendMessageRequest;

/** The recorder's own contract: what it records, and what it refuses. */
class RecorderTest {
    private static final String SCENARIO = "stuck-batch";
    private static final String RECONCILER = "stuck-batch/bx-status-reconciler/01";

    private final EffectsRecorder rec = new EffectsRecorder(SCENARIO);
    private final Clients clients = rec.clients();

    private void inReconciler(ThrowingRunnable body) throws Exception {
        rec.invoke("bx-status-reconciler", RECONCILER, () -> {
            body.run();
            return null;
        });
    }

    @FunctionalInterface
    private interface ThrowingRunnable {
        void run() throws Exception;
    }

    private static AttributeValue s(String value) {
        return AttributeValue.builder().s(value).build();
    }

    private static ObjectNode first(JsonNode document, String function) {
        return (ObjectNode) document.get("functions").get(function).get("invocations").get(0);
    }

    @Test
    void aHardCodedResourceNameFailsEvenWhenTheFunctionSwallowsTheError() {
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> inReconciler(() -> {
            try {
                clients.s3().putObject(PutObjectRequest.builder().bucket("bx-releases").key("k").build(), RequestBody.fromString("x"));
            } catch (RuntimeException swallowed) {
                // the function hides it; the recorder doesn't
            }
        }));
        assertTrue(violation.getMessage().contains("H10"), violation.getMessage());
        assertFalse(rec.violations().isEmpty());
        assertThrows(RecorderViolation.class, rec::document);
    }

    @Test
    void aLiteralIndexNamePassesButALiteralTableNameStillFails() throws Exception {
        inReconciler(() -> clients.dynamoDb().query(QueryRequest.builder()
                .tableName(rec.estate().name("table", "bx-batches"))
                .indexName("status-index")
                .keyConditionExpression("#s = :s")
                .expressionAttributeNames(Map.of("#s", "status"))
                .expressionAttributeValues(Map.of(":s", s("RELEASED")))
                .build()));
        assertTrue(rec.violations().isEmpty(), rec.violations().toString());

        EffectsRecorder literalTable = new EffectsRecorder(SCENARIO);
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> literalTable.invoke("bx-status-reconciler", RECONCILER, () -> literalTable.clients().dynamoDb().query(QueryRequest.builder()
                .tableName("bx-batches")
                .indexName("status-index")
                .keyConditionExpression("#s = :s")
                .expressionAttributeNames(Map.of("#s", "status"))
                .expressionAttributeValues(Map.of(":s", s("RELEASED")))
                .build())));
        assertTrue(violation.getMessage().contains("H10"), violation.getMessage());
    }

    @Test
    void anUnsupportedCallIsAViolation() {
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> inReconciler(
                () -> clients.dynamoDb().deleteItem(DeleteItemRequest.builder().tableName(rec.estate().name("table", "bx-batches")).build())));
        assertTrue(violation.getMessage().contains("deleteItem isn't supported"), violation.getMessage());
    }

    @Test
    void aFilterExpressionIsAViolation() {
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> inReconciler(() -> clients.dynamoDb().query(QueryRequest.builder()
                .tableName(rec.estate().name("table", "bx-batches"))
                .keyConditionExpression("#s = :s")
                .filterExpression("version > :v")
                .expressionAttributeNames(Map.of("#s", "status"))
                .expressionAttributeValues(Map.of(":s", s("RELEASED")))
                .build())));
        assertTrue(violation.getMessage().contains("FilterExpression"), violation.getMessage());
    }

    @Test
    void aQueryMustBeFollowedToItsLastPage() {
        InMemoryDynamo twoPages = new InMemoryDynamo(1).seed("bx-batches", List.of(
                Canonical.object().put("batchId", "B1").put("status", "RECEIVED").put("updatedAt", "2026-12-01"),
                Canonical.object().put("batchId", "B2").put("status", "RECEIVED").put("updatedAt", "2026-12-02")));
        EffectsRecorder paged = new EffectsRecorder(SCENARIO, new Estate(), twoPages);
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> paged.invoke("bx-status-reconciler", RECONCILER, () -> {
            paged.clients().dynamoDb().query(QueryRequest.builder()
                    .tableName(paged.estate().name("table", "bx-batches"))
                    .indexName(ReferenceFunctions.STATUS_INDEX)
                    .keyConditionExpression("#s = :s")
                    .expressionAttributeNames(Map.of("#s", "status"))
                    .expressionAttributeValues(Map.of(":s", s("RECEIVED")))
                    .build());
            return null;
        }));
        assertTrue(violation.getMessage().contains("last page"), violation.getMessage());
    }

    @Test
    void aNonJsonQueueBodyIsAViolation() {
        EffectsRecorder one = new EffectsRecorder("malformed-trailer");
        RecorderViolation violation = assertThrows(RecorderViolation.class, () -> one.invoke("bx-intake-splitter", "malformed-trailer/bx-intake-splitter/01", () -> one.clients().sqs().sendMessage(
                SendMessageRequest.builder().queueUrl(one.estate().url("queue", "bx-validate")).messageBody("not json").build())));
        assertTrue(violation.getMessage().contains("isn't valid JSON"), violation.getMessage());
    }

    @Test
    void metricsMustFollowDp4() throws Exception {
        String wrongNamespace = "{\"_aws\":{\"CloudWatchMetrics\":[{\"Namespace\":\"Other\",\"Dimensions\":[[\"Status\"]],\"Metrics\":[{\"Name\":\"M\",\"Unit\":\"Count\"}]}]},\"Status\":\"X\",\"M\":1}";
        String wrongUnit = "{\"_aws\":{\"CloudWatchMetrics\":[{\"Namespace\":\"BatchExchange\",\"Dimensions\":[[\"Status\"]],\"Metrics\":[{\"Name\":\"M\",\"Unit\":\"Seconds\"}]}]},\"Status\":\"X\",\"M\":1}";
        String functionName = "{\"_aws\":{\"CloudWatchMetrics\":[{\"Namespace\":\"BatchExchange\",\"Dimensions\":[[\"Status\",\"FunctionName\"]],\"Metrics\":[{\"Name\":\"M\",\"Unit\":\"Count\"}]}]},\"Status\":\"X\",\"FunctionName\":\"f\",\"M\":1}";
        for (String line : List.of(wrongNamespace, wrongUnit, functionName)) {
            EffectsRecorder one = new EffectsRecorder(SCENARIO);
            try (AutoCloseable restore = one.captureOutput()) {
                assertThrows(RecorderViolation.class, () -> one.invoke("bx-status-reconciler", RECONCILER, () -> {
                    System.out.println(line);
                    return null;
                }), line);
            }
        }
    }

    @Test
    void outputThatIsNotAnEffectPassesThrough() throws Exception {
        PrintStream original = System.out;
        ByteArrayOutputStream sink = new ByteArrayOutputStream();
        System.setOut(new PrintStream(sink, true, StandardCharsets.UTF_8));
        try {
            try (AutoCloseable restore = rec.captureOutput()) {
                inReconciler(() -> {
                    System.out.println("plain text");
                    System.out.println("{\"level\":\"INFO\",\"message\":\"Hello\"}");
                });
            }
        } finally {
            System.setOut(original);
        }
        assertEquals("plain text", sink.toString(StandardCharsets.UTF_8).strip());
        JsonNode effects = first(rec.document(), "bx-status-reconciler").get("effects");
        assertEquals("{\"kind\":\"log.entry\",\"level\":\"INFO\",\"message\":\"Hello\"}", effects.get(0).toString());
    }

    @Test
    void callsOutsideAnInvocationAndBadInputIdsAreRejected() throws Exception {
        assertThrows(RecorderViolation.class, () -> clients.sqs().sendMessage(SendMessageRequest.builder().queueUrl(rec.estate().url("queue", "bx-validate")).messageBody("{}").build()));
        assertThrows(RecorderViolation.class, () -> rec.invoke("bx-intake-splitter", "stuck-batch/bx-intake-splitter/01", () -> null));
        assertThrows(RecorderViolation.class, () -> rec.invoke("bx-status-reconciler", "other/bx-status-reconciler/01", () -> null));
        EffectsRecorder fresh = new EffectsRecorder(SCENARIO);
        fresh.invoke("bx-status-reconciler", RECONCILER, () -> null);
        assertThrows(RecorderViolation.class, () -> fresh.invoke("bx-status-reconciler", RECONCILER, () -> null));
    }

    @Test
    void resultsAreMappedToTheGoldenShape() throws Exception {
        EffectsRecorder one = new EffectsRecorder("partner-timeout");
        one.invoke("bx-notify-sender", "partner-timeout/bx-notify-sender/01", () -> Map.of("receiptId", "r1"));
        class PartnerTimeout extends Exception {
        }
        assertThrows(PartnerTimeout.class, () -> one.invoke("bx-notify-sender", "partner-timeout/bx-notify-sender/02", () -> {
            throw new PartnerTimeout();
        }));
        one.invoke("bx-notify-sender", "partner-timeout/bx-notify-sender/03", () -> Map.of("batchItemFailures", List.of(Map.of("itemIdentifier", "b"), Map.of("itemIdentifier", "a"))));
        JsonNode invocations = one.document().get("functions").get("bx-notify-sender").get("invocations");
        assertEquals("{\"returned\":{\"receiptId\":\"r1\"},\"type\":\"success\"}", invocations.get(0).get("result").toString());
        assertEquals("{\"errorType\":\"PartnerTimeout\",\"type\":\"error\"}", invocations.get(1).get("result").toString());
        assertEquals("{\"failedMessages\":[\"a\",\"b\"],\"type\":\"success\"}", invocations.get(2).get("result").toString());
    }

    @Test
    void aFailedConditionIsRecordedAndSurfacesAsTheSdkException() throws Exception {
        String table = rec.estate().name("table", "bx-batches");
        PutItemRequest put = PutItemRequest.builder().tableName(table).item(Map.of("batchId", s("B1"), "version", AttributeValue.builder().n("0").build()))
                .conditionExpression("attribute_not_exists(batchId)").build();
        inReconciler(() -> {
            clients.dynamoDb().putItem(put);
            assertThrows(ConditionalCheckFailedException.class, () -> clients.dynamoDb().putItem(put));
        });
        JsonNode effects = first(rec.document(), "bx-status-reconciler").get("effects");
        assertEquals("applied", effects.get(0).get("outcome").asText());
        assertEquals("condition-failed", effects.get(1).get("outcome").asText());
        assertEquals("{\"type\":\"not_exists\"}", effects.get(1).get("condition").toString());
    }

    @Test
    void handoffsAreAsyncOrSyncAndASenderFailureBecomesAFunctionError() throws Exception {
        class PartnerError extends Exception {
        }
        rec.handoffs("bx-notify-sender", List.of("stuck-batch/bx-notify-sender/01"), payload -> {
            throw new PartnerError();
        });
        String arn = rec.estate().arn("function", "bx-notify-sender");
        inReconciler(() -> {
            var async = clients.lambda().invoke(InvokeRequest.builder().functionName(arn).invocationType("Event").payload(SdkBytes.fromUtf8String("{\"batchId\":\"B1\"}")).build());
            assertEquals(202, async.statusCode());
            var sync = clients.lambda().invoke(InvokeRequest.builder().functionName(arn).payload(SdkBytes.fromUtf8String("{\"batchId\":\"B1\"}")).build());
            assertEquals("Unhandled", sync.functionError());
        });
        assertEquals(1, rec.asyncHandoffs().size());
        JsonNode effects = first(rec.document(), "bx-status-reconciler").get("effects");
        assertEquals("async", effects.get(0).get("mode").asText());
        assertEquals("sync", effects.get(1).get("mode").asText());
        assertEquals("PartnerError", effects.get(1).get("errorType").asText());
        assertTrue(rec.document().get("functions").has("bx-notify-sender"));
    }

    @Test
    void effectsAreSortedByKindAndIdentityWithTiesInEmissionOrder() throws Exception {
        // log lines are effects only while the output is captured
        EffectsRecorder captured = new EffectsRecorder(SCENARIO);
        try (AutoCloseable restore = captured.captureOutput()) {
            captured.invoke("bx-status-reconciler", RECONCILER, () -> {
                System.out.println("{\"level\":\"INFO\",\"message\":\"first\"}");
                captured.clients().dynamoDb().putItem(PutItemRequest.builder().tableName(captured.estate().name("table", "bx-batches")).item(Map.of("batchId", s("B2"))).build());
                captured.clients().dynamoDb().putItem(PutItemRequest.builder().tableName(captured.estate().name("table", "bx-batches")).item(Map.of("batchId", s("B1"))).build());
                System.out.println("{\"level\":\"INFO\",\"message\":\"second\"}");
                return null;
            });
        }
        JsonNode effects = first(captured.document(), "bx-status-reconciler").get("effects");
        assertEquals(List.of("item.write", "item.write", "log.entry", "log.entry"), List.of(effects.get(0).get("kind").asText(), effects.get(1).get("kind").asText(), effects.get(2).get("kind").asText(), effects.get(3).get("kind").asText()));
        assertEquals("B1", effects.get(0).get("key").get("batchId").asText());
        assertEquals("first", effects.get(2).get("message").asText());
    }
}
