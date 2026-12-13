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
// Terraform flags that consume the next token when written as `-flag value`.
const TERRAFORM_VALUE_FLAGS = new Set([
  'backup', 'state', 'state-out', 'var', 'var-file', 'lock-timeout', 'parallelism', 'target', 'replace',
]);
const AZ_VALUE_FLAGS = new Set(['o', 'output', 'subscription', 'query']);
const AZD_VALUE_FLAGS = new Set(['c', 'cwd', 'e', 'environment', 'trace-log-file', 'trace-log-url']);

function deny(reason) {
  return { deny: true, reason };
}

const ALLOW = Object.freeze({ deny: false });

// Splits a command string into statements of tokens. Statements break on
// newlines, ; & | ( ) { } < > and (in 'sep' mode) backticks. In 'strip' mode
// backticks and carets are PowerShell/cmd escapes and are dropped instead.
// Quotes are removed; a token remembers whether any part of it was quoted.
function lex(command, stripMode) {
  const statements = [];
  let tokens = [];
  let text = '';
  let quoted = false;
  let quote = null;

  const endToken = () => {
    if (text.length > 0) {
      tokens.push({ text, quoted });
    }
    text = '';
    quoted = false;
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
      if (quote === '"' && ch === '\\' && next === '"') {
        text += '"';
        i += 1;
      } else if (quote === '"' && ch === '`' && next !== undefined && '"`$'.includes(next)) {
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

    if (ch === '`') {
      endStatement();
    } else if (ch === '\'' || ch === '"') {
      if (text.endsWith('$')) {
        text = text.slice(0, -1);
      }
      quote = ch;
      quoted = true;
    } else if (ch === '\n' || ch === '\r' || STATEMENT_BREAKS.has(ch)) {
      endStatement();
    } else if (/\s/.test(ch)) {
      endToken();
    } else {
      text += ch;
    }
  }

  if (quote) {
    throw new Error('unterminated quote');
  }
  endStatement();
  return statements;
}

// Executable name as the OS would resolve it: no path, no extension, lowercase.
function exeName(value) {
  const last = value.split(/[\\/]/).filter(Boolean).pop() || '';
  return last.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1|sh)$/, '');
}

function positionals(args, valueFlags, assumeValue) {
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
    result.push(arg.toLowerCase());
  }
  return result;
}

// A flag's value is ambiguous without a full CLI grammar, so check both the
// "known value flags only" and "every flag takes a value" readings.
function positionalVariants(args, valueFlags) {
  return [positionals(args, valueFlags, false), positionals(args, valueFlags, true)];
}

