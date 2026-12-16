#!/usr/bin/env node
// preToolUse guard: denies destructive Terraform/OpenTofu, Azure CLI, azd and
// Azure PowerShell commands (guardrail 9). Dependency-free; see README.md.

const fs = require('node:fs');
const path = require('node:path');

const MAX_DEPTH = 5;
const MAX_COMMAND_LENGTH = 100000;
const COMMAND_KEYS = ['command', 'cmd', 'input'];
const STATEMENT_BREAKS = new Set([';', '&', '|', '(', ')', '{', '}', '<', '>']);

const TERRAFORM_EXES = new Set(['terraform', 'tofu']);
const TERRAGRUNT_EXES = new Set(['terragrunt']);
// Terraform flags that consume the next token when written as `-flag value`.
// Hand-kept: re-check against `terraform apply -help` whenever the pinned Terraform version changes.
const TERRAFORM_VALUE_FLAGS = new Set([
  'backup', 'state', 'state-out', 'var', 'var-file', 'lock-timeout', 'parallelism', 'target', 'replace',
]);
// Used only when a runtime-generated token appears: flags whose next token is their value, so a
// variable there (`-out $PLAN`, `-chdir "$DIR"`) is not mistaken for a flag or subcommand.
const TERRAFORM_DYNAMIC_VALUE_FLAGS = new Set([
  ...TERRAFORM_VALUE_FLAGS,
  'chdir', 'out', 'plugin-dir', 'backend-config', 'from-module', 'test-directory', 'generate-config-out', 'lockfile', 'filter',
]);
// -destroy exists only on these; a computed token after any other subcommand cannot add it.
const TERRAFORM_DESTROY_FLAG_SUBCOMMANDS = new Set(['plan', 'apply']);
const AZ_VALUE_FLAGS = new Set(['o', 'output', 'subscription', 'query']);
const AZD_VALUE_FLAGS = new Set(['c', 'cwd', 'e', 'environment', 'trace-log-file', 'trace-log-url']);
const AZ_REST_METHOD_FLAGS = new Set(['m', 'method']);
const AZ_REST_URL_FLAGS = new Set(['u', 'url', 'uri']);
const AZ_MODE_FLAGS = new Set(['m', 'mode']);
const AZ_STACK_ACTION_FLAGS = new Set(['action-on-unmanage']);

// Programs that build another command's arguments from stdin or a list: xargs, GNU parallel and look-alikes.
// Their stdin is invisible here, so dispatching to a protected CLI is denied outright.
const DISPATCHERS = new Set(['xargs', 'parallel', 'rush', 'gargs']);
// Dispatcher options known to take a value (xargs, GNU/BSD xargs, GNU parallel, rush). An option
// not listed here or in DISPATCH_NO_VALUE_FLAGS is assumed to take one, so its value cannot hide the program.
const DISPATCH_VALUE_FLAGS = new Set([
  'I', 'i', 'J', 'n', 'L', 'l', 'P', 'd', 'a', 'E', 'e', 's', 'R', 'S', 'j', 'N', 'W',
  'max-args', 'max-procs', 'max-lines', 'max-chars', 'delimiter', 'arg-file', 'replace', 'eof', 'jobs', 'sshlogin', 'colsep', 'results',
  'wd', 'workdir', 'tmpdir', 'tempdir', 'joblog', 'timeout', 'retries', 'delay', 'halt', 'env', 'sshloginfile', 'slf',
  'basefile', 'bf', 'tagstring', 'tag-string', 'load', 'memfree', 'nice', 'rpl', 'header', 'limit', 'process-slot-var',
]);
const DISPATCH_NO_VALUE_FLAGS = new Set([
  '0', 'r', 't', 'p', 'x', 'X', 'm', 'q', 'k',
  'null', 'no-run-if-empty', 'verbose', 'interactive', 'exit', 'open-tty', 'show-limits', 'keep-order', 'ungroup',
  'line-buffer', 'lb', 'tag', 'dry-run', 'progress', 'bar', 'eta', 'quote', 'pipe', 'nonall', 'onall',
]);
const DISPATCH_WRAPPERS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'time', 'nohup', 'nice', 'stdbuf', 'builtin']);
// Programs that never run another program. A dispatcher running one of these may mention a protected CLI
// as plain data (`xargs grep -n terraform`); any other program counts as dispatching it.
const LEAF_PROGRAMS = new Set([
  'echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'cat', 'ls', 'cp', 'mv', 'rm', 'mkdir', 'rmdir', 'touch', 'wc',
  'head', 'tail', 'sort', 'uniq', 'cut', 'tr', 'basename', 'dirname', 'stat', 'file', 'chmod', 'chown', 'ln', 'du',
  'md5sum', 'sha1sum', 'sha256sum', 'realpath', 'readlink', 'true', 'false', 'write-host', 'write-output',
]);
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const SHELL_INTERPRETERS = new Set([...POSIX_SHELLS, 'pwsh', 'powershell', 'cmd']);
// pwsh/powershell options whose next token is a value, not the command.
const PWSH_VALUE_FLAGS = new Set([
  'executionpolicy', 'ep', 'ex', 'workingdirectory', 'wd', 'wo', 'outputformat', 'of', 'o', 'inputformat', 'if', 'in',
  'windowstyle', 'w', 'configurationname', 'config', 'settingsfile', 'settings', 'version', 'v', 'psconsolefile',
  'custompipename', 'encodedcommand', 'e', 'ec', 'encodedarguments', 'ea',
]);
// pwsh binds any prefix of a parameter name (`-enco`, `-encodedc`) and `-ec` is the alias; the `ex...`
// prefixes belong to -ExecutionPolicy and are not encoded. `-e` alone is pwsh's documented alias.
const ENCODED_COMMAND = 'encodedcommand';
const PWSH_ENCODED_FLAGS = new Set([...Array.from(ENCODED_COMMAND, (_, i) => ENCODED_COMMAND.slice(0, i + 1)), 'ec']);
const ENCODED_FLAG_SEARCH = new RegExp(
  `(?<!\\w)[-/\\u2013\\u2014\\u2015](?:${[...PWSH_ENCODED_FLAGS].sort((a, b) => b.length - a.length).join('|')})(?![a-z])`,
);
// Options that take no value, and the options that end pwsh's own option parsing: what follows -File
// or -Command belongs to the script or the command, not to pwsh.
const PWSH_SWITCHES = ['noprofile', 'nologo', 'noninteractive', 'noexit', 'sta', 'mta', 'login', 'l'];
const PWSH_STOP_OPTIONS = ['command', 'commandwithargs', 'cwa', 'file'];

// Run-time expansions in cmd: `%VAR%` and `!VAR!` (delayed expansion, /v:on) including the substring and
// replacement modifiers (`!VAR:~0,9!`, `%VAR:old=new%`), `%i`/`%%i` for-loop variables, and, conservatively,
// any token that starts with `%` or `!` followed by more text (`%~dp0`, `%1`, `!a b!` split by the lexer).
const CMD_EXPANSION = /%[^%\s]+%|(?<![\w%])%%?[A-Za-z](?![\w%])|![^!\s]+!|^[!%](?=[^\s!%])/;
// Characters that make a preceding `$` a variable or substitution ($x, ${x}, $(x), $?, $@, $1).
const EXPANSION_START = /[A-Za-z_{(?@*#!0-9]/;

function isProtectedName(name) {
  return TERRAFORM_EXES.has(name) || TERRAGRUNT_EXES.has(name) || name === 'az' || name === 'azd';
}

function deny(reason) {
  return { deny: true, reason };
}

const ALLOW = Object.freeze({ deny: false });

// Splits a command string into statements of tokens. Statements break on
// newlines, ; & | ( ) { } < > and backticks. Quotes are removed (adjacent quoted
// and unquoted parts concatenate, as in a shell); a token remembers whether any
// part of it was quoted. A token whose text is produced at run time ($var, ${...},
// $(...), a backtick, @splat, %VAR%, !VAR!) is marked `dynamic`, and `prefix` is the
// lowercased literal text before the first such part, so callers can tell a value
// (`-chdir=$DIR`, prefix `-chdir=`) from a computed word (`$ACTION`, prefix empty).
// Options pick one reading of ambiguous syntax:
//   strip: backtick and caret are PowerShell/cmd escapes and are dropped.
//   bash:  a backslash escapes the next character (terra\form is terraform).
//   flat:  ( ) { } only separate tokens, so &('terraform') destroy reads as one command.
function lex(command, options = {}) {
  const { strip: stripMode = false, bash: bashMode = false, flat: flatMode = false } =
    typeof options === 'boolean' ? { strip: options } : options;
  const statements = [];
  let tokens = [];
  let text = '';
  let quoted = false;
  let quote = null;
  let dynamicAt = -1;

  const markDynamic = () => {
    if (dynamicAt === -1) {
      dynamicAt = text.length;
    }
  };
  const endToken = () => {
    if (text.length > 0) {
      const token = { text, quoted };
      const expansion = CMD_EXPANSION.exec(text);
      const at = expansion && (dynamicAt === -1 || expansion.index < dynamicAt) ? expansion.index : dynamicAt;
      if (at !== -1) {
        token.dynamic = true;
        token.prefix = text.slice(0, at).toLowerCase();
      }
      tokens.push(token);
    }
    text = '';
    quoted = false;
    dynamicAt = -1;
  };
  const endStatement = () => {
    endToken();
    if (tokens.length > 0) {
      statements.push(tokens);
    }
    tokens = [];
  };

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];

    if (quote) {
      if (quote === '"' && ch === '$' && next !== undefined && EXPANSION_START.test(next)) {
        markDynamic();
      } else if (quote === '"' && ch === '`' && !stripMode) {
        markDynamic();
      }
      if (quote === '"' && ch === '\\' && next === '"') {
        text += '"';
        i += 1;
      } else if (quote === '"' && ch === '`' && next !== undefined && '"`$'.includes(next)) {
        text += next;
        i += 1;
      } else if (bashMode && quote === '"' && ch === '\\' && next !== undefined && '\\$`'.includes(next)) {
        text += next;
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        text += ch;
      }
      continue;
    }

    const isContinuation = next === '\n' || (next === '\r' && command[i + 2] === '\n');
    if ((ch === '\\' || (stripMode && (ch === '`' || ch === '^'))) && isContinuation) {
      i += next === '\r' ? 2 : 1;
      continue;
    }
    if (stripMode && (ch === '`' || ch === '^')) {
      continue;
    }

    if (bashMode && ch === '\\' && next !== undefined) {
      text += next;
      i += 1;
    } else if (ch === '`') {
      // Command substitution: the output becomes arguments of the statement being built.
      endToken();
      tokens.push({ text: '`', quoted: false, dynamic: true, prefix: '' });
      endStatement();
    } else if (ch === '\'' || ch === '"') {
      if (text.endsWith('$')) {
        text = text.slice(0, -1);
      }
      quote = ch;
      quoted = true;
    } else if (ch === '{' && next === '}') {
      // `{}` is a literal word (xargs -I {}, find -exec ... {}), not a group.
      text += '{}';
      i += 1;
    } else if (flatMode && '(){}'.includes(ch)) {
      endToken();
    } else if (ch === '\n' || ch === '\r' || STATEMENT_BREAKS.has(ch)) {
      endStatement();
    } else if (/\s/.test(ch)) {
      endToken();
    } else {
      if (ch === '$' && next !== undefined && EXPANSION_START.test(next)) {
        markDynamic();
      } else if (ch === '@' && text === '' && next !== undefined && /[A-Za-z_(]/.test(next)) {
        markDynamic();
      }
      text += ch;
    }
  }

  if (quote) {
    throw new Error('unterminated quote');
  }
  endStatement();
  return statements;
}

// Executable name as the OS would resolve it: no path, no extension, lowercase. A container image
// reference (`registry:5000/hashicorp/terraform:1.9@sha256:...`) is reduced to its repository basename:
// the digest (`@...`) and then the tag (`:...`) are cut off the last path segment.
function exeName(value) {
  const last = value.split(/[\\/]/).filter(Boolean).pop() || '';
  const noDigest = last.includes('@') ? last.slice(0, last.indexOf('@')) : last;
  const noTag = noDigest.includes(':') ? noDigest.slice(0, noDigest.indexOf(':')) : noDigest;
  return noTag.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1|sh)$/, '');
}

