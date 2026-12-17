package com.example.bx.testsupport;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.mockito.invocation.InvocationOnMock;
import org.mockito.stubbing.Answer;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.http.AbortableInputStream;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.AttributeValue;
import software.amazon.awssdk.services.dynamodb.model.ConditionalCheckFailedException;
import software.amazon.awssdk.services.dynamodb.model.GetItemRequest;
import software.amazon.awssdk.services.dynamodb.model.GetItemResponse;
import software.amazon.awssdk.services.dynamodb.model.PutItemRequest;
import software.amazon.awssdk.services.dynamodb.model.PutItemResponse;
import software.amazon.awssdk.services.dynamodb.model.QueryRequest;
import software.amazon.awssdk.services.dynamodb.model.QueryResponse;
import software.amazon.awssdk.services.dynamodb.model.ReturnValue;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemRequest;
import software.amazon.awssdk.services.dynamodb.model.UpdateItemResponse;
import software.amazon.awssdk.services.lambda.LambdaClient;
import software.amazon.awssdk.services.lambda.model.InvokeRequest;
import software.amazon.awssdk.services.lambda.model.InvokeResponse;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;
import software.amazon.awssdk.services.sqs.SqsClient;
import software.amazon.awssdk.services.sqs.model.MessageAttributeValue;
import software.amazon.awssdk.services.sqs.model.SendMessageRequest;
import software.amazon.awssdk.services.sqs.model.SendMessageResponse;

/**
 * Mockito doubles for the AWS SDK v2 clients: S3, SQS, DynamoDB and Lambda. A function under test is given these
 * instead of real clients, and what it does to them is recorded. A client method that isn't stubbed here is a violation:
 * a call that isn't recorded would hide an effect.
 *
 * <p>Not covered, as the Java functions don't need them: DynamoDB BatchWriteItem, SNS and Secrets Manager. The Node
 * recorder has all three.
 */
public final class Clients {
    private final EffectsRecorder rec;
    private final Map<String, byte[]> objects = new HashMap<>();
    private final S3Client s3;
    private final SqsClient sqs;
    private final DynamoDbClient dynamoDb;
    private final LambdaClient lambda;

    Clients(EffectsRecorder rec) {
        this.rec = rec;
        this.s3 = buildS3();
        this.sqs = buildSqs();
        this.dynamoDb = buildDynamoDb();
        this.lambda = buildLambda();
    }

    public S3Client s3() {
        return s3;
    }

    public SqsClient sqs() {
        return sqs;
    }

    public DynamoDbClient dynamoDb() {
        return dynamoDb;
    }

    public LambdaClient lambda() {
        return lambda;
    }

    /** Puts an object in a bucket (by logical name) before a scenario runs. */
    public Clients seedObject(String bucket, String key, String body) {
        rec.estate().name("bucket", bucket);
        objects.put(bucket + "\n" + key, body.getBytes(StandardCharsets.UTF_8));
        return this;
    }

    // ---- the doubles --------------------------------------------------------------------------------------------

    /** Default behaviour of every method that isn't stubbed. */
    private Answer<Object> unsupported(String service) {
        return invocation -> {
            String name = invocation.getMethod().getName();
            if (invocation.getMethod().getDeclaringClass() == Object.class || "close".equals(name) || "serviceName".equals(name)) {
                return null;
            }
            if (invocation.getMethod().isDefault()) {
                try {
                    return invocation.callRealMethod();
                } catch (UnsupportedOperationException notImplemented) {
                    // the SDK's own "not implemented" default is an unsupported call, not a function bug
                }
            }
            String message = service + ": " + name + " isn't supported by the recorder. A call that isn't recorded would hide an effect";
            rec.violate(message);
            throw new RecorderViolation(message);
        };
    }

    /** Runs one client call; a violation is recorded wherever it is thrown, even if the function swallows the error. */
    private Object guard(InvocationOnMock invocation, Answer<Object> answer) throws Throwable {
        try {
            return answer.answer(invocation);
        } catch (RecorderViolation violation) {
            rec.violate(violation.getMessage());
            throw violation;
        }
    }

    private S3Client buildS3() {
        S3Client client = mock(S3Client.class, unsupported("S3"));
        doAnswer(inv -> guard(inv, this::putObject)).when(client).putObject(any(PutObjectRequest.class), any(RequestBody.class));
        doAnswer(inv -> guard(inv, this::getObject)).when(client).getObject(any(GetObjectRequest.class), any(ResponseTransformer.class));
        return client;
    }

