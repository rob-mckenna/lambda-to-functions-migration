package com.example.bx.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Generated values become tokens {@code <KIND:n>} (README, Normalization rule 2). Values are first marked with their
 * kind and raw value, so effects can be sorted with the tokens reduced to their kind; numbering then counts distinct
 * raw values per kind in the order of first appearance.
 */
public final class Tokens {
    public static final List<String> KINDS = List.of("BATCH_ID", "RECEIPT_ID", "IDEMPOTENCY_KEY", "MESSAGE_ID", "TIMESTAMP");

    private static final char OPEN = '\u0001';
    private static final char MID = '\u0002';
    private static final char CLOSE = '\u0003';
    private static final Pattern MARKER = Pattern.compile("\u0001([A-Z_]+)\u0002([^\u0003]*)\u0003");

    private record Literal(String kind, String value) {
    }

    private record PatternRule(String kind, Pattern pattern) {
    }

    private record Part(String text, boolean marked) {
    }

    private final List<Literal> literals = new ArrayList<>();
    private final List<PatternRule> patterns = new ArrayList<>();

    private static void checkKind(String kind) {
        if (!KINDS.contains(kind)) {
            throw new IllegalArgumentException("unknown token kind \"" + kind + "\"; the kinds are " + KINDS);
        }
    }

    public Tokens literal(String kind, String value) {
        checkKind(kind);
        if (value == null || value.isEmpty()) {
            throw new IllegalArgumentException("a " + kind + " token needs a non-empty string value");
        }
        Literal literal = new Literal(kind, value);
        if (!literals.contains(literal)) {
            literals.add(literal);
        }
        return this;
    }

    public Tokens pattern(String kind, Pattern pattern) {
        checkKind(kind);
        patterns.add(new PatternRule(kind, pattern));
        return this;
    }

    private static String marked(String kind, String raw) {
        return "" + OPEN + kind + MID + raw + CLOSE;
    }

    private String markString(String text) {
        if ((literals.isEmpty() && patterns.isEmpty()) || text.isEmpty()) {
            return text;
        }
        List<Part> parts = new ArrayList<>(List.of(new Part(text, false)));
        List<Literal> byLength = new ArrayList<>(literals);
        byLength.sort(Comparator.comparingInt((Literal l) -> l.value().length()).reversed());
        for (Literal literal : byLength) {
            List<Part> next = new ArrayList<>();
            for (Part part : parts) {
                if (part.marked()) {
                    next.add(part);
                    continue;
                }
                int from = 0;
                int at;
                while ((at = part.text().indexOf(literal.value(), from)) >= 0) {
                    next.add(new Part(part.text().substring(from, at), false));
                    next.add(new Part(marked(literal.kind(), literal.value()), true));
                    from = at + literal.value().length();
                }
                next.add(new Part(part.text().substring(from), false));
            }
            parts = next;
        }
        for (PatternRule rule : patterns) {
            List<Part> next = new ArrayList<>();
            for (Part part : parts) {
                if (part.marked()) {
                    next.add(part);
                    continue;
                }
                Matcher matcher = rule.pattern().matcher(part.text());
                int last = 0;
                while (matcher.find()) {
                    if (matcher.end() == matcher.start()) {
                        continue;
                    }
                    next.add(new Part(part.text().substring(last, matcher.start()), false));
                    next.add(new Part(marked(rule.kind(), matcher.group()), true));
                    last = matcher.end();
                }
                next.add(new Part(part.text().substring(last), false));
            }
            parts = next;
        }
        StringBuilder out = new StringBuilder();
        parts.forEach(part -> out.append(part.text()));
        return out.toString();
    }

    /** Deep copy of a JSON value with every registered generated value marked, in strings and in keys. */
    public JsonNode mark(JsonNode node) {
        if (node.isTextual()) {
            return Canonical.MAPPER.getNodeFactory().textNode(markString(node.textValue()));
        }
        if (node.isArray()) {
            ArrayNode out = Canonical.array();
            node.forEach(item -> out.add(mark(item)));
            return out;
        }
        if (node.isObject()) {
            ObjectNode out = Canonical.object();
            for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext(); ) {
                Map.Entry<String, JsonNode> field = it.next();
                out.set(markString(field.getKey()), mark(field.getValue()));
            }
            return out;
        }
        return node;
    }

    /** {@code <BATCH_ID:3>} becomes {@code <BATCH_ID>}, so token numbering can't change a sort order. */
    public static String reduceMarks(String text) {
        return MARKER.matcher(text).replaceAll("<$1>");
    }

    /** Numbers the marks of a document, walking it in the order it is written. */
    public static final class Numberer {
        private final Map<String, Integer> seen = new HashMap<>();
        private final Map<String, Integer> counts = new HashMap<>();

        private String token(String kind, String raw) {
            String id = kind + '\u0000' + raw;
            Integer n = seen.get(id);
            if (n == null) {
                n = counts.merge(kind, 1, Integer::sum);
                seen.put(id, n);
            }
            return "<" + kind + ":" + n + ">";
        }

        private String string(String text) {
            Matcher matcher = MARKER.matcher(text);
            StringBuilder out = new StringBuilder();
            while (matcher.find()) {
                matcher.appendReplacement(out, Matcher.quoteReplacement(token(matcher.group(1), matcher.group(2))));
            }
            matcher.appendTail(out);
            return out.toString();
        }

        public JsonNode visit(JsonNode node) {
            if (node.isTextual()) {
                return Canonical.MAPPER.getNodeFactory().textNode(string(node.textValue()));
            }
            if (node.isArray()) {
                ArrayNode out = Canonical.array();
                node.forEach(item -> out.add(visit(item)));
                return out;
            }
            if (node.isObject()) {
                ObjectNode out = Canonical.object();
                for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext(); ) {
                    Map.Entry<String, JsonNode> field = it.next();
                    String key = string(field.getKey());
                    out.set(key, visit(field.getValue()));
                }
                return out;
            }
            return node;
        }
    }
}
