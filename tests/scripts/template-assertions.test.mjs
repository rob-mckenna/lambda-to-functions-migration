import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseYaml } from "../../scripts/cfn-yaml-lib.mjs";

// Template-level facets of the deliberate migration hazards (the hazard matrix in tests/scenarios.md): the parts no
// characterization scenario can observe offline because the platform performs them (SQS redrive, Lambda async retries
// and destinations, VPC attachment, X-Ray tracing, runtimes), plus the exact least-privilege shape of the six
// execution roles. Offline: it only reads aws/template.yaml.
//
// Every check is a function of a parsed template, so the mutation tests at the bottom can break a copy of the template
// the way a careless edit would and prove the check fails with the hazard's id in the message.
//
// Deliberate gaps, kept as written on purpose and not asserted either way: the DynamoDB stream event source has no
// retry bound, record-age bound or failure destination (a poison record blocks its shard until it ages out of the
// stream), and the status topic has no KMS key.

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const templateSource = fs.readFileSync(path.join(root, "aws", "template.yaml"), "utf8");
const template = parseYaml(templateSource);

const FUNCTIONS = {
  IntakeSplitterFunction: { name: "bx-intake-splitter", runtime: "java17", role: "IntakeSplitterRole" },
  RecordValidatorFunction: { name: "bx-record-validator", runtime: "nodejs20.x", role: "RecordValidatorRole" },
  StatusPublisherFunction: { name: "bx-status-publisher", runtime: "nodejs22.x", role: "StatusPublisherRole" },
  ReleaseRouterFunction: { name: "bx-release-router", runtime: "nodejs22.x", role: "ReleaseRouterRole" },
  NotifySenderFunction: { name: "bx-notify-sender", runtime: "nodejs20.x", role: "NotifySenderRole" },
  StatusReconcilerFunction: { name: "bx-status-reconciler", runtime: "java17", role: "StatusReconcilerRole" },
};

// The exact (action, resource) pairs each role may be allowed, and nothing else. A resource is written as the template
// states it: "*", "Ref:<id>", "GetAtt:<id>.<attribute>" or "Sub:<string>". A change here is a change to the role's
// permissions, so it has to be made on purpose, in this table and in the template.
const SQS_READ = ["sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ReceiveMessage"];
const LOG_ACTIONS = ["logs:CreateLogStream", "logs:PutLogEvents"];
const XRAY_ACTIONS = ["xray:PutTelemetryRecords", "xray:PutTraceSegments"];
const ENI_ACTIONS = [
  "ec2:AssignPrivateIpAddresses",
  "ec2:CreateNetworkInterface",
  "ec2:DeleteNetworkInterface",
  "ec2:DescribeNetworkInterfaces",
  "ec2:DescribeSubnets",
  "ec2:UnassignPrivateIpAddresses",
];
// The AWS-documented deny for function code: the allowed actions plus ec2:DetachNetworkInterface.
const ENI_DENY_ACTIONS = sorted([...ENI_ACTIONS, "ec2:DetachNetworkInterface"]);

const common = (logGroupId) => [
  [LOG_ACTIONS, `GetAtt:${logGroupId}.Arn`],
  [ENI_ACTIONS, "*"],
  [XRAY_ACTIONS, "*"],
];

const ROLE_MATRIX = {
  IntakeSplitterRole: [
    ...common("IntakeSplitterLogGroup"),
    [SQS_READ, "GetAtt:IntakeQueue.Arn"],
    [["s3:GetObject", "s3:GetObjectVersion"], "Sub:${LandingBucket.Arn}/incoming/*"],
    [["s3:PutObject"], "Sub:${StagedBucket.Arn}/*"],
    [["dynamodb:PutItem", "dynamodb:UpdateItem"], "GetAtt:BatchesTable.Arn"],
    [["sqs:SendMessage"], "GetAtt:ValidateQueue.Arn"],
  ],
  RecordValidatorRole: [
    ...common("RecordValidatorLogGroup"),
    [SQS_READ, "GetAtt:ValidateQueue.Arn"],
    [["s3:GetObject"], "Sub:${StagedBucket.Arn}/*"],
    [["dynamodb:BatchWriteItem"], "GetAtt:RecordsTable.Arn"],
    [["dynamodb:UpdateItem"], "GetAtt:BatchesTable.Arn"],
  ],
  StatusPublisherRole: [
    ...common("StatusPublisherLogGroup"),
    [
      ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"],
      "GetAtt:BatchesTable.StreamArn",
    ],
    [["sns:Publish"], "Ref:BatchStatusTopic"],
  ],
  ReleaseRouterRole: [
    ...common("ReleaseRouterLogGroup"),
    [SQS_READ, "GetAtt:ReleaseQueue.Arn"],
    [["s3:PutObject"], "Sub:${ReleasesBucket.Arn}/*"],
    [["dynamodb:GetItem", "dynamodb:UpdateItem"], "GetAtt:BatchesTable.Arn"],
    [["lambda:InvokeFunction"], "GetAtt:NotifySenderFunction.Arn"],
  ],
  NotifySenderRole: [
    ...common("NotifySenderLogGroup"),
    [["secretsmanager:GetSecretValue"], "Ref:PartnerApiSecret"],
    [["dynamodb:UpdateItem"], "GetAtt:BatchesTable.Arn"],
    [["sqs:SendMessage"], "GetAtt:NotifyDlq.Arn"],
  ],
  StatusReconcilerRole: [
    ...common("StatusReconcilerLogGroup"),
    [["dynamodb:Query"], "Sub:${BatchesTable.Arn}/index/status-index"],
    [["dynamodb:UpdateItem"], "GetAtt:BatchesTable.Arn"],
    [["dynamodb:Query"], "GetAtt:RecordsTable.Arn"],
    [["lambda:InvokeFunction"], "GetAtt:NotifySenderFunction.Arn"],
  ],
};