    private Object putObject(InvocationOnMock invocation) throws Exception {
        PutObjectRequest request = invocation.getArgument(0);
        RequestBody body = invocation.getArgument(1);
        String bucket = rec.estate().resolve("bucket", request.bucket(), "S3 PutObject Bucket");
        byte[] bytes;
        try (InputStream in = body.contentStreamProvider().newStream()) {
            bytes = in.readAllBytes();
        }
        ObjectNode effect = Canonical.object();
        effect.put("kind", "object.put");
        effect.put("store", bucket);
        effect.put("key", request.key());
        if (request.contentType() != null) {
            effect.put("contentType", request.contentType());
        }
        effect.set("content", Canonical.contentDigest(bytes));
        rec.emit(effect);
        objects.put(bucket + "\n" + request.key(), bytes);
        return PutObjectResponse.builder().eTag("\"etag-" + rec.nextNumber("etag") + "\"").build();
    }

    private Object getObject(InvocationOnMock invocation) throws Throwable {
        GetObjectRequest request = invocation.getArgument(0);
        ResponseTransformer<GetObjectResponse, Object> transformer = invocation.getArgument(1);
        String bucket = rec.estate().resolve("bucket", request.bucket(), "S3 GetObject Bucket");
        byte[] bytes = objects.get(bucket + "\n" + request.key());
        if (bytes == null) {
            throw NoSuchKeyException.builder().message("The specified key does not exist.").build();
        }
        GetObjectResponse response = GetObjectResponse.builder().contentLength((long) bytes.length).versionId("v-0001").build();
        return transformer.transform(response, AbortableInputStream.create(new ByteArrayInputStream(bytes)));
    }

    private SqsClient buildSqs() {
        SqsClient client = mock(SqsClient.class, unsupported("SQS"));
        doAnswer(inv -> guard(inv, this::sendMessage)).when(client).sendMessage(any(SendMessageRequest.class));
        return client;
    }

    private Object sendMessage(InvocationOnMock invocation) {
        SendMessageRequest request = invocation.getArgument(0);
        String queue = rec.estate().resolve("queue", request.queueUrl(), "SQS SendMessage QueueUrl");
        ObjectNode effect = Canonical.object();
        effect.put("kind", "message.send");
        effect.put("queue", queue);
        effect.set("body", Canonical.parseObject(request.messageBody(), "SQS SendMessage MessageBody"));
        if (request.hasMessageAttributes() && !request.messageAttributes().isEmpty()) {
            ObjectNode attributes = effect.putObject("attributes");
            for (Map.Entry<String, MessageAttributeValue> attribute : request.messageAttributes().entrySet()) {
                if (!"String".equals(attribute.getValue().dataType()) || attribute.getValue().stringValue() == null) {
                    throw new RecorderViolation("SQS SendMessage: message attribute " + attribute.getKey() + " must be a String attribute");
                }
                attributes.put(attribute.getKey(), attribute.getValue().stringValue());
            }
        }
        rec.emit(effect);
        return SendMessageResponse.builder().messageId(rec.newId("message")).build();
    }

    private LambdaClient buildLambda() {
        LambdaClient client = mock(LambdaClient.class, unsupported("Lambda"));
        doAnswer(inv -> guard(inv, this::invokeFunction)).when(client).invoke(any(InvokeRequest.class));
        return client;
    }

    private Object invokeFunction(InvocationOnMock invocation) {
        InvokeRequest request = invocation.getArgument(0);
        String target = rec.estate().resolve("function", request.functionName(), "Lambda Invoke FunctionName");
        if (!"bx-notify-sender".equals(target)) {
            throw new RecorderViolation("Lambda Invoke: " + target + " isn't a hand-off target; the golden file records hand-offs to bx-notify-sender");
        }
        String type = request.invocationTypeAsString() == null ? "RequestResponse" : request.invocationTypeAsString();
        if (!type.equals("Event") && !type.equals("RequestResponse")) {
            throw new RecorderViolation("Lambda Invoke: InvocationType " + type + " isn't Event or RequestResponse");
        }
        String mode = type.equals("Event") ? "async" : "sync";
        ObjectNode payload = Canonical.parseObject(request.payload() == null ? "{}" : request.payload().asUtf8String(), "Lambda Invoke Payload");
        ObjectNode effect = Canonical.object();
        effect.put("kind", "handoff.send");
        effect.put("target", target);
        effect.put("mode", mode);
        effect.set("payload", payload);
        if (mode.equals("async")) {
            rec.emit(effect);
            rec.asyncHandoff(target, payload);
            return InvokeResponse.builder().statusCode(202).payload(SdkBytes.fromUtf8String("")).build();
        }
        EffectsRecorder.HandoffOutcome outcome = rec.runSyncHandoff(target, payload);
        InvokeResponse reply;
        if (outcome.ok()) {
            if (outcome.value() == null || !outcome.value().isObject()) {
                throw new RecorderViolation("Lambda Invoke: a synchronous hand-off needs a JSON object response from the sender");
            }
            effect.set("response", outcome.value());
            reply = InvokeResponse.builder().statusCode(200).payload(SdkBytes.fromUtf8String(outcome.value().toString())).build();
        } else {
            effect.put("errorType", outcome.errorType());
            ObjectNode error = Canonical.object();
            error.put("errorType", outcome.errorName());
            error.put("errorMessage", outcome.message());
            reply = InvokeResponse.builder().statusCode(200).functionError("Unhandled").payload(SdkBytes.fromUtf8String(error.toString())).build();
        }
        rec.emit(effect);
        return reply;
    }

