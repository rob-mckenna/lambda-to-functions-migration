package com.example.bx.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The DynamoDB expression subset the estate uses. Anything else is a violation, so a function can't use a construct the
 * recorder would silently misread.
 * <ul>
 *   <li>condition: attribute_not_exists(x), attribute_exists(x), and x = | &lt; | &lt;= | &gt; | &gt;= :v, joined by AND</li>
 *   <li>update: SET x = :v, SET x = x + :n, SET x = x - :n, ADD x :n</li>
 *   <li>key condition: the comparisons, joined by AND</li>
 * </ul>
 */
public final class Expressions {
    private static final String NAME = "[#\\w]+";
    private static final Pattern FUNCTION_ATOM = Pattern.compile("^(attribute_not_exists|attribute_exists)\\(\\s*(" + NAME + ")\\s*\\)$");
    private static final Pattern COMPARE_ATOM = Pattern.compile("^(" + NAME + ")\\s*(<=|>=|=|<|>)\\s*(:\\w+)$");
    private static final Pattern ADD = Pattern.compile("^(" + NAME + ")\\s+(:\\w+)$");
    private static final Pattern ASSIGN = Pattern.compile("^(" + NAME + ")\\s*=\\s*(:\\w+)$");
    private static final Pattern ARITHMETIC = Pattern.compile("^(" + NAME + ")\\s*=\\s*(" + NAME + ")\\s*([+-])\\s*(:\\w+)$");
    private static final Map<String, String> RANGE_WORDS = Map.of("<", "before", "<=", "atOrBefore", ">", "after", ">=", "atOrAfter");

    private Expressions() {
    }

    public record Atom(String fn, String op, String attr, JsonNode value) {
    }

    public record UpdateOp(String op, String attr, JsonNode value) {
    }

    private static String attributeName(String token, Map<String, String> names) {
        if (!token.startsWith("#")) {
            return token;
        }
        String name = names.get(token);
        if (name == null) {
            throw new RecorderViolation(token + " isn't in ExpressionAttributeNames");
        }
        return name;
    }

    private static JsonNode attributeValue(String token, Map<String, JsonNode> values) {
        JsonNode value = values.get(token);
        if (value == null) {
            throw new RecorderViolation(token + " isn't in ExpressionAttributeValues");
        }
        return value.deepCopy();
    }

    private static List<Atom> atoms(String expression, Map<String, String> names, Map<String, JsonNode> values, boolean allowFunctions) {
        List<Atom> out = new ArrayList<>();
        for (String text : expression.split("(?i)\\s+AND\\s+")) {
            String trimmed = text.trim();
            Matcher function = FUNCTION_ATOM.matcher(trimmed);
            if (allowFunctions && function.matches()) {
                out.add(new Atom(function.group(1), null, attributeName(function.group(2), names), null));
                continue;
            }
            Matcher compare = COMPARE_ATOM.matcher(trimmed);
            if (compare.matches()) {
                out.add(new Atom(null, compare.group(2), attributeName(compare.group(1), names), attributeValue(compare.group(3), values)));
                continue;
            }
            throw new RecorderViolation("unsupported expression \"" + trimmed + "\" in \"" + expression + "\"");
        }
        return out;
    }

    public static List<Atom> condition(String expression, Map<String, String> names, Map<String, JsonNode> values) {
        return atoms(expression, names, values, true);
    }

    public static List<Atom> keyCondition(String expression, Map<String, String> names, Map<String, JsonNode> values) {
        return atoms(expression, names, values, false);
    }

    private static int compareValues(JsonNode a, JsonNode b) {
        if (a.isNumber() && b.isNumber()) {
            return Double.compare(a.doubleValue(), b.doubleValue());
        }
        return a.asText().compareTo(b.asText());
    }

    private static boolean sameType(JsonNode a, JsonNode b) {
        return (a.isNumber() && b.isNumber()) || (a.isTextual() && b.isTextual()) || (a.isBoolean() && b.isBoolean());
    }

    public static boolean matches(List<Atom> atoms, ObjectNode item) {
        for (Atom atom : atoms) {
            JsonNode actual = item == null ? null : item.get(atom.attr());
            if ("attribute_not_exists".equals(atom.fn())) {
                if (actual != null) {
                    return false;
                }
            } else if ("attribute_exists".equals(atom.fn())) {
                if (actual == null) {
                    return false;
                }
            } else {
                if (actual == null || !sameType(actual, atom.value())) {
                    return false;
                }
                int c = compareValues(actual, atom.value());
                boolean ok = switch (atom.op()) {
                    case "=" -> c == 0;
                    case "<" -> c < 0;
                    case "<=" -> c <= 0;
                    case ">" -> c > 0;
                    case ">=" -> c >= 0;
                    default -> throw new RecorderViolation("operator " + atom.op());
                };
                if (!ok) {
                    return false;
                }
            }
        }
        return true;
    }