const pairsOf = (entries) => entries.flatMap(([actions, resource]) => actions.map((action) => `${action} on ${resource}`));

function resourceKey(value) {
  if (typeof value === "string") return value;
  if (getAtt(value)) return `GetAtt:${getAtt(value).join(".")}`;
  if (typeof sub(value) === "string") return `Sub:${sub(value)}`;
  if (typeof value?.Ref === "string") return `Ref:${value.Ref}`;
  return JSON.stringify(value);
}

const toArray = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
function sorted(values) {
  return [...values].sort();
}
const getAtt = (value) => (value && typeof value === "object" ? value["Fn::GetAtt"] : undefined);
const sub = (value) => (value && typeof value === "object" ? value["Fn::Sub"] : undefined);
const isRef = (value, name) => Boolean(value) && typeof value === "object" && value.Ref === name;
const isGetAtt = (value, id, attribute) => {
  const parts = getAtt(value);
  return Array.isArray(parts) && parts[0] === id && parts[1] === attribute;
};

function resources(t) {
  return t.Resources ?? {};
}

function functionIds(t) {
  return Object.keys(resources(t)).filter((id) => resources(t)[id].Type === "AWS::Serverless::Function");
}

// The properties of a function as SAM applies them: Globals.Function underneath, the function's own on top, and the
// environment variables of both merged.
function effective(t, id) {
  const own = resources(t)[id]?.Properties ?? {};
  const globals = t.Globals?.Function ?? {};
  const merged = { ...globals, ...own };
  const variables = { ...globals.Environment?.Variables, ...own.Environment?.Variables };
  if (Object.keys(variables).length > 0) merged.Environment = { Variables: variables };
  return merged;
}

function roleOf(t, functionId) {
  const roleId = getAtt(effective(t, functionId).Role)?.[0];
  const role = roleId ? resources(t)[roleId] : undefined;
  assert.equal(role?.Type, "AWS::IAM::Role", `${functionId} needs an explicit execution role (Role: !GetAtt <Role>.Arn)`);
  return { id: roleId, role };
}

function statementsOf(role) {
  return toArray(role.Properties?.Policies).flatMap((policy) => toArray(policy.PolicyDocument?.Statement));
}

function actionsOf(role) {
  return statementsOf(role).flatMap((statement) => toArray(statement.Action));
}

function grants(role, action, matchesResource) {
  return statementsOf(role).some(
    (statement) =>
      statement.Effect === "Allow" &&
      toArray(statement.Action).includes(action) &&
      toArray(statement.Resource).some(matchesResource),
  );
}

