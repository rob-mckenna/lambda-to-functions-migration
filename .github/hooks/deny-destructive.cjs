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

// Programs that build another command's arguments from stdin or a list: xargs, GNU parallel and look-alikes.
// Their stdin is invisible here, so dispatching to a protected CLI is denied outright.
const DISPATCHERS = new Set(['xargs', 'parallel', 'rush', 'gargs']);
const DISPATCH_VALUE_FLAGS = new Set([
  'I', 'i', 'n', 'L', 'l', 'P', 'd', 'a', 'E', 'e', 's', 'R', 'S', 'j', 'N',
  'max-args', 'max-procs', 'max-lines', 'max-chars', 'delimiter', 'arg-file', 'replace', 'eof', 'jobs', 'sshlogin', 'colsep', 'results',
]);
const DISPATCH_WRAPPERS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'time', 'nohup', 'nice', 'stdbuf', 'builtin']);
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd']);
const MAX_DISPATCH_WINDOW = 64;

// `%VAR%` (cmd), `%i`/`%%i` (cmd for-loop variable) and `!VAR!` (cmd delayed expansion, /v:on) expand at run time.
const CMD_EXPANSION = /%[A-Za-z_][\w.()-]*%|(?<![\w%])%%?[A-Za-z](?![\w%])|![A-Za-z_]\w*!/;
// Characters that make a preceding `$` a variable or substitution ($x, ${x}, $(x), $?, $@, $1).
const EXPANSION_START = /[A-Za-z_{(?@*#!0-9]/;

function isProtectedName(name) {
  return TERRAFORM_EXES.has(name) || name === 'az' || name === 'azd';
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

// Executable name as the OS would resolve it: no path, no extension, lowercase.
function exeName(value) {
  const last = value.split(/[\\/]/).filter(Boolean).pop() || '';
  return last.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1|sh)$/, '');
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
  ' A runtime-generated argument ($VAR, ${...}, $(...), backticks, %VAR%, !VAR!) could be the destructive word, so it is blocked; ' +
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

function evaluateAz(args) {
  for (const pos of positionalVariants(args, AZ_VALUE_FLAGS)) {
    for (let i = 0; i < pos.length; i += 1) {
      const nextToken = pos[i + 1];
      // A computed first word (`az $G delete`) is only suspicious at the start: later positionals are
      // usually flag values under the "unknown flags take no value" reading.
      const groupWord = pos[i].dynamic ? i === 0 && canBe(pos[i], 'group') : pos[i].text === 'group';
      if (nextToken && groupWord && canBe(nextToken, 'delete')) {
        return deny(
          pos[i].dynamic || nextToken.dynamic
            ? `Blocked Azure CLI: a word of \`az group delete\` is generated at run time.${DYNAMIC_REASON}`
            : 'Blocked destructive Azure CLI command: az group delete. Human-only (guardrail 9).',
        );
      }
    }
    // A lone computed word (`az $ARGS`) can expand to several words, including `group delete`.
    if (pos.length === 1 && pos[0].dynamic && canBe(pos[0], 'group')) {
      return deny(`Blocked Azure CLI: the command is generated at run time and could be az group delete.${DYNAMIC_REASON}`);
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

// Is a protected CLI (terraform, tofu, az, azd) the program a dispatcher runs? Walks past the
// dispatcher's own flags and wrappers; for a shell (`xargs sh -c '...'`) any later token that
// names a protected CLI counts, since the dispatcher substitutes stdin into that string.
function dispatchesProtectedCli(tokens, exes, start) {
  const limit = Math.min(tokens.length, start + 1 + MAX_DISPATCH_WINDOW);
  let skipValue = false;
  for (let k = start + 1; k < limit; k += 1) {
    if (isProtectedName(exes[k])) {
      return true;
    }
    if (skipValue) {
      skipValue = false;
      // In `xargs -I {} sh -c ...` the value `{}` vanishes from the token list, so a value-looking
      // interpreter or wrapper is the command itself.
      if (!SHELL_INTERPRETERS.has(exes[k]) && !DISPATCH_WRAPPERS.has(exes[k])) {
        continue;
      }
    }
    const text = tokens[k].text;
    if (text.startsWith('-')) {
      skipValue = !text.includes('=') && DISPATCH_VALUE_FLAGS.has(text.replace(/^-+/, ''));
      continue;
    }
    if (isAssignmentWord(text) || DISPATCH_WRAPPERS.has(exes[k])) {
      continue;
    }
    if (SHELL_INTERPRETERS.has(exes[k])) {
      for (let m = k + 1; m < limit; m += 1) {
        if (DISPATCHERS.has(exes[m])) {
          break;
        }
        if (tokens[m].text.split(/[\s;&|(){}<>`$"']+/).some((word) => isProtectedName(exeName(word)))) {
          return true;
        }
      }
    }
    return false;
  }
  return false;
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
    if (DISPATCHERS.has(exes[i]) && dispatchesProtectedCli(tokens, exes, i)) {
      return deny(
        `Blocked: ${exes[i]} would run a protected infrastructure CLI (terraform, tofu, az, azd) with arguments read from stdin, ` +
        'which the hook cannot see. Run the command directly with its arguments spelled out (guardrail 9).',
      );
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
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
// dynamic word in command position followed by a destructive argument is denied.

const COMMAND_PREFIXES = new Set([
  '&', '.', 'source', 'sudo', 'doas', 'env', 'command', 'exec', 'time', 'nohup', 'nice', 'xargs',
  'builtin', 'call', 'start', 'start-process', 'invoke-expression', 'iex', 'invoke-command', 'icm', 'then',
]);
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
      token = { text: '', dynamic: false, inners: [] };
    }
    return token;
  };
  const endToken = () => {
    if (token && token.text.length > 0) {
      if (/%[A-Za-z_]\w*%/.test(token.text) || /![A-Za-z_]\w*!/.test(token.text)) {
        token.dynamic = true;
      }
      tokens.push(token);
    }
    token = null;
  };
  const endStatement = () => {
    endToken();
    if (tokens.length > 0) {
      statements.push(tokens);
    }
    tokens = [];
  };
  const addGroup = (open, close, from, skip) => {
    const end = closingIndex(command, from, open, close, budget);
    const stop = end === -1 ? command.length : end;
    const inner = command.slice(from + skip, stop);
    const current = startToken();
    current.dynamic = true;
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
          current.dynamic = true;
          current.inners.push(command.slice(j + 1, end));
          current.text += ` ${command.slice(j + 1, end)} `;
          j = end;
        } else if (c === '$' && n !== undefined && /[A-Za-z_?@*#!0-9]/.test(n)) {
          current.dynamic = true;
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
      current.dynamic = true;
      current.text += ch;
    } else if (ch === '`' && command.indexOf('`', i + 1) !== -1) {
      const end = command.indexOf('`', i + 1);
      const current = startToken();
      current.dynamic = true;
      current.inners.push(command.slice(i + 1, end));
      current.text += ` ${command.slice(i + 1, end)} `;
      i = end;
    } else if (ch === '(' || ch === '{') {
      if (token && token.text === '.') {
        endToken();
      }
      i = addGroup(ch, ch === '(' ? ')' : '}', i, 1);
    } else if (ch === ')' || ch === '}') {
      endToken();
    } else if (ch === '&' && next === '&') {
      endStatement();
      i += 1;
    } else if (ch === '&') {
      endStatement();
      tokens.push({ text: '&', dynamic: false, inners: [] });
    } else if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      endStatement();
    } else if (/\s|[<>]/.test(ch)) {
      endToken();
    } else {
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
    words.some((word) => /^-*destroy$/.test(word) || word === 'down' || word === 'remove-azresourcegroup') ||
    (words.includes('group') && words.includes('delete'))
  );
}

function evaluateDynamicCommands(command, depth, budget) {
  const reason =
    'Blocked: the command name is generated dynamically ($(...), backticks, $VAR, ${...}, & (...)) and the arguments are destructive. ' +
    'Spell the executable out so it can be checked. Destroying infrastructure is human-only (guardrail 9).';

  for (const statement of scanStatements(command, budget)) {
    let prefixed = false;
    for (let i = 0; i < statement.length; i += 1) {
      const token = statement[i];
      const next = statement[i + 1];
      const word = exeName(token.text.trim());
      if (isAssignmentWord(token.text)) {
        continue;
      }
      if (next && /^[+\-*/%]?=$/.test(next.text) && /^\$[\w:{}.]+$/.test(token.text)) {
        i += 1;
        continue;
      }
      if (COMMAND_PREFIXES.has(word)) {
        prefixed = true;
        continue;
      }
      if (token.dynamic) {
        if (mentionsDestructiveArguments(statement.slice(i + 1))) {
          return deny(reason);
        }
        break;
      }
      if (!prefixed) {
        break;
      }
    }

    for (const token of statement) {
      for (const inner of token.inners) {
        if (depth + 1 > MAX_DEPTH) {
          if (mentionsDestructiveVerb(inner)) {
            return deny('Blocked: command nesting too deep to analyse and it mentions a destructive verb.');
          }
        } else {
          const verdict = evaluateDynamicCommands(inner, depth + 1, budget);
          if (verdict.deny) {
            return verdict;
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
      (/\baz\b/.test(line) && /\bgroup\b/.test(line) && /\bdelete\b/.test(line)) ||
      (/\bazd\b/.test(line) && /\bdown\b/.test(line)) ||
      line.includes('remove-azresourcegroup'),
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

function evaluateCommandUncached(command, depth) {
  const stripped = command.replace(/[`^"'\\]/g, '');
  if (/tf_cli_args/i.test(stripped)) {
    return deny('Blocked use of TF_CLI_ARGS*: it can inject -destroy into Terraform/OpenTofu. Not needed in this lab.');
  }

  if (depth > MAX_DEPTH) {
    return mentionsDestructiveVerb(command)
      ? deny('Blocked: command nesting too deep to analyse and it mentions a destructive verb.')
      : ALLOW;
  }

  try {
    const dynamic = evaluateDynamicCommands(command, depth, { steps: 0 });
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

function evaluateCommand(command, depth = 0) {
  if (typeof command !== 'string') {
    return deny('Unable to parse shell command from hook payload.');
  }
  if (depth === 0) {
    memo = new Map();
  }
  const key = `${depth}:${command}`;
  if (!memo.has(key)) {
    memo.set(key, evaluateCommandUncached(command, depth));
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
