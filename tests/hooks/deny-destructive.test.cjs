const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const hookDir = path.resolve(__dirname, '..', '..', '.github', 'hooks');
const hookScript = path.join(hookDir, 'deny-destructive.cjs');
const { evaluateCommand, evaluatePayload, redactValue } = require(hookScript);

function runHook(payload, { env = {}, args = [] } = {}) {
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const result = spawnSync(process.execPath, [hookScript, ...args], {
    input,
    encoding: 'utf8',
    env: { ...process.env, DENY_DESTRUCTIVE_LOG: '', DENY_DESTRUCTIVE_LOG_ARGS: '', ...env },
  });

  assert.equal(result.status, 0, `hook exited with ${result.status}: ${result.stderr}`);
  const stdout = result.stdout.trim();
  return stdout ? JSON.parse(stdout) : null;
}

function shellPayload(command, toolName = 'powershell') {
  return { toolName, toolArgs: { command } };
}

const DENIED = {
  'terraform destroy': [
    'terraform destroy',
    'TERRAFORM DESTROY -auto-approve',
    'terraform destroy -help',
    'terraform -chdir=infra destroy',
    'tofu destroy',
    '& terraform destroy',
    'C:\\tools\\terraform.exe destroy',
    '.\\terraform.exe destroy',
    'docker run hashicorp/terraform destroy',
    'TF_LOG=TRACE terraform -chdir=infra destroy -auto-approve',
  ],
  'R1 -destroy flag forms': [
    'terraform plan -destroy',
    'terraform plan --destroy',
    'terraform plan -destroy=true -out tfplan',
    'terraform apply --destroy=true tfplan',
    'terraform plan -destroy=TRUE',
    'tofu plan -destroy=1',
    'terraform plan -destroy=',
    'terraform plan -destroy false',
    'tofu apply --destroy tfplan',
  ],
  'apply without a saved plan': [
    'terraform apply',
    'terraform apply -auto-approve',
    'terraform apply -var env=dev',
    'terraform apply -backup tfplan -auto-approve',
    'terraform apply -var-file tfplan',
  ],
  'R2 multi-line and multiple invocations': [
    'terraform init\nterraform apply -auto-approve',
    'terraform version\nterraform destroy -auto-approve',
    'terraform init\r\nterraform apply -auto-approve',
    'terraform version\r\nterraform destroy -auto-approve',
    'terraform plan -out tfplan\n\nterraform plan -destroy -out tfplan',
    'terraform version terraform destroy',
    'terraform init; terraform destroy',
    'bash <<EOF\nterraform destroy\nEOF',
    'terraform \\\n destroy',
    'terraform `\n destroy',
  ],
  'R3 TF_CLI_ARGS injection': [
    'TF_CLI_ARGS_plan=-destroy terraform plan -out tfplan',
    '$env:TF_CLI_ARGS_plan=\'-destroy\'; terraform plan -out tfplan',
    '$env:TF_CLI_ARGS = "-destroy"\nterraform plan',
    'export TF_CLI_ARGS="-destroy"',
    'TF_CLI_ARGS_apply=--destroy=true terraform apply tfplan',
    'set TF_CLI_ARGS=-destroy',
    'setx TF_CLI_ARGS_plan -destroy',
    '[Environment]::SetEnvironmentVariable(\'TF_CLI_ARGS\',\'-destroy\')',
    'tf_cli_args_plan=-destroy terraform plan',
  ],
  'R4 subshells, grouping and wrappers': [
    'echo $(terraform destroy -auto-approve)',
    'echo "$(terraform destroy -auto-approve)"',
    'x=$(az group delete -n rg --yes)',
    '(terraform destroy -auto-approve)',
    '`terraform destroy -auto-approve`',
    'echo `terraform destroy -auto-approve`',
    '{ terraform destroy -auto-approve; }',
    'bash -c "terraform destroy -auto-approve"',
    'bash -c \'terraform destroy -auto-approve\'',
    'bash -c "bash -c \'terraform destroy\'"',
    'sh -c "echo hi; terraform destroy"',
    'pwsh -c "terraform destroy -auto-approve"',
    'pwsh -Command "tofu plan -destroy"',
    'pwsh -Command "& { terraform plan -destroy }"',
    'powershell -Command "Invoke-Expression \'terraform destroy\'"',
    'cmd /c terraform destroy',
    'cmd /c "terraform destroy"',
    'cmd /c "C:\\tools\\terraform.exe destroy"',
    'cmd /c te^rraform destroy',
    'terra`form destroy',
    'bash -c "terraform apply -auto-approve"',
    '$cmd = "terraform destroy"; Invoke-Expression $cmd',
    'ter""raform destroy',
  ],
  'R5 az and azd variants': [
    'az group delete --name rg-lab --yes',
    'AZ GROUP DELETE -n rg',
    'az.cmd group delete -n rg',
    'az.exe group delete -n rg --yes',
    '& "C:\\Program Files (x86)\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd" group delete -n rg',
    'C:\\x\\wbin\\az.cmd group delete -n rg',
    '/usr/bin/az group delete -n rg',
    'az --only-show-errors group delete -n rg',
    'az --debug group delete -n rg',
    'az --subscription x group delete -n rg',
    'az -o json group delete -n rg',
    'az --foo bar group delete -n rg',
    'az "group" "delete" -n rg',
    'az \'group\' delete -n rg',
    'azd down',
    'azd down --force --purge',
    'azd --cwd app down',
    'azd -C app down',
    'azd -e dev down --force',
    'azd --no-prompt down',
    'azd.exe down',
    '& "C:\\tools\\azd.exe" down',
    'Remove-AzResourceGroup -Name rg-lab -Force',
    'Get-AzResourceGroup | Remove-AzResourceGroup -Force',
    'REMOVE-AZRESOURCEGROUP -Name rg',
  ],
  'fail closed on unparseable input that mentions a destructive verb': [
    'echo "terraform destroy',
    'terraform destroy "',
    'az group delete -n \'rg',
  ],
  'PowerShell call operator and dot-source with a grouped or computed executable': [
    '&(\'terraform\') destroy',
    '& ("terraform") destroy',
    '&(\'az\') group delete -n rg --yes',
    '& ("az") group delete -n rg --yes',
    '&(\'azd\') down',
    '& (\'azd\') down',
    '&{terraform destroy}',
    '& { terraform destroy }',
    '. (\'az\') group delete -n rg',
    '.(\'az\') group delete -n rg --yes',
    '. ("terraform") destroy',
    '& $(Get-Command terraform) destroy',
    '& $(\'terraform\') destroy',
    '& (Get-Command az) group delete -n rg --yes',
    '& ("ter" + "raform") destroy',
    '& $tf destroy',
    '& $tf plan -destroy',
    '& $azd down',
    '$r = & $tf destroy -auto-approve',
    'Write-Host hi; & ($t) destroy',
    '&(\'terraform\') plan -destroy -out tfplan',
    '&(\'terraform\') apply -auto-approve',
    'pwsh -Command "& (\'terraform\') destroy"',
  ],
  'Bash escapes and adjacent quotes inside the executable': [
    'terra\\form destroy',
    'a\\z group delete -n rg --yes',
    'az\\d down',
    't\\erraform destroy',
    '\\terraform destroy',
    'terra\\\nform destroy',
    '"terra""form" destroy',
    '\'terra\'form destroy',
    'terra"form" destroy',
    '/usr/bin/terra\\form destroy',
    'az group d\\elete -n rg',
    'sudo terra\\form destroy',
    'bash -c "terra\\form destroy"',
  ],
  'Bash dynamically generated command word followed by destructive arguments': [
    '$(printf terraform) destroy',
    '$(printf az) group delete -n rg --yes',
    '$(printf azd) down',
    '$(echo terraform) plan -destroy',
    '`echo terraform` destroy',
    '`echo az` group delete -n rg --yes',
    '${X:-terraform} destroy',
    '${AZ:-az} group delete -n rg',
    '$TF destroy',
    '$TF plan -destroy=true',
    '"$TF" destroy',
    '$AZ --subscription x group delete -n rg',
    'ter$(echo raform) destroy',
    'terra${X}form destroy',
    '{terra,x}form destroy',
    'FOO=1 $TF destroy',
    'sudo $TF destroy',
    'env X=1 $(which terraform) destroy',
    'echo hi | $TF destroy',
    'cd infra && $(printf terraform) destroy -auto-approve',
    'bash -c "$X destroy"',
    'if true; then $TF destroy; fi',
    'echo $(echo $(printf terraform) destroy)',
  ],
  'text that mentions a command is denied (documented false positive)': [
    'echo "terraform destroy"',
  ],
};