    private DynamoDbClient buildDynamoDb() {
        DynamoDbClient client = mock(DynamoDbClient.class, unsupported("DynamoDB"));
        doAnswer(inv -> guard(inv, this::putItem)).when(client).putItem(any(PutItemRequest.class));
        doAnswer(inv -> guard(inv, this::updateItem)).when(client).updateItem(any(UpdateItemRequest.class));
        doAnswer(inv -> guard(inv, this::query)).when(client).query(any(QueryRequest.class));
        doAnswer(inv -> guard(inv, this::getItem)).when(client).getItem(any(GetItemRequest.class));
        return client;
    }

    private String table(String name, String what) {
        return rec.estate().resolve("table", name, "DynamoDB " + what + " TableName");
    }

    private static ObjectNode keyOf(String table, ObjectNode item) {
        ObjectNode key = Canonical.object();
        Estate.TABLE_KEYS.get(table).forEach(attr -> key.set(attr, item.get(attr)));
        return key;
    }

    private Object putItem(InvocationOnMock invocation) {
        PutItemRequest request = invocation.getArgument(0);
        String table = table(request.tableName(), "PutItem");
        ObjectNode item = fromAttributes(request.item());
        List<Expressions.Atom> atoms = request.conditionExpression() == null ? null
                : Expressions.condition(request.conditionExpression(), request.expressionAttributeNames(), valuesOf(request.expressionAttributeValues()));
        ObjectNode condition = atoms == null ? null : Expressions.classify(atoms, table);
        boolean applied = rec.dynamo().put(table, item, atoms);
        ObjectNode effect = Canonical.object();
        effect.put("kind", "item.write");
        effect.put("table", table);
        effect.put("operation", "put");
        effect.set("key", keyOf(table, item));
        if (condition != null) {
            effect.set("condition", condition);
        }
        effect.put("outcome", applied ? "applied" : "condition-failed");
        effect.set("attributes", item);
        rec.emit(effect);
        if (!applied) {
            throw ConditionalCheckFailedException.builder().message("The conditional request failed").build();
        }
        return PutItemResponse.builder().build();
    }

    private Object updateItem(InvocationOnMock invocation) {
        UpdateItemRequest request = invocation.getArgument(0);
        String table = table(request.tableName(), "UpdateItem");
        Map<String, JsonNode> values = valuesOf(request.expressionAttributeValues());
        ObjectNode key = fromAttributes(request.key());
        List<Expressions.UpdateOp> ops = Expressions.update(request.updateExpression(), request.expressionAttributeNames(), values);
        List<Expressions.Atom> atoms = request.conditionExpression() == null ? null
                : Expressions.condition(request.conditionExpression(), request.expressionAttributeNames(), values);
        ObjectNode condition = atoms == null ? null : Expressions.classify(atoms, table);
        boolean applied = rec.dynamo().update(table, key, ops, atoms);
        ObjectNode effect = Canonical.object();
        effect.put("kind", "item.write");
        effect.put("table", table);
        effect.put("operation", "update");
        effect.set("key", key);
        if (condition != null) {
            effect.set("condition", condition);
        }
        effect.put("outcome", applied ? "applied" : "condition-failed");
        effect.set("attributes", Expressions.intent(ops));
        rec.emit(effect);
        if (!applied) {
            throw ConditionalCheckFailedException.builder().message("The conditional request failed").build();
        }
        UpdateItemResponse.Builder response = UpdateItemResponse.builder();
        if (request.returnValues() == ReturnValue.ALL_NEW) {
            response.attributes(toAttributes(rec.dynamo().get(table, key)));
        } else if (request.returnValues() != null && request.returnValues() != ReturnValue.NONE) {
            throw new RecorderViolation("DynamoDB UpdateItem: ReturnValues " + request.returnValues() + " isn't supported");
        }
        return response.build();
    }

