package com.example.bx.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;

/**
 * Records the effects of a function in the golden-file format (tests/golden/README.md). A function under test gets the
 * Mockito-backed AWS SDK v2 clients from {@link #clients()}; the recorder keeps what the function does to them, applies
 * the golden file's normalization and builds the document.
 *
 * <p>One recorder is for one scenario. It is not thread safe: run the invocations one after another.
 */
public final class EffectsRecorder {
    /** The effect kinds in canonical order (README, Canonical order). */
    public static final List<String> EFFECT_KINDS = List.of(
            "object.put", "message.send", "event.publish", "item.write", "item.query",
            "secret.read", "http.call", "handoff.send", "metric.emit", "log.entry");

    /** The fields that identify an effect for sorting, per kind. */
    public static final Map<String, List<String>> SORT_IDENTITY = Map.of(
            "object.put", List.of("store", "key"),
            "message.send", List.of("queue"),
            "event.publish", List.of("topic"),
            "item.write", List.of("table", "key"),
            "item.query", List.of("table", "index", "key"),
            "secret.read", List.of("secretId"),
            "http.call", List.of("target", "method", "path"),
            "handoff.send", List.of("target"),
            "metric.emit", List.of("namespace", "name"),
            "log.entry", List.of());

    /** The functions of each scenario, in catalogue order (tests/scenarios.md). */
    public static final Map<String, List<String>> CATALOGUE = Map.of(
            "happy-path", List.of("bx-intake-splitter", "bx-record-validator", "bx-status-publisher", "bx-release-router", "bx-notify-sender"),
            "malformed-trailer", List.of("bx-intake-splitter"),
            "duplicate-delivery", List.of("bx-intake-splitter", "bx-release-router"),
            "poison-record", List.of("bx-record-validator", "bx-status-publisher"),
            "partner-timeout", List.of("bx-notify-sender"),
            "stuck-batch", List.of("bx-status-reconciler", "bx-notify-sender"),
            "ttl-purge", List.of("bx-status-publisher"),
            "concurrent-last-part", List.of("bx-record-validator"));

    public static final Map<String, Object> METRIC_POLICY = Map.of("namespace", "BatchExchange", "unit", "Count", "dimension", "Status");

    private static final Map<String, List<String>> FIELD_ORDER = Map.of(
            "object.put", List.of("kind", "store", "key", "contentType", "content"),
            "message.send", List.of("kind", "queue", "body", "attributes"),
            "event.publish", List.of("kind", "topic", "eventType", "attributes", "body"),
            "item.write", List.of("kind", "table", "operation", "key", "condition", "outcome", "attributes", "items", "unprocessedRetryRounds"),
            "item.query", List.of("kind", "table", "index", "key", "pages", "itemCount", "keys"),
            "secret.read", List.of("kind", "secretId"),
            "http.call", List.of("kind", "target", "method", "path", "headers", "body", "timeoutMs", "attempt", "outcome"),
            "handoff.send", List.of("kind", "target", "mode", "payload", "response", "errorType"),
            "metric.emit", List.of("kind", "namespace", "name", "unit", "value", "dimensions"),
            "log.entry", List.of("kind", "level", "message", "correlation"));

    private static final Set<String> ERROR_TYPES = Set.of("PartnerTimeout", "PartnerError", "Unexpected");

    /** The handler of a synchronous hand-off target; a thrown exception becomes the hand-off's errorType. */
    @FunctionalInterface
    public interface Handler {
        Object handle(ObjectNode payload) throws Exception;
    }

    record AsyncHandoff(String target, ObjectNode payload) {
    }

    record HandoffOutcome(boolean ok, JsonNode value, String errorType, String errorName, String message) {
    }

    /** An effect while it is recorded: query paging and counts are folded in when the document is built. */
    static final class Pending {
        final ObjectNode fields;
        final List<ObjectNode> keyList;
        int pages;

        Pending(ObjectNode fields, List<ObjectNode> keyList) {
            this.fields = fields;
            this.keyList = keyList;
        }
    }

    private static final class Context {
        final String fn;
        final String input;
        final List<Pending> effects = new ArrayList<>();
        final List<String> violations = new ArrayList<>();
        final Map<String, Pending> openQueries = new HashMap<>();