function sqsConsumers(t) {
  const found = [];
  for (const id of functionIds(t)) {
    for (const [eventName, event] of Object.entries(resources(t)[id].Properties?.Events ?? {})) {
      if (event.Type === "SQS") found.push({ functionId: id, eventName, properties: event.Properties ?? {} });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// H02: SQS partial batch response and a DLQ after three receives.
// ---------------------------------------------------------------------------------------------------------------------
function checkH02(t) {
  const queues = (id) => resources(t)[id];
  const validate = queues("ValidateQueue");
  assert.equal(validate?.Type, "AWS::SQS::Queue", "H02: the bx-validate queue (ValidateQueue) is missing");

  const redrive = validate.Properties?.RedrivePolicy;
  assert.ok(redrive, "H02: bx-validate has no RedrivePolicy, so a poison message is never dead-lettered");
  assert.equal(redrive.maxReceiveCount, 3, "H02: bx-validate must dead-letter after maxReceiveCount 3");
  const dlqId = getAtt(redrive.deadLetterTargetArn)?.[0];
  assert.ok(
    dlqId && dlqId !== "ValidateQueue" && queues(dlqId)?.Type === "AWS::SQS::Queue",
    "H02: bx-validate's deadLetterTargetArn must be the ARN of another queue in the template",
  );

  const validator = sqsConsumers(t).find((consumer) => consumer.functionId === "RecordValidatorFunction");
  assert.ok(validator, "H02: bx-record-validator has no SQS event source");
  assert.ok(isGetAtt(validator.properties.Queue, "ValidateQueue", "Arn"), "H02: bx-record-validator must read bx-validate");
  assert.ok(
    toArray(validator.properties.FunctionResponseTypes).includes("ReportBatchItemFailures"),
    "H02: bx-record-validator's event source must set FunctionResponseTypes: ReportBatchItemFailures (partial batch response)",
  );
  assert.equal(validator.properties.BatchSize, 10, "H02: bx-record-validator takes batches of 10");

  // The partial batch response belongs to the validator's mapping only; no other event source mapping sets it.
  for (const id of functionIds(t)) {
    for (const [eventName, event] of Object.entries(resources(t)[id].Properties?.Events ?? {})) {
      if (id === "RecordValidatorFunction" && event.Type === "SQS") continue;
      assert.equal(
        event.Properties?.FunctionResponseTypes,
        undefined,
        `H02: only the bx-record-validator queue mapping may set FunctionResponseTypes; ${id}.${eventName} sets it`,
      );
    }
  }

  // A queue's visibility timeout is at least 6 times the timeout of the function that reads it.
  for (const consumer of sqsConsumers(t)) {
    const queueId = getAtt(consumer.properties.Queue)?.[0];
    const timeout = effective(t, consumer.functionId).Timeout;
    const visibility = queues(queueId)?.Properties?.VisibilityTimeout;
    assert.ok(
      Number.isInteger(timeout) && Number.isInteger(visibility) && visibility >= 6 * timeout,
      `H02: ${queueId} VisibilityTimeout (${visibility}) must be at least 6 x the ${consumer.functionId} Timeout (${timeout})`,
    );
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// H06: asynchronous invoke with retries and an on-failure destination.
// ---------------------------------------------------------------------------------------------------------------------
function checkH06(t) {
  const sender = effective(t, "NotifySenderFunction");
  const config = sender.EventInvokeConfig;
  assert.ok(config, "H06: bx-notify-sender has no EventInvokeConfig");
  assert.equal(config.MaximumRetryAttempts, 2, "H06: bx-notify-sender must retry asynchronous invokes twice (MaximumRetryAttempts: 2)");
  const onFailure = config.DestinationConfig?.OnFailure;
  assert.ok(onFailure, "H06: bx-notify-sender has no on-failure destination, so a failed invoke is dropped after the retries");
  assert.equal(onFailure.Type, "SQS", "H06: the on-failure destination must be an SQS queue");
  assert.ok(
    isGetAtt(onFailure.Destination, "NotifyDlq", "Arn"),
    "H06: the on-failure destination must be bx-notify-dlq (NotifyDlq)",
  );
  const dlq = resources(t).NotifyDlq;
  assert.equal(dlq?.Type, "AWS::SQS::Queue", "H06: the bx-notify-dlq queue (NotifyDlq) is missing");
  assert.equal(sub(dlq.Properties?.QueueName), "${NamePrefix}-notify-dlq", "H06: NotifyDlq must be named <prefix>-notify-dlq");

  // Lambda delivers the failed event with the function's own execution role.
  const { role: senderRole } = roleOf(t, "NotifySenderFunction");
  assert.ok(
    grants(senderRole, "sqs:SendMessage", (resource) => isGetAtt(resource, "NotifyDlq", "Arn")),
    "H06: the bx-notify-sender role must allow sqs:SendMessage on bx-notify-dlq, or Lambda cannot deliver failed invokes",
  );

  // The two callers may invoke bx-notify-sender, and nobody else (and only that function).
  const invokers = [];
  for (const id of functionIds(t)) {
    const { id: roleId, role } = roleOf(t, id);
    if (actionsOf(role).includes("lambda:InvokeFunction")) invokers.push(roleId);
  }
  assert.deepEqual(
    sorted(invokers),
    ["ReleaseRouterRole", "StatusReconcilerRole"],
    "H06: only the release-router and status-reconciler roles may hold lambda:InvokeFunction",
  );
  for (const caller of ["ReleaseRouterFunction", "StatusReconcilerFunction"]) {
    const { role } = roleOf(t, caller);
    assert.ok(
      grants(role, "lambda:InvokeFunction", (resource) => isGetAtt(resource, "NotifySenderFunction", "Arn")),
      `H06: the ${caller} role must allow lambda:InvokeFunction on bx-notify-sender only`,
    );
    assert.ok(
      isGetAtt(effective(t, caller).Environment?.Variables?.NOTIFY_FUNCTION_ARN, "NotifySenderFunction", "Arn"),
      `H06: ${caller} must receive bx-notify-sender's ARN in NOTIFY_FUNCTION_ARN`,
    );
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// H09 (template facet): every function is VPC-attached through the two parameters. NAT egress and the allow-list are
// platform-owned and documented in aws/README.md.
// ---------------------------------------------------------------------------------------------------------------------
function checkH09(t) {
  assert.equal(t.Parameters?.VpcSubnetIds?.Type, "List<AWS::EC2::Subnet::Id>", "H09: parameter VpcSubnetIds is missing");
  assert.equal(
    t.Parameters?.VpcSecurityGroupIds?.Type,
    "List<AWS::EC2::SecurityGroup::Id>",
    "H09: parameter VpcSecurityGroupIds is missing",
  );
  for (const id of functionIds(t)) {
    const vpc = effective(t, id).VpcConfig;
    assert.ok(vpc, `H09: ${id} has no VpcConfig`);
    assert.ok(isRef(vpc.SubnetIds, "VpcSubnetIds"), `H09: ${id} SubnetIds must be !Ref VpcSubnetIds`);
    assert.ok(isRef(vpc.SecurityGroupIds, "VpcSecurityGroupIds"), `H09: ${id} SecurityGroupIds must be !Ref VpcSecurityGroupIds`);

    // A VPC-attached function cannot start without permission to manage its network interfaces.
    const { id: roleId, role } = roleOf(t, id);
    for (const action of ENI_ACTIONS) {
      assert.ok(
        grants(role, action, (resource) => resource === "*"),
        `H09: ${roleId} must allow ${action} on "*" (Lambda cannot attach the function to the VPC without it)`,
      );
    }
  }
  assert.ok(
    effective(t, "NotifySenderFunction").Environment?.Variables?.PARTNER_API_URL,
    "H09: bx-notify-sender needs PARTNER_API_URL for its outbound call through the NAT",
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// H11 (template facet): X-Ray active tracing everywhere; the reconciler's EMF metrics in the BatchExchange namespace
// (decision DP-4) need no cloudwatch:PutMetricData grant.
// ---------------------------------------------------------------------------------------------------------------------
function checkH11(t) {
  for (const id of functionIds(t)) {
    assert.equal(effective(t, id).Tracing, "Active", `H11: ${id} must have Tracing: Active`);
    const { id: roleId, role } = roleOf(t, id);
    const xray = statementsOf(role).filter((statement) => toArray(statement.Action).some((a) => a.startsWith("xray:")));
    assert.ok(
      xray.some((statement) => XRAY_ACTIONS.every((action) => toArray(statement.Action).includes(action))),
      `H11: ${roleId} must allow ${XRAY_ACTIONS.join(" and ")} for active tracing`,
    );
  }
  for (const [id, { name }] of Object.entries(FUNCTIONS)) {
    if (id === "IntakeSplitterFunction") continue; // the splitter has no Powertools (hazard matrix, H11)
    const variables = effective(t, id).Environment?.Variables ?? {};
    assert.equal(variables.POWERTOOLS_SERVICE_NAME, name, `H11: ${id} must set POWERTOOLS_SERVICE_NAME to ${name}`);
  }
  assert.equal(
    effective(t, "StatusReconcilerFunction").Environment?.Variables?.POWERTOOLS_METRICS_NAMESPACE,
    "BatchExchange",
    "H11: the reconciler's metrics namespace must be BatchExchange (decision DP-4)",
  );
  for (const [roleId, resource] of Object.entries(resources(t))) {
    if (resource.Type !== "AWS::IAM::Role") continue;
    for (const statement of statementsOf(resource)) {
      if (!toArray(statement.Action).includes("cloudwatch:PutMetricData")) continue;
      assert.equal(
        statement.Condition?.StringEquals?.["cloudwatch:namespace"],
        "BatchExchange",
        `H11: ${roleId} may call cloudwatch:PutMetricData only with the condition cloudwatch:namespace = BatchExchange`,
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// H13 (template facet): the runtime identifiers, and N-07 (product-owner decision A): nodejs20.x stays, with the
// cfn-lint deprecated-runtime rules ignored on exactly those two functions.
// ---------------------------------------------------------------------------------------------------------------------
function checkH13(t) {
  assert.deepEqual(sorted(functionIds(t)), sorted(Object.keys(FUNCTIONS)), "H13: the template must define exactly the six estate functions");
  for (const [id, { runtime }] of Object.entries(FUNCTIONS)) {
    assert.equal(effective(t, id).Runtime, runtime, `H13: ${id} must run on ${runtime}`);
  }
  assert.equal(t.Globals?.Function?.Architectures, undefined, "H13: Globals.Function must not set Architectures (default architecture)");
  for (const id of functionIds(t)) {
    assert.equal(resources(t)[id].Properties?.Architectures, undefined, `H13: ${id} must not set Architectures (default architecture)`);
  }
  assert.equal(resources(t).ReleaseRouterFunction.Metadata?.BuildMethod, "esbuild", "H13: bx-release-router is the TypeScript (esbuild) function");

  const ignored = {};
  for (const [id, resource] of Object.entries(resources(t))) {
    const checks = resource.Metadata?.["cfn-lint"]?.config?.ignore_checks;
    if (checks) ignored[id] = sorted(toArray(checks));
  }
  assert.deepEqual(
    ignored,
    { NotifySenderFunction: ["E2531", "W2531"], RecordValidatorFunction: ["E2531", "W2531"] },
    "N-07: the deprecated-runtime lint rules (W2531, E2531) are ignored on the two nodejs20.x functions and nowhere else",
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Least privilege: one explicit role per function, no managed policies, and exactly the (action, resource) pairs in
// ROLE_MATRIX plus the explicit Deny that keeps function code away from the network-interface actions.
// ---------------------------------------------------------------------------------------------------------------------
function checkIam(t) {
  const seen = new Set();
  for (const [id, { name, role: expectedRole }] of Object.entries(FUNCTIONS)) {
    const { id: roleId, role } = roleOf(t, id);
    assert.equal(roleId, expectedRole, `IAM: ${id} must use its own role ${expectedRole}`);
    assert.ok(!seen.has(roleId), `IAM: ${roleId} is shared between functions`);
    seen.add(roleId);

    const principals = toArray(role.Properties?.AssumeRolePolicyDocument?.Statement).map((s) => s.Principal?.Service);
    assert.deepEqual(principals, ["lambda.amazonaws.com"], `IAM: ${roleId} must be assumable by Lambda only`);

    assert.equal(role.Properties?.ManagedPolicyArns, undefined, `IAM: ${roleId} must not attach managed policies`);
    const policies = toArray(role.Properties?.Policies);
    assert.equal(policies.length, 1, `IAM: ${roleId} must have exactly one inline policy, found ${policies.length}`);
    assert.equal(policies[0].PolicyName, name, `IAM: ${roleId}'s inline policy must be named ${name}`);

    // The function name the role's log and Deny statements are built from must be the function's actual name.
    const functionName = sub(effective(t, id).FunctionName);
    assert.equal(functionName, `\${NamePrefix}-${name.replace(/^bx-/, "")}`, `IAM: ${id} FunctionName must be <prefix>-${name.replace(/^bx-/, "")}`);
    const logGroupId = id.replace(/Function$/, "LogGroup");
    assert.equal(sub(resources(t)[logGroupId]?.Properties?.LogGroupName), `/aws/lambda/${functionName}`, `IAM: ${logGroupId} must be named /aws/lambda/<function name>`);
    assert.ok(isRef(effective(t, id).LoggingConfig?.LogGroup, logGroupId), `IAM: ${id} must log to ${logGroupId}`);

    const allowed = new Set();
    const denies = [];
    for (const statement of statementsOf(role)) {
      const where = `${roleId} statement ${statement.Sid ?? "(no Sid)"}`;
      for (const key of Object.keys(statement)) {
        assert.ok(["Sid", "Effect", "Action", "Resource", "Condition"].includes(key), `IAM: ${where} uses the unexpected key ${key}`);
      }
      for (const action of toArray(statement.Action)) {
        assert.ok(action !== "*" && !action.endsWith(":*"), `IAM: ${where} grants the action wildcard ${action}`);
      }
      assert.ok(toArray(statement.Resource).length > 0 && toArray(statement.Action).length > 0, `IAM: ${where} needs Action and Resource`);
      if (statement.Effect === "Allow") {
        assert.equal(statement.Condition, undefined, `IAM: ${where} must not carry a Condition`);
        for (const action of toArray(statement.Action)) {
          for (const resource of toArray(statement.Resource)) allowed.add(`${action} on ${resourceKey(resource)}`);
        }
      } else {
        assert.equal(statement.Effect, "Deny", `IAM: ${where} must be Allow or Deny`);
        const { Sid, ...rest } = statement;
        denies.push({ ...rest, Action: sorted(toArray(statement.Action)), Resource: toArray(statement.Resource) });
      }
    }

    const expected = new Set(pairsOf(ROLE_MATRIX[roleId]));
    const unexpected = [...allowed].filter((pair) => !expected.has(pair)).sort();
    const missing = [...expected].filter((pair) => !allowed.has(pair)).sort();
    assert.ok(
      unexpected.length === 0 && missing.length === 0,
      `IAM: ${roleId} allowed (action, resource) pairs differ from the documented matrix.\n  unexpected: ${JSON.stringify(unexpected)}\n  missing: ${JSON.stringify(missing)}`,
    );

    assert.deepEqual(
      denies,
      [
        {
          Effect: "Deny",
          Action: ENI_DENY_ACTIONS,
          Resource: ["*"],
          Condition: {
            ArnEquals: {
              "lambda:SourceFunctionArn": { "Fn::Sub": `arn:\${AWS::Partition}:lambda:\${AWS::Region}:\${AWS::AccountId}:function:${functionName}` },
            },
          },
        },
      ],
      `IAM: ${roleId} must have exactly one Deny of the network-interface actions for its own function's code (lambda:SourceFunctionArn)`,
    );
  }

  // A resource policy may name Principal "*" only to deny.
  for (const [id, resource] of Object.entries(resources(t))) {
    const document = resource.Properties?.PolicyDocument;
    for (const statement of toArray(document?.Statement)) {
      if (statement.Principal === "*") assert.equal(statement.Effect, "Deny", `IAM: ${id} allows Principal "*"`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// DP-2: the status GSI supports the reconciler's key-condition age query (status = x AND updatedAt < y).
// ---------------------------------------------------------------------------------------------------------------------
function checkDp2(t) {
  const table = resources(t).BatchesTable?.Properties;
  const index = toArray(table?.GlobalSecondaryIndexes).find((gsi) => gsi.IndexName === "status-index");
  assert.ok(index, "DP-2: bx-batches needs the status-index GSI");
  assert.deepEqual(
    toArray(index.KeySchema).map((key) => [key.AttributeName, key.KeyType]),
    [
      ["status", "HASH"],
      ["updatedAt", "RANGE"],
    ],
    "DP-2: status-index must be status (HASH) + updatedAt (RANGE) so the age test is a key condition",
  );
  for (const name of ["status", "updatedAt"]) {
    const attribute = toArray(table.AttributeDefinitions).find((a) => a.AttributeName === name);
    assert.equal(attribute?.AttributeType, "S", `DP-2: ${name} must be a string attribute (ISO 8601 timestamps sort lexically)`);
  }
  const { role } = roleOf(t, "StatusReconcilerFunction");
  assert.ok(
    grants(role, "dynamodb:Query", (resource) => sub(resource) === "${BatchesTable.Arn}/index/status-index"),
    "DP-2: the reconciler's role must allow dynamodb:Query on the status-index ARN",
  );
}

const CHECKS = [
  ["H02: partial batch response, DLQ after three receives, visibility timeout", checkH02],
  ["H06: async retries and the on-failure destination", checkH06],
  ["H09: every function is VPC-attached through the parameters", checkH09],
  ["H11: X-Ray active tracing and the BatchExchange metrics namespace", checkH11],
  ["H13: runtimes, and the scoped nodejs20.x lint suppression (N-07)", checkH13],
  ["IAM: least-privilege execution roles", checkIam],
  ["DP-2: status-index supports the age query", checkDp2],
];

for (const [name, check] of CHECKS) {
  test(name, () => check(template));
}

test("reader: short-form tags, quoting and folded text become the long form", () => {
  const parsed = parseYaml(
    [
      "A: !Ref Thing",
      "B: !GetAtt Thing.Arn",
      'C: !Sub "x-${Thing}"',
      "D:",
      "  - key: 'it''s'",
      "    other: [a, 1, true]",
      "E: >-",
      "  one",
      "  two",
      "F: value # a comment",
    ].join("\n"),
  );
  assert.deepEqual(parsed, {
    A: { Ref: "Thing" },
    B: { "Fn::GetAtt": ["Thing", "Arn"] },
    C: { "Fn::Sub": "x-${Thing}" },
    D: [{ key: "it's", other: ["a", 1, true] }],
    E: "one two",
    F: "value",
  });
});

test("reader: constructs outside the supported subset fail instead of being misread", () => {
  assert.throws(() => parseYaml("A: &anchor 1"), /anchors/);
  assert.throws(() => parseYaml("A: |\n  text"), /literal block/);
  assert.throws(() => parseYaml("A: 1\nA: 2"), /duplicate key/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The checks must fail on realistic regressions, not just pass on today's file.
// ---------------------------------------------------------------------------------------------------------------------
const policyStatements = (t, roleId) => t.Resources[roleId].Properties.Policies[0].PolicyDocument.Statement;
const statementOf = (t, roleId, sid) => policyStatements(t, roleId).find((statement) => statement.Sid === sid);
function removeStatement(t, roleId, sid) {
  const statements = policyStatements(t, roleId);
  statements.splice(statements.findIndex((statement) => statement.Sid === sid), 1);
}

const MUTATIONS = [
  [
    "H02: the intake mapping gains the partial batch response",
    checkH02,
    /H02.*only the bx-record-validator queue mapping.*IntakeSplitterFunction/,
    (t) => (t.Resources.IntakeSplitterFunction.Properties.Events.IntakeQueueEvent.Properties.FunctionResponseTypes = ["ReportBatchItemFailures"]),
  ],
  [
    "H02: the release mapping gains the partial batch response",
    checkH02,
    /H02.*only the bx-record-validator queue mapping.*ReleaseRouterFunction/,
    (t) => (t.Resources.ReleaseRouterFunction.Properties.Events.ReleaseQueueEvent.Properties.FunctionResponseTypes = ["ReportBatchItemFailures"]),
  ],
  [
    "H13: a function sets Architectures",
    checkH13,
    /H13.*Architectures/,
    (t) => (t.Resources.StatusPublisherFunction.Properties.Architectures = ["arm64"]),
  ],
  ["H13: Globals sets Architectures", checkH13, /H13.*Architectures/, (t) => (t.Globals.Function.Architectures = ["arm64"])],
  ["H06: the on-failure destination is removed", checkH06, /H06/, (t) => delete t.Resources.NotifySenderFunction.Properties.EventInvokeConfig.DestinationConfig],
  ["H06: retries become 0", checkH06, /H06.*retry/, (t) => (t.Resources.NotifySenderFunction.Properties.EventInvokeConfig.MaximumRetryAttempts = 0)],
  [
    "H06: the destination points at another queue",
    checkH06,
    /H06.*bx-notify-dlq/,
    (t) => (t.Resources.NotifySenderFunction.Properties.EventInvokeConfig.DestinationConfig.OnFailure.Destination = { "Fn::GetAtt": ["IntakeDlq", "Arn"] }),
  ],
  [
    "H06: the sender role loses the right to send to the destination",
    checkH06,
    /H06.*sqs:SendMessage/,
    (t) => {
      const statements = t.Resources.NotifySenderRole.Properties.Policies[0].PolicyDocument.Statement;
      statements.find((s) => s.Sid === "SendToOnFailureDestination").Resource = { "Fn::GetAtt": ["IntakeDlq", "Arn"] };
    },
  ],
  ["H02: maxReceiveCount becomes 5", checkH02, /H02.*maxReceiveCount/, (t) => (t.Resources.ValidateQueue.Properties.RedrivePolicy.maxReceiveCount = 5)],
  ["H02: the redrive policy is removed", checkH02, /H02.*RedrivePolicy/, (t) => delete t.Resources.ValidateQueue.Properties.RedrivePolicy],
  [
    "H02: partial batch response is turned off",
    checkH02,
    /H02.*ReportBatchItemFailures/,
    (t) => delete t.Resources.RecordValidatorFunction.Properties.Events.ValidateQueueEvent.Properties.FunctionResponseTypes,
  ],
  ["H02: the visibility timeout drops under 6 x the function timeout", checkH02, /H02.*VisibilityTimeout/, (t) => (t.Resources.ValidateQueue.Properties.VisibilityTimeout = 120)],
  ["H09: the global VpcConfig is removed", checkH09, /H09/, (t) => delete t.Globals.Function.VpcConfig],
  [
    "H09: one function overrides the VpcConfig with literals",
    checkH09,
    /H09.*SubnetIds/,
    (t) => (t.Resources.StatusPublisherFunction.Properties.VpcConfig = { SubnetIds: ["subnet-0"], SecurityGroupIds: { Ref: "VpcSecurityGroupIds" } }),
  ],
  [
    "H09: a role loses the network-interface permissions",
    checkH09,
    /H09.*ec2:/,
    (t) => removeStatement(t, "ReleaseRouterRole", "ManageVpcNetworkInterfaces"),
  ],
  ["H11: the global tracing setting is removed", checkH11, /H11.*Tracing/, (t) => delete t.Globals.Function.Tracing],
  ["H11: one function turns tracing off", checkH11, /H11.*ReleaseRouterFunction/, (t) => (t.Resources.ReleaseRouterFunction.Properties.Tracing = "PassThrough")],
  [
    "H11: the metrics namespace changes",
    checkH11,
    /H11.*BatchExchange/,
    (t) => (t.Resources.StatusReconcilerFunction.Properties.Environment.Variables.POWERTOOLS_METRICS_NAMESPACE = "Other"),
  ],
  [
    "H11: PutMetricData is granted without a namespace condition",
    checkH11,
    /H11.*cloudwatch:namespace/,
    (t) =>
      t.Resources.StatusReconcilerRole.Properties.Policies[0].PolicyDocument.Statement.push({
        Effect: "Allow",
        Action: "cloudwatch:PutMetricData",
        Resource: "*",
      }),
  ],
  ["H13: a runtime changes", checkH13, /H13.*nodejs20\.x/, (t) => (t.Resources.NotifySenderFunction.Properties.Runtime = "nodejs22.x")],
  ["N-07: the lint suppression is removed", checkH13, /N-07/, (t) => delete t.Resources.RecordValidatorFunction.Metadata],
  [
    "N-07: the lint suppression spreads to another function",
    checkH13,
    /N-07/,
    (t) => (t.Resources.StatusPublisherFunction.Metadata = { "cfn-lint": { config: { ignore_checks: ["W2531", "E2531"] } } }),
  ],
  [
    "IAM: a role is widened to an action wildcard",
    checkIam,
    /IAM.*wildcard/,
    (t) => (t.Resources.ReleaseRouterRole.Properties.Policies[0].PolicyDocument.Statement.find((s) => s.Sid === "WriteReleaseManifests").Action = ["s3:*"]),
  ],
  [
    "IAM: a statement is widened to every resource",
    checkIam,
    /IAM.*documented matrix[\s\S]*dynamodb:BatchWriteItem on \*/,
    (t) => (statementOf(t, "RecordValidatorRole", "WriteRecords").Resource = "*"),
  ],
  [
    "IAM: the validator's staged-object read is widened to every resource",
    checkIam,
    /IAM.*documented matrix[\s\S]*s3:GetObject on \*/,
    (t) => (statementOf(t, "RecordValidatorRole", "ReadStagedParts").Resource = "*"),
  ],
  [
    "IAM: the validator loses its staged-object read",
    checkIam,
    /IAM.*documented matrix[\s\S]*missing: \[[^\]]*s3:GetObject on Sub:\$\{StagedBucket\.Arn\}\/\*/,
    (t) => removeStatement(t, "RecordValidatorRole", "ReadStagedParts"),
  ],
  [
    "IAM: a queue grant points at another function's queue",
    checkIam,
    /IAM.*documented matrix[\s\S]*sqs:ReceiveMessage on GetAtt:ValidateQueue\.Arn/,
    (t) => (statementOf(t, "ReleaseRouterRole", "PollReleaseQueue").Resource = { "Fn::GetAtt": ["ValidateQueue", "Arn"] }),
  ],
  [
    "IAM: a table grant points at another table",
    checkIam,
    /IAM.*documented matrix[\s\S]*dynamodb:UpdateItem on GetAtt:RecordsTable\.Arn/,
    (t) => (statementOf(t, "RecordValidatorRole", "UpdateBatchCountersAndStatus").Resource = { "Fn::GetAtt": ["RecordsTable", "Arn"] }),
  ],
  [
    "IAM: a table grant is widened to every table",
    checkIam,
    /IAM.*documented matrix[\s\S]*table\/\*/,
    (t) =>
      (statementOf(t, "RecordValidatorRole", "WriteRecords").Resource = {
        "Fn::Sub": "arn:${AWS::Partition}:dynamodb:${AWS::Region}:${AWS::AccountId}:table/*",
      }),
  ],
  [
    "IAM: a role writes logs to another function's log group",
    checkIam,
    /IAM.*documented matrix[\s\S]*logs:PutLogEvents on GetAtt:IntakeSplitterLogGroup\.Arn/,
    (t) => (statementOf(t, "StatusPublisherRole", "WriteOwnLogs").Resource = { "Fn::GetAtt": ["IntakeSplitterLogGroup", "Arn"] }),
  ],
  [
    "IAM: a role writes logs to every log group",
    checkIam,
    /IAM.*documented matrix[\s\S]*logs:PutLogEvents on \*/,
    (t) => (statementOf(t, "NotifySenderRole", "WriteOwnLogs").Resource = "*"),
  ],
  [
    "IAM: the network-interface grant is restricted to a named resource",
    checkIam,
    /IAM.*documented matrix[\s\S]*missing: \[[^\]]*ec2:CreateNetworkInterface on \*/,
    (t) => (statementOf(t, "ReleaseRouterRole", "ManageVpcNetworkInterfaces").Resource = { "Fn::GetAtt": ["ReleaseQueue", "Arn"] }),
  ],
  [
    "IAM: the managed VPC access policy is attached",
    checkIam,
    /IAM.*must not attach managed policies/,
    (t) => (t.Resources.IntakeSplitterRole.Properties.ManagedPolicyArns = [{ "Fn::Sub": "arn:${AWS::Partition}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole" }]),
  ],
  [
    "IAM: a broad managed policy is attached",
    checkIam,
    /IAM.*must not attach managed policies/,
    (t) => (t.Resources.StatusReconcilerRole.Properties.ManagedPolicyArns = ["arn:aws:iam::aws:policy/AmazonS3FullAccess"]),
  ],
  [
    "IAM: a second inline policy is added",
    checkIam,
    /IAM.*exactly one inline policy/,
    (t) =>
      t.Resources.StatusPublisherRole.Properties.Policies.push({
        PolicyName: "extra",
        PolicyDocument: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "sns:Publish", Resource: { Ref: "BatchStatusTopic" } }] },
      }),
  ],
  [
    "IAM: the explicit Deny is removed",
    checkIam,
    /IAM.*exactly one Deny/,
    (t) => removeStatement(t, "NotifySenderRole", "DenyNetworkInterfaceActionsToFunctionCode"),
  ],
  [
    "IAM: the explicit Deny names another function",
    checkIam,
    /IAM.*exactly one Deny/,
    (t) =>
      (statementOf(t, "ReleaseRouterRole", "DenyNetworkInterfaceActionsToFunctionCode").Condition.ArnEquals["lambda:SourceFunctionArn"] = {
        "Fn::Sub": "arn:${AWS::Partition}:lambda:${AWS::Region}:${AWS::AccountId}:function:${NamePrefix}-notify-sender",
      }),
  ],
  [
    "IAM: the explicit Deny loses its function condition",
    checkIam,
    /IAM.*exactly one Deny/,
    (t) => delete statementOf(t, "StatusReconcilerRole", "DenyNetworkInterfaceActionsToFunctionCode").Condition,
  ],
  [
    "IAM: the explicit Deny covers fewer actions",
    checkIam,
    /IAM.*exactly one Deny/,
    (t) => statementOf(t, "IntakeSplitterRole", "DenyNetworkInterfaceActionsToFunctionCode").Action.pop(),
  ],
  [
    "IAM: the log group is not the function's own",
    checkIam,
    /IAM.*must be named \/aws\/lambda/,
    (t) => (t.Resources.StatusPublisherLogGroup.Properties.LogGroupName = { "Fn::Sub": "/aws/lambda/${NamePrefix}-other" }),
  ],
  [
    "IAM: a role gains an action outside its documented set",
    checkIam,
    /IAM.*documented matrix[\s\S]*sns:Subscribe on Ref:BatchStatusTopic/,
    (t) => statementOf(t, "StatusPublisherRole", "PublishStatusEvents").Action.push("sns:Subscribe"),
  ],
  ["IAM: two functions share a role", checkIam, /IAM/, (t) => (t.Resources.StatusReconcilerFunction.Properties.Role = { "Fn::GetAtt": ["NotifySenderRole", "Arn"] })],
  [
    "IAM: the secret read is opened to another role",
    checkIam,
    /IAM.*documented matrix[\s\S]*secretsmanager:GetSecretValue on Ref:PartnerApiSecret/,
    (t) => t.Resources.StatusReconcilerRole.Properties.Policies[0].PolicyDocument.Statement.push({ Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: { Ref: "PartnerApiSecret" } }),
  ],
  [
    "DP-2: the GSI range key changes",
    checkDp2,
    /DP-2/,
    (t) => (t.Resources.BatchesTable.Properties.GlobalSecondaryIndexes[0].KeySchema[1].AttributeName = "status"),
  ],
];

for (const [name, check, message, mutate] of MUTATIONS) {
  test(`regression is caught: ${name}`, () => {
    const copy = structuredClone(template);
    mutate(copy);
    assert.throws(() => check(copy), (error) => message.test(error.message), `${name}: the check did not fail as expected`);
  });
}
