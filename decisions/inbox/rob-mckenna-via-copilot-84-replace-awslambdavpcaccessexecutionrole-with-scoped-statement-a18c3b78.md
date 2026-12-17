---
id: a18c3b78-3a77-45a2-b4fe-c322ff1c0893
class: DECISION
loadGuidance: [ALWAYS]
title: "#84: replace AWSLambdaVPCAccessExecutionRole with scoped statements"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T08:01:03.254Z
metadata: {}
---

### 2026-12-17: #84 Lambda execution roles drop the managed VPC policy
**By:** Rob McKenna (via Copilot)
**What:** In aws/template.yaml (PR #84, issue #23), every function role replaces the managed `AWSLambdaVPCAccessExecutionRole` with explicit inline statements:
- CloudWatch Logs (`logs:CreateLogStream`, `logs:PutLogEvents`, and `logs:CreateLogGroup` if needed) scoped to that function's own log group ARN only.
- The EC2 network-interface actions Lambda VPC attachment requires (`ec2:CreateNetworkInterface`, `ec2:DescribeNetworkInterfaces`, `ec2:DescribeSubnets`, `ec2:DeleteNetworkInterface`, `ec2:AssignPrivateIpAddresses`, `ec2:UnassignPrivateIpAddresses`) on `*` (unavoidable).
- An explicit Deny on those EC2 actions conditioned on `lambda:SourceFunctionArn` existing, so function code can't use the role's ENI permissions.
**Why:** The Security & Identity Reviewer is the required IAM gate and rated the managed policy's account-wide Logs and ENI grants as blocking (🟠). The Lead preferred keeping the managed policy for realism and correcting the "own logs" claims; the product owner chose the Security option.