        Context(String fn, String input) {
            this.fn = fn;
            this.input = input;
        }
    }

    private record Invocation(String fn, String input, ObjectNode result, List<Pending> effects) {
    }

    private record Config(List<String> inputs, Handler handler) {
    }

    private final String scenario;
    private final List<String> functions;
    private final Estate estate;
    private final InMemoryDynamo dynamo;
    private final Tokens tokens = new Tokens();
    private final Deque<Context> contexts = new ArrayDeque<>();
    private final List<Invocation> invocations = new ArrayList<>();
    private final List<String> violations = new ArrayList<>();
    private final Map<String, Integer> counters = new HashMap<>();
    private final Map<String, Config> handoffs = new HashMap<>();
    private final Map<String, Integer> handoffCalls = new HashMap<>();
    private final List<AsyncHandoff> asyncHandoffs = new ArrayList<>();
    private final Clients clients;

    public EffectsRecorder(String scenario) {
        this(scenario, new Estate(), new InMemoryDynamo());
    }

    public EffectsRecorder(String scenario, Estate estate, InMemoryDynamo dynamo) {
        List<String> catalogue = CATALOGUE.get(scenario);
        if (catalogue == null) {
            throw new IllegalArgumentException("unknown scenario \"" + scenario + "\"; the catalogue has " + CATALOGUE.keySet().stream().sorted().toList());
        }
        this.scenario = scenario;
        this.functions = catalogue;
        this.estate = estate;
        this.dynamo = dynamo;
        this.clients = new Clients(this);
    }

    public String scenario() {
        return scenario;
    }

    public Estate estate() {
        return estate;
    }

    public InMemoryDynamo dynamo() {
        return dynamo;
    }

    /** Register the generated values of the scenario; they become tokens in the document. */
    public Tokens tokens() {
        return tokens;
    }

    /** The Mockito-backed SDK clients to inject into a function. */
    public Clients clients() {
        return clients;
    }

    /** Hand-offs the functions made with InvocationType Event, in order. */
    public List<ObjectNode> asyncHandoffs() {
        return asyncHandoffs.stream().map(AsyncHandoff::payload).toList();
    }

    /** Registers the handler of a synchronous hand-off target; it runs as its own invocation, one input id per call. */
    public EffectsRecorder handoffs(String target, List<String> inputs, Handler handler) {
        handoffs.put(target, new Config(List.copyOf(inputs), handler));
        return this;
    }

    // ---- used by the client doubles -----------------------------------------------------------------------------

    int nextNumber(String name) {
        return counters.merge(name, 1, Integer::sum);
    }

    String newId(String kind) {
        String id = kind + "-" + String.format("%04d", nextNumber(kind));
        if ("message".equals(kind)) {
            tokens.literal("MESSAGE_ID", id);
        }
        return id;
    }

    private Context current(String what) {
        Context context = contexts.peek();
        if (context == null) {
            String message = what + " happened outside an invocation; run the function inside recorder.invoke()";
            if (!violations.contains(message)) {
                violations.add(message);
            }
            throw new RecorderViolation(message);
        }
        return context;
    }

    public void violate(String message) {
        Context context = contexts.peek();
        if (context != null && !context.violations.contains(message)) {
            context.violations.add(message);
        }
        if (!violations.contains(message)) {
            violations.add(message);
        }
    }

    public List<String> violations() {
        return List.copyOf(violations);
    }

    void emit(ObjectNode effect) {
        Context context = current("a " + effect.path("kind").asText() + " effect");
        ordered(effect);
        context.effects.add(new Pending(effect, null));
    }

    void noteQuery(String table, String index, ObjectNode key, ObjectNode startKey, List<ObjectNode> items, ObjectNode lastKey) {
        Context context = current("a query");
        String signature = table + "\n" + (index == null ? "" : index) + "\n" + Canonical.string(key);
        Pending pending;
        if (startKey == null) {
            ObjectNode fields = Canonical.object();
            fields.put("kind", "item.query");
            fields.put("table", table);
            if (index != null) {
                fields.put("index", index);
            }
            fields.set("key", key);
            pending = new Pending(fields, new ArrayList<>());
            context.effects.add(pending);
        } else {
            String continuation = signature + "\n" + Canonical.string(startKey);
            pending = context.openQueries.remove(continuation);
            if (pending == null) {
                throw new RecorderViolation("DynamoDB Query on " + table + ": ExclusiveStartKey doesn't continue an earlier page of the same query");
            }
        }
        pending.pages += 1;
        for (ObjectNode item : items) {
            ObjectNode itemKey = Canonical.object();
            Estate.TABLE_KEYS.get(table).forEach(attr -> itemKey.set(attr, item.get(attr)));
            pending.keyList.add(itemKey);
        }
        if (lastKey != null) {
            context.openQueries.put(signature + "\n" + Canonical.string(lastKey), pending);
        }
    }

