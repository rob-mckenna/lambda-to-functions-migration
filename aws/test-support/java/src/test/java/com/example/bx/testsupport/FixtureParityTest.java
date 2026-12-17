package com.example.bx.testsupport;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * The Java recorder reproduces the Java-owned sections of the fixtures the Node recorder generated from its reference
 * functions (aws/test-support/fixtures): the intake splitter and the status reconciler. Equal text means both recorders
 * normalize, sort and number the same way.
 */
class FixtureParityTest {
    static final String BATCH_ID = "BX-601104-v-0001";

    private static String batchFile() throws IOException {
        try (var in = FixtureParityTest.class.getResourceAsStream("/BX-601104.dat")) {
            assertNotNull(in, "BX-601104.dat is on the test classpath");
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static JsonNode fixture(String name) throws IOException {
        return Canonical.MAPPER.readTree(Files.readString(Path.of("..", "fixtures", name + ".json"), StandardCharsets.UTF_8));
    }

    private static void assertSection(String name, JsonNode recorded, String function) throws IOException {
        JsonNode expected = fixture(name).get("functions").get(function);
        assertNotNull(expected, name + ".json has no " + function);
        assertEquals(Canonical.pretty(expected), Canonical.pretty(recorded.get("functions").get(function)), function + " in " + name);
    }

    private static EffectsRecorder recorder(String scenario, InMemoryDynamo dynamo) {
        EffectsRecorder rec = new EffectsRecorder(scenario, new Estate(), dynamo);
        rec.tokens()
                .pattern("BATCH_ID", Pattern.compile(Pattern.quote(BATCH_ID)))
                .literal("TIMESTAMP", ReferenceFunctions.NOW)
                .literal("IDEMPOTENCY_KEY", ReferenceFunctions.idempotencyKey(BATCH_ID, "partner-api"))
                .pattern("RECEIPT_ID", Pattern.compile("rcpt-BX-\\d+"));
        return rec;
    }

    private static ObjectNode splitterEvent(Estate estate) {
        ObjectNode notification = Canonical.object();
        ObjectNode s3 = notification.putArray("Records").addObject().putObject("s3");
        s3.putObject("bucket").put("name", estate.name("bucket", "bx-landing"));
        s3.putObject("object").put("key", "incoming/BX-601104.dat").put("versionId", "v-0001");
        ObjectNode event = Canonical.object();
        event.putArray("Records").addObject().put("messageId", "msg-in-1").put("body", notification.toString());
        return event;
    }

    private static void runSplitter(EffectsRecorder rec, String input, String file) throws Exception {
        Clients clients = rec.clients().seedObject("bx-landing", "incoming/BX-601104.dat", file);
        ReferenceFunctions.IntakeSplitter splitter = new ReferenceFunctions.IntakeSplitter(
                clients.s3(), clients.sqs(), clients.dynamoDb(), ReferenceFunctions.Env.environmentOf(rec.estate()), ReferenceFunctions.fixedClock());
        rec.invoke("bx-intake-splitter", input, () -> {
            splitter.handleRequest(splitterEvent(rec.estate()), null);
            return null;
        });
    }

    @Test
    void malformedTrailerSplitterSection() throws Exception {
        EffectsRecorder rec = recorder("malformed-trailer", new InMemoryDynamo());
        runSplitter(rec, "malformed-trailer/bx-intake-splitter/01", batchFile().replace("T|10|", "T|11|"));
        assertSection("malformed-trailer", rec.document(), "bx-intake-splitter");
    }

    @Test
    void duplicateDeliverySplitterSection() throws Exception {
        EffectsRecorder rec = recorder("duplicate-delivery", new InMemoryDynamo());
        runSplitter(rec, "duplicate-delivery/bx-intake-splitter/01", batchFile());
        runSplitter(rec, "duplicate-delivery/bx-intake-splitter/02", batchFile());
        assertSection("duplicate-delivery", rec.document(), "bx-intake-splitter");
    }

    @Test
    void stuckBatchReconcilerSection() throws Exception {
        InMemoryDynamo dynamo = new InMemoryDynamo(1);
        dynamo.seed("bx-batches", List.of(
                batch("BX-700001", "RELEASED", 2, "2026-12-14T08:00:00Z"),
                batch("BX-700002", "RELEASED", 1, "2026-12-15T02:00:00Z"),
                batch("BX-700003", "RELEASED", 1, "2026-12-16T20:00:00Z"),
                batch("BX-700004", "RECEIVED", 0, "2026-12-10T08:00:00Z")));
        EffectsRecorder rec = recorder("stuck-batch", dynamo);
        rec.tokens().literal("TIMESTAMP", "2026-12-16T00:30:00Z");
        for (String id : List.of("BX-700001", "BX-700002")) {
            rec.tokens().literal("IDEMPOTENCY_KEY", ReferenceFunctions.idempotencyKey(id, "partner-api"));
        }
        rec.handoffs("bx-notify-sender", List.of("stuck-batch/bx-notify-sender/01", "stuck-batch/bx-notify-sender/02"),
                payload -> Canonical.object().put("receiptId", "rcpt-" + payload.get("batchId").asText()));
        Clients clients = rec.clients();
        ReferenceFunctions.StatusReconciler reconciler = new ReferenceFunctions.StatusReconciler(
                clients.dynamoDb(), clients.lambda(), ReferenceFunctions.Env.environmentOf(rec.estate()), ReferenceFunctions.fixedClock());
        try (AutoCloseable restore = rec.captureOutput()) {
            rec.invoke("bx-status-reconciler", "stuck-batch/bx-status-reconciler/01", () -> {
                reconciler.handleRequest(Canonical.object(), null);
                return null;
            });
        }
        assertSection("stuck-batch", rec.document(), "bx-status-reconciler");
    }

    private static ObjectNode batch(String id, String status, int version, String updatedAt) {
        ObjectNode item = Canonical.object();
        item.put("batchId", id).put("status", status).put("version", version).put("updatedAt", updatedAt);
        return item;
    }
}