    /** The golden-file condition of a write: not_exists, version_equals or status_equals. */
    public static ObjectNode classify(List<Atom> atoms, String table) {
        List<String> keyAttrs = Estate.TABLE_KEYS.get(table);
        List<Atom> significant = atoms.stream()
                .filter(a -> !("attribute_exists".equals(a.fn()) && keyAttrs.contains(a.attr())))
                .toList();
        if (significant.size() == 1) {
            Atom atom = significant.get(0);
            ObjectNode out = Canonical.object();
            if ("attribute_not_exists".equals(atom.fn()) && keyAttrs.contains(atom.attr())) {
                out.put("type", "not_exists");
                return out;
            }
            if ("=".equals(atom.op()) && "version".equals(atom.attr()) && atom.value().isIntegralNumber() && atom.value().longValue() >= 0) {
                out.put("type", "version_equals");
                out.set("expectedVersion", atom.value());
                return out;
            }
            if ("=".equals(atom.op()) && "status".equals(atom.attr()) && atom.value().isTextual()) {
                out.put("type", "status_equals");
                out.set("expectedStatus", atom.value());
                return out;
            }
        }
        throw new RecorderViolation("a write condition on " + table
                + " must be attribute_not_exists on a key attribute, version = :v or status = :s (optionally with attribute_exists on a key attribute)");
    }

    /** The key condition as the golden file writes it: {status: "RELEASED", updatedAt: {before: "..."}}. */
    public static ObjectNode keyConditionObject(List<Atom> atoms) {
        ObjectNode key = Canonical.object();
        for (Atom atom : atoms) {
            if ("=".equals(atom.op())) {
                if (key.has(atom.attr())) {
                    throw new RecorderViolation(atom.attr() + " appears twice in the key condition");
                }
                key.set(atom.attr(), atom.value());
            } else {
                JsonNode existing = key.get(atom.attr());
                if (existing != null && !existing.isObject()) {
                    throw new RecorderViolation("unsupported key condition on " + atom.attr());
                }
                ObjectNode bound = existing == null ? Canonical.object() : (ObjectNode) existing;
                String word = RANGE_WORDS.get(atom.op());
                if (bound.has(word)) {
                    throw new RecorderViolation("unsupported key condition on " + atom.attr());
                }
                bound.set(word, atom.value());
                key.set(atom.attr(), bound);
            }
        }
        return key;
    }

    public static List<UpdateOp> update(String expression, Map<String, String> names, Map<String, JsonNode> values) {
        String[] parts = expression.trim().split("\\b(?=SET\\b|ADD\\b|REMOVE\\b|DELETE\\b)");
        List<UpdateOp> ops = new ArrayList<>();
        for (String part : parts) {
            String trimmed = part.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            int space = trimmed.indexOf(' ');
            String clause = space < 0 ? trimmed : trimmed.substring(0, space);
            String rest = space < 0 ? "" : trimmed.substring(space + 1);
            if (!List.of("SET", "ADD").contains(clause.toUpperCase())) {
                throw new RecorderViolation("unsupported update expression \"" + expression + "\"; the golden file has only set and increment");
            }
            for (String raw : rest.split(",")) {
                String entry = raw.trim();
                if ("ADD".equalsIgnoreCase(clause)) {
                    Matcher add = ADD.matcher(entry);
                    if (!add.matches()) {
                        throw new RecorderViolation("unsupported ADD \"" + entry + "\"");
                    }
                    ops.add(new UpdateOp("add", attributeName(add.group(1), names), attributeValue(add.group(2), values)));
                    continue;
                }
                Matcher assign = ASSIGN.matcher(entry);
                Matcher arithmetic = ARITHMETIC.matcher(entry);
                if (assign.matches()) {
                    ops.add(new UpdateOp("set", attributeName(assign.group(1), names), attributeValue(assign.group(2), values)));
                } else if (arithmetic.matches() && attributeName(arithmetic.group(1), names).equals(attributeName(arithmetic.group(2), names))) {
                    JsonNode n = attributeValue(arithmetic.group(4), values);
                    if (!n.isNumber()) {
                        throw new RecorderViolation(arithmetic.group(1) + ": an increment must be a number");
                    }
                    JsonNode signed = "-".equals(arithmetic.group(3)) ? Canonical.MAPPER.getNodeFactory().numberNode(-n.longValue()) : n;
                    ops.add(new UpdateOp("add", attributeName(arithmetic.group(1), names), signed));
                } else {
                    throw new RecorderViolation("unsupported SET \"" + entry + "\"");
                }
            }
        }
        if (ops.isEmpty()) {
            throw new RecorderViolation("an empty update");
        }
        for (UpdateOp op : ops) {
            if ("add".equals(op.op()) && !op.value().isNumber()) {
                throw new RecorderViolation(op.attr() + ": an increment must be a number");
            }
        }
        if (ops.stream().map(UpdateOp::attr).distinct().count() != ops.size()) {
            throw new RecorderViolation("an attribute appears twice in \"" + expression + "\"");
        }
        return ops;
    }

    /** The intent of an update: assigned values and counter increments. */
    public static ObjectNode intent(List<UpdateOp> ops) {
        ObjectNode intent = Canonical.object();
        for (UpdateOp op : ops) {
            String group = "set".equals(op.op()) ? "set" : "increment";
            ObjectNode target = intent.has(group) ? (ObjectNode) intent.get(group) : intent.putObject(group);
            target.set(op.attr(), op.value());
        }
        return intent;
    }
}