    HandoffOutcome runSyncHandoff(String target, ObjectNode payload) {
        Config config = handoffs.get(target);
        if (config == null) {
            throw new RecorderViolation("a synchronous hand-off to " + target + " has no handler; register one with recorder.handoffs()");
        }
        int n = handoffCalls.merge(target, 1, Integer::sum);
        if (n > config.inputs().size()) {
            throw new RecorderViolation("hand-off " + n + " to " + target + " has no input id; " + config.inputs().size() + " were registered");
        }
        String input = config.inputs().get(n - 1);
        try {
            Object value = invoke(target, input, () -> config.handler().handle(payload));
            return new HandoffOutcome(true, value == null ? null : Canonical.MAPPER.valueToTree(value), null, null, null);
        } catch (RecorderViolation violation) {
            throw violation;
        } catch (Exception error) {
            return new HandoffOutcome(false, null, errorTypeOf(error), error.getClass().getSimpleName(), String.valueOf(error.getMessage()));
        }
    }

    void asyncHandoff(String target, ObjectNode payload) {
        asyncHandoffs.add(new AsyncHandoff(target, payload));
    }

    // ---- logs and metrics ---------------------------------------------------------------------------------------

    /** One line of function output; a structured log line or an EMF line is an effect. Returns whether it was one. */
    boolean logLine(String line) {
        if (contexts.isEmpty()) {
            return false;
        }
        Logs.Parsed parsed = Logs.effectsOfLine(line);
        parsed.problems().forEach(this::violate);
        parsed.effects().forEach(this::emit);
        return !parsed.effects().isEmpty() || !parsed.problems().isEmpty();
    }

    /**
     * Routes what the function writes to System.out and System.err: a log or EMF line inside an invocation is an effect
     * and is not passed on; anything else is. Close the result to restore the streams.
     */
    public AutoCloseable captureOutput() {
        PrintStream out = System.out;
        PrintStream err = System.err;
        System.setOut(new PrintStream(new LineSink(out), true, StandardCharsets.UTF_8));
        System.setErr(new PrintStream(new LineSink(err), true, StandardCharsets.UTF_8));
        return () -> {
            System.out.flush();
            System.err.flush();
            System.setOut(out);
            System.setErr(err);
        };
    }

    private final class LineSink extends OutputStream {
        private final PrintStream original;
        private final ByteArrayOutputStream line = new ByteArrayOutputStream();

        LineSink(PrintStream original) {
            this.original = original;
        }

        @Override
        public void write(int b) {
            line.write(b);
            if (b == '\n') {
                emitLine();
            }
        }

        @Override
        public void flush() {
            original.flush();
        }

        private void emitLine() {
            byte[] bytes = line.toByteArray();
            line.reset();
            String text = new String(bytes, StandardCharsets.UTF_8);
            if (text.startsWith("{") && logLine(text.stripTrailing())) {
                return;
            }
            original.write(bytes, 0, bytes.length);
        }
    }

    // ---- invocations --------------------------------------------------------------------------------------------

    /** A contract-level error code for whatever a function threw. */
    public static String errorTypeOf(Throwable error) {
        String name = error.getClass().getSimpleName();
        return ERROR_TYPES.contains(name) ? name : "Unexpected";
    }

    private String fail(String message) {
        violate(message);
        throw new RecorderViolation(message);
    }