// python, python3, python3.12, python3.13t, python3.13d, python3-dbg, python3.13-dbg (Debian/Ubuntu debug builds),
// pythonw, py, pyw, pypy3 (path and .exe are already stripped by exeName). `python3-config` is not an interpreter.
function isPythonName(name) {
  return /^(?:py(?:thon)?w?|pypy)(?:\d+(?:\.\d+)*[a-z]{0,2})?(?:-dbg)?$/.test(name);
}

function positionalTokens(args, valueFlags, assumeValue) {
  const result = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i].text;
    if (arg.startsWith('-')) {
      const name = arg.replace(/^-+/, '').split('=')[0].toLowerCase();
      if (!arg.includes('=') && (assumeValue || valueFlags.has(name))) {
        i += 1;
      }
      continue;
    }
    result.push({ text: arg.toLowerCase(), dynamic: args[i].dynamic === true, prefix: args[i].prefix || '' });
  }
  return result;
}

function positionals(args, valueFlags, assumeValue) {
  return positionalTokens(args, valueFlags, assumeValue).map((token) => token.text);
}

// A flag's value is ambiguous without a full CLI grammar, so check both the
// "known value flags only" and "every flag takes a value" readings.
function positionalVariants(args, valueFlags) {
  return [positionalTokens(args, valueFlags, false), positionalTokens(args, valueFlags, true)];
}

// Can this positional be `word` once any runtime-generated part is filled in?
function canBe(token, word) {
  return token.dynamic ? word.startsWith(token.prefix) : token.text === word;
}

const DYNAMIC_REASON =
  ' A runtime-generated argument ($VAR, ${...}, $(...), backticks, %VAR%, !VAR!, !VAR:~0,9!) could be the destructive word, so it is blocked; ' +
  'spell the subcommand out (variables are fine as flag values, e.g. -var name=$X).';

// A computed token that can become the subcommand or a -destroy flag. Variables in a value
// position (`-var name=$X`, `-chdir=$DIR`, `-out $PLAN`) cannot, and stay allowed.
function evaluateTerraformDynamic(args) {
  let subcommand = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.dynamic) {
      // `$DIR/tfplan` after apply is a plan path: it can never read as destroy or -destroy.
      if (/^[^=]*tfplan$/i.test(arg.text)) {
        continue;
      }
      const prefix = arg.prefix;
      if (subcommand === null && 'destroy'.startsWith(prefix)) {
        return deny(`Blocked Terraform/OpenTofu: the subcommand is generated at run time and could be destroy.${DYNAMIC_REASON}`);
      }
      if (
        (subcommand === null || TERRAFORM_DESTROY_FLAG_SUBCOMMANDS.has(subcommand)) &&
        ('-destroy'.startsWith(prefix) || '--destroy'.startsWith(prefix))
      ) {
        return deny(`Blocked Terraform/OpenTofu: an argument is generated at run time and could be -destroy.${DYNAMIC_REASON}`);
      }
      if (subcommand === null && !prefix.startsWith('-')) {
        subcommand = 'plan'.startsWith(prefix) ? 'plan' : 'apply'.startsWith(prefix) ? 'apply' : '?';
      }
      continue;
    }
    const text = arg.text.toLowerCase();
    if (text.startsWith('-')) {
      if (!text.includes('=') && TERRAFORM_DYNAMIC_VALUE_FLAGS.has(text.replace(/^-+/, ''))) {
        i += 1;
      }
    } else if (subcommand === null) {
      subcommand = text;
    }
  }
  return ALLOW;
}

function evaluateTerraform(args) {
  for (const { text } of args) {
    const match = /^--?destroy(?:=(.*))?$/i.exec(text);
    if (match && !(match[1] !== undefined && /^(false|f|0)$/i.test(match[1]))) {
      return deny('Blocked Terraform/OpenTofu -destroy flag. Destroying infrastructure is human-only (guardrail 9).');
    }
  }

  if (args.some((arg) => arg.dynamic)) {
    const dynamic = evaluateTerraformDynamic(args);
    if (dynamic.deny) {
      return dynamic;
    }
  }

  let subIndex = -1;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i].text.toLowerCase();
    if (arg === '-chdir') {
      i += 1;
    } else if (!arg.startsWith('-')) {
      subIndex = i;
      break;
    }
  }
  if (subIndex === -1) {
    return ALLOW;
  }

  const subcommand = args[subIndex].text.toLowerCase();
  if (subcommand === 'destroy') {
    return deny('Blocked Terraform/OpenTofu destroy. Destroying infrastructure is human-only (guardrail 9).');
  }
  if (subcommand === 'apply') {
    const hasPlan = positionals(args.slice(subIndex + 1), TERRAFORM_VALUE_FLAGS, false).some((p) => {
      const base = p.split(/[\\/]/).filter(Boolean).pop() || '';
      return base === 'tfplan' || base.endsWith('.tfplan');
    });
    if (!hasPlan) {
      return deny('Blocked Terraform/OpenTofu apply without a saved plan file. Use `terraform plan -out tfplan` then `terraform apply tfplan`.');
    }
  }
  return ALLOW;
}

function findFlagValues(args, flagNames) {
  const values = [];
  for (let i = 0; i < args.length; i += 1) {
    const raw = args[i].text;
    if (!raw.startsWith('-')) {
      continue;
    }
    const trimmed = raw.replace(/^-+/, '');
    const [namePart, ...rest] = trimmed.split('=');
    const [name] = namePart.split(':');
    const lower = name.toLowerCase();
    if (!flagNames.has(lower)) {
      continue;
    }
    if (rest.length > 0) {
      values.push({ text: rest.join('=').toLowerCase(), dynamic: args[i].dynamic === true, prefix: args[i].prefix || '' });
      continue;
    }
    if (args[i + 1]) {
      values.push({ text: args[i + 1].text.toLowerCase(), dynamic: args[i + 1].dynamic === true, prefix: args[i + 1].prefix || '' });
      i += 1;
    } else {
      values.push({ text: '', dynamic: args[i].dynamic === true, prefix: args[i].prefix || '' });
    }
  }
  return values;
}