const ALLOWED = [
  '&(\'terraform\') plan -out tfplan',
  '& (\'terraform\') apply tfplan',
  '& $tf plan -out tfplan',
  '& $python main.py',
  '$result = & $tool list',
  '$x = Get-Thing -Direction down',
  'if ($ok) { Write-Host "going down" }',
  '. .\\env.ps1',
  '& .\\script.ps1 -Verbose',
  '& "C:\\Program Files\\Git\\bin\\git.exe" status',
  '(Get-Date).ToString()',
  'cd (Join-Path $PWD infra); terraform plan -out tfplan',
  'echo $(date) down',
  'echo $HOME destroy',
  'X=$(date) ls',
  'for f in $(ls); do echo $f; done',
  'git commit -F msg.txt',
  'git commit -F C:\\temp\\msg.txt',
  'git commit -m "tidy the $X helper"',
  'echo "path C:\\x\\y"',
  'docker compose down',
  '$(printf terraform) plan -out tfplan',
  '${X:-terraform} version',
  'terra\\form version',
  'a\\z group list',
  '$AZ group show -n rg',
  '"terra""form" plan',
  'terraform version',
  'terraform init',
  'terraform plan',
  'terraform plan -out tfplan',
  'terraform plan -destroy=false',
  'terraform plan -destroy=false -out tfplan',
  'terraform plan -help',
  'terraform apply tfplan',
  'terraform apply -auto-approve tfplan',
  'terraform apply -auto-approve -var env=dev tfplan',
  'terraform -chdir=infra apply plans\\prod.tfplan',
  'terraform -chdir=infra/terraform plan -out tfplan',
  'tofu apply tfplan',
  'TF_VAR_env=dev terraform plan -out tfplan',
  'terraform init\nterraform plan -out tfplan',
  'terraform init\r\nterraform validate',
  'terraform plan -out tfplan 2>&1',
  'terraform plan -out tfplan > plan.txt',
  'terraform apply tfplan | Tee-Object apply.log',
  'cd infra/terraform; terraform plan -out tfplan',
  'ls terraform',
  'az group list',
  'az group list -o table',
  'az group show --name rg-lab',
  'az --subscription x group show -n rg',
  'az -o json group list',
  'az.cmd group exists -n rg',
  'az group create -n rg -l eastus',
  'az group show -n delete',
  'az group exists -n delete',
  'azd up',
  'azd deploy',
  'azd env list',
  'azd --cwd app up',
  'git destroy-branch feature/x',
  'git checkout -b feature/terraform-destroy-guard',
  'git commit -m "fix destroy handling in the guard"',
  'git commit -m "add az group list helper"',
  'echo destroy',
  'Write-Host "az group show"',
  'echo "it\'s fine"',
  'echo it\'s',
  'git status',
  'Get-ChildItem',
  'node --test tests/hooks/deny-destructive.test.cjs',
];

