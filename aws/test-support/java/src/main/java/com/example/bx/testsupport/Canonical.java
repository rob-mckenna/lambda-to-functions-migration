package com.example.bx.testsupport;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.Map;
import java.util.TreeMap;

/** Canonical JSON for the golden files: keys sorted, numbers rounded to 6 decimal places, no exponent (README rule 4). */
public final class Canonical {
    public static final ObjectMapper MAPPER = new ObjectMapper();

    private Canonical() {
    }

    public static ObjectNode object() {
        return MAPPER.createObjectNode();
    }

    public static ArrayNode array() {
        return MAPPER.createArrayNode();
    }

    public static JsonNode canon(JsonNode node) {
        if (node == null || node.isMissingNode()) {
            return null;
        }
        if (node.isObject()) {
            Map<String, JsonNode> sorted = new TreeMap<>();
            for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext(); ) {
                Map.Entry<String, JsonNode> field = it.next();
                sorted.put(field.getKey(), canon(field.getValue()));
            }
            ObjectNode out = object();
            sorted.forEach(out::set);
            return out;
        }
        if (node.isArray()) {
            ArrayNode out = array();
            node.forEach(item -> out.add(canon(item)));
            return out;
        }
        if (node.isNumber() && !node.isIntegralNumber()) {
            double value = node.doubleValue();
            if (Double.isNaN(value) || Double.isInfinite(value)) {
                throw new RecorderViolation(value + " can't be recorded");
            }
            BigDecimal rounded = new BigDecimal(value).setScale(6, RoundingMode.HALF_UP).stripTrailingZeros();
            if (rounded.scale() <= 0) {
                return JsonNodeFactory.instance.numberNode(rounded.longValueExact());
            }
            return JsonNodeFactory.instance.numberNode(rounded);
        }
        return node;
    }

    public static String string(JsonNode node) {
        try {
            return MAPPER.writeValueAsString(canon(node));
        } catch (JsonProcessingException e) {
            throw new RecorderViolation("can't write JSON: " + e.getMessage());
        }
    }

    /** Pretty JSON as the golden files are written: two-space indent, {@code "key": value}, empty containers as [] and {}. */
    public static String pretty(JsonNode node) {
        StringBuilder out = new StringBuilder();
        pretty(node, 0, out);
        return out.toString();
    }

    private static void pretty(JsonNode node, int depth, StringBuilder out) {
        if (node.isObject() && node.size() > 0) {
            out.append("{\n");
            int i = 0;
            for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext(); i++) {
                Map.Entry<String, JsonNode> field = it.next();
                out.append("  ".repeat(depth + 1)).append(scalar(MAPPER.getNodeFactory().textNode(field.getKey()))).append(": ");
                pretty(field.getValue(), depth + 1, out);
                out.append(i < node.size() - 1 ? ",\n" : "\n");
            }
            out.append("  ".repeat(depth)).append('}');
        } else if (node.isArray() && node.size() > 0) {
            out.append("[\n");
            for (int i = 0; i < node.size(); i++) {
                out.append("  ".repeat(depth + 1));
                pretty(node.get(i), depth + 1, out);
                out.append(i < node.size() - 1 ? ",\n" : "\n");
            }
            out.append("  ".repeat(depth)).append(']');
        } else if (node.isObject()) {
            out.append("{}");
        } else if (node.isArray()) {
            out.append("[]");
        } else {
            out.append(scalar(node));
        }
    }

    private static String scalar(JsonNode node) {
        try {
            return MAPPER.writeValueAsString(node);
        } catch (JsonProcessingException e) {
            throw new RecorderViolation("can't write JSON: " + e.getMessage());
        }
    }

    /** A queue, event or hand-off body that was a JSON string on the wire is recorded as the parsed object. */
    public static ObjectNode parseObject(String text, String what) {
        try {
            JsonNode value = MAPPER.readTree(text);
            if (value == null || !value.isObject()) {
                throw new RecorderViolation(what + " isn't a JSON object");
            }
            return (ObjectNode) value;
        } catch (JsonProcessingException e) {
            throw new RecorderViolation(what + " isn't valid JSON");
        }
    }

    /** Digest of an object body: UTF-8 bytes with LF line ends (CRLF is normalized first). */
    public static ObjectNode contentDigest(byte[] bytes) {
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes))
                    .toString();
        } catch (CharacterCodingException e) {
            throw new RecorderViolation("an object body isn't valid UTF-8");
        }
        text = text.replace("\r\n", "\n");
        byte[] normalized = text.getBytes(StandardCharsets.UTF_8);
        int lines = text.isEmpty() ? 0 : text.split("\n", -1).length - (text.endsWith("\n") ? 1 : 0);
        try {
            String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(normalized));
            ObjectNode out = object();
            out.put("byteLength", normalized.length);
            out.put("lineCount", lines);
            out.put("sha256", sha);
            return out;
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