// A DELETE aimed at Azure Resource Manager at any scope: the management host (public and sovereign clouds),
// or an ARM-relative path (`az rest` resolves it against the ARM endpoint) for subscription, provider,
// management-group, tenant and resource-group paths. Linear: every alternative is anchored.
const ARM_HOST_URL = /^[a-z][a-z0-9+.-]*:\/\/management\.[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/;
const ARM_RELATIVE_PATH = /^\/*(?:subscriptions|providers|tenants|managementgroups|resourcegroups|resources)(?:[/?#]|$)/;

function isResourceDeleteTarget(value) {
  const url = value.trim();
  return ARM_HOST_URL.test(url) || ARM_RELATIVE_PATH.test(url) || /\/resourcegroups(?:\/|\?|$)|\/resources(?:\/|\?|$)/i.test(url);
}

// `az rest` parses options with argparse, which accepts a unique prefix of a long option (`--meth delete`)
// and a value attached to a short option (`-mdelete`).
function findAzRestFlagValues(args, longNames, shortNames) {
  const values = [];
  for (let i = 0; i < args.length; i += 1) {
    const raw = args[i].text;
    const make = (text, skip) => ({
      text: text.toLowerCase(),
      dynamic: args[i].dynamic === true,
      prefix: (args[i].prefix || '').slice(skip),
    });
    let matched = false;
    let attachedAt = -1;
    if (raw.startsWith('--')) {
      const eq = raw.indexOf('=');
      const name = raw.slice(2, eq === -1 ? raw.length : eq).toLowerCase();
      if (name && longNames.some((long) => long.startsWith(name))) {
        matched = true;
        attachedAt = eq === -1 ? -1 : eq + 1;
      }
    } else if (raw.startsWith('-') && raw.length > 1 && shortNames.has(raw[1].toLowerCase())) {
      matched = true;
      attachedAt = raw.length > 2 ? (raw[2] === '=' ? 3 : 2) : -1;
    }
    if (!matched) {
      continue;
    }
    if (attachedAt !== -1) {
      values.push(make(raw.slice(attachedAt), attachedAt));
    } else if (args[i + 1]) {
      values.push({ text: args[i + 1].text.toLowerCase(), dynamic: args[i + 1].dynamic === true, prefix: args[i + 1].prefix || '' });
      i += 1;
    } else {
      values.push(make('', 0));
    }
  }
  return values;
}

function evaluateAz(args) {
  const methods = [...findFlagValues(args, AZ_REST_METHOD_FLAGS), ...findAzRestFlagValues(args, ['method'], new Set(['m']))];
  const urls = [...findFlagValues(args, AZ_REST_URL_FLAGS), ...findAzRestFlagValues(args, ['url', 'uri'], new Set(['u']))];
  const modes = findFlagValues(args, AZ_MODE_FLAGS);
  const stackActions = findFlagValues(args, AZ_STACK_ACTION_FLAGS);

  for (const pos of positionalVariants(args, AZ_VALUE_FLAGS)) {
    const first = pos[0];
    if (first && canBe(first, 'deployment') && modes.some((mode) => canBe(mode, 'complete'))) {
      const dynamic = first.dynamic || modes.some((mode) => mode.dynamic);
      return deny(
        dynamic
          ? `Blocked Azure CLI: \`az deployment ... --mode Complete\` is generated at run time.${DYNAMIC_REASON}`
          : 'Blocked Azure CLI deployment in Complete mode. This can delete resources and is human-only (guardrail 9).',
      );
    }
    if (first && canBe(first, 'stack') && stackActions.some((action) => canBe(action, 'deleteall'))) {
      const dynamic = first.dynamic || stackActions.some((action) => action.dynamic);
      return deny(
        dynamic
          ? `Blocked Azure CLI: \`az stack ... --action-on-unmanage deleteAll\` is generated at run time.${DYNAMIC_REASON}`
          : 'Blocked Azure CLI stack action `--action-on-unmanage deleteAll`. Deleting unmanaged resources is human-only (guardrail 9).',
      );
    }
    if (first && canBe(first, 'rest') && methods.some((method) => canBe(method, 'delete'))) {
      const methodIsDynamic = methods.some((method) => method.dynamic);
      if (urls.some((url) => isResourceDeleteTarget(url.text))) {
        return deny(
          methodIsDynamic || urls.some((url) => url.dynamic)
            ? `Blocked Azure CLI: \`az rest --method delete\` against resources is generated at run time.${DYNAMIC_REASON}`
            : 'Blocked destructive Azure CLI command: az rest --method delete targeting an Azure Resource Manager path. Human-only (guardrail 9).',
        );
      }
      if (urls.some((url) => url.dynamic)) {
        return deny(`Blocked Azure CLI: \`az rest --method delete\` target is generated at run time and could delete resources.${DYNAMIC_REASON}`);
      }
    }

    for (let i = 0; i < pos.length; i += 1) {
      const nextToken = pos[i + 1];
      // A computed first word (`az $G delete`) is only suspicious at the start: later positionals are
      // usually flag values under the "unknown flags take no value" reading.
      const groupWord = pos[i].dynamic ? i === 0 && canBe(pos[i], 'group') : pos[i].text === 'group';
      const resourceWord = pos[i].dynamic ? i === 0 && canBe(pos[i], 'resource') : pos[i].text === 'resource';
      if (nextToken && groupWord && canBe(nextToken, 'delete')) {
        return deny(
          pos[i].dynamic || nextToken.dynamic
            ? `Blocked Azure CLI: a word of \`az group delete\` is generated at run time.${DYNAMIC_REASON}`
            : 'Blocked destructive Azure CLI command: az group delete. Human-only (guardrail 9).',
        );
      }
      if (nextToken && resourceWord && canBe(nextToken, 'delete')) {
        return deny(
          pos[i].dynamic || nextToken.dynamic
            ? `Blocked Azure CLI: a word of \`az resource delete\` is generated at run time.${DYNAMIC_REASON}`
            : 'Blocked destructive Azure CLI command: az resource delete. Human-only (guardrail 9).',
        );
      }
    }
    // A lone computed word (`az $ARGS`) can expand to several words, including `group delete` or `resource delete`.
    if (pos.length === 1 && pos[0].dynamic && (canBe(pos[0], 'group') || canBe(pos[0], 'resource'))) {
      return deny(`Blocked Azure CLI: the command is generated at run time and could be az group/resource delete.${DYNAMIC_REASON}`);
    }
  }
  return ALLOW;
}

// Terragrunt's own options (`--all`, `--non-interactive`, `--terragrunt-working-dir DIR`) start with `--`;
// everything else belongs to the Terraform command it runs. Options in the first set take a value; the
// second set are known switches. An option in neither set is read both ways (it takes a value, or it does not).
// Hand-kept: re-check against `terragrunt --help` whenever the pinned Terragrunt version changes.
const TERRAGRUNT_VALUE_FLAGS = new Set([
  'working-dir', 'config', 'tf-path', 'download-dir', 'source', 'source-map', 'iam-role', 'include-dir', 'exclude-dir',
  'queue-include-dir', 'queue-exclude-dir', 'parallelism', 'log-level', 'log-format', 'strict-control', 'experiment',
  'auth-provider-cmd', 'out-dir', 'json-out-dir',
]);
const TERRAGRUNT_SWITCH_FLAGS = new Set([
  'all', 'graph', 'non-interactive', 'no-color', 'no-auto-init', 'no-auto-retry', 'ignore-dependency-errors',
  'ignore-external-dependencies', 'include-external-dependencies', 'ignore-dependency-order', 'check', 'debug',
  'strict-mode', 'log-disable', 'log-show-abs-paths', 'backend-bootstrap',
]);
// Words that only select how Terragrunt runs the Terraform command that follows (`run-all`, `run --all`, `stack run`).
const TERRAGRUNT_RUNNER_WORDS = new Set(['run-all', 'run', 'stack']);
const TERRAGRUNT_LITERAL_DESTROY = new Set(['destroy', 'destroy-all']);

function terragruntFlagName(text) {
  return text.replace(/^-+/, '').split('=')[0].toLowerCase().replace(/^terragrunt-/, '');
}

// The arguments Terraform receives from a Terragrunt command line, in two readings of the options Terragrunt
// does not know: valueless, or taking the next word. Runner words and `--` are removed.
function terragruntForwardedArguments(args, unknownTakesValue) {
  const kept = [];
  for (let i = 0; i < args.length; i += 1) {
    const text = args[i].text;
    if (text === '--') {
      continue;
    }
    if (text.startsWith('--') && !/^--destroy(?:=|$)/i.test(text)) {
      const name = terragruntFlagName(text);
      const takesValue = TERRAGRUNT_VALUE_FLAGS.has(name) || (unknownTakesValue && !TERRAGRUNT_SWITCH_FLAGS.has(name));
      if (takesValue && !text.includes('=')) {
        i += 1;
      }
      continue;
    }
    kept.push(args[i]);
  }
  let first = 0;
  while (first < kept.length && !kept[first].dynamic && TERRAGRUNT_RUNNER_WORDS.has(kept[first].text.toLowerCase())) {
    first += 1;
  }
  return kept.slice(first);
}

function evaluateTerragrunt(args) {
  for (const pos of positionalVariants(args, new Set())) {
    const first = pos[0];
    const second = pos[1];
    if (first && [...TERRAGRUNT_LITERAL_DESTROY].some((word) => canBe(first, word))) {
      return deny(
        first.dynamic
          ? `Blocked Terragrunt: the subcommand is generated at run time and could be destroy.${DYNAMIC_REASON}`
          : 'Blocked destructive Terragrunt command: destroy. Destroying infrastructure is human-only (guardrail 9).',
      );
    }
    if (first && second && canBe(first, 'run-all') && canBe(second, 'destroy')) {
      return deny(
        first.dynamic || second.dynamic
          ? `Blocked Terragrunt: a word of \`run-all destroy\` is generated at run time.${DYNAMIC_REASON}`
          : 'Blocked destructive Terragrunt command: run-all destroy. Destroying infrastructure is human-only (guardrail 9).',
      );
    }
  }
  // Terragrunt forwards the Terraform command (`run --all destroy`, `run -- apply`, `stack run plan -destroy`),
  // so it gets the Terraform rules: destroy, -destroy, and apply without a saved plan.
  for (const unknownTakesValue of [false, true]) {
    const verdict = evaluateTerraform(terragruntForwardedArguments(args, unknownTakesValue));
    if (verdict.deny) {
      return deny(`Blocked Terragrunt command that runs Terraform. ${verdict.reason}`);
    }
  }
  return ALLOW;
}

// `python -m MODULE`, including the forms Python's own option parser accepts: `-mMODULE`, and `-m` at the
// end of a cluster of argument-less flags (`-Im`, `-um`, `-Em`).
const PYTHON_MODULE_FLAG = /^-[bBdEhiIOPqRsSuvVx]*m(.*)$/;
const AZURE_CLI_MODULE = /^azure\.cli(?:\.__main__)?$/;

// Azure CLI words that make a command destructive, wherever they sit. Used when the program (the Python module)
// is computed and the arguments cannot be tied to a command grammar.
function mentionsAzDestructiveWords(tokens) {
  const words = tokens
    .map((token) => token.text.toLowerCase())
    .join(' ')
    .split(/[\s=,;:'"`(){}[\]|&<>]+/)
    .map((word) => word.replace(/^-+/, ''))
    .filter(Boolean);
  const has = (word) => words.includes(word);
  return (
    (has('group') && has('delete')) ||
    (has('resource') && has('delete')) ||
    (has('mode') && has('complete')) ||
    (has('action-on-unmanage') && has('deleteall')) ||
    (has('rest') && has('delete') && tokens.some((token) => isResourceDeleteTarget(token.text)))
  );
}

// Azure CLI run as a module of any Python launcher spelling. A module that is computed at run time
// (`python -m $MOD group delete`) could be azure.cli, so it is judged as if it were.
function evaluatePythonAzureCli(args) {
  let judgedDynamic = false;
  for (let i = 0; i < args.length; i += 1) {
    const text = args[i].text.toLowerCase();
    const attached = PYTHON_MODULE_FLAG.exec(text);
    const separate = text === '--module' || (attached !== null && attached[1] === '');
    const module = separate ? args[i + 1] : attached !== null ? args[i] : undefined;
    if (!module) {
      continue;
    }
    const moduleText = separate ? module.text.toLowerCase() : attached[1].replace(/^=/, '');
    const rest = () => args.slice(separate ? i + 2 : i + 1);
    if (AZURE_CLI_MODULE.test(moduleText)) {
      return evaluateAz(rest());
    }
    // Judged once: later computed modules see a suffix of the same arguments, which keeps the scan linear.
    if (module.dynamic && !judgedDynamic) {
      judgedDynamic = true;
      const following = rest();
      const verdict = evaluateAz(following);
      if (verdict.deny || mentionsAzDestructiveWords(following)) {
        return deny(
          'the module after -m is generated at run time and could be azure.cli, and the arguments are destructive Azure CLI arguments. ' +
          'Spell the module out (guardrail 9).',
        );
      }
    }
  }
  return ALLOW;
}

function evaluateAzd(args) {
  for (const pos of positionalVariants(args, AZD_VALUE_FLAGS)) {
    if (pos[0] && canBe(pos[0], 'down')) {
      return deny(
        pos[0].dynamic
          ? `Blocked Azure Developer CLI: the command is generated at run time and could be azd down.${DYNAMIC_REASON}`
          : 'Blocked destructive Azure Developer CLI command: azd down. Human-only (guardrail 9).',
      );
    }
  }
  return ALLOW;
}

// Does this dispatcher option consume the next word? Inside a wrapper (sudo -u user, env -u NAME) any
// option may, since their grammars differ; for the dispatcher itself unknown options are assumed to.
function dispatchFlagTakesValue(text, inDispatcher) {
  if (text === '--' || text.includes('=')) {
    return false;
  }
  if (!inDispatcher) {
    return true;
  }
  const name = text.replace(/^-+/, '');
  if (DISPATCH_VALUE_FLAGS.has(name)) {
    return true;
  }
  if (DISPATCH_NO_VALUE_FLAGS.has(name)) {
    return false;
  }
  if (!text.startsWith('--') && name.length > 1) {
    // `-n1`, `-I{}`, `-P4` carry their value; `-0r` clusters value-less switches.
    if (DISPATCH_VALUE_FLAGS.has(name[0]) || [...name].every((c) => DISPATCH_NO_VALUE_FLAGS.has(c))) {
      return false;
    }
  }
  return true;
}

// Does any word from `from` up to the next dispatcher name a protected CLI (also inside a quoted script)?
function namesProtectedCli(tokens, exes, from) {
  for (let m = from; m < tokens.length && !DISPATCHERS.has(exes[m]); m += 1) {
    if (tokens[m].text.split(/[\s;&|(){}<>`$"'=,]+/).some((word) => isProtectedName(exeName(word)))) {
      return true;
    }
  }
  return false;
}

// The string xargs/parallel substitute stdin into: -I R, -J R, -iR, --replace=R, or the {} / % defaults.
function replaceStringOf(text, next) {
  const m = /^(?:-([IJi])(.*)|--replace(?:=(.*))?)$/.exec(text);
  if (!m) {
    return null;
  }
  const attached = m[1] ? m[2] : m[3];
  if (attached) {
    return attached;
  }
  return m[1] === 'i' || (!m[1] && m[3] === undefined) ? '{}' : next ? next.text : null;
}

// Stdin supplies the program itself: `xargs -I{} {} ...`, or the first word of `sh -c '{} ...'`.
function isPlaceholderWord(word, replace) {
  return /[{%]/.test(word) || (replace !== null && replace !== '' && word.includes(replace));
}

function shellCodeStartsWithPlaceholder(tokens, exes, from, replace) {
  for (let m = from; m < tokens.length && !DISPATCHERS.has(exes[m]); m += 1) {
    if (/^(?:-[a-z]*c[a-z]*|\/[ckr]|-command)$/i.test(tokens[m].text) && tokens[m + 1]) {
      const first = tokens[m + 1].text.trim().split(/[\s;&|()]+/)[0];
      return isPlaceholderWord(first, replace);
    }
  }
  return false;
}

// Is a protected CLI (terraform, tofu, terragrunt, az, azd) the program a dispatcher runs, or could it be? Walks past
// the dispatcher's options, wrappers (sudo, env, nice ...) and their options. A word that may be an option's
// value is skipped, never taken as the program. Once the program is found, only a leaf program (echo, grep ...)
// is allowed to mention a protected CLI; any other program (a shell, timeout, an unknown wrapper) is denied
// if a protected CLI is named anywhere after it, and a program (or shell code) that starts with the
// replacement string is denied because stdin chooses it. Each walk stops at the next dispatcher, so the scan is linear.
function dispatchesProtectedCli(tokens, exes, start) {
  let inDispatcher = true;
  let valueSlot = false;
  let replace = null;
  for (let k = start + 1; k < tokens.length && !DISPATCHERS.has(exes[k]); k += 1) {
    if (isProtectedName(exes[k])) {
      return true;
    }
    const text = tokens[k].text;
    const maybeValue = valueSlot;
    valueSlot = false;
    if (text.startsWith('-') && text !== '-') {
      valueSlot = dispatchFlagTakesValue(text, inDispatcher);
      if (inDispatcher) {
        replace = replaceStringOf(text, tokens[k + 1]) ?? replace;
      }
      continue;
    }
    if (DISPATCH_WRAPPERS.has(exes[k])) {
      inDispatcher = false;
      continue;
    }
    // In `xargs -i sh -c ...` the shell is the command even though it sits in a value slot.
    if ((maybeValue && !SHELL_INTERPRETERS.has(exes[k])) || isAssignmentWord(text)) {
      continue;
    }
    if (isPlaceholderWord(text, replace)) {
      return true;
    }
    if (SHELL_INTERPRETERS.has(exes[k]) && shellCodeStartsWithPlaceholder(tokens, exes, k + 1, replace)) {
      return true;
    }
    return LEAF_PROGRAMS.has(exes[k]) ? false : namesProtectedCli(tokens, exes, k + 1);
  }
  return false;
}

const POSIX_COMMAND_FLAG = /^-[a-z]*c[a-z]*$/i;
// su -c, flock -c, runuser -c, script -c ...: the next word is a command string (but not terraform -chdir).
const WRAPPER_COMMAND_FLAG = /^(?:-[a-z]?c|--command)$/i;

// The shell that will parse a quoted argument: the nearest interpreter or eval before it, a `-c` option
// (su -c, flock -c ...), or plain text when the string is just data for an ordinary program.
function shellOf(exe) {
  if (POSIX_SHELLS.has(exe) || exe === 'eval') {
    return 'bash';
  }
  if (exe === 'pwsh' || exe === 'powershell' || exe === 'invoke-expression' || exe === 'iex') {
    return 'powershell';
  }
  return exe === 'cmd' ? 'cmd' : null;
}

// A pwsh option: `-Name`, `--Name`, `/Name` (also with a typographic dash, which PowerShell accepts), optionally
// `:value`/`=value` attached. A `/` path (`/usr/bin/x.ps1`) is not an option.
const PWSH_OPTION = /^(?:[-\u2013\u2014\u2015]+|\/)([A-Za-z?][\w?-]*)([:=].*)?$/s;

// Does pwsh get an encoded command through the options it parses itself? Parsing ends at -File/-Command
// (what follows belongs to the script or the command) and at the first word that is not an option or an option's value.
// An option not known to be a switch is assumed to take the next word, so a value is never mistaken for the script.
// The scan is a single pass over the words that belong to this pwsh.
function hasPowerShellEncodedFlag(args) {
  let expectValue = false;
  for (const arg of args) {
    // The calling PowerShell consumes the stop-parsing token `--%` and passes the rest on to pwsh as ordinary
    // arguments, so it is skipped rather than read as the first non-option word.
    if (arg.text === '--%') {
      continue;
    }
    const option = PWSH_OPTION.exec(arg.text);
    if (!option) {
      if (!expectValue) {
        return false;
      }
      expectValue = false;
      continue;
    }
    const name = option[1].toLowerCase();
    if (PWSH_ENCODED_FLAGS.has(name)) {
      return true;
    }
    if (PWSH_STOP_OPTIONS.some((stop) => stop.startsWith(name))) {
      return false;
    }
    expectValue = option[2] === undefined && !PWSH_SWITCHES.some((flag) => flag.startsWith(name));
  }
  return false;
}

// Start-Process parameters: canonical name -> how it consumes arguments. PowerShell binds any unambiguous
// prefix of a parameter or alias, case-insensitively (`-File`, `-Arg`, `-ArgumentL`).
const START_PROCESS_PARAMS = {
  filepath: 'target', argumentlist: 'arguments',
  credential: 'value', workingdirectory: 'value', redirectstandarderror: 'value', redirectstandardinput: 'value',
  redirectstandardoutput: 'value', verb: 'value', windowstyle: 'value',
  loaduserprofile: 'switch', nonewwindow: 'switch', passthru: 'switch', wait: 'switch', usenewenvironment: 'switch',
  // Common parameters.
  verbose: 'switch', debug: 'switch', whatif: 'switch', confirm: 'switch',
  erroraction: 'value', warningaction: 'value', informationaction: 'value', progressaction: 'value',
  errorvariable: 'value', warningvariable: 'value', informationvariable: 'value', outvariable: 'value',
  outbuffer: 'value', pipelinevariable: 'value',
};
const START_PROCESS_NAMES = new Map([
  ...Object.keys(START_PROCESS_PARAMS).map((name) => [name, name]),
  ['args', 'argumentlist'], ['path', 'filepath'], ['pspath', 'filepath'],
  ['ea', 'erroraction'], ['wa', 'warningaction'], ['infa', 'informationaction'], ['proga', 'progressaction'],
  ['ev', 'errorvariable'], ['wv', 'warningvariable'], ['iv', 'informationvariable'], ['ov', 'outvariable'],
  ['ob', 'outbuffer'], ['pv', 'pipelinevariable'], ['wi', 'whatif'], ['cf', 'confirm'], ['vb', 'verbose'], ['db', 'debug'],
]);

function resolveStartProcessParam(name) {
  const lower = name.toLowerCase();
  if (START_PROCESS_NAMES.has(lower)) {
    return START_PROCESS_NAMES.get(lower);
  }
  const matches = new Set();
  for (const [candidate, canonical] of START_PROCESS_NAMES) {
    if (lower !== '' && candidate.startsWith(lower)) {
      matches.add(canonical);
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}

// Reads one Start-Process invocation (tokens from..to): the program and the words passed to it, from
// named parameters (also abbreviated, or `-Name:value`) and positional ones (FilePath, then ArgumentList).
// `complete` is false when anything could not be bound with certainty, in which case the caller must not
// treat the program as handled. `computed` is true when the program or one of its words is generated at run
// time: the words are then evaluated from `argumentSources` (the original tokens, each from `offset`) so that
// their computed parts survive, instead of being flattened into text.
function analyzeStartProcess(tokens, from, to) {
  let complete = true;
  let target = null;
  let targetIndex = -1;
  let targetSource = null;
  let targetBound = false;
  let argumentsBound = false;
  let arrayUsed = false;
  let computed = false;
  const argumentWords = [];
  const argumentSources = [];
  const positional = [];
  const addArguments = (token, offset) => {
    argumentWords.push(...splitArgumentWords(token.text.slice(offset)));
    argumentSources.push({ token, offset });
    computed = computed || isComputedToken(token);
  };

  for (let j = from; j < to; j += 1) {
    const current = tokens[j];
    // A quoted word is a value, even when it starts with a dash (`'-chdir=x'`).
    if (current.quoted || !current.text.startsWith('-') || current.text === '-') {
      positional.push(j);
      continue;
    }
    const body = current.text.slice(1);
    const colon = body.indexOf(':');
    const canonical = resolveStartProcessParam(colon === -1 ? body : body.slice(0, colon));
    if (canonical === null) {
      complete = false;
      continue;
    }
    const kind = START_PROCESS_PARAMS[canonical];
    if (kind === 'switch') {
      continue;
    }

    let value = colon === -1 ? '' : body.slice(colon + 1);
    let valueIndex = -1;
    let valueToken = current;
    let valueOffset = colon === -1 ? 0 : colon + 2;
    if (value === '') {
      if (j + 1 >= to) {
        complete = false;
        continue;
      }
      j += 1;
      valueIndex = j;
      valueToken = tokens[j];
      valueOffset = 0;
      value = tokens[j].text;
    }
    if (kind === 'target') {
      complete = complete && !targetBound;
      targetBound = true;
      target = value;
      targetIndex = valueIndex;
      targetSource = { token: valueToken, offset: valueOffset };
      computed = computed || isComputedToken(valueToken);
    } else if (kind === 'arguments') {
      complete = complete && !argumentsBound;
      argumentsBound = true;
      if (value === '@' && valueIndex !== -1) {
        // @( ... ): the parentheses are gone by now, so the words up to the next parameter are the array.
        // The `@` itself is marked computed by the lexer (splatting), but it only opens the array.
        arrayUsed = true;
        while (j + 1 < to && (tokens[j + 1].quoted || !tokens[j + 1].text.startsWith('-'))) {
          j += 1;
          addArguments(tokens[j], 0);
        }
      } else {
        addArguments(valueToken, valueOffset);
      }
    }
  }

  let next = 0;
  if (!targetBound && next < positional.length) {
    targetIndex = positional[next];
    target = tokens[targetIndex].text;
    targetSource = { token: tokens[targetIndex], offset: 0 };
    computed = computed || isComputedToken(tokens[targetIndex]);
    next += 1;
  }
  for (; next < positional.length; next += 1) {
    addArguments(tokens[positional[next]], 0);
  }
  // `-ArgumentList @(...)` swallows a program written after the array, so none is known.
  if (arrayUsed && target === null) {
    complete = false;
  }
  return { complete, computed, target, targetIndex, targetSource, argumentWords, argumentSources };
}

function splitArgumentWords(text) {
  return text.split(',').map((word) => word.trim()).filter(Boolean);
}

// A lone `@` is how the lexer shows the opening of `@( ... )`; it is not a computed word.
function isComputedToken(token) {
  return token.dynamic === true && token.text !== '@';
}

// The words of a token from `offset`, split at commas and whitespace like the argument list they form. The
// computed part of the token stays marked: a word that holds or follows it is computed, and its `prefix` is
// the literal text before the computed part.
function wordsOfSource({ token, offset }) {
  const text = token.text.slice(offset);
  const computedAt = isComputedToken(token) ? Math.max(token.prefix.length - offset, 0) : -1;
  const words = [];
  for (const match of text.matchAll(/[^,\s]+/g)) {
    const word = { text: match[0], quoted: false };
    if (computedAt !== -1 && match.index + match[0].length > computedAt) {
      word.dynamic = true;
      word.prefix = text.slice(match.index, Math.max(computedAt, match.index)).toLowerCase();
    }
    words.push(word);
  }
  return words;
}

// Does any word of tokens[from..to] name a protected program (or a Python launcher that could run Azure CLI)?
function segmentNamesProgram(tokens, from, to) {
  for (let k = from; k < to; k += 1) {
    if (
      tokens[k].text.split(/[\s,;&|(){}<>`$"'=]+/).some((word) => {
        const name = exeName(word);
        return isProtectedName(name) || isPythonName(name);
      })
    ) {
      return true;
    }
  }
  return false;
}

function evaluateStatement(tokens, depth) {
  const exes = tokens.map((token) => (token.text.startsWith('-') ? '' : exeName(token.text)));
  // codeShell: the shell that will parse a quoted argument as code; 'text' while it is only data.
  let interpreter = null;
  let codeShell = 'text';
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const lowerText = token.text.toLowerCase();
    if (lowerText.includes('remove-azresourcegroup')) {
      return deny('Blocked destructive PowerShell command: Remove-AzResourceGroup. Human-only (guardrail 9).');
    }
    if (/\bremove-azresource\b/i.test(lowerText)) {
      return deny('Blocked destructive PowerShell command: Remove-AzResource. Human-only (guardrail 9).');
    }
    // A quoted token with spaces or shell syntax may itself be a command (bash -c "...", $(...)).
    if (token.quoted && /[\s;&|(){}<>`$!%]/.test(token.text)) {
      const nested = evaluateCommand(token.text, depth + 1, codeShell);
      if (nested.deny) {
        return nested;
      }
    }
    const exeShell = shellOf(exes[i]);
    if (exeShell) {
      interpreter = exeShell;
      // pwsh/powershell/cmd treat their remaining words as a command; eval and iex run their argument.
      if (exeShell !== 'bash' || exes[i] === 'eval') {
        codeShell = exeShell;
      }
      if (exes[i] === 'pwsh' || exes[i] === 'powershell') {
        // Each pwsh owns the words up to the next one, keeping the scan linear.
        let end = i + 1;
        while (end < tokens.length && exes[end] !== 'pwsh' && exes[end] !== 'powershell') {
          end += 1;
        }
        if (hasPowerShellEncodedFlag(tokens.slice(i + 1, end))) {
          return deny(
            'Blocked PowerShell encoded command flag (-EncodedCommand or any abbreviation: -enc, -e, -ec ...). ' +
            'Encoded scripts are not allowed by this guard (guardrail 9).',
          );
        }
      }
    } else if (interpreter === 'bash' && POSIX_COMMAND_FLAG.test(token.text)) {
      codeShell = 'bash';
    } else if (codeShell === 'text' && WRAPPER_COMMAND_FLAG.test(token.text)) {
      codeShell = 'bash';
    }
  }

  const wrappedProgramIndexes = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    if (exes[i] !== 'start-process') {
      continue;
    }

    // Each Start-Process owns the tokens up to the next one, keeping the scan linear.
    let end = i + 1;
    while (end < tokens.length && exes[end] !== 'start-process') {
      end += 1;
    }
    const call = analyzeStartProcess(tokens, i + 1, end);
    if (!call.complete) {
      if (segmentNamesProgram(tokens, i + 1, end)) {
        return deny(
          'Blocked Start-Process: its parameters could not be fully analysed (unknown, ambiguous or computed parameter name) ' +
          'and it names a protected program (terraform, tofu, terragrunt, az, azd, python). Spell the parameters out in full (guardrail 9).',
        );
      }
      continue;
    }
    if (call.target === null) {
      continue;
    }

    // Skipped by the scan below only because its whole invocation is analysed here. A program or word
    // generated at run time is judged from the original tokens, and the scan below still sees the program too.
    if (call.computed) {
      const words = call.argumentSources.flatMap(wordsOfSource);
      const { token, offset } = call.targetSource;
      const program = { text: token.text.slice(offset), quoted: false };
      if (isComputedToken(token)) {
        program.dynamic = true;
        program.prefix = token.prefix.slice(offset);
      }
      const verdict = evaluateStatement([program, ...words], depth + 1);
      if (verdict.deny) {
        return deny(`Blocked Start-Process invocation: ${verdict.reason}`);
      }
      continue;
    }
    if (call.targetIndex !== -1) {
      wrappedProgramIndexes.add(call.targetIndex);
    }
    const synthetic = `${call.target} ${call.argumentWords.join(' ')}`.trim();
    const verdict = evaluateCommand(synthetic, depth + 1, null);
    if (verdict.deny) {
      return deny(`Blocked Start-Process invocation: ${verdict.reason}`);
    }
  }

  // Each executable occurrence owns the tokens up to the next one, keeping the scan linear.
  for (let i = 0; i < tokens.length; i += 1) {
    if (DISPATCHERS.has(exes[i]) && dispatchesProtectedCli(tokens, exes, i)) {
      return deny(
        `Blocked: ${exes[i]} could run a protected infrastructure CLI (terraform, tofu, terragrunt, az, azd), or a program chosen by stdin, ` +
        'with arguments read from stdin, which the hook cannot see. Run the command directly with its arguments spelled out (guardrail 9).',
      );
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    if (wrappedProgramIndexes.has(i)) {
      continue;
    }
    if (isPythonName(exes[i])) {
      let stop = i + 1;
      while (stop < tokens.length && !isPythonName(exes[stop]) && !isProtectedName(exes[stop])) {
        stop += 1;
      }
      const verdict = evaluatePythonAzureCli(tokens.slice(i + 1, stop));
      if (verdict.deny) {
        return deny(`Blocked Azure CLI via ${exes[i]} -m azure.cli: ${verdict.reason}`);
      }
      continue;
    }
    if (!isProtectedName(exes[i])) {
      continue;
    }
    let end = i + 1;
    while (end < tokens.length && !isProtectedName(exes[end])) {
      end += 1;
    }
    const args = tokens.slice(i + 1, end);
    let verdict;
    if (TERRAFORM_EXES.has(exes[i])) {
      verdict = evaluateTerraform(args);
    } else if (TERRAGRUNT_EXES.has(exes[i])) {
      verdict = evaluateTerragrunt(args);
    } else if (exes[i] === 'az') {
      verdict = evaluateAz(args);
    } else {
      verdict = evaluateAzd(args);
    }
    if (verdict.deny) {
      return verdict;
    }
  }
  return ALLOW;
}

// --- Dynamically generated command words -------------------------------------
// The executable itself may be computed: $(printf terraform), `echo az`, $X,
// ${X:-terraform}, & (gcm azd), . ('az'). The hook cannot know the result, so a
// dynamic word in command position followed by a destructive argument, or by
// another computed word that could be the action, is denied. So are computed
// strings handed to eval / Invoke-Expression / a shell's -c, and (in Bash and
// cmd, where a lone expansion runs as a command) a computed word on its own.

const COMMAND_PREFIXES = new Set([
  '&', '.', 'source', 'sudo', 'doas', 'env', 'command', 'exec', 'time', 'nohup', 'nice', 'xargs',
  'builtin', 'call', 'start', 'start-process', 'invoke-command', 'icm', 'stdbuf', 'timeout',
]);
// Bash keywords that run the next word as a command. `if (...) {` / `while (...)` is PowerShell syntax
// whose condition is an expression, so a keyword followed by a group is left to the literal checks.
const SHELL_KEYWORDS = new Set(['!', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'coproc']);
const EVALUATORS = new Set(['eval', 'invoke-expression', 'iex']);
// Literal words a computed argument could turn into (subcommands, -destroy, az group/resource delete, etc.).
const DESTRUCTIVE_WORDS = [
  'destroy', '-destroy', '--destroy', 'down', 'delete', 'group', 'resource', 'apply',
  'remove-azresourcegroup', 'remove-azresource', 'complete', 'deleteall', 'encodedcommand', 'enc',
];
const SCRIPTBLOCK_FROM_STRING =
  /(?:scriptblock\]\s*::\s*['"]?create['"]?|\.\s*['"]?(?:invokescript|newscriptblock)['"]?)\s*\(\s*(?!'[^'$]*'\s*\))/i;
const MAX_SCAN_STEPS = 2000000;

function closingIndex(text, start, open, close, budget) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    budget.steps += 1;
    if (budget.steps > MAX_SCAN_STEPS) {
      throw new Error('scan budget exceeded');
    }
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '\'' || ch === '"') {
      quote = ch;
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

// Splits on newline ; | && || and on a single & (kept as a call-operator token that
// starts the next statement). ( ) { } $( ) ${ } and `...` form one token, so
// `& ('az') group delete` is the tokens `&`, `('az')`, `group`, `delete`.
function scanStatements(command, budget) {
  const statements = [];
  let tokens = [];
  let token = null;

  const startToken = () => {
    if (!token) {
      token = { text: '', dynamic: false, prefix: '', inners: [] };
    }
    return token;
  };
  // `prefix` is the lowercased literal text before the first computed part, as in lex.
  const markDynamic = (current) => {
    if (!current.dynamic) {
      current.dynamic = true;
      current.prefix = current.text.toLowerCase();
    }
  };
  const endToken = () => {
    if (token && token.text.length > 0) {
      const expansion = CMD_EXPANSION.exec(token.text);
      if (expansion && (!token.dynamic || expansion.index < token.prefix.length)) {
        token.dynamic = true;
        token.prefix = token.text.slice(0, expansion.index).toLowerCase();
      }
      tokens.push(token);
    }
    token = null;
  };
  let piped = false;
  const endStatement = () => {
    endToken();
    if (tokens.length > 0) {
      tokens.piped = piped;
      statements.push(tokens);
    }
    tokens = [];
    piped = false;
  };
  const addGroup = (open, close, from, skip) => {
    const end = closingIndex(command, from, open, close, budget);
    const stop = end === -1 ? command.length : end;
    const inner = command.slice(from + skip, stop);
    const current = startToken();
    markDynamic(current);
    current.inners.push(inner);
    current.text += ` ${inner} `;
    return stop;
  };

  for (let i = 0; i < command.length; i += 1) {
    budget.steps += 1;
    const ch = command[i];
    const next = command[i + 1];

    if (ch === '\\' && (next === '\n' || (next === '\r' && command[i + 2] === '\n'))) {
      i += next === '\r' ? 2 : 1;
    } else if (ch === '\\' && next !== undefined) {
      startToken().text += next;
      i += 1;
    } else if (ch === '\'') {
      const end = command.indexOf('\'', i + 1);
      const stop = end === -1 ? command.length : end;
      startToken().text += command.slice(i + 1, stop);
      i = stop;
    } else if (ch === '"') {
      const current = startToken();
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j += 1) {
        budget.steps += 1;
        const c = command[j];
        const n = command[j + 1];
        if (c === '\\' && n !== undefined) {
          current.text += n;
          j += 1;
        } else if (c === '$' && n === '(') {
          j = addGroup('(', ')', j + 1, 1);
        } else if (c === '$' && n === '{') {
          j = addGroup('{', '}', j + 1, 1);
        } else if (c === '`' && command.indexOf('`', j + 1) !== -1) {
          const end = command.indexOf('`', j + 1);
          markDynamic(current);
          current.inners.push(command.slice(j + 1, end));
          current.text += ` ${command.slice(j + 1, end)} `;
          j = end;
        } else if (c === '$' && n !== undefined && /[A-Za-z_?@*#!0-9]/.test(n)) {
          markDynamic(current);
          current.text += c;
        } else {
          current.text += c;
        }
      }
      i = j;
    } else if (ch === '$' && next === '(') {
      i = addGroup('(', ')', i + 1, 1);
    } else if (ch === '$' && next === '{') {
      i = addGroup('{', '}', i + 1, 1);
    } else if (ch === '$' && next === '\'') {
      // ANSI-C quoting: the quote handler reads the body.
    } else if (ch === '$' && next !== undefined && /[A-Za-z_?@*#!0-9]/.test(next)) {
      const current = startToken();
      markDynamic(current);
      current.text += ch;
    } else if (ch === '`' && command.indexOf('`', i + 1) !== -1) {
      const end = command.indexOf('`', i + 1);
      const current = startToken();
      markDynamic(current);
      current.inners.push(command.slice(i + 1, end));
      current.text += ` ${command.slice(i + 1, end)} `;
      i = end;
    } else if (ch === '{' && next === '}') {
      startToken().text += '{}';
      i += 1;
    } else if (ch === '(' || ch === '{') {
      if (token && token.text === '.') {
        endToken();
      }
      const bare = !token || token.text === '';
      i = addGroup(ch, ch === '(' ? ')' : '}', i, 1);
      token.bareGroup = bare;
    } else if (ch === ')' || ch === '}') {
      endToken();
    } else if (ch === '&' && next === '&') {
      endStatement();
      i += 1;
    } else if (ch === '&') {
      endStatement();
      tokens.push({ text: '&', dynamic: false, prefix: '', inners: [] });
    } else if (ch === '|' && next === '|') {
      endStatement();
      i += 1;
    } else if (ch === '|') {
      endStatement();
      piped = true;
    } else if (ch === ';' || ch === '\n' || ch === '\r') {
      endStatement();
    } else if (/\s|[<>]/.test(ch)) {
      endToken();
    } else {
      if (ch === '@' && !token && next !== undefined && /[A-Za-z_(]/.test(next)) {
        // PowerShell splatting: @args and @(...) expand to several arguments.
        markDynamic(startToken());
      }
      startToken().text += ch;
    }
  }
  endStatement();
  return statements;
}

function isAssignmentWord(text) {
  return /^[A-Za-z_]\w*\+?=/.test(text) || /^\$[\w:{}.]+[+\-*/%]?=/.test(text);
}

