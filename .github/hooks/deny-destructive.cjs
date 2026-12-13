#!/usr/bin/env node

const fs = require('node:fs');

const CHAIN_TOKENS = new Set([';', '&&', '||', '|', '&']);
const TERRAFORM_EXECUTABLES = new Set(['terraform', 'terraform.exe', 'tofu', 'tofu.exe']);

function deny(reason) {
  return { deny: true, reason };
}

function allow() {
  return { deny: false };
}

function stripQuotes(value) {
  if (typeof value !== 'string' || value.length < 2) {
    return value;
  }

  const first = value[0];
  const last = value[value.length - 1];
  if ((first === '"' && last === '"') || (first === '\'' && last === '\'') || (first === '`' && last === '`')) {
    return value.slice(1, -1);
  }

  return value;
}

function normalizeToken(token) {
  return stripQuotes(String(token ?? '')).trim();
}

function basename(value) {
  const normalized = value.replace(/^["'`]+|["'`]+$/g, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return (parts.length > 0 ? parts[parts.length - 1] : normalized).toLowerCase();
}

function isTerraformExecutable(token) {
  return TERRAFORM_EXECUTABLES.has(basename(token));
}

function tokenize(command) {
  if (typeof command !== 'string') {
    throw new Error('Command is not a string.');
  }

  const tokens = [];
  let current = '';
  let quote = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];

    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    if (ch === '&' || ch === '|') {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      if (command[i + 1] === ch) {
        tokens.push(ch + ch);
        i += 1;
      } else {
        tokens.push(ch);
      }
      continue;
    }

    if (ch === ';') {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      tokens.push(';');
      continue;
    }

    current += ch;
  }

  if (quote) {
    throw new Error('Unterminated quote in command.');
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

function splitSegments(tokens) {
  const segments = [];
  let current = [];

  for (const token of tokens) {
    if (CHAIN_TOKENS.has(token)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    current.push(token);
  }

  if (current.length > 0) {
    segments.push(current);
  }

  return segments;
}

function containsDestroyFlag(tokens) {
  return tokens.some((token) => {
    const normalized = normalizeToken(token).toLowerCase();
    return normalized === '-destroy' || normalized === '--destroy';
  });
}

function findSubcommandIndex(tokens, terraformIndex) {
  let idx = terraformIndex + 1;
  while (idx < tokens.length) {
    const token = normalizeToken(tokens[idx]).toLowerCase();
    if (!token) {
      idx += 1;
      continue;
    }
    if (token === '--') {
      idx += 1;
      continue;
    }
    if (token === '-chdir') {
      idx += 2;
      continue;
    }
    if (token.startsWith('-')) {
      idx += 1;
      continue;
    }
    return idx;
  }
  return -1;
}

function hasSavedPlanArgument(tokens, startIndex) {
  for (let i = startIndex; i < tokens.length; i += 1) {
    const token = normalizeToken(tokens[i]);
    if (!token || token === '--') {
      continue;
    }
    if (token.startsWith('-')) {
      continue;
    }

    const base = basename(token);
    if (base === 'tfplan' || base.endsWith('.tfplan')) {
      return true;
    }
  }

  return false;
}

function evaluateTerraformSegment(tokens) {
  const terraformIndex = tokens.findIndex((token) => isTerraformExecutable(token));
  if (terraformIndex === -1) {
    return allow();
  }

  const trailingTokens = tokens.slice(terraformIndex + 1);
  if (containsDestroyFlag(trailingTokens)) {
    return deny('Blocked destructive Terraform/OpenTofu command: destroy flag detected.');
  }

  const subcommandIndex = findSubcommandIndex(tokens, terraformIndex);
  if (subcommandIndex === -1) {
    return allow();
  }

  const subcommand = normalizeToken(tokens[subcommandIndex]).toLowerCase();
  if (subcommand === 'destroy') {
    return deny('Blocked destructive Terraform/OpenTofu command: destroy.');
  }

  if (subcommand === 'apply') {
    const hasPlan = hasSavedPlanArgument(tokens, subcommandIndex + 1);
    if (!hasPlan) {
      return deny('Blocked Terraform/OpenTofu apply without a saved plan file.');
    }
  }

  return allow();
}

function evaluateCommand(command, depth = 0) {
  if (typeof command !== 'string' || command.trim().length === 0) {
    return deny('Unable to parse shell command from hook payload.');
  }

  const rawCommand = command;
  const lowerCommand = rawCommand.toLowerCase();

  if (/\baz\s+group\s+delete\b/i.test(lowerCommand)) {
    return deny('Blocked destructive Azure CLI command: az group delete.');
  }
  if (/\bazd\s+down\b/i.test(lowerCommand)) {
    return deny('Blocked destructive Azure Developer CLI command: azd down.');
  }
  if (/\bremove-azresourcegroup\b/i.test(lowerCommand)) {
    return deny('Blocked destructive PowerShell command: Remove-AzResourceGroup.');
  }

  let tokens;
  try {
    tokens = tokenize(rawCommand);
  } catch (error) {
    return deny(`Unable to parse shell command: ${error.message}`);
  }

  const segments = splitSegments(tokens);
  for (const segment of segments) {
    const verdict = evaluateTerraformSegment(segment);
    if (verdict.deny) {
      return verdict;
    }

    if (depth < 2) {
      for (const token of segment) {
        const nested = normalizeToken(token);
        if (
          nested &&
          nested !== rawCommand &&
          /\b(terraform|tofu|az|azd|remove-azresourcegroup)\b/i.test(nested)
        ) {
          const nestedVerdict = evaluateCommand(nested, depth + 1);
          if (nestedVerdict.deny) {
            return nestedVerdict;
          }
        }
      }
    }
  }

  return allow();
}

function extractCommand(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const toolArgs = payload.toolArgs ?? payload.tool_input;
  if (!toolArgs || typeof toolArgs !== 'object') {
    return null;
  }

  const command = toolArgs.command ?? toolArgs.cmd;
  return typeof command === 'string' ? command : null;
}

function evaluatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return deny('Unable to parse hook payload.');
  }

  const command = extractCommand(payload);
  if (!command) {
    return deny('Unable to parse shell command from hook payload.');
  }

  return evaluateCommand(command);
}

function emitDeny(reason) {
  process.stdout.write(
    JSON.stringify({
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    }),
  );
}

function main() {
  let payloadText = '';
  try {
    payloadText = fs.readFileSync(0, 'utf8');
  } catch {
    emitDeny('Unable to read hook payload.');
    return;
  }

  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    emitDeny('Unable to parse hook payload JSON.');
    return;
  }

  const verdict = evaluatePayload(payload);
  if (verdict.deny) {
    emitDeny(verdict.reason);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  evaluateCommand,
  evaluatePayload,
  extractCommand,
  tokenize,
};
