package com.example.bx.testsupport;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

class NormalizationTest {
    private static JsonNode json(String text) throws Exception {
        return Canonical.MAPPER.readTree(text);
    }

    @Test
    void canonicalSortsKeysAndRoundsNumbers() throws Exception {
        assertEquals("{\"a\":1,\"b\":{\"x\":0.3,\"y\":[2]}}", Canonical.string(json("{\"b\":{\"y\":[2],\"x\":0.30000000000000004},\"a\":1.0}")));
        assertEquals("0.123457", Canonical.string(json("0.1234567")));
        assertThrows(RecorderViolation.class, () -> Canonical.canon(Canonical.MAPPER.getNodeFactory().numberNode(Double.NaN)));
    }

    @Test
    void prettyMatchesJsonStringify() throws Exception {
        assertEquals("{\n  \"a\": [],\n  \"b\": {},\n  \"c\": [\n    1,\n    \"x\"\n  ]\n}", Canonical.pretty(json("{\"a\":[],\"b\":{},\"c\":[1,\"x\"]}")));
    }

    @Test
    void contentDigestNormalizesLineEndsAndRejectsInvalidUtf8() throws Exception {
        var crlf = Canonical.contentDigest("a\r\nb\r\n".getBytes(StandardCharsets.UTF_8));
        var lf = Canonical.contentDigest("a\nb\n".getBytes(StandardCharsets.UTF_8));
        assertEquals(lf, crlf);
        assertEquals(4, lf.get("byteLength").asInt());
        assertEquals(2, lf.get("lineCount").asInt());
        assertEquals(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest("a\nb\n".getBytes(StandardCharsets.UTF_8))), lf.get("sha256").asText());
        assertThrows(RecorderViolation.class, () -> Canonical.contentDigest(new byte[] {(byte) 0xC3, 0x28}));
    }

    @Test
    void tokensAreNumberedByFirstAppearanceInKeysAndValues() throws Exception {
        Tokens tokens = new Tokens().literal("TIMESTAMP", "2026-12-17T00:30:00Z").pattern("BATCH_ID", Pattern.compile("BX-\\d+-v-\\d+"));
        JsonNode marked = tokens.mark(json("{\"BX-1-v-1\":\"at 2026-12-17T00:30:00Z\",\"other\":[\"BX-2-v-1\",\"BX-1-v-1\"]}"));
        assertEquals(
                "{\"<BATCH_ID:1>\":\"at <TIMESTAMP:1>\",\"other\":[\"<BATCH_ID:2>\",\"<BATCH_ID:1>\"]}",
                new Tokens.Numberer().visit(marked).toString());
        assertEquals("<BATCH_ID>", Tokens.reduceMarks(marked.get("other").get(0).asText()));
    }

    @Test
    void theLongestLiteralWinsAndUnknownKindsAreRejected() {
        Tokens tokens = new Tokens().literal("MESSAGE_ID", "message-1").literal("RECEIPT_ID", "message-1-extended");
        assertEquals("<RECEIPT_ID:1>", new Tokens.Numberer().visit(tokens.mark(Canonical.MAPPER.getNodeFactory().textNode("message-1-extended"))).asText());
        assertThrows(IllegalArgumentException.class, () -> new Tokens().literal("TRACE_ID", "x"));
    }

    @Test
    void resourceNamesMapBackToLogicalNamesAndAnythingElseFails() {
        Estate estate = new Estate();
        assertEquals("bx-validate", estate.resolve("queue", estate.url("queue", "bx-validate"), "SQS"));
        assertEquals("bx-releases", estate.resolve("bucket", estate.arn("bucket", "bx-releases"), "S3"));
        assertTrue(estate.url("queue", "bx-validate").contains("ACCOUNT_ID"));
        RecorderViolation hardCoded = assertThrows(RecorderViolation.class, () -> estate.resolve("bucket", "bx-staged", "S3"));
        assertTrue(hardCoded.getMessage().contains("H10"), hardCoded.getMessage());
        RecorderViolation unknown = assertThrows(RecorderViolation.class, () -> estate.resolve("bucket", "somebody-elses-bucket", "S3"));
        assertTrue(unknown.getMessage().contains("can't map"), unknown.getMessage());
    }

    @Test
    void opaqueValuesNeverEqualLogicalNamesOrCarryAnAccountNumber() {
        Estate estate = new Estate();
        for (var kind : Estate.LOGICAL.entrySet()) {
            if (Estate.LITERAL_KINDS.contains(kind.getKey())) {
                continue;
            }
            for (String logical : kind.getValue()) {
                for (String form : new String[] {estate.name(kind.getKey(), logical), estate.arn(kind.getKey(), logical), estate.url(kind.getKey(), logical)}) {
                    if (form != null) {
                        assertFalse(Estate.LOGICAL.get(kind.getKey()).contains(form), form);
                        assertFalse(Pattern.compile("(?<!\\w)\\d{12}(?!\\w)").matcher(form).find(), form);
                    }
                }
            }
        }
        assertThrows(IllegalArgumentException.class, () -> estate.alias("bucket", "bx-staged", "bx-staged"));
        assertEquals("status-index", estate.name("index", "status-index"));
        assertThrows(IllegalArgumentException.class, () -> estate.alias("bucket", "bx-staged", "bucket-" + "1234" + "56789012"));
    }
}
