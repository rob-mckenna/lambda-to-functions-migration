package com.example.bx.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Structured log lines and Embedded Metric Format lines become {@code log.entry} and {@code metric.emit} effects.
 * Powertools writes both as one JSON object per line: a log line has {@code level} and {@code message}; an EMF line has
 * an {@code _aws.CloudWatchMetrics} block with the metric values at the root. Any other line is not an effect.
 */
final class Logs {
    private static final Map<String, String> LEVELS = Map.of("DEBUG", "DEBUG", "INFO", "INFO", "WARN", "WARN", "WARNING", "WARN", "ERROR", "ERROR");

    /** The Powertools default dimension; the golden file drops it (README, Normalization 7). */
    private static final Set<String> POWERTOOLS_DIMENSIONS = Set.of("service");

    record Parsed(List<ObjectNode> effects, List<String> problems) {
    }

    private Logs() {
    }

    private static ObjectNode parse(String line) {
        String text = line.trim();
        if (!text.startsWith("{") || !text.endsWith("}")) {
            return null;
        }
        try {
            JsonNode value = Canonical.MAPPER.readTree(text);
            return value != null && value.isObject() ? (ObjectNode) value : null;
        } catch (Exception e) {
            return null;
        }
    }

    static Parsed effectsOfLine(String line) {
        ObjectNode entry = parse(line);
        List<ObjectNode> effects = new ArrayList<>();
        List<String> problems = new ArrayList<>();
        if (entry == null) {
            return new Parsed(effects, problems);
        }
        if (entry.path("_aws").path("CloudWatchMetrics").isArray()) {
            metrics(entry, effects, problems);
        } else if (entry.has("level") && entry.has("message")) {
            String level = LEVELS.get(entry.get("level").asText().toUpperCase());
            if (level == null) {
                problems.add("log level " + entry.get("level") + " isn't one of DEBUG, INFO, WARN, ERROR; the golden file has no place for it");
            } else {
                ObjectNode effect = Canonical.object();
                effect.put("kind", "log.entry");
                effect.put("level", level);
                effect.put("message", entry.get("message").asText());
                if (entry.has("batchId")) {
                    effect.putObject("correlation").put("batchId", entry.get("batchId").asText());
                }
                effects.add(effect);
            }
        }
        return new Parsed(effects, problems);
    }

    private static void metrics(ObjectNode entry, List<ObjectNode> effects, List<String> problems) {
        String namespacePolicy = (String) EffectsRecorder.METRIC_POLICY.get("namespace");
        String unitPolicy = (String) EffectsRecorder.METRIC_POLICY.get("unit");
        String dimensionPolicy = (String) EffectsRecorder.METRIC_POLICY.get("dimension");
        for (JsonNode block : entry.get("_aws").get("CloudWatchMetrics")) {
            JsonNode sets = block.path("Dimensions");
            if (sets.size() > 1) {
                problems.add("a metric block has " + sets.size() + " dimension sets; the golden file records one set (DP-4)");
            }
            List<String> names = new ArrayList<>();
            if (sets.size() > 0) {
                sets.get(0).forEach(name -> {
                    if (!POWERTOOLS_DIMENSIONS.contains(name.asText())) {
                        names.add(name.asText());
                    }
                });
            }
            String namespace = block.path("Namespace").asText();
            if (!namespacePolicy.equals(namespace)) {
                problems.add("metric namespace \"" + namespace + "\"; DP-4 requires " + namespacePolicy);
            }
            if (!names.equals(List.of(dimensionPolicy))) {
                problems.add("metric dimensions " + names + "; DP-4 requires exactly [" + dimensionPolicy + "] (no FunctionName)");
            }
            for (JsonNode metric : block.path("Metrics")) {
                String name = metric.path("Name").asText();
                String unit = metric.path("Unit").asText("None");
                JsonNode raw = entry.get(name);
                JsonNode value = raw != null && raw.isArray() && raw.size() == 1 ? raw.get(0) : raw;
                if (value == null || !value.isNumber()) {
                    problems.add("metric " + name + " has no single numeric value");
                    continue;
                }
                if (!unitPolicy.equals(unit)) {
                    problems.add("metric " + name + " has unit " + unit + "; DP-4 requires " + unitPolicy);
                }
                if (!value.isIntegralNumber() && value.doubleValue() != Math.rint(value.doubleValue())) {
                    problems.add("metric " + name + " is " + value + "; a Count metric value is an integer");
                }
                ObjectNode effect = Canonical.object();
                effect.put("kind", "metric.emit");
                effect.put("namespace", namespace);
                effect.put("name", name);
                effect.put("unit", unit);
                effect.set("value", value);
                if (!names.isEmpty()) {
                    ObjectNode dimensions = effect.putObject("dimensions");
                    names.forEach(dimension -> dimensions.put(dimension, entry.path(dimension).asText()));
                }
                effects.add(effect);
            }
        }
    }
}
