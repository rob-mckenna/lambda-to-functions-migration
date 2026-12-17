package com.example.bx.intake;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.amazonaws.services.lambda.runtime.events.SQSEvent;
import com.amazonaws.services.lambda.runtime.serialization.events.LambdaEventSerializers;
import com.example.bx.testsupport.Canonical;
import com.example.bx.testsupport.Clients;
import com.example.bx.testsupport.EffectsRecorder;
import com.example.bx.testsupport.Estate;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.http.AbortableInputStream;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.sqs.SqsClient;

/**
 * Characterization tests for {@code bx-intake-splitter}. The function runs against the effects recorder's doubles, so
 * what is asserted is what the function does to its resources (golden-file effects), not how it is written.
 *
 * <p>Hazard map (the hazard matrix in tests/scenarios.md):
 * <ul>
 *   <li>H04, conditional writes. {@code IntakeSplitterHandler.split} creates the batch with {@code attribute_not_exists}
 *       before it reads the file, and {@code IntakeSplitterHandler.reject} updates it only while {@code version = 0}.
 *       Proved by {@link #duplicateDeliveryCreatesTheBatchOnce()} (a create that applies, then one that fails) and
 *       {@link #malformedTrailerIsRejectedUnderAVersionCheck()} (an update guarded by the version).</li>
 *   <li>H10, configuration through environment variables. The table, bucket and queue come from
 *       {@code BATCHES_TABLE_NAME}, {@code STAGED_BUCKET_NAME} and {@code VALIDATE_QUEUE_URL}. Every test here runs with
 *       opaque values that never equal a logical name; {@link #aHardCodedNameIsRefusedByTheRecorder()} shows the recorder
 *       refusing a name it can't map.</li>
 *   <li>H12, streaming a large object and writing several outputs. {@code BatchFileSplitter.split} reads the object
 *       line by line and spools each part to disk before it is uploaded. {@link #happyPathStreamsTheObjectInChunks()}
 *       reads the object in 64-byte chunks that split lines; {@link IntakeSplitterLargeFileTest} proves the memory bound.</li>
 * </ul>
 */
class IntakeSplitterTest {
    static final String NOW = "2026-12-17T00:30:00Z";
    static final String BATCH_ID = "BX-601104-v-0001";
    static final String KEY = "incoming/BX-601104.dat";

    static final Clock CLOCK = Clock.fixed(Instant.parse(NOW), ZoneOffset.UTC);

