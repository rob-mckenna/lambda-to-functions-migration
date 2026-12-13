const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const hookScript = path.resolve(__dirname, '..', '..', '.github', 'hooks', 'deny-destructive.cjs');

function runHook(payload) {
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const result = spawnSync(process.execPath, [hookScript], {
    input,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, `hook exited with ${result.status}: ${result.stderr}`);

  const stdout = result.stdout.trim();
  if (!stdout) {
    return null;
  }

  return JSON.parse(stdout);
}

function shellPayload(command) {
  return {
    toolName: 'powershell',
    toolArgs: { command },
  };
}

function claudeStylePayload(command) {
  return {
    tool_name: 'bash',
    tool_input: { command },
  };
}

function expectDenied(payload, message) {
  const decision = runHook(payload);
  assert.ok(decision, `${message}: expected a deny decision`);
  assert.equal(decision.permissionDecision, 'deny', `${message}: expected deny`);
}

function expectAllowed(payload, message) {
  const decision = runHook(payload);
  assert.equal(decision, null, `${message}: expected allow (no deny output)`);
}

test('denies destructive terraform, tofu, az, azd, and Remove-AzResourceGroup commands', () => {
  const deniedCommands = [
    'terraform destroy',
    'terraform plan -destroy',
    'tofu apply --destroy tfplan',
    'terraform apply',
    'terraform apply -auto-approve',
    'terraform apply -var env=dev',
    'TF_LOG=TRACE terraform -chdir=infra apply -auto-approve',
    'bash -c "terraform apply -auto-approve"',
    'cmd /c "C:\\tools\\terraform.exe destroy"',
    'pwsh -Command "tofu plan -destroy"',
    'az group delete --name rg-lab --yes',
    'azd down --force --purge',
    'Remove-AzResourceGroup -Name rg-lab -Force',
    'echo "terraform destroy"',
  ];

  for (const command of deniedCommands) {
    expectDenied(shellPayload(command), `command should be denied: ${command}`);
  }
});

test('allows safe terraform and az commands, including apply with saved plan', () => {
  const allowedCommands = [
    'terraform version',
    'terraform plan',
    'terraform plan -out tfplan',
    'terraform plan -help',
    'terraform apply tfplan',
    'terraform -chdir=infra apply plans\\prod.tfplan',
    'tofu apply tfplan',
    'az group list',
    'az group show --name rg-lab',
    'Get-ChildItem',
  ];

  for (const command of allowedCommands) {
    expectAllowed(shellPayload(command), `command should be allowed: ${command}`);
  }
});

test('supports Claude-style preToolUse payload field names', () => {
  expectDenied(claudeStylePayload('terraform apply -auto-approve'), 'claude payload deny check');
  expectAllowed(claudeStylePayload('terraform apply tfplan'), 'claude payload allow check');
});

test('fails closed when payload cannot be parsed', () => {
  expectDenied('{not-valid-json', 'invalid JSON payload');
  expectDenied(JSON.stringify({ toolName: 'powershell', toolArgs: {} }), 'missing command');
  expectDenied(JSON.stringify({}), 'missing payload fields');
});