function evaluateTerraform(args) {
  for (const { text } of args) {
    const match = /^--?destroy(?:=(.*))?$/i.exec(text);
    if (match && !(match[1] !== undefined && /^(false|f|0)$/i.test(match[1]))) {
      return deny('Blocked Terraform/OpenTofu -destroy flag. Destroying infrastructure is human-only (guardrail 9).');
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

function evaluateAz(args) {
  for (const pos of positionalVariants(args, AZ_VALUE_FLAGS)) {
    for (let i = 0; i + 1 < pos.length; i += 1) {
      if (pos[i] === 'group' && pos[i + 1] === 'delete') {
        return deny('Blocked destructive Azure CLI command: az group delete. Human-only (guardrail 9).');
      }
    }
  }
  return ALLOW;
}

function evaluateAzd(args) {
  for (const pos of positionalVariants(args, AZD_VALUE_FLAGS)) {
    if (pos[0] === 'down') {
      return deny('Blocked destructive Azure Developer CLI command: azd down. Human-only (guardrail 9).');
    }
  }
  return ALLOW;
}

function evaluateStatement(tokens, depth) {
  for (const token of tokens) {
    if (token.text.toLowerCase().includes('remove-azresourcegroup')) {
      return deny('Blocked destructive PowerShell command: Remove-AzResourceGroup. Human-only (guardrail 9).');
    }
    // A quoted token with spaces or shell syntax may itself be a command (bash -c "...", $(...)).
    if (token.quoted && /[\s;&|(){}<>`$]/.test(token.text)) {
      const nested = evaluateCommand(token.text, depth + 1);
      if (nested.deny) {
        return nested;
      }
    }
  }

  // Each executable occurrence owns the tokens up to the next one, keeping the scan linear.
  const exes = tokens.map((token) => (token.text.startsWith('-') ? '' : exeName(token.text)));
  for (let i = 0; i < tokens.length; i += 1) {
    if (!TERRAFORM_EXES.has(exes[i]) && exes[i] !== 'az' && exes[i] !== 'azd') {
      continue;
    }
    let end = i + 1;
    while (end < tokens.length && !(TERRAFORM_EXES.has(exes[end]) || exes[end] === 'az' || exes[end] === 'azd')) {
      end += 1;
    }
    const args = tokens.slice(i + 1, end);
    let verdict;
    if (TERRAFORM_EXES.has(exes[i])) {
      verdict = evaluateTerraform(args);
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

// Used only when the command cannot be parsed: deny if it merely mentions a destructive verb.
// Per-line keyword checks keep this linear on hostile input.
function mentionsDestructiveVerb(command) {
  const text = command.toLowerCase().replace(/[`^"'\\]/g, '');
  return text.split(/\r?\n/).some(
    (line) =>
      (/\b(terraform|tofu)\b/.test(line) && /\bdestroy\b/.test(line)) ||
      (/\baz\b/.test(line) && /\bgroup\b/.test(line) && /\bdelete\b/.test(line)) ||
      (/\bazd\b/.test(line) && /\bdown\b/.test(line)) ||
      line.includes('remove-azresourcegroup'),
  );
}

function evaluateCommand(command, depth = 0) {
  if (typeof command !== 'string') {
    return deny('Unable to parse shell command from hook payload.');
  }

  const stripped = command.replace(/[`^"'\\]/g, '');
  if (/tf_cli_args/i.test(stripped)) {
    return deny('Blocked use of TF_CLI_ARGS*: it can inject -destroy into Terraform/OpenTofu. Not needed in this lab.');
  }

  if (depth > MAX_DEPTH) {
    return mentionsDestructiveVerb(command)
      ? deny('Blocked: command nesting too deep to analyse and it mentions a destructive verb.')
      : ALLOW;
  }

  const modes = /[`^]/.test(command) ? [false, true] : [false];
  for (const stripMode of modes) {
    let statements;
    try {
      statements = lex(command, stripMode);
    } catch {
      return mentionsDestructiveVerb(command)
        ? deny('Blocked: command could not be parsed (unterminated quote) and it mentions a destructive verb.')
        : ALLOW;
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

function evaluatePayload(payload) {
  const commands = extractCommands(payload);
  if (!commands) {
    return deny('Unable to parse shell command from hook payload.');
  }
  for (const command of commands) {
    if (command.length > MAX_COMMAND_LENGTH) {
      return deny('Blocked: command too large to analyse safely. Put the script in a file and review it first.');
    }
    const verdict = evaluateCommand(command);
    if (verdict.deny) {
      return verdict;
    }
  }
  return ALLOW;
}

// Opt-in diagnostics for the M0-02 live check. Never affects the verdict.
function appendLog(payload, verdict) {
  const target = process.env.DENY_DESTRUCTIVE_LOG;
  if (!target) {
    return;
  }
  try {
    const file = /^(1|true)$/i.test(target) ? path.join(__dirname, 'deny-destructive.log') : target;
    const args = payload && typeof payload === 'object' ? parseToolArgs(payload) : null;
    const entry = {
      time: new Date().toISOString(),
      toolName: payload?.toolName ?? payload?.tool_name ?? null,
      argKeys: args ? Object.keys(args) : null,
      verdict: verdict ? (verdict.deny ? 'deny' : 'allow') : 'not-evaluated',
    };
    if (verdict?.deny) {
      entry.reason = verdict.reason;
    }
    if (/^(1|true)$/i.test(process.env.DENY_DESTRUCTIVE_LOG_ARGS || '') && args) {
      entry.args = Object.fromEntries(
        Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 500) : v]),
      );
    }
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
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
};