for (const [label, commands] of Object.entries(DENIED)) {
  test(`denies: ${label}`, () => {
    for (const command of commands) {
      assert.equal(evaluateCommand(command).deny, true, `expected deny: ${JSON.stringify(command)}`);
    }
  });
}

test('allows safe commands and lookalikes', () => {
  for (const command of ALLOWED) {
    const verdict = evaluateCommand(command);
    assert.equal(verdict.deny, false, `expected allow: ${JSON.stringify(command)} (${verdict.reason})`);
  }
});

test('payload: write_bash and write_powershell input is evaluated', () => {
  const destroy = 'terraform destroy -auto-approve\n';
  for (const toolName of ['write_bash', 'write_powershell']) {
    assert.equal(evaluatePayload({ toolName, toolArgs: { shellId: '1', input: destroy, delay: 5 } }).deny, true);
    assert.equal(evaluatePayload({ toolName, toolArgs: { shellId: '1', input: 'ls\n' } }).deny, false);
    assert.equal(evaluatePayload({ toolName, toolArgs: { shellId: '1', input: '' } }).deny, false);
  }
});

test('payload: toolArgs as a JSON string, and snake_case fields', () => {
  const asString = (command) => ({ toolName: 'bash', toolArgs: JSON.stringify({ command }) });
  assert.equal(evaluatePayload(asString('terraform destroy')).deny, true);
  assert.equal(evaluatePayload(asString('terraform plan -out tfplan')).deny, false);

  const snake = (command) => ({ tool_name: 'bash', tool_input: { command } });
  assert.equal(evaluatePayload(snake('terraform apply -auto-approve')).deny, true);
  assert.equal(evaluatePayload(snake('terraform apply tfplan')).deny, false);
});