    static String batchFile() throws IOException {
        try (var in = IntakeSplitterTest.class.getResourceAsStream("/BX-601104.dat")) {
            assertNotNull(in, "BX-601104.dat is on the test classpath");
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static JsonNode fixtureSection(String name) throws IOException {
        Path file = Path.of("..", "..", "test-support", "fixtures", name + ".json");
        return Canonical.MAPPER.readTree(Files.readString(file, StandardCharsets.UTF_8)).get("functions").get("bx-intake-splitter");
    }

    private static EffectsRecorder recorder(String scenario) {
        EffectsRecorder rec = new EffectsRecorder(scenario);
        rec.tokens()
                .pattern("BATCH_ID", Pattern.compile(Pattern.quote(BATCH_ID)))
                .literal("TIMESTAMP", NOW);
        return rec;
    }

    /** The environment the template gives the function, with opaque values. */
    private static Map<String, String> environment(Estate estate) {
        return Map.of(
                "BATCHES_TABLE_NAME", estate.name("table", "bx-batches"),
                "STAGED_BUCKET_NAME", estate.name("bucket", "bx-staged"),
                "VALIDATE_QUEUE_URL", estate.url("queue", "bx-validate"));
    }

    private static IntakeSplitterHandler handler(EffectsRecorder rec, S3Client s3, Map<String, String> environment) {
        Clients clients = rec.clients();
        return new IntakeSplitterHandler(s3, clients.sqs(), clients.dynamoDb(), environment, CLOCK);
    }

    /** An SQS event carrying one S3 object-created notification. */
    static SQSEvent event(String bucket, String key, String versionId) {
        ObjectNode notification = Canonical.object();
        ObjectNode object = notification.putArray("Records").addObject().putObject("s3");
        object.putObject("bucket").put("name", bucket);
        object.putObject("object").put("key", key).put("versionId", versionId);
        SQSEvent.SQSMessage message = new SQSEvent.SQSMessage();
        message.setMessageId("msg-in-1");
        message.setBody(notification.toString());
        SQSEvent event = new SQSEvent();
        event.setRecords(List.of(message));
        return event;
    }

    private static void invoke(EffectsRecorder rec, String input, IntakeSplitterHandler handler, SQSEvent event) throws Exception {
        rec.invoke("bx-intake-splitter", input, () -> {
            handler.handleRequest(event, null);
            return null;
        });
    }

    /** Runs one invocation of the function over {@code file}, which the landing bucket holds as {@code key}. */
    private static EffectsRecorder run(String scenario, String input, String file) throws Exception {
        EffectsRecorder rec = recorder(scenario);
        Clients clients = rec.clients().seedObject("bx-landing", KEY, file);
        invoke(rec, input, handler(rec, clients.s3(), environment(rec.estate())), event(rec.estate().name("bucket", "bx-landing"), KEY, "v-0001"));
        return rec;
    }

    private static List<JsonNode> effects(EffectsRecorder rec, String input) {
        for (JsonNode invocation : rec.document().get("functions").get("bx-intake-splitter").get("invocations")) {
            if (invocation.get("input").asText().equals(input)) {
                List<JsonNode> effects = new ArrayList<>();
                invocation.get("effects").forEach(effects::add);
                return effects;
            }
        }
        throw new AssertionError("no invocation " + input);
    }

    private static List<JsonNode> ofKind(List<JsonNode> effects, String kind) {
        return effects.stream().filter(effect -> effect.get("kind").asText().equals(kind)).toList();
    }

    /** Wraps the recorded S3 client so that the object body arrives in small chunks, as a network stream does. */
    private static S3Client chunked(S3Client recorded, int chunk) {
        S3Client client = mock(S3Client.class, delegatesTo(recorded));
        doAnswer(invocation -> {
            byte[] bytes = recorded.getObjectAsBytes((GetObjectRequest) invocation.getArgument(0)).asByteArray();
            return new ResponseInputStream<>(GetObjectResponse.builder().build(), AbortableInputStream.create(new ByteArrayInputStream(bytes) {
                @Override
                public synchronized int read(byte[] target, int offset, int length) {
                    return super.read(target, offset, Math.min(length, chunk));
                }
            }));
        }).when(client).getObject(any(GetObjectRequest.class));
        return client;
    }

    // ---- DP-1: happy path ----------------------------------------------------------------------------------------

    @Test
    void happyPathStreamsTheObjectInChunks() throws Exception {
        String input = "happy-path/bx-intake-splitter/01";
        EffectsRecorder rec = recorder("happy-path");
        Clients clients = rec.clients().seedObject("bx-landing", KEY, batchFile());
        invoke(rec, input, handler(rec, chunked(clients.s3(), 64), environment(rec.estate())), event(rec.estate().name("bucket", "bx-landing"), KEY, "v-0001"));

        JsonNode expected = fixtureSection("duplicate-delivery").get("invocations").get(0).get("effects");
        assertEquals(Canonical.pretty(expected), Canonical.pretty(Canonical.MAPPER.valueToTree(effects(rec, input))));
    }

    @Test
    void happyPathWritesThreePartsAndOneMessageEach() throws Exception {
        String input = "happy-path/bx-intake-splitter/01";
        List<JsonNode> effects = effects(run("happy-path", input, batchFile()), input);

        List<JsonNode> puts = ofKind(effects, "object.put");
        assertEquals(List.of(5, 4, 1), puts.stream().map(put -> put.get("content").get("lineCount").asInt()).toList());
        assertEquals(List.of("<BATCH_ID:1>/part-1.dat", "<BATCH_ID:1>/part-2.dat", "<BATCH_ID:1>/part-3.dat"),
                puts.stream().map(put -> put.get("key").asText()).toList());
        assertTrue(puts.stream().allMatch(put -> put.get("store").asText().equals("bx-staged")));

        List<JsonNode> sends = ofKind(effects, "message.send");
        assertEquals(List.of("NEW", "CHANGE", "CLOSE"), sends.stream().map(send -> send.get("body").get("recordType").asText()).toList());
        assertTrue(sends.stream().allMatch(send -> send.get("queue").asText().equals("bx-validate")));

        List<JsonNode> writes = ofKind(effects, "item.write");
        assertEquals(1, writes.size());
        assertEquals("not_exists", writes.get(0).get("condition").get("type").asText());
        assertEquals("applied", writes.get(0).get("outcome").asText());
    }

    @Test
    void aFileWithOneRecordTypeHasOnePart() throws Exception {
        String file = """
                H|BX-BATCH|1|BX-601104|PARTNER-09|2026-11-08T16:04:25Z|2
                D|REC-000001|NEW|ACCT-000001|2026-11-16|SEG-A|7|Sample account 000001
                D|REC-000002|NEW|ACCT-000002|2026-11-16|SEG-B|3|Sample account 000002
                T|2|2|0|0|10
                """;
        String input = "happy-path/bx-intake-splitter/01";
        List<JsonNode> effects = effects(run("happy-path", input, file), input);

        assertEquals(1, ofKind(effects, "object.put").size());
        JsonNode send = ofKind(effects, "message.send").get(0).get("body");
        assertEquals(1, send.get("partNumber").asInt());
        assertEquals(1, send.get("partCount").asInt());
        assertEquals(2, send.get("detailCount").asInt());
    }

    @Test
    void theSampleEventIsHandled() throws Exception {
        String sample = Files.readString(Path.of("..", "..", "events", "bx-intake-splitter.json"), StandardCharsets.UTF_8);
        SQSEvent event = LambdaEventSerializers.serializerFor(SQSEvent.class, getClass().getClassLoader()).fromJson(sample);
        String input = "happy-path/bx-intake-splitter/01";
        EffectsRecorder rec = recorder("happy-path");
        rec.estate().alias("bucket", "bx-landing", "bx-landing-ACCOUNT_ID");
        Clients clients = rec.clients().seedObject("bx-landing", KEY, batchFile());
        invoke(rec, input, handler(rec, clients.s3(), environment(rec.estate())), event);

        assertEquals(3, ofKind(effects(rec, input), "object.put").size());
    }

    // ---- DP-2: duplicate delivery (hazard H04) --------------------------------------------------------------------

    @Test
    void duplicateDeliveryCreatesTheBatchOnce() throws Exception {
        EffectsRecorder rec = recorder("duplicate-delivery");
        Clients clients = rec.clients().seedObject("bx-landing", KEY, batchFile());
        IntakeSplitterHandler handler = handler(rec, clients.s3(), environment(rec.estate()));
        SQSEvent event = event(rec.estate().name("bucket", "bx-landing"), KEY, "v-0001");
        invoke(rec, "duplicate-delivery/bx-intake-splitter/01", handler, event);
        invoke(rec, "duplicate-delivery/bx-intake-splitter/02", handler, event);

        JsonNode recorded = rec.document().get("functions").get("bx-intake-splitter");
        assertEquals(Canonical.pretty(fixtureSection("duplicate-delivery")), Canonical.pretty(recorded));

        List<JsonNode> second = effects(rec, "duplicate-delivery/bx-intake-splitter/02");
        assertEquals(1, second.size());
        assertEquals("item.write", second.get(0).get("kind").asText());
        assertEquals("condition-failed", second.get(0).get("outcome").asText());
    }

    // ---- DP-1: malformed trailer (hazard H04) ---------------------------------------------------------------------

    @Test
    void malformedTrailerIsRejectedUnderAVersionCheck() throws Exception {
        String input = "malformed-trailer/bx-intake-splitter/01";
        EffectsRecorder rec = run("malformed-trailer", input, batchFile().replace("T|10|", "T|11|"));

        List<JsonNode> effects = effects(rec, input);
        assertEquals(List.of("item.write", "item.write"), effects.stream().map(effect -> effect.get("kind").asText()).toList());
        JsonNode update = effects.stream().filter(effect -> effect.get("operation").asText().equals("update")).findFirst().orElseThrow();
        assertEquals("version_equals", update.get("condition").get("type").asText());
        assertEquals(0, update.get("condition").get("expectedVersion").asInt());
        assertEquals("applied", update.get("outcome").asText());
        assertEquals("REJECTED", update.get("attributes").get("set").get("status").asText());
        assertEquals(BatchFileSplitter.TRAILER_MISMATCH, update.get("attributes").get("set").get("rejectReason").asText());
        assertEquals(1, update.get("attributes").get("increment").get("version").asInt());
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = '|', value = {
            "header count differs|HEADER_MISMATCH",
            "units total differs|TRAILER_MISMATCH",
            "no trailer|MALFORMED_FILE",
            "unknown action|MALFORMED_FILE",
            "units not a number|MALFORMED_FILE",
            "line after the trailer|MALFORMED_FILE",
            "empty file|MALFORMED_FILE",
            "no detail records|EMPTY_BATCH"})
    void aFileThatDoesNotAddUpIsRejectedWithoutStagingAnything(String problem, String reason) throws Exception {
        String file = batchFile();
        String broken = switch (problem) {
            case "header count differs" -> file.replace("|10\n", "|9\n");
            case "units total differs" -> file.replace("|52435", "|52436");
            case "no trailer" -> file.substring(0, file.indexOf("T|"));
            case "unknown action" -> file.replace("|CLOSE|", "|ARCHIVE|");
            case "units not a number" -> file.replace("|SEG-C|5265|", "|SEG-C|52x5|");
            case "line after the trailer" -> file + "D|REC-000011|NEW|ACCT-000001|2026-11-16|SEG-A|1|Late record\n";
            case "empty file" -> "";
            case "no detail records" -> "H|BX-BATCH|1|BX-601104|PARTNER-09|2026-11-08T16:04:25Z|0\nT|0|0|0|0|0\n";
            default -> throw new AssertionError(problem);
        };
        String input = "malformed-trailer/bx-intake-splitter/01";
        List<JsonNode> effects = effects(run("malformed-trailer", input, broken), input);

        assertTrue(ofKind(effects, "object.put").isEmpty());
        assertTrue(ofKind(effects, "message.send").isEmpty());
        JsonNode update = effects.get(effects.size() - 1);
        assertEquals("update", update.get("operation").asText());
        assertEquals(reason, update.get("attributes").get("set").get("rejectReason").asText());
    }

    // ---- other behaviour -----------------------------------------------------------------------------------------

    @Test
    void anObjectKeyIsUrlDecoded() throws Exception {
        EffectsRecorder rec = new EffectsRecorder("happy-path");
        Clients clients = rec.clients().seedObject("bx-landing", "incoming/BX-601104 final.dat", batchFile());
        String input = "happy-path/bx-intake-splitter/01";
        invoke(rec, input, handler(rec, clients.s3(), environment(rec.estate())),
                event(rec.estate().name("bucket", "bx-landing"), "incoming/BX-601104+final.dat", "v-0001"));

        JsonNode put = ofKind(effects(rec, input), "item.write").get(0);
        assertEquals("BX-601104 final-v-0001", put.get("key").get("batchId").asText());
    }

    @Test
    void anObjectWithoutAVersionIsNamedByItsKeyAlone() {
        assertEquals("BX-601104-null", IntakeSplitterHandler.batchId("incoming/BX-601104.dat", "null"));
        assertEquals("BX-601104-v-0001", IntakeSplitterHandler.batchId("BX-601104.dat", "v-0001"));
        assertThrows(IllegalArgumentException.class, () -> IntakeSplitterHandler.batchId("incoming/", "v-0001"));
    }

    @Test
    void theNotificationThatTestsTheQueueIsIgnored() throws Exception {
        String sample = Files.readString(Path.of("..", "..", "events", "bx-intake-splitter-s3-test.json"), StandardCharsets.UTF_8);
        SQSEvent event = LambdaEventSerializers.serializerFor(SQSEvent.class, getClass().getClassLoader()).fromJson(sample);
        S3Client s3 = mock(S3Client.class);
        SqsClient sqs = mock(SqsClient.class);
        DynamoDbClient dynamo = mock(DynamoDbClient.class);

        new IntakeSplitterHandler(s3, sqs, dynamo, environment(new Estate()), CLOCK).handleRequest(event, null);

        verifyNoInteractions(s3, sqs, dynamo);
    }

    @Test
    void missingConfigurationFailsFast() {
        Map<String, String> environment = new java.util.HashMap<>(environment(new Estate()));
        environment.remove("VALIDATE_QUEUE_URL");

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new IntakeSplitterHandler(mock(S3Client.class), mock(SqsClient.class), mock(DynamoDbClient.class), environment, CLOCK));
        assertTrue(error.getMessage().contains("VALIDATE_QUEUE_URL"));
    }

    // ---- hazard H10 ----------------------------------------------------------------------------------------------

    @Test
    void aHardCodedNameIsRefusedByTheRecorder() throws Exception {
        EffectsRecorder rec = recorder("happy-path");
        Clients clients = rec.clients().seedObject("bx-landing", KEY, batchFile());
        Map<String, String> environment = new java.util.HashMap<>(environment(rec.estate()));
        environment.put("STAGED_BUCKET_NAME", "bx-staged");
        IntakeSplitterHandler handler = handler(rec, clients.s3(), environment);

        Exception refused = assertThrows(Exception.class,
                () -> invoke(rec, "happy-path/bx-intake-splitter/01", handler, event(rec.estate().name("bucket", "bx-landing"), KEY, "v-0001")));
        assertTrue(refused.getMessage().contains("H10"), refused.getMessage());
        assertFalse(rec.violations().isEmpty());
    }
}