function mentionsDestructiveArguments(tokens) {
  const words = tokens
    .map((token) => token.text.toLowerCase())
    .join(' ')
    .split(/[\s=,;:'"`(){}[\]|&<>\\]+/)
    .filter(Boolean);
  return (
    words.some((word) => /^-*destroy$/.test(word) || word === 'down' || word === 'remove-azresourcegroup' || word === 'remove-azresource') ||
    (words.includes('group') && words.includes('delete')) ||
    (words.includes('resource') && words.includes('delete')) ||
    (words.includes('mode') && words.includes('complete')) ||
    (words.includes('action-on-unmanage') && words.includes('deleteall')) ||
    words.includes('encodedcommand') ||
    words.includes('enc') ||
    // `-e` alone is too common as a flag of other programs, so only the longer forms count here.
    words.some((word) => word.length > 2 && ENCODED_FLAG_SEARCH.test(word))
  );
}

function couldBecomeDestructiveWord(token) {
  const prefix = token.prefix.trim();
  return DESTRUCTIVE_WORDS.some((word) => word.startsWith(prefix));
}

// The computed part starts the word: `$CMD`, "$CMD", $(...), `...`, %CMD%, !CMD!, @args.
function isComputedWord(token) {
  return token !== undefined && token.dynamic === true && token.prefix.trim() === '';
}

// Does this interpreter run a computed string as code? `bash -c "$CMD"`, `pwsh -Command $c`,
// `cmd /c %CMD%`, `bash <<< "$CMD"` / `bash "$SCRIPT"`, or a shell reading commands from a pipe.
// Strings that start with literal text (`bash -c "terraform $A"`) are parsed again as nested commands.
function interpreterRunsComputedCode(exe, args, piped) {
  for (let k = 0; k < args.length; k += 1) {
    const text = args[k].text.toLowerCase();
    if (exe === 'cmd') {
      if (/^\/[ckr]$/.test(text)) {
        return args[k + 1] ? isComputedWord(args[k + 1]) : piped;
      }
      if (text.startsWith('/')) {
        continue;
      }
      return false;
    }
    if (POSIX_SHELLS.has(exe)) {
      if (/^[-+]o$/i.test(text)) {
        k += 1;
        continue;
      }
      if (POSIX_COMMAND_FLAG.test(text)) {
        return args[k + 1] ? isComputedWord(args[k + 1]) || args[k + 1].text === '-' : true;
      }
      if (text === '-s' || text === '-') {
        return piped;
      }
      if (text.startsWith('-') || text.startsWith('+')) {
        continue;
      }
      return isComputedWord(args[k]);
    }
    // pwsh / powershell
    if (/^-(?:c(?:o(?:m(?:m(?:a(?:n(?:d(?:withargs)?)?)?)?)?)?)?|cwa|f(?:i(?:l(?:e)?)?)?)$/.test(text)) {
      const code = args[k + 1];
      return code ? isComputedWord(code) || code.text === '-' : piped;
    }
    if (text.startsWith('-')) {
      if (PWSH_VALUE_FLAGS.has(text.replace(/^-+/, '').split(':')[0]) && !text.includes(':')) {
        k += 1;
      }
      continue;
    }
    return isComputedWord(args[k]);
  }
  return piped;
}

// shell: 'bash', 'powershell', 'cmd', 'text' (a quoted string that is only data for an ordinary
// program) or null (unknown, treated like Bash except that a lone expansion is allowed).
function evaluateDynamicStatement(statement, shell) {
  const computedReason =
    'Blocked: both the command name and an argument are generated at run time ($VAR, $(...), backticks, %VAR%, !VAR!, @args), ' +
    'so the hook cannot tell whether they form a destructive command. Spell the executable and its subcommand out (guardrail 9).';
  let prefixed = false;
  let valueSlot = false;
  for (let i = 0; i < statement.length; i += 1) {
    const token = statement[i];
    const next = statement[i + 1];
    const word = exeName(token.text.trim());
    const maybeValue = valueSlot;
    valueSlot = false;
    if (isAssignmentWord(token.text)) {
      continue;
    }
    if (next && /^[+\-*/%]?=$/.test(next.text) && /^\$[\w:{}.]+$/.test(token.text)) {
      i += 1;
      continue;
    }
    if (!token.dynamic && EVALUATORS.has(word)) {
      const rest = statement.slice(i + 1);
      if (rest.some((t) => t.dynamic)) {
        return deny(
          `Blocked: ${word} would run a string built at run time, which the hook cannot check. ` +
          'Run the command directly with its words spelled out (guardrail 9).',
        );
      }
      if (word !== 'eval' && !rest.some((t) => !t.text.startsWith('-'))) {
        return deny(`Blocked: ${word} would run code read from the pipeline, which the hook cannot check (guardrail 9).`);
      }
      return ALLOW;
    }
    if (!token.dynamic && (COMMAND_PREFIXES.has(word) || word === 'then')) {
      prefixed = true;
      continue;
    }
    if (!token.dynamic && SHELL_KEYWORDS.has(word)) {
      if (next && next.bareGroup) {
        return ALLOW;
      }
      prefixed = true;
      continue;
    }
    if (token.dynamic) {
      const rest = statement.slice(i + 1);
      if (mentionsDestructiveArguments(rest)) {
        return deny(
          'Blocked: the command name is generated dynamically ($(...), backticks, $VAR, ${...}, & (...)) and the arguments are destructive. ' +
          'Spell the executable out so it can be checked. Destroying infrastructure is human-only (guardrail 9).',
        );
      }
      // PowerShell runs a computed name only after & or . (`$a -eq $b` is an expression, `$tf $a` a parse error);
      // Bash and cmd run it directly. A quoted string for an ordinary program is only checked when it calls something.
      const invokes =
        prefixed ||
        shell === null || shell === 'bash' || shell === 'cmd' ||
        (shell === 'powershell' && next !== undefined && next.dynamic);
      if (invokes && rest.some((t) => t.dynamic && couldBecomeDestructiveWord(t))) {
        return deny(computedReason);
      }
      if (rest.length === 0 && (shell === 'bash' || shell === 'cmd')) {
        return deny(
          'Blocked: a lone expansion ($CMD, $(...), %CMD%, !CMD!) runs as a whole command in this shell, ' +
          'and the hook cannot see what it contains. Spell the command out (guardrail 9).',
        );
      }
      return ALLOW;
    }
    if (prefixed && token.text.startsWith('-')) {
      // An option of the prefix (sudo -u user, env -u NAME, nice -n 10): the next word may be its value.
      valueSlot = !token.text.includes('=');
      continue;
    }
    if (prefixed && maybeValue) {
      continue;
    }
    if (SHELL_INTERPRETERS.has(word) && interpreterRunsComputedCode(word, statement.slice(i + 1), statement.piped === true)) {
      return deny(
        `Blocked: ${word} would run code that is generated at run time or read from a pipe, which the hook cannot check. ` +
        'Run the command directly with its words spelled out (guardrail 9).',
      );
    }
    return ALLOW;
  }
  return ALLOW;
}

function evaluateDynamicCommands(command, depth, budget, shell) {
  for (const statement of scanStatements(command, budget)) {
    const verdict = evaluateDynamicStatement(statement, shell);
    if (verdict.deny) {
      return verdict;
    }

    for (const token of statement) {
      for (const inner of token.inners) {
        if (depth + 1 > MAX_DEPTH) {
          if (mentionsDestructiveVerb(inner)) {
            return deny('Blocked: command nesting too deep to analyse and it mentions a destructive verb.');
          }
        } else {
          const innerVerdict = evaluateDynamicCommands(inner, depth + 1, budget, shell);
          if (innerVerdict.deny) {
            return innerVerdict;
          }
        }
      }
    }
  }
  return ALLOW;
}

// Used only when the command cannot be parsed: deny if it merely mentions a destructive verb.
// Per-line keyword checks keep this linear on hostile input.
function mentionsDestructiveVerb(command) {
  const text = command.toLowerCase().replace(/[`^"'\\]/g, '');
  return text.split(/\r?\n/).some(
    (line) =>
      (/\b(terraform|tofu)\b/.test(line) && /\bdestroy\b/.test(line)) ||
      (/\bterragrunt\b/.test(line) && /\bdestroy\b/.test(line)) ||
      (/\baz\b/.test(line) && /\bgroup\b/.test(line) && /\bdelete\b/.test(line)) ||
      (/\baz\b/.test(line) && /\bresource\b/.test(line) && /\bdelete\b/.test(line)) ||
      (/\baz\b/.test(line) && /\bdeployment\b/.test(line) && /--mode(?:=|\s+)complete\b/.test(line)) ||
      (/\baz\b/.test(line) && /\bstack\b/.test(line) && /--action-on-unmanage(?:=|\s+)deleteall\b/.test(line)) ||
      (/\baz\b/.test(line) && /\brest\b/.test(line) && /(?:--m[a-z]*(?:=|\s+)|\s-m(?:=|\s+)?)delete\b/.test(line) && /\/(?:subscriptions|providers|tenants|managementgroups|resourcegroups|resources)\/|\/\/management\./.test(line)) ||
      (/\bazd\b/.test(line) && /\bdown\b/.test(line)) ||
      line.includes('remove-azresourcegroup') ||
      line.includes('remove-azresource') ||
      (/\b(pwsh|powershell)\b/.test(line) && ENCODED_FLAG_SEARCH.test(line)),
  );
}

let memo = new Map();

// Each mode is one reading of ambiguous syntax (see lex); a command is denied if any reading denies it.
function lexModes(command) {
  const features = [];
  if (/[`^]/.test(command)) {
    features.push('strip');
  }
  if (command.includes('\\')) {
    features.push('bash');
  }
  if (/[(){}]/.test(command)) {
    features.push('flat');
  }
  const modes = [{}];
  for (const feature of features) {
    modes.push({ [feature]: true });
  }
  if (features.includes('flat')) {
    for (const feature of ['strip', 'bash']) {
      if (features.includes(feature)) {
        modes.push({ [feature]: true, flat: true });
      }
    }
  }
  return modes;
}

function evaluateCommandUncached(command, depth, shell) {
  const stripped = command.replace(/[`^"'\\]/g, '');
  if (/tf_cli_args/i.test(stripped)) {
    return deny('Blocked use of TF_CLI_ARGS*: it can inject -destroy into Terraform/OpenTofu. Not needed in this lab.');
  }
  if (SCRIPTBLOCK_FROM_STRING.test(command.replace(/[`^]/g, ''))) {
    return deny(
      'Blocked: [scriptblock]::Create / InvokeScript / NewScriptBlock turns a string into code (like Invoke-Expression), ' +
      'which the hook cannot check. Run the command directly with its words spelled out (guardrail 9).',
    );
  }

  if (depth > MAX_DEPTH) {
    return mentionsDestructiveVerb(command)
      ? deny('Blocked: command nesting too deep to analyse and it mentions a destructive verb.')
      : ALLOW;
  }

  try {
    const dynamic = evaluateDynamicCommands(command, depth, { steps: 0 }, shell);
    if (dynamic.deny) {
      return dynamic;
    }
  } catch {
    if (mentionsDestructiveVerb(command)) {
      return deny('Blocked: command too complex to analyse and it mentions a destructive verb.');
    }
  }

  for (const options of lexModes(command)) {
    let statements;
    try {
      statements = lex(command, options);
    } catch {
      if (mentionsDestructiveVerb(command)) {
        return deny('Blocked: command could not be parsed (unterminated quote) and it mentions a destructive verb.');
      }
      continue;
    }
    for (const statement of statements) {
      const verdict = evaluateStatement(statement, depth);
      if (verdict.deny) {
        return verdict;
      }
    }
  }
  return ALLOW;
}