test('payload: unusable shapes fail closed', () => {
  for (const payload of [
    null,
    {},
    { toolName: 'bash', toolArgs: {} },
    { toolName: 'bash', toolArgs: 'not json' },
    { toolName: 'bash', toolArgs: ['terraform destroy'] },
    { toolName: 'bash', toolArgs: { command: ['terraform', 'destroy'] } },
    { toolName: 'write_bash', toolArgs: { shellId: '1', input: 42 } },
  ]) {
    assert.equal(evaluatePayload(payload).deny, true, `expected deny: ${JSON.stringify(payload)}`);
  }
});

test('oversized commands are denied and hostile input stays fast', () => {
  assert.equal(evaluatePayload(shellPayload('echo a '.repeat(20000))).deny, true);

  const hostile = [
    'terraform '.repeat(9000),
    '`^"\'(){}$ '.repeat(8000),
    `${'bash -c "'.repeat(30)}terraform destroy`,
    '$('.repeat(30000),
    '& ($x) '.repeat(10000),
    '`$(\'"\\'.repeat(15000),
  ];
  const started = Date.now();
  for (const command of hostile) {
    evaluatePayload(shellPayload(command));
  }
  assert.ok(Date.now() - started < 3000, `hostile input took ${Date.now() - started} ms`);
});

test('hook config matches every shell tool that can run or type commands', () => {
  const config = JSON.parse(fs.readFileSync(path.join(hookDir, 'deny-destructive.json'), 'utf8'));
  const [entry] = config.hooks.preToolUse;
  const matcher = new RegExp(`^(?:${entry.matcher})$`);
  for (const name of ['bash', 'powershell', 'write_bash', 'write_powershell']) {
    assert.ok(matcher.test(name), `matcher must cover ${name}`);
  }
  for (const name of ['read_bash', 'stop_powershell', 'view', 'edit']) {
    assert.ok(!matcher.test(name), `matcher should not cover ${name}`);
  }
  assert.ok(entry.timeoutSec >= 5, 'timeoutSec must stay far above runtime (a timeout fails open)');
});

test('end to end: deny output, allow output, and invalid JSON', () => {
  const denied = runHook({ toolName: 'write_bash', toolArgs: { shellId: '1', input: 'terraform destroy\n' } });
  assert.equal(denied.permissionDecision, 'deny');
  assert.ok(denied.permissionDecisionReason);

  assert.equal(runHook(shellPayload('terraform apply tfplan')), null);
  assert.equal(runHook('{not-valid-json').permissionDecision, 'deny');
});

