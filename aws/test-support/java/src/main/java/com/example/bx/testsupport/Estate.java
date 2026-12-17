package com.example.bx.testsupport;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Logical names and their opaque environment values (hazard H10, decision DP-6). Every resource variable the tests set
 * is opaque and never equals a logical name; the recorder maps each value back and fails on one it can't map.
 */
public final class Estate {
    public static final Map<String, List<String>> LOGICAL = Map.of(
            "bucket", List.of("bx-landing", "bx-staged", "bx-releases"),
            "queue", List.of("bx-intake", "bx-validate", "bx-release", "bx-audit", "bx-notify-dlq"),
            "topic", List.of("bx-batch-status"),
            "table", List.of("bx-batches", "bx-records"),
            "index", List.of("status-index"),
            "secret", List.of("bx/partner-api"),
            "function", List.of("bx-intake-splitter", "bx-record-validator", "bx-status-publisher", "bx-release-router", "bx-notify-sender", "bx-status-reconciler"),
            "partner", List.of("partner-api"));

    /** Key attributes of each table in the source estate; the golden file records an item's key. */
    public static final Map<String, List<String>> TABLE_KEYS = Map.of(
            "bx-batches", List.of("batchId"),
            "bx-records", List.of("batchId", "recordId"));

    private static final Pattern ACCOUNT_LIKE = Pattern.compile("(?<![\\w.])\\d{12}(?!\\w)");

    /** Index names are part of the table definition and appear literally; an opaque alias stays optional. */
    static final Set<String> LITERAL_KINDS = Set.of("index");

    private final Map<String, Map<String, String>> maps = new HashMap<>();
    private final Map<String, Map<String, String>> forms = new HashMap<>();

    public Estate() {
        this("us-east-1");
    }

    public Estate(String region) {
        LOGICAL.keySet().forEach(kind -> maps.put(kind, new HashMap<>()));
        for (String logical : LOGICAL.get("bucket")) {
            add("bucket", logical, form("name", "opaque-" + logical, "arn", "arn:aws:s3:::opaque-" + logical));
        }
        for (String logical : LOGICAL.get("queue")) {
            add("queue", logical, form(
                    "name", "opaque-" + logical,
                    "url", "https://sqs." + region + ".example.test/ACCOUNT_ID/opaque-" + logical,
                    "arn", "arn:aws:sqs:" + region + ":ACCOUNT_ID:opaque-" + logical));
        }
        for (String logical : LOGICAL.get("topic")) {
            add("topic", logical, form("name", "opaque-" + logical, "arn", "arn:aws:sns:" + region + ":ACCOUNT_ID:opaque-" + logical));
        }
        for (String logical : LOGICAL.get("table")) {
            add("table", logical, form("name", "opaque-" + logical, "arn", "arn:aws:dynamodb:" + region + ":ACCOUNT_ID:table/opaque-" + logical));
        }
        for (String logical : LOGICAL.get("index")) {
            add("index", logical, form("name", logical));
        }
        for (String logical : LOGICAL.get("secret")) {
            String flat = logical.replace("/", "-");
            add("secret", logical, form("name", "opaque/" + flat, "arn", "arn:aws:secretsmanager:" + region + ":ACCOUNT_ID:secret:opaque/" + flat + "-a1B2c3"));
        }
        for (String logical : LOGICAL.get("function")) {
            add("function", logical, form("name", "opaque-" + logical, "arn", "arn:aws:lambda:" + region + ":ACCOUNT_ID:function:opaque-" + logical));
        }
        for (String logical : LOGICAL.get("partner")) {
            add("partner", logical, form("url", "https://" + logical + ".example.test"));
        }
    }

    private static Map<String, String> form(String... pairs) {
        Map<String, String> out = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            out.put(pairs[i], pairs[i + 1]);
        }
        return out;
    }

    private void add(String kind, String logical, Map<String, String> kindForms) {
        forms.put(kind + ":" + logical, kindForms);
        kindForms.values().forEach(value -> alias(kind, logical, value));
    }

    /** An extra opaque value for a resource, when a function's tests choose their own. */
    public void alias(String kind, String logical, String value) {
        if (!LOGICAL.getOrDefault(kind, List.of()).contains(logical)) {
            throw new IllegalArgumentException("unknown " + kind + " \"" + logical + "\"");
        }
        if (LOGICAL.get(kind).contains(value) && !LITERAL_KINDS.contains(kind)) {
            throw new IllegalArgumentException("opaque " + kind + " value \"" + value + "\" equals a logical name");
        }
        if (ACCOUNT_LIKE.matcher(value).find()) {
            throw new IllegalArgumentException("opaque " + kind + " value \"" + value + "\" contains a 12-digit number; use the ACCOUNT_ID placeholder");
        }
        maps.get(kind).put(value, logical);
    }

    private String form(String kind, String logical, String which) {
        Map<String, String> found = forms.get(kind + ":" + logical);
        if (found == null) {
            throw new IllegalArgumentException("unknown " + kind + " \"" + logical + "\"");
        }
        return found.get(which);
    }

    public String name(String kind, String logical) {
        return form(kind, logical, "name");
    }

    public String arn(String kind, String logical) {
        return form(kind, logical, "arn");
    }

    public String url(String kind, String logical) {
        return form(kind, logical, "url");
    }

    /** The logical name of an opaque value; a logical name or an unknown value is a violation. */
    public String resolve(String kind, String value, String what) {
        if (value == null || value.isEmpty()) {
            throw new RecorderViolation(what + ": expected a " + kind + " name, got " + value);
        }
        String logical = maps.getOrDefault(kind, Map.of()).get(value);
        if (logical != null) {
            return logical;
        }
        if (LOGICAL.getOrDefault(kind, List.of()).contains(value)) {
            throw new RecorderViolation(what + ": \"" + value + "\" is a logical " + kind
                    + " name used as a resource name. The function hard-codes it instead of reading its environment value (hazard H10)");
        }
        throw new RecorderViolation(what + ": can't map \"" + value + "\" to a " + kind + " logical name (hazard H10)");
    }
}