// shell: 'bash', 'powershell' or 'cmd' when the interpreter is known, null when it is not (assume the strictest).
function evaluateCommand(command, depth = 0, shell = null) {
  if (typeof command !== 'string') {
    return deny('Unable to parse shell command from hook payload.');
  }
  if (depth === 0) {
    memo = new Map();
  }
  const key = `${depth}:${shell}:${command}`;
  if (!memo.has(key)) {
    memo.set(key, evaluateCommandUncached(command, depth, shell));
  }
  return memo.get(key);
}
// toolArgs is typed `unknown` in the hooks reference and may arrive as a JSON string.
function parseToolArgs(payload) {
  let args = payload.toolArgs ?? payload.tool_input;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return null;
    }
  }
  return args && typeof args === 'object' && !Array.isArray(args) ? args : null;
}

function extractCommands(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const args = parseToolArgs(payload);
  if (!args) {
    return null;
  }

  const commands = [];
  for (const key of COMMAND_KEYS) {
    if (key in args) {
      if (typeof args[key] !== 'string') {
        return null;
      }
      commands.push(args[key]);
    }
  }
  return commands.length > 0 ? commands : null;
}

function shellOfTool(payload) {
  const name = String(payload.toolName ?? payload.tool_name ?? '').toLowerCase();
  if (name.includes('bash')) {
    return 'bash';
  }
  if (name.includes('powershell') || name.includes('pwsh')) {
    return 'powershell';
  }
  return null;
}

