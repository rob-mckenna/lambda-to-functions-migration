package com.example.bx.testsupport;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class DynamoDoubleTest {
    private static ObjectNode item(String json) {
        try {
            return (ObjectNode) Canonical.MAPPER.readTree(json);
        } catch (Exception e) {
            throw new IllegalArgumentException(e);
        }
    }

    private static JsonNode num(long n) {
        return Canonical.MAPPER.getNodeFactory().numberNode(n);
    }

    private static JsonNode text(String s) {
        return Canonical.MAPPER.getNodeFactory().textNode(s);
    }

    @Test
    void conditionalPutAppliesOnceAndUpdateIncrementsAndUpserts() {
        InMemoryDynamo dynamo = new InMemoryDynamo();
        var notExists = Expressions.condition("attribute_not_exists(batchId)", Map.of(), Map.of());
        assertTrue(dynamo.put("bx-batches", item("{\"batchId\":\"B1\",\"version\":0}"), notExists));
        assertFalse(dynamo.put("bx-batches", item("{\"batchId\":\"B1\",\"version\":9}"), notExists));

        var ops = Expressions.update("SET #s = :s, version = version + :one", Map.of("#s", "status"), Map.of(":s", text("DONE"), ":one", num(1)));
        var atVersion0 = Expressions.condition("version = :v", Map.of(), Map.of(":v", num(0)));
        assertTrue(dynamo.update("bx-batches", item("{\"batchId\":\"B1\"}"), ops, atVersion0));
        assertFalse(dynamo.update("bx-batches", item("{\"batchId\":\"B1\"}"), ops, atVersion0));
        assertEquals("{\"batchId\":\"B1\",\"version\":1,\"status\":\"DONE\"}", dynamo.get("bx-batches", item("{\"batchId\":\"B1\"}")).toString());

        assertTrue(dynamo.update("bx-batches", item("{\"batchId\":\"B2\"}"), Expressions.update("ADD partsValidated :n", Map.of(), Map.of(":n", num(2))), null));
        assertEquals(2, dynamo.get("bx-batches", item("{\"batchId\":\"B2\"}")).get("partsValidated").asInt());
        assertNull(dynamo.get("bx-batches", item("{\"batchId\":\"B3\"}")));
    }

    @Test
    void theStatusIndexIsSparseSortedAndPaged() {
        InMemoryDynamo dynamo = new InMemoryDynamo(2).seed("bx-batches", List.of(
                item("{\"batchId\":\"B3\",\"status\":\"RELEASED\",\"updatedAt\":\"2026-12-03\"}"),
                item("{\"batchId\":\"B1\",\"status\":\"RELEASED\",\"updatedAt\":\"2026-12-01\"}"),
                item("{\"batchId\":\"B2\",\"status\":\"RELEASED\",\"updatedAt\":\"2026-12-02\"}"),
                item("{\"batchId\":\"B4\",\"status\":\"RELEASED\"}")));
        var atoms = Expressions.keyCondition("#s = :s", Map.of("#s", "status"), Map.of(":s", text("RELEASED")));
        var first = dynamo.query("bx-batches", "status-index", atoms, null, null);
        assertEquals(List.of("B1", "B2"), first.items().stream().map(i -> i.get("batchId").asText()).toList());
        assertEquals("{\"batchId\":\"B2\",\"status\":\"RELEASED\",\"updatedAt\":\"2026-12-02\"}", first.lastKey().toString());
        var second = dynamo.query("bx-batches", "status-index", atoms, null, first.lastKey());
        assertEquals(List.of("B3"), second.items().stream().map(i -> i.get("batchId").asText()).toList());
        assertNull(second.lastKey());
    }

    @Test
    void expressionsOutsideTheSubsetAreViolations() {
        assertThrows(RecorderViolation.class, () -> Expressions.condition("contains(status, :s)", Map.of(), Map.of(":s", text("x"))));
        assertThrows(RecorderViolation.class, () -> Expressions.update("REMOVE status", Map.of(), Map.of()));
        assertThrows(RecorderViolation.class, () -> Expressions.condition("#missing = :v", Map.of(), Map.of(":v", num(1))));
        assertThrows(RecorderViolation.class, () -> Expressions.classify(Expressions.condition("version > :v", Map.of(), Map.of(":v", num(1))), "bx-batches"));
    }

    @Test
    void keyConditionAndUpdateIntentUseTheGoldenVocabulary() {
        var atoms = Expressions.keyCondition("#s = :s AND updatedAt < :c", Map.of("#s", "status"), Map.of(":s", text("RELEASED"), ":c", text("2026-12-16T00:30:00Z")));
        assertEquals("{\"status\":\"RELEASED\",\"updatedAt\":{\"before\":\"2026-12-16T00:30:00Z\"}}", Expressions.keyConditionObject(atoms).toString());
        var ops = Expressions.update("SET a = :a ADD n :n", Map.of(), Map.of(":a", text("x"), ":n", num(2)));
        assertEquals("{\"set\":{\"a\":\"x\"},\"increment\":{\"n\":2}}", Expressions.intent(ops).toString());
    }
}