    /**
     * Runs one invocation of a function: {@code run} calls the handler with its event. The handler's return value is
     * returned; a thrown exception is rethrown after it is recorded. A violation always throws, even when the function
     * caught the error.
     */
    public <T> T invoke(String function, String input, Callable<T> run) throws Exception {
        Context parent = contexts.peek();
        if (!functions.contains(function)) {
            fail(function + " isn't a function of scenario " + scenario + " (" + functions + ")");
        }
        if (input == null || !input.startsWith(scenario + "/" + function + "/")) {
            fail("input id " + input + " must start with " + scenario + "/" + function + "/");
        }
        if (invocations.stream().anyMatch(i -> i.fn().equals(function) && i.input().equals(input))) {
            fail(input + " was already recorded");
        }

        Context context = new Context(function, input);
        contexts.push(context);
        T value = null;
        Exception thrown = null;
        try {
            value = run.call();
        } catch (Exception error) {
            thrown = error;
        } finally {
            contexts.pop();
        }
        for (Pending open : context.openQueries.values()) {
            complain(context, input + ": a " + open.fields.get("table").asText() + " query wasn't followed to its last page");
        }
        ObjectNode result;
        try {
            result = resultOf(value, thrown);
        } catch (RecorderViolation error) {
            complain(context, input + ": " + error.getMessage());
            result = Canonical.object();
            result.put("type", "success");
        }
        invocations.add(new Invocation(function, input, result, context.effects));
        if (parent != null) {
            context.violations.stream().filter(v -> !parent.violations.contains(v)).forEach(parent.violations::add);
        }
        if (!context.violations.isEmpty()) {
            throw new RecorderViolation(String.join("\n", context.violations));
        }
        if (thrown != null) {
            throw thrown;
        }
        return value;
    }

    private void complain(Context context, String message) {
        violate(message);
        if (!context.violations.contains(message)) {
            context.violations.add(message);
        }
    }

    private static ObjectNode resultOf(Object value, Throwable error) {
        ObjectNode result = Canonical.object();
        result.put("type", error != null ? "error" : "success");
        if (error != null) {
            result.put("errorType", errorTypeOf(error));
            return result;
        }
        if (value == null) {
            return result;
        }
        JsonNode node = value instanceof JsonNode json ? json : Canonical.MAPPER.valueToTree(value);
        if (!node.isObject()) {
            throw new RecorderViolation("the function returned " + node.getNodeType() + "; the golden file records a JSON object");
        }
        if (node.has("batchItemFailures")) {
            if (node.size() > 1) {
                throw new RecorderViolation("a partial batch response can't carry other fields; failures go to failedMessages and a return value to returned");
            }
            JsonNode failures = node.get("batchItemFailures");
            if (!failures.isArray()) {
                throw new RecorderViolation("batchItemFailures must be a list of { itemIdentifier }");
            }
            ArrayNode ids = Canonical.array();
            for (JsonNode failure : failures) {
                if (!failure.path("itemIdentifier").isTextual() || failure.get("itemIdentifier").asText().isEmpty()) {
                    throw new RecorderViolation("batchItemFailures must be a list of { itemIdentifier }");
                }
                ids.add(failure.get("itemIdentifier").asText());
            }
            if (ids.size() > 0) {
                result.set("failedMessages", ids);
            }
            return result;
        }
        result.set("returned", node);
        return result;
    }

    // ---- the document -------------------------------------------------------------------------------------------

    private static ObjectNode ordered(ObjectNode effect) {
        String kind = effect.path("kind").asText();
        List<String> fields = FIELD_ORDER.get(kind);
        if (fields == null) {
            throw new RecorderViolation("unknown effect kind " + kind);
        }
        List<String> extra = new ArrayList<>();
        effect.fieldNames().forEachRemaining(name -> {
            if (!fields.contains(name)) {
                extra.add(name);
            }
        });
        if (!extra.isEmpty()) {
            throw new RecorderViolation(kind + ": unexpected field " + String.join(", ", extra));
        }
        ObjectNode out = Canonical.object();
        for (String field : fields) {
            if (effect.has(field)) {
                out.set(field, "kind".equals(field) ? effect.get(field) : Canonical.canon(effect.get(field)));
            }
        }
        return out;
    }