    private Object getItem(InvocationOnMock invocation) {
        GetItemRequest request = invocation.getArgument(0);
        String table = table(request.tableName(), "GetItem");
        ObjectNode item = rec.dynamo().get(table, fromAttributes(request.key()));
        return item == null ? GetItemResponse.builder().build() : GetItemResponse.builder().item(toAttributes(item)).build();
    }

    private Object query(InvocationOnMock invocation) {
        QueryRequest request = invocation.getArgument(0);
        String table = table(request.tableName(), "Query");
        if (request.filterExpression() != null) {
            throw new RecorderViolation("DynamoDB Query: a FilterExpression isn't supported; the age or status test belongs in the key condition (DP-2)");
        }
        String index = request.indexName() == null ? null : rec.estate().resolve("index", request.indexName(), "DynamoDB Query IndexName");
        List<Expressions.Atom> atoms = Expressions.keyCondition(request.keyConditionExpression(), request.expressionAttributeNames(), valuesOf(request.expressionAttributeValues()));
        ObjectNode startKey = request.hasExclusiveStartKey() ? fromAttributes(request.exclusiveStartKey()) : null;
        InMemoryDynamo.Page page = rec.dynamo().query(table, index, atoms, request.limit(), startKey);
        rec.noteQuery(table, index, Expressions.keyConditionObject(atoms), startKey, page.items(), page.lastKey());
        List<Map<String, AttributeValue>> items = page.items().stream().map(Clients::toAttributes).toList();
        QueryResponse.Builder response = QueryResponse.builder().items(items).count(items.size());
        if (page.lastKey() != null) {
            response.lastEvaluatedKey(toAttributes(page.lastKey()));
        }
        return response.build();
    }

    // ---- attribute values <-> JSON ------------------------------------------------------------------------------

    private static Map<String, JsonNode> valuesOf(Map<String, AttributeValue> values) {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        if (values != null) {
            values.forEach((name, value) -> out.put(name, fromAttribute(value)));
        }
        return out;
    }

    static ObjectNode fromAttributes(Map<String, AttributeValue> attributes) {
        ObjectNode out = Canonical.object();
        attributes.forEach((name, value) -> out.set(name, fromAttribute(value)));
        return out;
    }

    static JsonNode fromAttribute(AttributeValue value) {
        JsonNodeFactory f = JsonNodeFactory.instance;
        if (value.s() != null) {
            return f.textNode(value.s());
        }
        if (value.n() != null) {
            BigDecimal n = new BigDecimal(value.n());
            return n.stripTrailingZeros().scale() <= 0 ? f.numberNode(n.longValueExact()) : f.numberNode(n.doubleValue());
        }
        if (value.bool() != null) {
            return f.booleanNode(value.bool());
        }
        if (Boolean.TRUE.equals(value.nul())) {
            return f.nullNode();
        }
        if (value.hasL()) {
            ArrayNode list = Canonical.array();
            value.l().forEach(item -> list.add(fromAttribute(item)));
            return list;
        }
        if (value.hasM()) {
            return fromAttributes(value.m());
        }
        throw new RecorderViolation("unsupported DynamoDB attribute value type " + value.type());
    }

    static Map<String, AttributeValue> toAttributes(ObjectNode item) {
        Map<String, AttributeValue> out = new LinkedHashMap<>();
        item.fields().forEachRemaining(field -> out.put(field.getKey(), toAttribute(field.getValue())));
        return out;
    }

    static AttributeValue toAttribute(JsonNode node) {
        if (node.isNull()) {
            return AttributeValue.builder().nul(true).build();
        }
        if (node.isTextual()) {
            return AttributeValue.builder().s(node.textValue()).build();
        }
        if (node.isNumber()) {
            return AttributeValue.builder().n(node.isIntegralNumber() ? String.valueOf(node.longValue()) : node.decimalValue().toPlainString()).build();
        }
        if (node.isBoolean()) {
            return AttributeValue.builder().bool(node.booleanValue()).build();
        }
        if (node.isArray()) {
            List<AttributeValue> list = new ArrayList<>();
            node.forEach(item -> list.add(toAttribute(item)));
            return AttributeValue.builder().l(list).build();
        }
        return AttributeValue.builder().m(toAttributes((ObjectNode) node)).build();
    }
}
