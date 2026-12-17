package com.example.bx.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A stateful in-memory stand-in for DynamoDB: conditional writes, counters and paged index queries. */
public final class InMemoryDynamo {
    /** The one index the estate has: bx-batches by status, then updatedAt. */
    private static final String INDEX_TABLE = "bx-batches";
    private static final String INDEX_NAME = "status-index";
    private static final String INDEX_HASH = "status";
    private static final String INDEX_RANGE = "updatedAt";

    public record Page(List<ObjectNode> items, ObjectNode lastKey) {
    }

    private final Map<String, Map<String, ObjectNode>> tables = new LinkedHashMap<>();
    private final int pageSize;

    public InMemoryDynamo() {
        this(25);
    }

    public InMemoryDynamo(int pageSize) {
        this.pageSize = pageSize;
        Estate.TABLE_KEYS.keySet().forEach(table -> tables.put(table, new LinkedHashMap<>()));
    }

    private Map<String, ObjectNode> rows(String table) {
        Map<String, ObjectNode> rows = tables.get(table);
        if (rows == null) {
            throw new RecorderViolation("unknown table " + table);
        }
        return rows;
    }

    private static String keyString(List<String> attrs, JsonNode item) {
        ObjectNode key = Canonical.object();
        attrs.forEach(attr -> {
            if (item.get(attr) != null) {
                key.set(attr, item.get(attr));
            }
        });
        return Canonical.string(key);
    }

    private String idOf(String table, JsonNode item) {
        List<String> attrs = Estate.TABLE_KEYS.get(table);
        for (String attr : attrs) {
            if (item.get(attr) == null) {
                throw new RecorderViolation(table + ": the item has no " + attr);
            }
        }
        return keyString(attrs, item);
    }

    /** Pre-state for a scenario. */
    public InMemoryDynamo seed(String table, List<ObjectNode> items) {
        items.forEach(item -> rows(table).put(idOf(table, item), item.deepCopy()));
        return this;
    }

    public List<ObjectNode> items(String table) {
        return rows(table).values().stream().map(ObjectNode::deepCopy).toList();
    }

    public ObjectNode get(String table, ObjectNode key) {
        ObjectNode item = rows(table).get(idOf(table, key));
        return item == null ? null : item.deepCopy();
    }

    /** Returns whether the write was applied. */
    public boolean put(String table, ObjectNode item, List<Expressions.Atom> condition) {
        String id = idOf(table, item);
        if (condition != null && !Expressions.matches(condition, rows(table).get(id))) {
            return false;
        }
        rows(table).put(id, item.deepCopy());
        return true;
    }

    /** An update creates the item when it is missing, as DynamoDB does. Returns whether it was applied. */
    public boolean update(String table, ObjectNode key, List<Expressions.UpdateOp> ops, List<Expressions.Atom> condition) {
        String id = idOf(table, key);
        ObjectNode current = rows(table).get(id);
        if (condition != null && !Expressions.matches(condition, current)) {
            return false;
        }
        ObjectNode next = current == null ? key.deepCopy() : current.deepCopy();
        for (Expressions.UpdateOp op : ops) {
            if ("set".equals(op.op())) {
                next.set(op.attr(), op.value());
            } else {
                JsonNode existing = next.get(op.attr());
                if (existing != null && !existing.isNumber()) {
                    throw new RecorderViolation(table + ": " + op.attr() + " isn't a number");
                }
                long base = existing == null ? 0 : existing.longValue();
                next.put(op.attr(), base + op.value().longValue());
            }
        }
        rows(table).put(id, next);
        return true;
    }

    public Page query(String table, String index, List<Expressions.Atom> condition, Integer limit, ObjectNode startKey) {
        if (index != null && !(INDEX_NAME.equals(index) && INDEX_TABLE.equals(table))) {
            throw new RecorderViolation(table + " has no index " + index);
        }
        List<String> tableKeys = Estate.TABLE_KEYS.get(table);
        String rangeAttr = index != null ? INDEX_RANGE : (tableKeys.size() > 1 ? tableKeys.get(1) : null);
        List<ObjectNode> eligible = new ArrayList<>();
        for (ObjectNode item : rows(table).values()) {
            boolean indexed = index == null || (item.has(INDEX_HASH) && item.has(INDEX_RANGE));
            if (indexed && Expressions.matches(condition, item)) {
                eligible.add(item);
            }
        }
        eligible.sort(Comparator.<ObjectNode, String>comparing(item -> rangeAttr == null || item.get(rangeAttr) == null ? "" : item.get(rangeAttr).asText())
                .thenComparing(item -> keyString(tableKeys, item)));
        int from = 0;
        if (startKey != null) {
            String wanted = keyString(tableKeys, startKey);
            int at = -1;
            for (int i = 0; i < eligible.size(); i++) {
                if (keyString(tableKeys, eligible.get(i)).equals(wanted)) {
                    at = i;
                }
            }
            if (at == -1) {
                throw new RecorderViolation("The provided starting key is invalid");
            }
            from = at + 1;
        }
        int size = limit == null ? pageSize : Math.min(limit, pageSize);
        int to = Math.min(from + size, eligible.size());
        List<ObjectNode> page = eligible.subList(from, to).stream().map(ObjectNode::deepCopy).toList();
        ObjectNode lastKey = null;
        if (to < eligible.size() && !page.isEmpty()) {
            lastKey = Canonical.object();
            ObjectNode last = page.get(page.size() - 1);
            for (String attr : tableKeys) {
                lastKey.set(attr, last.get(attr));
            }
            if (index != null) {
                lastKey.set(INDEX_HASH, last.get(INDEX_HASH));
                lastKey.set(INDEX_RANGE, last.get(INDEX_RANGE));
            }
        }
        return new Page(page, lastKey);
    }
}