    private static JsonNode reduceDeep(JsonNode node) {
        if (node.isTextual()) {
            return Canonical.MAPPER.getNodeFactory().textNode(Tokens.reduceMarks(node.textValue()));
        }
        if (node.isArray()) {
            ArrayNode out = Canonical.array();
            node.forEach(item -> out.add(reduceDeep(item)));
            return out;
        }
        if (node.isObject()) {
            ObjectNode out = Canonical.object();
            node.fields().forEachRemaining(field -> out.set(Tokens.reduceMarks(field.getKey()), reduceDeep(field.getValue())));
            return out;
        }
        return node;
    }

    private record SortKey(int kind, String identity) {
    }

    private static SortKey sortKey(ObjectNode effect) {
        String kind = effect.get("kind").asText();
        ObjectNode reduced = (ObjectNode) reduceDeep(effect);
        List<String> parts = new ArrayList<>();
        for (String field : SORT_IDENTITY.get(kind)) {
            JsonNode value = reduced.get(field);
            parts.add(value == null ? "" : value.isTextual() ? value.textValue() : Canonical.string(value));
        }
        return new SortKey(EFFECT_KINDS.indexOf(kind), String.join("\n", parts));
    }

    private ObjectNode build(Invocation invocation) {
        record Keyed(ObjectNode effect, int index, SortKey key) {
        }
        List<Keyed> keyed = new ArrayList<>();
        for (Pending pending : invocation.effects()) {
            ObjectNode full = pending.fields.deepCopy();
            if (pending.keyList != null) {
                full.put("pages", pending.pages);
                full.put("itemCount", pending.keyList.size());
                List<JsonNode> keys = new ArrayList<>(pending.keyList.stream().map(Canonical::canon).toList());
                keys.sort(Comparator.comparing(Canonical::string));
                ArrayNode keyArray = Canonical.array();
                keys.forEach(keyArray::add);
                full.set("keys", keyArray);
            }
            ObjectNode effect = (ObjectNode) tokens.mark(ordered(full));
            keyed.add(new Keyed(effect, keyed.size(), sortKey(effect)));
        }
        keyed.sort(Comparator.<Keyed>comparingInt(k -> k.key().kind())
                .thenComparing(k -> k.key().identity())
                .thenComparingInt(Keyed::index));
        ObjectNode result = (ObjectNode) tokens.mark(Canonical.canon(invocation.result()));
        if (result.has("failedMessages")) {
            List<String> ids = new ArrayList<>();
            result.get("failedMessages").forEach(id -> ids.add(id.textValue()));
            ids.sort(Comparator.comparing(Tokens::reduceMarks));
            ArrayNode sorted = Canonical.array();
            ids.forEach(sorted::add);
            result.set("failedMessages", sorted);
        }
        ArrayNode effects = Canonical.array();
        keyed.forEach(k -> effects.add(k.effect()));
        ObjectNode out = Canonical.object();
        out.put("input", invocation.input());
        out.set("result", result);
        out.set("effects", effects);
        return out;
    }

    /**
     * The golden-style document of everything recorded: only the functions that were invoked appear. It throws on a
     * violation. Check a recording against tests/golden/schema.json with the Node recorder's validator.
     */
    public ObjectNode document() {
        if (!violations.isEmpty()) {
            throw new RecorderViolation("the recording has " + violations.size() + " violation(s):\n- " + String.join("\n- ", violations));
        }
        if (invocations.isEmpty()) {
            throw new RecorderViolation("nothing was recorded");
        }
        ObjectNode byFunction = Canonical.object();
        for (String function : functions) {
            List<Invocation> found = invocations.stream()
                    .filter(i -> i.fn().equals(function))
                    .sorted(Comparator.comparing(Invocation::input))
                    .toList();
            if (!found.isEmpty()) {
                ArrayNode list = Canonical.array();
                found.forEach(i -> list.add(build(i)));
                byFunction.putObject(function).set("invocations", list);
            }
        }
        ObjectNode doc = Canonical.object();
        doc.put("schemaVersion", 1);
        doc.put("scenario", scenario);
        doc.set("functions", byFunction);
        return (ObjectNode) new Tokens.Numberer().visit(doc);
    }

    public String toJson() {
        return Canonical.pretty(document()) + "\n";
    }

    public void writeTo(Path file) throws IOException {
        Files.createDirectories(file.toAbsolutePath().getParent());
        Files.writeString(file, toJson(), StandardCharsets.UTF_8);
    }
}
