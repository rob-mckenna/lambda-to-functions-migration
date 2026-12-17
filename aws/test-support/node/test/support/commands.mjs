// Stand-ins for the AWS SDK v3 command classes. The recorder recognises a command by its class name and its `input`,
// which is all these carry, so the self-tests run without installing the SDK. The names are the SDK's own, checked
// against @aws-sdk 3.1188 (client-s3, client-sqs, client-sns, client-secrets-manager, client-lambda, client-dynamodb and
// lib-dynamodb).

const command = (name) => ({ [name]: class { constructor(input) { this.input = input; } } })[name];

export const PutObjectCommand = command("PutObjectCommand");
export const GetObjectCommand = command("GetObjectCommand");
export const SendMessageCommand = command("SendMessageCommand");
export const SendMessageBatchCommand = command("SendMessageBatchCommand");
export const PublishCommand = command("PublishCommand");
export const GetSecretValueCommand = command("GetSecretValueCommand");
export const InvokeCommand = command("InvokeCommand");

export const PutCommand = command("PutCommand");
export const UpdateCommand = command("UpdateCommand");
export const BatchWriteCommand = command("BatchWriteCommand");
export const QueryCommand = command("QueryCommand");
export const GetCommand = command("GetCommand");

export const PutItemCommand = command("PutItemCommand");
export const UpdateItemCommand = command("UpdateItemCommand");
export const BatchWriteItemCommand = command("BatchWriteItemCommand");
export const GetItemCommand = command("GetItemCommand");

export const ScanCommand = command("ScanCommand");