function evaluatePayload(payload) {
  const commands = extractCommands(payload);
  if (!commands) {
    return deny('Unable to parse shell command from hook payload.');
  }
  const shell = shellOfTool(payload);
  for (const command of commands) {
    if (command.length > MAX_COMMAND_LENGTH) {
      return deny('Blocked: command too large to analyse safely. Put the script in a file and review it first.');
    }
    const verdict = evaluateCommand(command, 0, shell);
    if (verdict.deny) {
      return verdict;
    }
  }
  return ALLOW;
}

// --- Opt-in diagnostics for the M0-02 live check ------------------------------
// Never affects the verdict. Argument values are off by default (keys and types
// only). With DENY_DESTRUCTIVE_LOG_ARGS=1 they are logged after best-effort
// redaction, which is a safety net, not a guarantee.

const SECRET_KEY = /token|secret|passw|pwd|credential|bearer|auth|sas|connection[-_ ]?string|api[-_ ]?key|account[-_ ]?key|access[-_ ]?key|private[-_ ]?key|(^|[^a-z])key($|[^a-z])|keys$/i;
const SECRET_VALUE_PATTERNS = [
  /\b((?:AccountKey|SharedAccessKey|SharedAccessSignature|Password|Pwd|Secret|ClientSecret|Token)\s*=\s*)[^;\s"']+/gi,
  /\b(sig=)[^&;\s"']+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /((?<![\w-])--?(?:password|passwd|pwd|p)(?:=|\s+))\S+/gi,
  /((?<![\w-])--?[\w-]*(?:token|secret|key|sas|credential|connection-?string)[\w-]*(?:=|\s+))\S+/gi,
  /\b([\w-]*(?:token|secret|password|passwd|apikey|api_key|key|sas|connectionstring)[\w-]*\s*[=:]\s*)[^\s"';&|]+/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];
const REDACTED = '[REDACTED]';
const MAX_LOGGED_STRING = 500;
const MAX_LOGGED_ITEMS = 20;

function redactString(value) {
  let result = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    result = result.replace(pattern, (match, prefix) => (typeof prefix === 'string' ? prefix + REDACTED : REDACTED));
  }
  return result.length > MAX_LOGGED_STRING ? `${result.slice(0, MAX_LOGGED_STRING)}...[truncated]` : result;
}

function redactValue(value, key = '', depth = 0) {
  if (SECRET_KEY.test(key)) {
    return REDACTED;
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return '[truncated]';
  }
  if (Array.isArray(value)) {
    return value.slice(0, MAX_LOGGED_ITEMS).map((item) => redactValue(item, key, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, MAX_LOGGED_ITEMS)
        .map(([k, v]) => [k, redactValue(v, k, depth + 1)]),
    );
  }
  return `[${typeof value}]`;
}

function describeType(value) {
  if (Array.isArray(value)) {
    return 'array';
  }
  return value === null ? 'null' : typeof value;
}

// Custom log paths are only honoured inside this directory, where `*.log` is gitignored
// (see .gitignore next to this script), so a log of commands cannot be committed by accident.
// The path is checked lexically here and again against the real file system in openLogFile.
function resolveLogFile(target) {
  if (/^(1|true)$/i.test(target)) {
    return path.join(__dirname, 'deny-destructive.log');
  }
  const file = path.resolve(target);
  const relative = path.relative(__dirname, file);
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return inside && file.toLowerCase().endsWith('.log') ? file : null;
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// Opens the log for append without following links out of .github/hooks:
//   - the parent directory's real path must be this directory (no junction/symlinked parent);
//   - an existing target must be a regular file, not a symlink/junction/reparse point, with one hard link;
//   - O_NOFOLLOW where the platform has it, and the opened handle is compared with the path
//     afterwards (device/inode, real path), so a swap between the checks and the open is caught
//     before anything is written.
// Throws when any check fails; the caller treats that as "do not log".
function openLogFile(file) {
  const hooksReal = fs.realpathSync(__dirname);
  const parentReal = fs.realpathSync(path.dirname(file));
  if (path.relative(hooksReal, parentReal) !== '' && !isInside(hooksReal, parentReal)) {
    throw new Error('log directory resolves outside .github/hooks');
  }
  const target = path.join(parentReal, path.basename(file));

  let existing = null;
  try {
    existing = fs.lstatSync(target, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
  if (existing && (existing.isSymbolicLink() || !existing.isFile() || existing.nlink > 1n)) {
    throw new Error('log target is a link, not a regular file, or has several hard links');
  }

  const noFollow = fs.constants.O_NOFOLLOW || 0;
  const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | noFollow, 0o600);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    const now = fs.lstatSync(target, { bigint: true });
    const sameFile = opened.dev === now.dev && opened.ino === now.ino;
    if (!opened.isFile() || opened.nlink > 1n || now.isSymbolicLink() || !sameFile) {
      throw new Error('log target changed while opening');
    }
    if (existing && (existing.dev !== opened.dev || existing.ino !== opened.ino)) {
      throw new Error('log target was replaced');
    }
    if (!isInside(hooksReal, fs.realpathSync(target))) {
      throw new Error('log target resolves outside .github/hooks');
    }
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
  return fd;
}

function appendLog(payload, verdict) {
  const target = process.env.DENY_DESTRUCTIVE_LOG;
  if (!target) {
    return;
  }
  try {
    const file = resolveLogFile(target);
    if (!file) {
      process.stderr.write('deny-destructive: DENY_DESTRUCTIVE_LOG must be 1 or a *.log path inside .github/hooks/; not logging.\n');
      return;
    }
    const args = payload && typeof payload === 'object' ? parseToolArgs(payload) : null;
    const entry = {
      time: new Date().toISOString(),
      toolName: payload?.toolName ?? payload?.tool_name ?? null,
      argKeys: args ? Object.keys(args) : null,
      argTypes: args ? Object.fromEntries(Object.entries(args).map(([k, v]) => [k, describeType(v)])) : null,
      verdict: verdict ? (verdict.deny ? 'deny' : 'allow') : 'not-evaluated',
    };
    if (verdict?.deny) {
      entry.reason = verdict.reason;
    }
    if (/^(1|true)$/i.test(process.env.DENY_DESTRUCTIVE_LOG_ARGS || '') && args) {
      entry.args = redactValue(args);
    }
    let fd;
    try {
      fd = openLogFile(file);
    } catch {
      process.stderr.write('deny-destructive: log file refused (link, outside .github/hooks/, several hard links, not a plain file, or unwritable); not logging.\n');
      return;
    }
    try {
      fs.writeSync(fd, `${JSON.stringify(entry)}\n`);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Logging must never change the guard's behaviour.
  }
}
function emitDeny(reason) {
  process.stdout.write(JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: reason }));
}

function main() {
  const logOnly = process.argv.includes('--log-only');

  let payload = null;
  let verdict;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
    verdict = evaluatePayload(payload);
  } catch {
    verdict = deny('Unable to read or parse hook payload JSON.');
  }

  appendLog(payload, logOnly ? null : verdict);
  if (!logOnly && verdict.deny) {
    emitDeny(verdict.reason);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  evaluateCommand,
  evaluatePayload,
  extractCommands,
  lex,
  redactValue,
};