test('logging mode is opt-in, records tool names and arg keys, and never changes the verdict', () => {
  const logFile = path.join(hookDir, `.deny-destructive-test-${process.pid}.log`);
  try {
    runHook(shellPayload('terraform apply tfplan'));
    assert.ok(!fs.existsSync(logFile), 'no log without the env var');

    const env = { DENY_DESTRUCTIVE_LOG: logFile };
    assert.equal(runHook({ toolName: 'write_bash', toolArgs: { shellId: '1', input: 'terraform destroy' } }, { env }).permissionDecision, 'deny');
    assert.equal(runHook({ toolName: 'powershell', toolArgs: { command: 'echo secret-value' } }, { env }), null);
    assert.equal(runHook({ toolName: 'view', toolArgs: { path: 'x' } }, { env, args: ['--log-only'] }), null);

    const entries = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(entries.map((e) => [e.toolName, e.verdict]), [
      ['write_bash', 'deny'],
      ['powershell', 'allow'],
      ['view', 'not-evaluated'],
    ]);
    assert.deepEqual(entries[0].argKeys, ['shellId', 'input']);
    assert.deepEqual(entries[0].argTypes, { shellId: 'string', input: 'string' });
    assert.ok(!('args' in entries[0]));
    assert.ok(!fs.readFileSync(logFile, 'utf8').includes('secret-value'), 'arg values are not logged by default');

    runHook(shellPayload('echo plain-value'), { env: { ...env, DENY_DESTRUCTIVE_LOG_ARGS: '1' } });
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('plain-value'));

    assert.equal(
      runHook(shellPayload('terraform destroy'), { env: { DENY_DESTRUCTIVE_LOG: path.join(hookDir, 'no-such-dir', 'x.log') } }).permissionDecision,
      'deny',
      'an unwritable log must not break the guard',
    );
  } finally {
    fs.rmSync(logFile, { force: true });
  }
});

test('logging mode refuses paths outside the gitignored hooks directory', () => {
  const outside = path.join(__dirname, `.deny-destructive-outside-${process.pid}.log`);
  const wrongExtension = path.join(hookDir, `.deny-destructive-test-${process.pid}.txt`);
  try {
    for (const target of [outside, wrongExtension, path.join(hookDir, '..', 'escaped.log')]) {
      assert.equal(runHook(shellPayload('terraform apply tfplan'), { env: { DENY_DESTRUCTIVE_LOG: target } }), null);
      assert.ok(!fs.existsSync(target), `must not write ${target}`);
    }
    assert.ok(!fs.existsSync(path.join(hookDir, '..', 'escaped.log')));
  } finally {
    fs.rmSync(outside, { force: true });
    fs.rmSync(wrongExtension, { force: true });
  }
});

test('logged argument values are redacted recursively', () => {
  const secrets = ['hunter2', 'abc123token', 'ZmFrZWtleQ==', 'sv-secret', 'ghp_' + 'a'.repeat(30), 'nested-pw', 'bearer-value'];
  const redacted = JSON.stringify(
    redactValue({
      command: `az login --password ${secrets[0]} -p ${secrets[5]}; echo AccountKey=${secrets[2]}; curl -H "Authorization: Bearer ${secrets[6]}"`,
      input: `export API_TOKEN=${secrets[1]}`,
      env: { GITHUB_TOKEN: secrets[4], deeper: { list: [{ clientSecret: secrets[3] }, `sig=${secrets[3]}&sv=1`] } },
      connectionString: 'DefaultEndpointsProtocol=https;AccountKey=xyz',
      note: secrets[4],
    }),
  );
  for (const secret of secrets) {
    assert.ok(!redacted.includes(secret), `${secret} leaked: ${redacted}`);
  }
  assert.ok(!redacted.includes('xyz'));
  assert.ok(redacted.includes('[REDACTED]'));

  const plain = redactValue({ command: 'terraform plan -out tfplan', shellId: '1', delay: 5 });
  assert.deepEqual(plain, { command: 'terraform plan -out tfplan', shellId: '1', delay: 5 });
});

test('end to end: arg logging redacts secrets inside nested arguments', () => {
  const logFile = path.join(hookDir, `.deny-destructive-redact-${process.pid}.log`);
  try {
    const env = { DENY_DESTRUCTIVE_LOG: logFile, DENY_DESTRUCTIVE_LOG_ARGS: '1' };
    runHook({ toolName: 'bash', toolArgs: { command: 'echo hi --password hunter2', env: { MY_SECRET: 's3cr3t', nested: { token: 't0k3n' } } } }, { env });
    const text = fs.readFileSync(logFile, 'utf8');
    for (const leaked of ['hunter2', 's3cr3t', 't0k3n']) {
      assert.ok(!text.includes(leaked), `${leaked} leaked: ${text}`);
    }
  } finally {
    fs.rmSync(logFile, { force: true });
  }
});
