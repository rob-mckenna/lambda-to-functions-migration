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

const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`;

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
  'runtime-generated subcommand or verb in an argument slot (Bash, PowerShell, nested, env prefix)': [
    'terraform $(printf destroy)',
    'terraform ${ACTION:-destroy}',
    '$action=\'destroy\'; terraform $action',
    'pwsh -Command \'$action="destroy"; terraform $action\'',
    'ACTION=destroy bash -c \'terraform "$ACTION"\'',
    'az group $(printf delete) --name rg',
    'azd $(printf down)',
    'terraform $ACTION',
    'terraform "$ACTION" -auto-approve',
    'terraform "${ACTION}"',
    'tofu $(echo destroy)',
    'terraform `echo destroy`',
    'terraform -chdir=infra $ACTION',
    'terraform -chdir="$DIR" $ACTION',
    'terraform $ACTION -auto-approve',
    'terraform $(printf destroy) -auto-approve',
    'terraform d$X',
    'terraform de$X',
    'terraform %ACTION%',
    'cmd /c "terraform %ACTION%"',
    'terraform @args',
    'terraform @($a)',
    'terraform ($a)',
    'terraform $env:TF_ACTION',
    '& terraform $action',
    '$a = "destroy"; & "C:\\tools\\terraform.exe" $a',
    'ACTION=destroy; tofu "$ACTION"',
    'sudo terraform $ACTION',
    'echo hi && terraform $(printf destroy)',
    'bash -c "terraform $ACTION"',
    'bash -c \'terraform ${ACTION}\'',
    'az $G delete -n rg',
    'az group $VERB -n rg',
    'az group "$VERB" -n rg --yes',
    'az group ${V:-delete} -n rg',
    'az `echo group` delete -n rg',
    'az --subscription x group $(printf delete) -n rg',
    'az $A $B -n rg',
    'az $ARGS',
    'AZ=group; az $AZ delete -n rg',
    'azd $CMD',
    'azd "$CMD"',
    'azd --no-prompt $(printf down)',
    'azd -e dev $CMD',
    'azd d$X',
    'eval "terraform $ACTION"',
    'eval terraform $ACTION',
  ],
  'runtime-generated flag that can become -destroy': [
    'terraform plan $FLAGS',
    'terraform plan $(printf -- -destroy)',
    'terraform plan -out tfplan $EXTRA',
    'terraform apply tfplan $EXTRA',
    'terraform plan "${EXTRA_ARGS}"',
    'terraform plan -$F',
    'terraform plan --$F',
    'terraform plan -destroy=$X',
    'terraform plan -destroy$X',
    'tofu plan "$@"',
    'terraform plan $*',
    'terraform plan @flags',
    'terraform plan `echo -destroy`',
    'terraform $FLAGS plan',
    'TF_FLAGS=-destroy; terraform plan $TF_FLAGS',
  ],
  'cmd delayed expansion (!VAR!) and %VAR% computed commands': [
    'cmd /v:on /c "set tool=terraform& !tool! destroy"',
    'cmd /V:ON /c "set tool=terraform& !tool! destroy"',
    'cmd /v /c "set t=az& !t! group delete -n rg"',
    'cmd /v:on /c "set t=azd& !t! down"',
    'cmd /v:on /c "set a=destroy& terraform !a!"',
    'cmd /v:on /c "set a=group& set b=delete& az !a! !b! -n rg"',
    'cmd /c "set tool=terraform& !tool! destroy"',
    'cmd /v:on /c "set tool=terraform&& !tool! plan -destroy"',
    'cmd /v:on /c "set tool=tofu & !tool! destroy -auto-approve"',
    'set tool=terraform& !tool! destroy',
    'cmd /c "set tool=terraform& %tool% destroy"',
    'cmd /v:on /c "set A=plan& terraform !A! -destroy"',
    'cmd /v:on /c "set tool=terraform& call !tool! destroy"',
    'cmd /v:on /c "set t=terraform&!t! destroy"',
    'cmd /v:on /c "set t=terraform&(!t! destroy)"',
    'cmd /c "for %i in (destroy) do terraform %i"',
    'cmd /c "for %%i in (destroy) do terraform %%i"',
  ],
  'extra argument-slot probes': [
    'terraform "$(printf destroy)"',
    'terraform ${!x}',
    'a=destroy; terraform ${a}',
    'terraform $($a)',
    'terraform "$($a)"',
    'terraform ${env:A}',
    'bash -c "terraform \\"$ACTION\\""',
    'foreach ($a in @(\'destroy\')) { terraform $a }',
    'az group "$(printf delete)"',
    'terraform plan -out tfplan; terraform $(echo destroy)',
    'tofu apply $(echo -destroy)',
  ],
  'arguments supplied through stdin or a list (xargs, parallel, ForEach-Object)': [
    'printf destroy | xargs terraform',
    'echo destroy | xargs tofu',
    'echo destroy | xargs -n1 terraform',
    'echo destroy | xargs -n 1 terraform',
    'echo group delete | xargs az',
    'printf "group\\ndelete" | xargs -n 2 az',
    'echo down | xargs azd',
    'echo destroy | xargs -I{} terraform {}',
    'echo destroy | xargs -I {} terraform {}',
    'echo destroy | xargs -I{} sh -c "terraform {}"',
    'echo destroy | xargs sh -c \'terraform "$@"\' _',
    'echo destroy | xargs bash -c \'az group $0\'',
    'echo destroy | /usr/bin/xargs terraform',
    'echo destroy | sudo xargs terraform',
    'echo destroy | xargs -r -d "\\n" terraform',
    'echo destroy | xargs --max-args 1 terraform',
    'echo destroy | xargs -P 4 -n 1 terraform.exe',
    'echo destroy | xargs env TF_LOG=1 terraform',
    'xargs -a args.txt terraform',
    'cat args.txt | xargs terraform plan',
    'parallel terraform ::: destroy',
    'echo destroy | parallel terraform {}',
    'echo destroy | parallel -j 2 terraform',
    'echo delete | parallel az group {}',
    'echo destroy | rush terraform {}',
    'bash -c "echo destroy | xargs terraform"',
    'Get-Content args.txt | ForEach-Object { terraform $_ }',
    '"destroy" | % { terraform $_ }',
    '"delete" | % { az group $_ }',
    '"destroy" | ForEach-Object { & terraform $PSItem }',
    '"down" | ForEach-Object { azd $_ }',
    '"destroy" | ForEach-Object { terraform "$_" }',
    '"destroy" | ForEach-Object { terraform ($_) }',
    'pwsh -Command "\'destroy\' | ForEach-Object { terraform $_ }"',
    'echo destroy | bash -c \'read a; terraform $a\'',
    'echo destroy | env xargs terraform',
    'echo destroy | nohup xargs terraform',
    'echo destroy | xargs -n1 -P0 terraform',
    'echo destroy | xargs bash -c \'terraform $0\'',
    'echo destroy | xargs -I {} bash -lc "terraform {}"',
    'echo destroy | xargs -I {} pwsh -c "terraform {}"',
    'printf \'%s\\n\' destroy | xargs -L1 terraform',
    'find . -name x | xargs -I{} sh -c \'cd {} && terraform destroy\'',
    'xargs terraform < args.txt',
    'ForEach-Object { terraform @($_) }',
    'while read a; do terraform $a; done < actions.txt',
    'for a in destroy; do terraform $a; done',
    'read -r a; terraform "$a"',
  ],
  'round 3 F1: computed executable with a computed subcommand, and dynamic eval/iex': [
    '& $tf $action',
    '$tf $action',
    '"$TF" "$ACT"',
    '& "$TF" "$ACT"',
    'FOO=1 $TF $ACT',
    '. $tf $action',
    '& $tf @rest',
    '$tf "$sub" -auto-approve',
    '${TF} ${ACT}',
    '$(which terraform) $ACT',
    '`echo terraform` $ACT',
    '& $tf plan $flag',
    'sudo -u user $tf $a',
    'env -u NAME $tf $a',
    'nohup $tf $a',
    'for a in x; do $tf $a; done',
    'if true; then $tf $a; fi',
    '! $tf $a',
    'if ($ok) { & $tf $a }',
    'eval "$CMD"',
    'eval $CMD',
    'eval "terraform $ACT"',
    'eval "$(cat cmd.txt)"',
    'FOO=1 eval "$CMD"',
    'Invoke-Expression $CMD',
    'Invoke-Expression "terraform $a"',
    'iex $c',
    'iex "$c"',
    '$c | iex',
    '$c | Invoke-Expression',
    'Get-Content cmd.txt | iex',
    '& ([scriptblock]::Create($c))',
    '[ScriptBlock]::Create("terraform $a").Invoke()',
    '$ExecutionContext.InvokeCommand.InvokeScript($c)',
    '$ExecutionContext.InvokeCommand.NewScriptBlock($c)',
    'pwsh -c \'& $tf $a\'',
    'pwsh -Command "& $tf $a"',
    'powershell -NoProfile -Command "$tf $a"',
    'pwsh -c "iex $c"',
    'bash -c \'$tf $a\'',
    'bash -lc \'eval "$CMD"\'',
    'sh -c \'FOO=1 $tf $a\'',
    'bash -c "$CMD"',
    'sh -c $CMD',
    'bash -c "$(cat cmd.txt)"',
    'pwsh -Command $c',
    'pwsh -c "$c"',
    'cmd /c %CMD%',
    'cmd /v:on /c !CMD!',
    'echo "$CMD" | bash',
    'echo "$CMD" | sh -s',
    'bash <<< "$CMD"',
    'bash "$SCRIPT"',
    'su -c "$CMD" root',
    'echo terraform | xargs -I{} bash -c \'{} $0\' $ACT',
  ],
  'round 3 F2: cmd substring and substitution modifiers': [
    'cmd /v:on /c "set tool=terraformx& !tool:~0,9! destroy"',
    'cmd /v:on /c "set tool=terraformx&!tool:~0,9! destroy"',
    'cmd /c "set tool=terraformx& %tool:~0,9% destroy"',
    'cmd /v:on /c "set t=xerraform& !t:x=t! destroy"',
    'cmd /c "set t=xerraform& %t:x=t% destroy"',
    'cmd /v:on /c "set t=azx& !t:~0,2! group delete -n rg"',
    'cmd /v:on /c "set t=azdx& !t:~0,3! down"',
    'cmd /v:on /c "set a=xdestroy& terraform !a:~1!"',
    'cmd /v:on /c "set a=Xestroy& terraform !a:X=d!"',
    'cmd /c "set a=xdestroy& terraform %a:~1%"',
    'cmd /v:on /c "set a=xdelete& az group !a:~1! -n rg"',
    'cmd /v:on /c "set a=down& azd !a:~0!"',
    'cmd /v:on /c "set t=terraformx& set a=destroyx& !t:~0,9! !a:~0,7!"',
    'cmd /v:on /c "!CMD!"',
    'cmd /c "%CMD%"',
    'cmd /v:on /c "set t=terraformx& call !t:~0,9! destroy"',
  ],
  'round 3 F3: dispatcher option values and wrapper options hiding the protected CLI': [
    'parallel --wd C:\\work terraform ::: destroy',
    'parallel --workdir C:\\work terraform ::: destroy',
    'parallel --wd=C:\\work terraform ::: destroy',
    'parallel --tmpdir C:\\tmp -j 2 terraform ::: destroy',
    'parallel --joblog jobs.log terraform ::: destroy',
    'echo destroy | xargs env -u NAME terraform',
    'echo destroy | xargs sudo -u user terraform',
    'echo destroy | xargs -J % terraform %',
    'echo destroy | xargs timeout 10 terraform',
    'echo destroy | xargs sudo -p echo terraform',
    'echo destroy | xargs nice -n 10 terraform',
    'echo destroy | xargs -E END terraform',
    'echo destroy | xargs --unknown-option value terraform',
    'echo destroy | xargs -0 -r -t terraform',
    'echo destroy | xargs env -C C:\\work terraform',
    'parallel --wd C:\\work az ::: "group delete -n rg"',
    'parallel --workdir C:\\work azd ::: down',
    'echo down | xargs env -u NAME azd',
    'echo delete | xargs sudo -u user az group',
    'echo down | xargs -J % azd %',
    'echo group delete | xargs timeout 10 az',
    'echo destroy | xargs -I % sh -c "terraform %"',
    'echo terraform | xargs -I{} {} destroy',
    'echo terraform | xargs -I CMD CMD destroy',
    'echo terraform | xargs -J % % destroy',
    'echo terraform | parallel {} destroy',
    'echo terraform | xargs -I{} sh -c "{} destroy"',
  ],
  'P1 az resource delete, deployment complete mode, stack deleteAll, and az rest delete': [
    'az resource delete --ids /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa',
    'AZ RESOURCE DELETE -g rg -n sa --resource-type Microsoft.Storage/storageAccounts',
    'az --subscription x resource delete --ids /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Web/sites/app',
    'az deployment group create --mode Complete --resource-group rg --template-file main.bicep',
    'az deployment sub create --mode=complete --location eastus --template-file main.bicep',
    'az deployment group create -m COMPLETE --resource-group rg --template-file main.bicep',
    'az stack group create --action-on-unmanage deleteAll --name lab --resource-group rg --template-file main.bicep',
    'az stack sub create --action-on-unmanage=deleteAll --name lab --location eastus --template-file main.bicep',
    'az rest --method delete --url https://management.azure.com/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg?api-version=2021-04-01',
    'az rest -m DELETE -u /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa?api-version=2022-09-01',
    'az rest --method delete --uri /subscriptions/00000000-0000-0000-0000-000000000000/resources?api-version=2021-04-01',
  ],
  'P1 PowerShell encoded command and Remove-AzResource': [
    'pwsh -EncodedCommand Z2V0LWRhdGU=',
    'pwsh -enc Z2V0LWRhdGU=',
    'powershell -NoProfile -e Z2V0LWRhdGU=',
    'C:\\Program Files\\PowerShell\\7\\pwsh.exe -ec Z2V0LWRhdGU=',
    'Remove-AzResource -ResourceId /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa -Force',
    'Get-AzResource | Remove-AzResource -Force',
    'remove-azresource -Name sa -ResourceGroupName rg -ResourceType Microsoft.Storage/storageAccounts -Force',
  ],
  'P1 terragrunt, docker image tags, and python -m azure.cli destructive forms': [
    'terragrunt destroy',
    'TERRAGRUNT DESTROY --terragrunt-non-interactive',
    'terragrunt run-all destroy',
    'C:\\tools\\terragrunt.exe run-all destroy',
    'docker run --rm hashicorp/terraform:1.9.8 destroy',
    'docker run --rm ghcr.io/hashicorp/terraform:latest plan -destroy',
    'python -m azure.cli resource delete --ids /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa',
    'py -3 -m azure.cli group delete -n rg --yes',
    'python -m azure.cli deployment group create --mode complete --resource-group rg --template-file main.bicep',
    'py -m azure.cli stack group create --action-on-unmanage deleteAll --name lab --resource-group rg --template-file main.bicep',
    'python -m azure.cli rest --method delete --url https://management.azure.com/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg?api-version=2021-04-01',
  ],
  'P1 Start-Process array form and terraform apply -backup edge cases': [
    'Start-Process terraform -ArgumentList @(\'destroy\')',
    'Start-Process -FilePath \'terraform\' -ArgumentList @(\'destroy\', \'-auto-approve\')',
    'Start-Process -FilePath \'az\' -ArgumentList @(\'group\', \'delete\', \'--name\', \'rg\', \'--yes\')',
    'Start-Process -FilePath \'az\' -ArgumentList @(\'resource\', \'delete\', \'--ids\', \'/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa\')',
    'Start-Process -FilePath \'azd\' -ArgumentList @(\'down\', \'--force\')',
    'Start-Process -FilePath \'terragrunt\' -ArgumentList @(\'run-all\', \'destroy\')',
    'Start-Process -FilePath \'pwsh\' -ArgumentList @(\'-enc\', \'Z2V0LWRhdGU=\')',
    'terraform apply -backup=tfplan',
    'terraform apply -backup "tfplan"',
    'terraform apply -backup="plans/prod.tfplan"',
    'terraform apply -backup C:\\plans\\prod.tfplan -auto-approve',
  ],
  // Round 2 (security review of PR #71, finding 1): positional and abbreviated Start-Process forms.
  'Start-Process positional and abbreviated parameters, program never skipped unanalysed': [
    'Start-Process terraform destroy',
    'Start-Process terraform "destroy,-auto-approve"',
    'Start-Process -FilePath terraform destroy',
    'Start-Process -Wait -NoNewWindow terraform apply,-auto-approve',
    'Start-Process -ArgumentList destroy -FilePath terraform',
    'Start-Process -File terraform -Arg destroy',
    'start-process -F terraform -A destroy',
    'Start-Process -FilePath terraform -ArgumentL destroy',
    'Start-Process -FilePath terraform -args \'apply\',\'-auto-approve\'',
    'Start-Process -FilePath:terraform -ArgumentList:destroy',
    'Start-Process -Path terraform -ArgumentList destroy',
    'Start-Process tofu -ArgumentList \'-destroy\'',
    'Start-Process -FilePath terraform -ArgumentList @(\'apply\', \'-auto-approve\') -Wait',
    'Start-Process -FilePath az group,delete,-n,rg,--yes',
    'Start-Process az -ArgumentList resource,delete,--ids,x',
    'Start-Process az rest,--method,delete,--url,/subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'Start-Process azd down',
    'Start-Process terragrunt run-all,destroy',
    'Start-Process python3.12 -m,azure.cli,group,delete,-n,rg,--yes',
    'Start-Process -FilePath py -ArgumentList \'-3\',\'-m\',\'azure.cli\',\'group\',\'delete\',\'-n\',\'rg\'',
    'Start-Process -FilePath C:\\tools\\terraform.exe -ArgumentList destroy',
    'pwsh -NoProfile -Command "Start-Process terraform destroy"',
    'Start-Process -WorkingDirectory C:\\infra terraform destroy',
    // Parameters that cannot be bound with certainty: deny rather than skip the program.
    'Start-Process terraform -Unknown destroy',
    'Start-Process terraform -ArgumentList plan -Ve',
    'Start-Process -ArgumentList @(\'plan\') terraform',
    'Start-Process -FilePath terraform -FilePath az -ArgumentList plan',
    'Start-Process terraform -$p destroy',
    'Start-Process terraform @args',
    'Start-Process "C:\\Program Files\\terraform\\terraform.exe" destroy',
    'Start-Process -FilePath terraform -Verb RunAs -ArgumentList apply',
  ],
  // Round 2 (finding 2): az rest DELETE against any ARM scope or spelling of the options.
  'az rest delete against every ARM scope': [
    'az rest --method delete --url https://management.azure.com/providers?api-version=2021-04-01',
    'az rest --method delete --url https://management.azure.com/subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Storage/storageAccounts/sa?api-version=2022-09-01',
    'az rest --method DELETE --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Authorization/roleAssignments/ra?api-version=2022-04-01',
    'az rest -m delete -u /subscriptions/00000000-0000-0000-0000-000000000000/locks/lock?api-version=2016-09-01',
    'az rest -m Delete --uri /providers/Microsoft.Management/managementGroups/mg?api-version=2021-04-01',
    'az rest --method=Delete --url=/providers/Microsoft.Authorization/policyDefinitions/p?api-version=2021-06-01',
    'az rest --method delete --url "/Subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app"',
    'az rest --method delete --url subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'az rest --method delete --url /tenants/00000000-0000-0000-0000-000000000000/providers/Microsoft.Blueprint/blueprints/bp',
    'az rest --method delete --url https://management.azure.com:443/subscriptions/00000000-0000-0000-0000-000000000000/locks/lock',
    'az rest --method delete --url https://management.usgovcloudapi.net/subscriptions/00000000-0000-0000-0000-000000000000/locks/lock',
    'az rest --method delete --url https://management.chinacloudapi.cn/providers/Microsoft.Management/managementGroups/mg',
    'az rest --meth delete --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'az rest -mdelete -u/subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'az rest --method delete --url=$URL',
    'az rest --method $M --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'python3 -m azure.cli rest --method delete --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    // Unparseable (unterminated quote): the fallback keyword check must know the ARM scopes too.
    'az rest --method delete --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app "',
    'az rest -m delete --url https://management.azure.com/providers/Microsoft.Management/managementGroups/mg "',
  ],
  // Round 2 (finding 3): Python launcher spellings and computed modules.
  'Azure CLI through Python launcher variants and computed modules': [
    'python3 -m azure.cli group delete -n rg --yes',
    'python3.12 -m azure.cli group delete -n rg --yes',
    'python3.13t -m azure.cli group delete -n rg --yes',
    'pythonw -m azure.cli group delete -n rg --yes',
    'pythonw.exe -m azure.cli resource delete --ids x',
    'PYTHON3.EXE -m azure.cli group delete -n rg',
    '/usr/bin/python3 -m azure.cli group delete -n rg --yes',
    'C:\\Python312\\python.exe -m azure.cli group delete -n rg --yes',
    '"C:\\Program Files\\Python312\\python.exe" -m azure.cli group delete -n rg --yes',
    'py.exe -3 -m azure.cli group delete -n rg --yes',
    'py -3.12 -m azure.cli group delete -n rg --yes',
    'python -Im azure.cli group delete -n rg --yes',
    'python -mazure.cli group delete -n rg --yes',
    'python -m azure.cli.__main__ group delete -n rg --yes',
    'python -m $MOD group delete -n rg --yes',
    'python3 -m "$MOD" resource delete --ids x',
    'python3.11 -m ${MODULE} deployment group create --mode Complete --resource-group rg --template-file main.bicep',
    'py -3 -m $(Get-Module) stack group create --action-on-unmanage deleteAll --name lab',
    'python -m $MOD rest --method delete --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app',
    'python -m $MOD $ACTION $VERB',
    'pwsh -c "python3.12 -m azure.cli group delete -n rg --yes"',
  ],
  // Round 2 (finding 4): container image references pinned by digest, with registry host and port.
  'Terraform container images pinned by digest': [
    `docker run --rm hashicorp/terraform@${DIGEST} destroy`,
    `docker run --rm hashicorp/terraform:1.9.8@${DIGEST} destroy -auto-approve`,
    `docker run --rm registry.example.com:5000/hashicorp/terraform@${DIGEST} apply -auto-approve`,
    `docker run --rm localhost:5000/hashicorp/terraform:1.9@${DIGEST} plan -destroy`,
    `docker run --rm ghcr.io/hashicorp/terraform:latest@${DIGEST} destroy`,
    `docker run --rm -it --entrypoint terraform hashicorp/terraform@${DIGEST} destroy`,
    `podman run --rm docker.io/hashicorp/terraform@${DIGEST} apply`,
    `docker run --rm hashicorp/terraform@${DIGEST} -chdir=/work destroy`,
  ],
  // Round 3 (security finding 1): debug-build Python launchers, bare and path-qualified.
  'Azure CLI through python -dbg launchers': [
    'python3-dbg -m azure.cli group delete -n rg --yes',
    'python3.13-dbg -m azure.cli group delete -n rg --yes',
    'python-dbg -m azure.cli group delete -n rg',
    '/usr/bin/python3-dbg -m azure.cli deployment group create --mode Complete --resource-group rg --template-file main.bicep',
    '/usr/bin/python3.13-dbg -m azure.cli group delete -n rg --yes',
    'C:\\Python313\\python3.13-dbg.exe -m azure.cli resource delete --ids x',
    'python3.13-dbg -m $MOD group delete -n rg',
  ],
  // Round 3 (lead finding 1): a computed Start-Process argument never lets the program skip the normal scan.
  'Start-Process with computed arguments is denied as before the Start-Process analysis': [
    'Start-Process terraform -ArgumentList $(Get-Args)',
    'Start-Process -FilePath terraform -ArgumentList $(Get-Args)',
    'Start-Process terraform $(Get-Args)',
    'Start-Process az -ArgumentList $(Get-Args)',
    'Start-Process azd -ArgumentList $(Get-Args)',
    'Start-Process terraform -ArgumentList ${x}',
    'Start-Process terraform -ArgumentList \'plan\',$(Get-Flag)',
    'Start-Process terraform -ArgumentList \'plan\',$flag',
    'Start-Process terraform -ArgumentList @(\'plan\', $flag)',
    'Start-Process terraform -ArgumentList:$args',
    'Start-Process terraform -ArgumentList "$verb -auto-approve"',
    'Start-Process $tf -ArgumentList destroy',
    'Start-Process az -ArgumentList \'group\',$sub',
    'Start-Process terraform -ArgumentList \'apply\',$plan',
  ],
  // Round 3 (lead finding 3): the newer Terragrunt CLI (run, stack run, --, -destroy, apply without a plan).
  'Terragrunt run, stack run, and forwarded Terraform arguments': [
    'terragrunt run --all destroy',
    'terragrunt run destroy',
    'terragrunt run -- destroy',
    'terragrunt stack run destroy',
    'terragrunt plan -destroy',
    'terragrunt run-all apply -destroy',
    'terragrunt apply -auto-approve',
    'terragrunt apply',
    'terragrunt run --all apply',
    'terragrunt destroy-all',
    'terragrunt run --all --non-interactive destroy',
    'terragrunt --terragrunt-working-dir infra destroy',
    'terragrunt --unknown-flag value destroy',
    'terragrunt --unknown-switch destroy',
    'terragrunt run --all --parallelism 2 -- destroy',
    'terragrunt run --all -- plan -destroy',
    'terragrunt run --all $ACTION',
    'terragrunt stack run -- apply -auto-approve',
    'C:\\tools\\terragrunt.exe run --all destroy',
  ],
  // Round 3 (lead finding 4): every abbreviation of -EncodedCommand, with - or / (and Unicode dashes).
  'pwsh -EncodedCommand abbreviations': [
    'pwsh -en Z2V0LWRhdGU=',
    'pwsh -enco Z2V0LWRhdGU=',
    'pwsh -encodedc Z2V0LWRhdGU=',
    'pwsh -encodedcommand:Z2V0LWRhdGU=',
    'powershell /enc Z2V0LWRhdGU=',
    'powershell /e Z2V0LWRhdGU=',
    'powershell /EncodedCommand Z2V0LWRhdGU=',
    'pwsh -NoProfile -ExecutionPolicy Bypass -enco Z2V0LWRhdGU=',
    'pwsh -ex Bypass -en Z2V0LWRhdGU=',
    'pwsh -Version 7 -ec Z2V0LWRhdGU=',
    'pwsh -NoLogo -e Z2V0LWRhdGU=',
    'pwsh \u2013enc Z2V0LWRhdGU=',
    'Start-Process pwsh -ArgumentList \'-enco\',\'Z2V0LWRhdGU=\'',
    'pwsh -enco "Z2V0LWRhdGU=" "',
    'pwsh -File ok.ps1; pwsh -enco Z2V0LWRhdGU=',
  ],
  // Final round (security round 3): PowerShell consumes the stop-parsing token --% and hands the rest to pwsh as
  // arguments, so an encoded flag or a protected command after it must still be found.
  'pwsh stop-parsing token --% before an encoded flag': [
    'pwsh --% -EncodedCommand Z2V0LWRhdGU=',
    'powershell --% -EncodedCommand Z2V0LWRhdGU=',
    'pwsh -NoProfile --% /enc Z2V0LWRhdGU=',
    'pwsh --% -en Z2V0LWRhdGU=',
    'pwsh --% -enco Z2V0LWRhdGU=',
    'pwsh --% -e Z2V0LWRhdGU=',
    'pwsh --% -ec Z2V0LWRhdGU=',
    'pwsh --% /e Z2V0LWRhdGU=',
    'pwsh --% -encodedcommand:Z2V0LWRhdGU=',
    'pwsh --% -NoLogo -ExecutionPolicy Bypass -enc Z2V0LWRhdGU=',
    'pwsh -NoProfile --% -NoLogo --% -enc Z2V0LWRhdGU=',
    'pwsh -ExecutionPolicy --% Bypass -enc Z2V0LWRhdGU=',
    'pwsh --% \u2013enc Z2V0LWRhdGU=',
    '/usr/local/bin/pwsh --% -enc Z2V0LWRhdGU=',
    'C:\\Program Files\\PowerShell\\7\\pwsh.exe --% /enc Z2V0LWRhdGU=',
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe --% -e Z2V0LWRhdGU=',
    'pwsh --% "-enc" Z2V0LWRhdGU=',
    'pwsh -File ok.ps1; pwsh --% -enc Z2V0LWRhdGU=',
    'Start-Process pwsh -ArgumentList \'--%\',\'-enc\',\'Z2V0LWRhdGU=\'',
  ],
  'protected command after pwsh --%': [
    'pwsh --% -NoProfile -Command terraform destroy -auto-approve',
    'pwsh --% -c az group delete -n rg --yes',
    'powershell -NoProfile --% -Command terraform apply -auto-approve',
  ],
};

const ALLOWED = [
  'terraform plan -var "x=$Y"',
  'terraform plan -var name=$X',
  'terraform plan -var $NAME=$VALUE -out tfplan',
  'terraform plan -var-file $VARS -out tfplan',
  'terraform plan -var-file=$VARS -out tfplan',
  'terraform -chdir=$DIR plan',
  'terraform -chdir=$DIR apply tfplan',
  'terraform -chdir "$DIR" plan -out tfplan',
  'terraform -chdir="$DIR" plan -out tfplan',
  'terraform -chdir=$(pwd)/infra plan -out tfplan',
  'terraform plan -out=$PLAN',
  'terraform plan -out "$PLAN"',
  'terraform plan -out $env:TF_PLAN',
  'terraform apply "$PLAN_DIR/tfplan"',
  'terraform apply "$PLAN_DIR/plan.tfplan"',
  'terraform apply -var "region=$REGION" tfplan',
  'terraform apply -var region=$REGION -auto-approve tfplan',
  'terraform workspace select $WS',
  'terraform output $NAME',
  'terraform state show $ADDR',
  'terraform init -backend-config="key=$KEY"',
  'terraform init -backend-config=$CFG',
  'terraform plan -out tfplan 2>&1 | tee $LOG',
  'terraform plan -target "module.$NAME" -out tfplan',
  'TF_VAR_x=$Y terraform plan -out tfplan',
  'cmd /c "terraform plan -var x=%Y% -out tfplan"',
  'cmd /v:on /c "set X=1& echo !X!"',
  'cmd /c "echo %PATH%"',
  'echo "Hello!"',
  'echo Hello!world',
  'az group show --name $RG',
  'az group list --query "[?name==\'$RG\']"',
  'az group exists -n $RG',
  'az --subscription $SUB group show -n rg',
  'az account show --query id -o tsv',
  'az group create -n $RG -l $LOC',
  'az group show -n "$RG" --query properties.provisioningState -o tsv',
  'az resource show --ids /subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/sa',
  'az resource list --resource-group rg',
  'az deployment group create --mode Incremental --resource-group rg --template-file main.bicep',
  'az deployment group what-if --mode incremental --resource-group rg --template-file main.bicep',
  'az stack group create --action-on-unmanage detachAll --name lab --resource-group rg --template-file main.bicep',
  'az rest --method get --url https://management.azure.com/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups?api-version=2021-04-01',
  'az rest --method get --url https://management.azure.com/providers?api-version=2021-04-01',
  'az rest -m GET -u /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites?api-version=2022-03-01',
  'az rest --method post --url /subscriptions/00000000-0000-0000-0000-000000000000/providers/Microsoft.Web/sites/app/restart?api-version=2022-03-01',
  'az rest --method delete --url https://example.com/items/1',
  'az $cmd show',
  'python -m azure.cli account show',
  'py -m azure.cli group list --output table',
  'python3 -m azure.cli group list',
  'python3.12 -m pip install requests',
  'python -m pytest tests -k delete',
  'python -m $MOD --version',
  'python -m $MOD group list',
  'python3 script.py --name rg',
  `docker run --rm hashicorp/terraform@${DIGEST} version`,
  `docker run --rm registry.example.com:5000/hashicorp/terraform:1.9@${DIGEST} plan -out tfplan`,
  `docker pull hashicorp/terraform@${DIGEST}`,
  'git add assets/logo@2x',
  'Start-Process terraform plan',
  'Start-Process terraform -ArgumentList \'plan\',\'-out\',\'tfplan\' -Wait -NoNewWindow',
  'Start-Process -FilePath terraform -ArgumentList apply,tfplan',
  'Start-Process -Wait -FilePath az -ArgumentList @(\'group\', \'show\', \'--name\', \'rg\') -NoNewWindow',
  'Start-Process -File az group,list',
  'Start-Process -FilePath:terraform -ArgumentList:version',
  'Start-Process terraform -WorkingDirectory C:\\infra -ArgumentList plan',
  'Start-Process python -ArgumentList \'-m\',\'azure.cli\',\'group\',\'list\'',
  'Start-Process notepad -ArgumentList notes.txt',
  'Start-Process notepad -Unknown',
  'Start-Process terraform -Verb RunAs -ArgumentList apply,tfplan',
  'Start-Process pwsh -ArgumentList \'-NoProfile\',\'-File\',\'build.ps1\'',
  'azd up --environment $ENV',
  'azd -e $ENV up',
  'azd --cwd $DIR deploy',
  'azd env set KEY $VALUE',
  'azd env get-value "$NAME"',
  'git ls-files | xargs grep -n terraform',
  'git ls-files | xargs -n 1 echo az',
  'ls *.tf | xargs -I{} cp {} backup',
  'ls | xargs rm',
  'Get-ChildItem | ForEach-Object { Write-Host $_ }',
  'Get-ChildItem *.tf | % { $_.Name }',
  'terraform plan -out tfplan | ForEach-Object { Write-Host $_ }',
  'ForEach-Object { terraform plan -out tfplan }',
  'terraform fmt -recursive $DIR',
  'terraform validate $(pwd)',
  'terraform show -json $PLAN',
  'terraform plan -var "name=${NAME:-lab}" -out tfplan',
  'az group list --subscription $SUB',
  'az group list --query "[?tags.env==\'$ENV\'].name" -o tsv',
  'az account set --subscription $SUB',
  'azd env new $ENV',
  'azd provision --preview -e $ENV',
  'echo "do not xargs the lab"',
  'echo destroy | xargs -n 1 echo terraform',
  'echo $HOME | xargs echo',
  'terraform plan -out tfplan',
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
  'docker run --rm hashicorp/terraform:1.9.8 version',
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
  'terragrunt plan',
  'terragrunt run-all plan',
  'Start-Process terraform -ArgumentList @(\'plan\', \'-out\', \'tfplan\')',
  'Start-Process -FilePath \'az\' -ArgumentList @(\'group\', \'show\', \'--name\', \'rg\')',
  'Start-Process -FilePath \'azd\' -ArgumentList @(\'up\', \'--environment\', \'dev\')',
  'pwsh -NoProfile -File .\\build.ps1',
  'powershell -ExecutionPolicy Bypass -File .\\build.ps1',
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
  // Lab commands that must keep working (round 3 regression guard).
  'terraform fmt',
  'terraform validate',
  'az account set --subscription 00000000-0000-0000-0000-000000000000',
  'azd auth login',
  'npm test',
  'npm ci',
  'mvn -q package',
  'node -v',
  'git push origin HEAD',
  // Computed values that are only data, or a computed executable with literal arguments.
  'echo "$a $b"',
  'git commit -m "$x $y"',
  'Write-Host "$a $b"',
  '$LASTEXITCODE -eq 0',
  '$env:PATH',
  '$tf version',
  '& $tf validate',
  'echo $(date) $HOME',
  'bash ./run.sh "$X"',
  'bash -c "echo hi" ',
  'pwsh -NoProfile -File .\\build.ps1',
  'pwsh -c "Write-Host $x"',
  'cmd /c "echo %DATE%"',
  'cmd /v:on /c "set X=abc& echo !X:~0,1!"',
  'cmd /c "echo %X:~0,1%"',
  'curl -s "https://example.com/a%20b"',
  'xargs -0 grep terraform',
  'git ls-files | xargs -r rm',
  'ls | xargs -I{} echo {}',
  'git ls-files | xargs -0 -n 1 grep -l terraform',
  'printf "%s\\n" a b | xargs -n 1 echo',
  'parallel --wd C:\\work echo ::: a b',
  // Round 3: lookalikes of the new rules that must stay allowed.
  'python3-config --includes',
  '/usr/bin/python3.13-config --cflags',
  'python3.13-dbg -m pip list',
  'Start-Process terraform -ArgumentList "plan -var x=$X"',
  'Start-Process az -ArgumentList "group show -n $RG"',
  'Start-Process terraform -ArgumentList \'plan\',\'-out\',$plan',
  'Start-Process terraform @(\'plan\')',
  'Start-Process terraform -ArgumentList plan -WorkingDirectory $dir',
  'Start-Process notepad $file',
  'terragrunt plan',
  'terragrunt run-all plan',
  'terragrunt run --all -- plan',
  'terragrunt run -- apply tfplan',
  'terragrunt run --all plan -out tfplan',
  'terragrunt stack generate',
  'terragrunt hcl fmt',
  'terragrunt init',
  'terragrunt plan -destroy=false',
  'terragrunt run --all --terragrunt-working-dir $DIR plan',
  'pwsh -ExecutionPolicy Bypass -File build.ps1',
  'pwsh -ex Bypass -File build.ps1',
  'pwsh -exec Bypass -NoProfile -File build.ps1',
  'pwsh -File ./scripts/build.ps1 -e prod',
  'pwsh -File ./scripts/build.ps1 -enc prod',
  'pwsh -NoProfile -File build.ps1 -e prod',
  'pwsh build.ps1 -e prod',
  'pwsh -Command "Get-Date" -e',
  'pwsh -c Get-Date',
  'pwsh /usr/local/bin/x.ps1 -e prod',
  'pwsh -Version',
  'pwsh --% -NoProfile -File build.ps1 -e prod',
  'pwsh --% build.ps1 -enc prod',
  'pwsh -NoProfile --% -ExecutionPolicy Bypass -File build.ps1',
  'pwsh --% -Command "Get-Date" -e',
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

// A deny must come from the intended rule, not from an unrelated broad one.
test('round 3 denials name the rule that fired', () => {
  const expectations = [
    ['python3-dbg -m azure.cli group delete -n rg --yes', /Azure CLI via python3-dbg .*az group delete/],
    ['/usr/bin/python3.13-dbg -m azure.cli group delete -n rg --yes', /Azure CLI via python3\.13-dbg .*az group delete/],
    ['Start-Process terraform -ArgumentList $(Get-Args)', /Start-Process invocation.*subcommand is generated at run time/],
    ['Start-Process terraform -ArgumentList \'plan\',$flag', /Start-Process invocation.*could be -destroy/],
    ['Start-Process az -ArgumentList ${x}', /Start-Process invocation.*Azure CLI.*generated at run time/],
    ['terragrunt run --all destroy', /Terragrunt command that runs Terraform.*Terraform\/OpenTofu destroy/],
    ['terragrunt run -- destroy', /Terragrunt command that runs Terraform.*Terraform\/OpenTofu destroy/],
    ['terragrunt stack run destroy', /Terragrunt command that runs Terraform.*Terraform\/OpenTofu destroy/],
    ['terragrunt plan -destroy', /Terragrunt command that runs Terraform.*-destroy flag/],
    ['terragrunt run-all apply -destroy', /Terragrunt command that runs Terraform.*-destroy flag/],
    ['terragrunt apply -auto-approve', /Terragrunt command that runs Terraform.*apply without a saved plan/],
    ['terragrunt destroy-all', /destructive Terragrunt command: destroy/],
    ['pwsh -en Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['pwsh -enco Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['powershell /e Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['pwsh --% -EncodedCommand Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['powershell --% -enc Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['pwsh -NoProfile --% /enc Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['/usr/local/bin/pwsh --% -e Z2V0LWRhdGU=', /encoded command flag.*any abbreviation/],
    ['pwsh --% -Command terraform destroy -auto-approve', /Terraform\/OpenTofu destroy/],
    ['pwsh --% -c az group delete -n rg --yes', /az group delete/],
  ];
  for (const [command, pattern] of expectations) {
    const verdict = evaluateCommand(command);
    assert.equal(verdict.deny, true, `expected deny: ${command}`);
    assert.match(verdict.reason, pattern, `unexpected reason for ${command}`);
  }
});

test('round 3: a computed Start-Process argument is denied exactly where the plain command is denied', () => {
  const pairs = [
    ['Start-Process terraform -ArgumentList $(Get-Args)', 'terraform $(Get-Args)'],
    ['Start-Process az -ArgumentList $(Get-Args)', 'az $(Get-Args)'],
    ['Start-Process azd -ArgumentList $(Get-Args)', 'azd $(Get-Args)'],
    ['Start-Process terraform -ArgumentList \'plan\',$flag', 'terraform plan $flag'],
    ['Start-Process terraform -ArgumentList ${x}', 'terraform ${x}'],
  ];
  for (const [wrapped, plain] of pairs) {
    assert.equal(evaluateCommand(plain).deny, true, `expected deny: ${plain}`);
    assert.equal(evaluateCommand(wrapped).deny, true, `expected deny: ${wrapped}`);
  }
});

test('payload: the tool shell decides how a computed word runs', () => {
  // Bash and cmd run a lone expansion as a whole command; PowerShell only evaluates it as a value.
  for (const command of ['$CMD', '"$CMD"', '$(cat cmd.txt)', 'FOO=1 $CMD', 'true && $CMD', 'bash -c \'$CMD\'']) {
    assert.equal(evaluatePayload(shellPayload(command, 'bash')).deny, true, `expected deny in bash: ${command}`);
  }
  for (const command of ['$tf $action', '& $tf $action', '$c | iex', 'pwsh -c "iex $c"', 'pwsh -c \'& $tf $a\'']) {
    assert.equal(evaluatePayload(shellPayload(command, 'powershell')).deny, true, `expected deny in powershell: ${command}`);
  }
  for (const command of ['$CMD', '$a -eq $b', '$LASTEXITCODE', '$x = $y', '$env:PATH -split ";"', 'Write-Host $a $b',
    'if ($LASTEXITCODE -ne 0) { exit 1 }', 'while ($i -lt 3) { $i++ }', 'if ($a -eq $b) { node x.js } else { node y.js }']) {
    assert.equal(evaluatePayload(shellPayload(command, 'powershell')).deny, false, `expected allow in powershell: ${command}`);
  }
  for (const command of ['echo $CMD', 'X=$(date)', 'echo "$a $b"', 'git log $REF', '$EDITOR file.txt']) {
    assert.equal(evaluatePayload(shellPayload(command, 'bash')).deny, false, `expected allow in bash: ${command}`);
  }
});

test('payload: pwsh --% does not hide an encoded flag, in either tool shell', () => {
  for (const toolName of ['powershell', 'bash']) {
    for (const command of ['pwsh --% -EncodedCommand Z2V0LWRhdGU=', 'pwsh -NoProfile --% /enc Z2V0LWRhdGU=', 'pwsh --% -e Z2V0LWRhdGU=']) {
      const verdict = evaluatePayload(shellPayload(command, toolName));
      assert.equal(verdict.deny, true, `expected deny in ${toolName}: ${command}`);
      assert.match(verdict.reason, /encoded command flag/);
    }
    assert.equal(evaluatePayload(shellPayload('pwsh --% -NoProfile -File build.ps1 -e prod', toolName)).deny, false);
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

test('payload: an unknown or missing tool name uses the strictest grammar', () => {
  const unnamed = (command) => [
    { toolName: 'some_new_shell_tool', toolArgs: { command } },
    { toolName: '', toolArgs: { command } },
    { toolArgs: { command } },
    { tool_input: { command } },
  ];
  const benign = ['git status', 'terraform plan -out tfplan', 'terraform apply tfplan', 'echo $HOME', '$CMD'];
  const destructive = [
    'terraform destroy',
    '$tf $action',
    '"$tf" destroy',
    '$(echo terraform) destroy',
    'cmd /v:on /c "set t=terraformx& set a=destroyx& !t:~0,9! !a:~0,7!"',
    'cmd /v:on /c "set a=xdestroy& terraform !a:~1!"',
    'cmd /v:on /c "set t=azx& !t:~0,2! group delete -n rg"',
  ];
  for (const command of benign) {
    for (const payload of unnamed(command)) {
      const verdict = evaluatePayload(payload);
      assert.equal(verdict.deny, false, `expected allow: ${JSON.stringify(payload)} (${verdict.reason})`);
    }
  }
  for (const command of destructive) {
    for (const payload of unnamed(command)) {
      assert.equal(evaluatePayload(payload).deny, true, `expected deny: ${JSON.stringify(payload)}`);
    }
  }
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
    '$a '.repeat(30000),
    '!a! '.repeat(20000),
    '%a '.repeat(30000),
    'xargs '.repeat(15000),
    'az $a '.repeat(12000),
    `terraform ${'$a '.repeat(25000)}`,
    `cmd /v:on /c "${'set a=b& !a! '.repeat(6000)}"`,
    `${'echo x | '.repeat(8000)}xargs terraform`,
    '$a $b '.repeat(15000),
    'eval $a; '.repeat(10000),
    '!a:~0,1! '.repeat(9000),
    '%a:x=y% '.repeat(10000),
    `xargs ${'env -u N '.repeat(8000)}terraform`,
    `parallel ${'--wd x '.repeat(10000)}terraform`,
    `${'xargs -I{} sh -c '.repeat(5000)}"{}"`,
    'Start-Process '.repeat(8000),
    'Start-Process terraform -ArgumentList @(x) '.repeat(4000),
    `Start-Process terraform ${'-F a '.repeat(15000)}`,
    'python -m $a '.repeat(10000),
    `python -m $a ${'rest -m delete -u /subscriptions/x '.repeat(3000)}`,
    'az rest --method delete --url x '.repeat(5000),
    'pwsh -x a '.repeat(10000),
    'pwsh /x a '.repeat(10000),
    'pwsh -e '.repeat(12000),
    'terragrunt run --all --unknown x '.repeat(3000),
    `terragrunt run ${'$a '.repeat(25000)}`,
    `Start-Process terraform -ArgumentList ${'$a,'.repeat(30000)}`,
    `Start-Process terraform ${'$a '.repeat(30000)}`,
    'python3-dbg -m $a '.repeat(6000),
  ];
  const timings = [];
  for (const command of hostile) {
    const started = Date.now();
    evaluatePayload(shellPayload(command));
    timings.push(Date.now() - started);
  }
  assert.ok(timings.every((ms) => ms < 1000), `each hostile case must stay under 1 s, got ${timings.join(', ')} ms`);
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

test('logging mode refuses junction, symlink and hard-link targets', (t) => {
  const stamp = `${process.pid}-${Date.now()}`;
  const outsideDir = path.join(__dirname, `.deny-link-target-${stamp}`);
  const junction = path.join(hookDir, `.deny-link-dir-${stamp}`);
  const fileLink = path.join(hookDir, `.deny-link-file-${stamp}.log`);
  const hardLink = path.join(hookDir, `.deny-link-hard-${stamp}.log`);
  const seed = path.join(__dirname, `.deny-link-seed-${stamp}.log`);
  const outsideFile = path.join(outsideDir, 'x.log');
  const verdictFor = (target) => runHook(shellPayload('terraform destroy'), { env: { DENY_DESTRUCTIVE_LOG: target } });
  let ran = 0;
  try {
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(seed, 'seed\n');

    try {
      fs.symlinkSync(outsideDir, junction, 'junction');
      const result = verdictFor(path.join(junction, 'x.log'));
      assert.equal(result.permissionDecision, 'deny', 'the verdict must not change');
      assert.ok(!fs.existsSync(outsideFile), 'a junctioned parent must not redirect the log outside .github/hooks');
      ran += 1;
    } catch (error) {
      if (error.name === 'AssertionError') {
        throw error;
      }
      t.diagnostic(`junction not created: ${error.code}`);
    }

    try {
      fs.symlinkSync(seed, fileLink, 'file');
      assert.equal(verdictFor(fileLink).permissionDecision, 'deny');
      assert.equal(fs.readFileSync(seed, 'utf8'), 'seed\n', 'a symlinked log file must not be written through');
      ran += 1;
    } catch (error) {
      if (error.name === 'AssertionError') {
        throw error;
      }
      t.diagnostic(`file symlink not created: ${error.code}`);
    }

    try {
      fs.linkSync(seed, hardLink);
      assert.equal(verdictFor(hardLink).permissionDecision, 'deny');
      assert.equal(fs.readFileSync(seed, 'utf8'), 'seed\n', 'a multiply linked log file must not be written');
      ran += 1;
    } catch (error) {
      if (error.name === 'AssertionError') {
        throw error;
      }
      t.diagnostic(`hard link not created: ${error.code}`);
    }
  } finally {
    for (const link of [junction, fileLink, hardLink]) {
      try {
        fs.unlinkSync(link);
      } catch {
        try {
          fs.rmdirSync(link);
        } catch {
          // not created
        }
      }
    }
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.rmSync(seed, { force: true });
  }
  if (ran === 0) {
    t.skip('no link type could be created on this machine');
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
