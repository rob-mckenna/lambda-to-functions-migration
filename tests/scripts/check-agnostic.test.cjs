const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'check-agnostic');

// Patterns the checker flags are assembled at runtime so this file passes its own scan.
const at = (local, domain) => [local, domain].join('@');
const dotted = (...labels) => labels.join('.');
const syntheticTerm = () => `zzsyn${crypto.randomBytes(5).toString('hex')}`;
const syntheticGuid = () => ['11111111', '2222', '3333', '4444', '5'.repeat(12)].join('-');
const trailerEmail = at('223556219+Copilot', 'users.noreply.github.com');

const BUILT_IN_IDS = [
  ['f58310d9-a9f6-439a-9e8d-f62e7b41a168', 'Role Based Access Control Administrator', 'role'],
  ['b7e6dc6d-f1e8-4753-8033-0f276bb0955b', 'Storage Blob Data Owner', 'role'],
  ['0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3', 'Storage Table Data Contributor', 'role'],
  ['ba92f5b4-2d11-453d-a403-e96b0029c9fe', 'Storage Blob Data Contributor', 'role'],
  ['2a2b9908-6ea1-4ae2-8e65-a410df84e7d1', 'Storage Blob Data Reader', 'role'],
  ['4633458b-17de-408a-b874-0445c86b69e6', 'Key Vault Secrets User', 'role'],
  ['3913510d-42f4-4e42-8a64-420c390055eb', 'Monitoring Metrics Publisher', 'role'],
  ['8c6a50c6-9ffd-4ae7-986f-5fa6111f9a54', 'Storage accounts should prevent shared key access', 'policy'],
  ['b2982f36-99f2-4db5-8eff-283140c09693', 'Storage accounts should disable public network access', 'policy'],
  ['12d4fa5e-1f9f-4c21-97a9-b99b3c6611b5', 'Azure Key Vault should use RBAC permission model', 'policy'],
];

function runCheck(cwd, args = [], env = {}) {
  const base = { ...process.env };
  for (const name of ['LAB_DENYLIST', 'LAB_DENYLIST_FILE', 'GITHUB_BASE_REF', 'GITHUB_ACTIONS', 'CUSTOM_DENY']) delete base[name];
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env: { ...base, GIT_CEILING_DIRECTORIES: os.tmpdir(), ...env },
    encoding: 'utf8',
  });
}

function mkDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-agnostic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, rel, content) {
  const full = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function git(cwd, ...args) {
  const result = spawnSync(
    'git',
    ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=tester', '-c', `user.email=${at('tester', 'example.com')}`, ...args],
    { cwd, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() } },
  );
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function makeRepo(t, files = {}) {
  const dir = mkDir(t);
  git(dir, 'init', '-q');
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  git(dir, 'add', '-A');
  return dir;
}

const hits = (result) => result.stdout.split('\n').filter((line) => line.startsWith(' - ')).map((line) => line.slice(3));
const output = (result) => `${result.stdout}\n${result.stderr}`;

const realAllowlist = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'check-agnostic.allowlist.json'), 'utf8'));
const allowlistWith = (overrides) => ({ ...realAllowlist(), ...overrides });
const writeAllowlist = (t, content) => {
  const file = path.join(mkDir(t), 'allow.json');
  fs.writeFileSync(file, JSON.stringify(content));
  return file;
};

test('denylist hit fails, names the file, line and rule, and never prints the term', (t) => {
  const term = syntheticTerm();
  const dir = makeRepo(t, { 'notes.txt': `ok\nAccount owner: ${term}\n`, 'clean.txt': 'nothing here\n' });

  const result = runCheck(dir, [], { LAB_DENYLIST: `other-term,${term}` });
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), ['notes.txt:2 [denylist-2]']);
  assert.ok(!output(result).toLowerCase().includes(term));
  assert.match(result.stdout, /scanned 2 file\(s\) via git ls-files/);
});

test('missing denylist warns, still runs generic rules, and --require-denylist makes it an error', (t) => {
  const clean = makeRepo(t, { 'a.txt': 'fine\n' });
  const dirty = makeRepo(t, { 'a.txt': `mail ${at('someone', 'lookalike-domain.dev')}\n` });

  const warned = runCheck(clean);
  assert.equal(warned.status, 0, output(warned));
  assert.match(warned.stdout, /WARNING: LAB_DENYLIST is not set - the denylist rule was SKIPPED/);

  const generic = runCheck(dirty);
  assert.equal(generic.status, 1);
  assert.deepEqual(hits(generic), ['a.txt:1 [email-address]']);
  assert.match(generic.stdout, /WARNING/);

  const custom = runCheck(clean, ['--denylist-env', 'CUSTOM_DENY']);
  assert.match(custom.stdout, /WARNING: CUSTOM_DENY is not set/);

  const required = runCheck(clean, ['--require-denylist']);
  assert.equal(required.status, 2);
  assert.match(required.stderr, /LAB_DENYLIST is not set and --require-denylist/);

  const annotated = runCheck(clean, [], { GITHUB_ACTIONS: 'true' });
  assert.match(annotated.stdout, /^::warning::LAB_DENYLIST is not set/m);
});

test('a denylist that is set but has no usable terms is an error, not a pass', (t) => {
  const dir = makeRepo(t, { 'a.txt': 'fine\n' });
  for (const value of [' , ,\n  ', '   ', '# only a comment\n,']) {
    const result = runCheck(dir, [], { LAB_DENYLIST: value });
    assert.equal(result.status, 2, `value ${JSON.stringify(value)}: ${output(result)}`);
    assert.match(result.stderr, /no usable terms/);
  }
});

test('denylist file: read from outside the repo, rejected inside it, rejected when empty', (t) => {
  const term = syntheticTerm();
  const dir = makeRepo(t, { 'notes.txt': `alias ${term}\n`, 'inside-deny.txt': `${term}\n` });
  const outside = mkDir(t);
  write(outside, 'deny.txt', `# comment\n${term}\n`);
  write(outside, 'empty.txt', '# nothing\n\n');

  const ok = runCheck(dir, ['--denylist-file', path.join(outside, 'deny.txt')]);
  assert.equal(ok.status, 1, output(ok));
  assert.ok(hits(ok).includes('notes.txt:1 [denylist-1]'));
  assert.ok(!output(ok).includes(term));

  const viaEnv = runCheck(dir, [], { LAB_DENYLIST_FILE: path.join(outside, 'deny.txt') });
  assert.equal(viaEnv.status, 1);

  const inside = runCheck(dir, ['--denylist-file', path.join(dir, 'inside-deny.txt')]);
  assert.equal(inside.status, 2);
  assert.match(inside.stderr, /outside the scanned repository/);

  const empty = runCheck(dir, ['--denylist-file', path.join(outside, 'empty.txt')]);
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /no usable terms/);
});

test('allowlist entries can never hide a denylist hit (loader and scan)', (t) => {
  const term = syntheticTerm();
  const guid = BUILT_IN_IDS[1][0];
  const dir = makeRepo(t, {
    'a.md': `Contact ${at('person', 'example.com')} about ${term}\n`,
    'b.md': `Role ${guid} for ${term}\n`,
    'c.md': `Role ${guid} and ${syntheticGuid()}\n`,
  });

  const result = runCheck(dir, [], { LAB_DENYLIST: term });
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), ['a.md:1 [denylist-1]', 'b.md:1 [denylist-1]', 'c.md:1 [guid]']);

  const bad = {
    'no ruleId': { id: 'x', matchRegex: '.*' },
    'path-only whole-file entry': { id: 'x', pathRegex: 'a\\.md' },
    'denylist rule id': { id: 'x', ruleId: 'denylist-1', matchRegex: '.*' },
    'unknown rule id': { id: 'x', ruleId: 'no-such-rule', matchRegex: '.*' },
    'unknown key': { id: 'x', ruleId: 'guid', matchRegex: 'abc', skipFile: true },
    'no matchRegex': { id: 'x', ruleId: 'guid', lineRegex: 'abc' },
  };
  for (const [label, rule] of Object.entries(bad)) {
    const file = path.join(mkDir(t), 'allow.json');
    fs.writeFileSync(file, JSON.stringify(allowlistWith({ rules: [rule] })));
    const loaded = runCheck(dir, ['--allowlist', file], { LAB_DENYLIST: term });
    assert.equal(loaded.status, 2, `${label}: ${output(loaded)}`);
    assert.doesNotMatch(loaded.stderr, /builtInIds/, `${label} must fail for its own reason: ${loaded.stderr}`);
  }
});

test('allowlist regexes are full-match: an entry cannot be widened by a substring', (t) => {
  const dir = makeRepo(t, { 'a.md': `mail ${at('p', 'x-example.com')}\n` });
  const file = path.join(mkDir(t), 'allow.json');
  fs.writeFileSync(file, JSON.stringify(allowlistWith({ rules: [{ id: 'x', ruleId: 'email-address', matchRegex: 'example\\.com' }] })));
  const result = runCheck(dir, ['--allowlist', file]);
  assert.equal(result.status, 1, output(result));
});

test('example.com is anchored: subdomains pass, lookalikes fail', (t) => {
  const dir = makeRepo(t, {
    'pass.md': `${at('a', 'example.com')}\n${at('a', dotted('mail', 'example', 'com'))}\n${at('A', 'EXAMPLE.COM')}\n`,
    'fail.md': `${at('someone', 'notexample.com')}\n${at('someone', dotted('build', 'example', 'com', 'corp'))}\n${at('someone', 'example.com.evil.dev')}\n${at('someone', 'example.org')}\n`,
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), ['fail.md:1 [email-address]', 'fail.md:2 [email-address, internal-host]', 'fail.md:3 [email-address]', 'fail.md:4 [email-address]']);
});

test('exactly the ten Azure built-in IDs pass anywhere; near misses and other GUIDs fail', (t) => {
  const files = {};
  BUILT_IN_IDS.forEach(([id], index) => {
    files[`deep/dir${index}/builtin.tf`] = `id = "/providers/Microsoft.Authorization/roleDefinitions/${id}"\n`;
    files[`upper${index}.md`] = `${id.toUpperCase()}\n`;
  });
  const passing = runCheck(makeRepo(t, files));
  assert.equal(passing.status, 0, output(passing));
  assert.match(passing.stdout, /scanned 20 file\(s\)/);

  const [id] = BUILT_IN_IDS[0];
  const flipped = `${id.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}`;
  const failing = runCheck(
    makeRepo(t, {
      'off-by-one.md': `${flipped}\n`,
      'other.md': `${syntheticGuid()}\n`,
      'zeros.md': `${['00000000', '0000', '0000', '0000', '0'.repeat(12)].join('-')}\n`,
      'prefixed.md': `sub_${id}\n`,
    }),
  );
  assert.equal(failing.status, 1);
  assert.deepEqual(hits(failing), ['off-by-one.md:1 [guid]', 'other.md:1 [guid]']);
});

test('built-in ID inventory in the allowlist matches the documented ten (name, kind, Learn source)', (t) => {
  const parsed = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'check-agnostic.allowlist.json'), 'utf8'));
  assert.deepEqual(
    parsed.builtInIds.map((item) => [item.id, item.name, item.kind]),
    BUILT_IN_IDS,
  );
  for (const item of parsed.builtInIds) assert.match(item.source, /^https:\/\/learn\.microsoft\.com\//);

  const dir = mkDir(t);
  for (const field of ['name', 'source', 'kind']) {
    const clone = structuredClone(parsed);
    delete clone.builtInIds[0][field];
    const file = path.join(dir, `allow-${field}.json`);
    fs.writeFileSync(file, JSON.stringify(clone));
    const result = runCheck(dir, ['--allowlist', file]);
    assert.equal(result.status, 2, `${field}: ${output(result)}`);
  }
});

test('N-06 scope: Squad paths are skipped, the lab skill and other skills are scanned, participant edition scans all', (t) => {
  const bad = `${at('lab', 'lookalike-domain.dev')}\n`;
  const dir = makeRepo(t, {
    '.squad/notes.md': bad,
    '.github/skills/test-discipline/SKILL.md': bad,
    '.github/skills/functions-migration-standards/SKILL.md': bad,
    '.github/skills/other-skill/SKILL.md': bad,
    'docs/ok.md': 'fine\n',
    '.squad-templates/notes.md': bad,
  });

  const main = runCheck(dir);
  assert.equal(main.status, 1);
  assert.deepEqual(hits(main), [
    '.github/skills/functions-migration-standards/SKILL.md:1 [email-address]',
    '.github/skills/other-skill/SKILL.md:1 [email-address]',
    '.squad-templates/notes.md:1 [email-address]',
  ]);
  assert.match(main.stdout, /scanned 4 file\(s\)/);

  const participant = runCheck(dir, ['--participant-edition']);
  assert.equal(hits(participant).length, 5);
  assert.match(participant.stdout, /scanned 6 file\(s\)/);
});

test('only tracked files are scanned in a git repository; a plain directory is walked', (t) => {
  const bad = `${at('lab', 'lookalike-domain.dev')}\n`;
  const dir = makeRepo(t, { '.gitignore': '.env\nnode_modules/\n', 'a.txt': 'fine\n' });
  write(dir, '.env', bad);
  write(dir, 'node_modules/pkg/index.js', bad);
  write(dir, 'untracked.txt', bad);
  const tracked = runCheck(dir);
  assert.equal(tracked.status, 0, output(tracked));
  assert.match(tracked.stdout, /scanned 2 file\(s\) via git ls-files/);

  const plain = mkDir(t);
  write(plain, '.env', bad);
  write(plain, 'a.txt', 'fine\n');
  const walked = runCheck(plain);
  assert.equal(walked.status, 1);
  assert.deepEqual(hits(walked), ['.env:1 [email-address]']);
  assert.match(walked.stdout, /filesystem walk/);
});

test('file names are scanned and denylisted paths are redacted in output', (t) => {
  const term = syntheticTerm();
  const dir = makeRepo(t, {
    [`${term}-notes.txt`]: `owner ${term}\nmail ${at('x', 'lookalike-domain.dev')}\n`,
    [`docs/${term}/only-the-name.md`]: 'clean content\n',
    [`${at('someone', 'lookalike-domain.dev')}.txt`]: 'clean content\n',
    'plain.txt': 'clean\n',
  });
  const result = runCheck(dir, [], { LAB_DENYLIST: term });
  assert.equal(result.status, 1);
  assert.ok(!output(result).toLowerCase().includes(term), output(result));
  const found = hits(result);
  assert.equal(found.filter((line) => line.startsWith('[redacted-path #')).length, 4);
  assert.ok(found.some((line) => /^\[redacted-path #\d+\]:name \[denylist-1\]$/.test(line)));
  assert.ok(found.some((line) => /^\[redacted-path #\d+\]:2 \[email-address\]$/.test(line)));
  assert.ok(found.includes(`${at('someone', 'lookalike-domain.dev')}.txt:name [email-address]`));
});

test('binary files, UTF-16 text and symlinks are not blind spots', (t) => {
  const dir = makeRepo(t, {});
  write(dir, 'image.bin', Buffer.from([0x89, 0x50, 0x00, 0x01, 0x02]));
  write(dir, 'pinned.bin', Buffer.from([0x00, 0x01, 0x02, 0x03]));
  write(dir, 'wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${at('lab', 'lookalike-domain.dev')}\n`, 'utf16le')]));
  git(dir, 'add', '-A');
  const linkBlob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: 'target.txt', encoding: 'utf8' }).stdout.trim();
  git(dir, 'update-index', '--add', '--cacheinfo', `120000,${linkBlob},link`);
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), ['image.bin:file [binary-file]', 'link:file [symlink]', 'pinned.bin:file [binary-file]', 'wide.txt:1 [email-address]']);

  const sha = crypto.createHash('sha256').update(Buffer.from([0x00, 0x01, 0x02, 0x03])).digest('hex');
  const real = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'check-agnostic.allowlist.json'), 'utf8'));
  real.binaryFiles = [{ path: 'pinned.bin', sha256: sha, reason: 'synthetic fixture' }];
  const file = path.join(mkDir(t), 'allow.json');
  fs.writeFileSync(file, JSON.stringify(real));
  const pinned = runCheck(dir, ['--allowlist', file]);
  assert.ok(!hits(pinned).includes('pinned.bin:file [binary-file]'));
  assert.ok(hits(pinned).includes('image.bin:file [binary-file]'));
});

test('Unicode and line-split evasion of denylist terms and generic patterns is caught', (t) => {
  const term = `${syntheticTerm()}\u00e9x`;
  const half = Math.floor(term.length / 2);
  const dir = makeRepo(t, {
    'decomposed.txt': `${term.normalize('NFD').toUpperCase()}\n`,
    'zero-width.txt': `${term.slice(0, 6)}\u200b${term.slice(6)}\n`,
    'fullwidth.txt': `${'ｚｚ'}${term.slice(2).normalize('NFKC')}\n`,
    'split.txt': `before ${term.slice(0, half)}\n${term.slice(half)} after\n`,
    'split-hyphen.txt': `x ${term.slice(0, half)}-\n  ${term.slice(half)} y\n`,
    'not-adjacent.txt': `${term.slice(0, half)}\nunrelated line\n${term.slice(half)}\n`,
    'unicode-email.txt': `${'lab'}\uff20${'lookalike-domain'}\uff0e${'dev'}\n`,
  });
  const result = runCheck(dir, [], { LAB_DENYLIST: term });
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), [
    'decomposed.txt:1 [denylist-1]',
    'fullwidth.txt:1 [denylist-1]',
    'split-hyphen.txt:1 [denylist-1]',
    'split.txt:1 [denylist-1]',
    'unicode-email.txt:1 [email-address]',
    'zero-width.txt:1 [denylist-1]',
  ]);
});

test('identifier and secret patterns: account IDs, ARNs, keys, connection strings, SAS, private keys, tokens', (t) => {
  const account = ['123456', '789012'].join('');
  const dir = makeRepo(t, {
    'account.md': `account ${account}\n`,
    'arn.md': `${['arn:aws:sqs:us-east-1', account, 'queue'].join(':')}\n`,
    'key.md': `${'AKIA'}${'ABCDEFGHIJKLMNOP'}\n`,
    'secret.md': `${'aws_secret_access_key'} = ${'A'.repeat(40)}\n`,
    'conn.md': `${'AccountKey='}${'a'.repeat(24)}==\n`,
    'sas.md': `https://x.invalid/c${'?sig='}${'a'.repeat(24)}\n`,
    'pem.md': `${'-----BEGIN '}${'RSA PRIVATE KEY-----'}\n`,
    'token.md': `${'ghp_'}${'a'.repeat(36)}\n`,
    'ok.md': 'timestamp 1700000000000 and 12345 and version 1.2.3\n',
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), [
    'account.md:1 [aws-account-id]',
    'arn.md:1 [aws-account-id, aws-arn]',
    'conn.md:1 [azure-credential]',
    'key.md:1 [aws-access-key-id]',
    'pem.md:1 [private-key-block]',
    'sas.md:1 [sas-signature]',
    'secret.md:1 [aws-secret-access-key]',
    'token.md:1 [github-token]',
  ]);
});

test('internal-host: real hosts are flagged, Java packages and JS properties are not', (t) => {
  const dir = makeRepo(t, {
    'hosts.md': [`curl ${'https://svc.team.'}${'corp/x'}`, `${'db01.team.'}${'internal:5432'}`, `${'build.team.'}${'corp'}`, `${at('svc', dotted('host', 'corp'))}`, ''].join('\n'),
    'Code.java': [`import ${dotted('com', 'acme', 'corp')};`, `package ${dotted('com', 'acme', 'internal')};`, `${dotted('this', 'private')}.x = 1;`, `x = ${dotted('config', 'network', 'local')};`, ''].join('\n'),
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), ['hosts.md:1 [internal-host]', 'hosts.md:2 [internal-host]', 'hosts.md:3 [internal-host]', 'hosts.md:4 [email-address, internal-host]']);
});

test('trailer allowlist entries apply to commit messages only, on the exact trailer line', (t) => {
  const dir = makeRepo(t, {
    'doc.md': `Co-authored-by: Copilot <${trailerEmail}>\nCopilot-Session: ${syntheticGuid()}\n`,
    'LICENSE': 'Copyright (c) 2026 Rob McKenna\n',
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.deepEqual(hits(result), ['doc.md:1 [email-address]', 'doc.md:2 [guid]']);
});

test('commit mode: multi-commit output has full short SHAs, honours the range, allows trailers', (t) => {
  const dir = makeRepo(t, { 'README.md': '# fixture\n' });
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `first ${at('owner', 'lookalike-domain.dev')}`);
  const first = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `second ${syntheticGuid()}`);
  const second = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `third\n\nCo-authored-by: Copilot <${trailerEmail}>\nCopilot-Session: ${syntheticGuid()}`);
  const third = git(dir, 'rev-parse', 'HEAD');

  const all = runCheck(dir, ['--commit-range', `${base}..${third}`]);
  assert.equal(all.status, 1, output(all));
  assert.deepEqual(hits(all), [`commit:${first.slice(0, 12)}:1 [email-address]`, `commit:${second.slice(0, 12)}:1 [guid]`].sort());
  assert.match(all.stdout, /3 commit message\(s\)/);

  const later = runCheck(dir, ['--commit-range', `${first}..${third}`]);
  assert.deepEqual(hits(later), [`commit:${second.slice(0, 12)}:1 [guid]`]);

  const trailersOnly = runCheck(dir, ['--commit-range', `${second}..${third}`]);
  assert.equal(trailersOnly.status, 0, output(trailersOnly));

  const term = syntheticTerm();
  git(dir, 'commit', '-q', '--allow-empty', '-m', `fourth ${term}`);
  const denied = runCheck(dir, ['--commit-range', `${third}..HEAD`], { LAB_DENYLIST: term });
  assert.deepEqual(hits(denied), [`commit:${git(dir, 'rev-parse', 'HEAD').slice(0, 12)}:1 [denylist-1]`]);
  assert.ok(!output(denied).includes(term));
});

test('commit mode scans every byte of a message, including U+001E and U+001F, and redacts the output', (t) => {
  const dir = makeRepo(t, { 'README.md': '# fixture\n' });
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');
  const term = syntheticTerm();
  const second = syntheticTerm();
  git(dir, 'commit', '-q', '--allow-empty', '-m', `subject\n\nbody \u001e after record separator \u001f after unit separator ${term}\n\u001e\u001f\u001e ${second}`);
  const tricky = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `clean ${syntheticGuid()}`);
  git(dir, 'commit', '-q', '--allow-empty', '--allow-empty-message', '-m', '');
  const head = git(dir, 'rev-parse', 'HEAD');

  const result = runCheck(dir, ['--commit-range', `${base}..${head}`], { LAB_DENYLIST: `${term},${second}` });
  assert.equal(result.status, 1, output(result));
  assert.match(result.stdout, /3 commit message\(s\)/);
  assert.deepEqual(hits(result).filter((line) => line.startsWith(`commit:${tricky.slice(0, 12)}:`)), [`commit:${tricky.slice(0, 12)}:3 [denylist-1]`, `commit:${tricky.slice(0, 12)}:4 [denylist-2]`]);
  assert.ok(hits(result).some((line) => /\[guid\]$/.test(line)));
  assert.ok(!output(result).includes(term) && !output(result).includes(second));

  const generic = runCheck(dir, ['--commit-range', `${base}..${head}`]);
  assert.deepEqual(hits(generic).map((line) => line.replace(/^commit:[0-9a-f]{12}/, 'commit')), ['commit:1 [guid]']);
});

test('commit mode never scans full history: ranges are validated and the default is origin/<base>..HEAD', (t) => {
  const dir = makeRepo(t, { 'README.md': '# fixture\n' });
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `bad ${at('owner', 'lookalike-domain.dev')}`);

  for (const range of ['HEAD', `${base}...HEAD`, `${base}..`, '--all']) {
    const result = runCheck(dir, ['--commit-range', range]);
    assert.equal(result.status, 2, `${range}: ${output(result)}`);
  }

  const noBase = runCheck(dir, ['--commit-messages']);
  assert.equal(noBase.status, 2);
  assert.match(noBase.stderr, /--commit-range/);

  git(dir, 'update-ref', 'refs/remotes/origin/main', base);
  const byDefault = runCheck(dir, ['--commit-messages']);
  assert.equal(byDefault.status, 1, output(byDefault));
  assert.match(byDefault.stdout, /origin\/main\.\.HEAD/);

  git(dir, 'update-ref', 'refs/remotes/origin/release', base);
  const byBaseRef = runCheck(dir, ['--commit-messages'], { GITHUB_BASE_REF: 'release' });
  assert.match(byBaseRef.stdout, /origin\/release\.\.HEAD/);
});

test('Unicode email domains and bare two-label internal hosts are flagged; code-like text is not', (t) => {
  const unicodeDomain = ['ex', '\u00e4', 'mple.dev'].join('');
  const hostSuffixes = ['corp', 'lan', 'intra'];
  const dir = makeRepo(t, {
    'unicode.md': [at('person', unicodeDomain), at('\u00e9l\u00e8ve', dotted('mail', unicodeDomain)), at('person', dotted('b\u00fccher', 'de')), ''].join('\n'),
    'hosts.md': [...hostSuffixes.map((suffix) => `connect to ${dotted('db01', suffix)} now`), `(${dotted('db01', 'corp')})`, dotted('files', 'lan'), ''].join('\n'),
    'near-misses.md': [
      `${dotted('this', 'corp')}.name = 1;`,
      `${dotted('this', 'lan')} = 1;`,
      `${dotted('config', 'lan')}[0] = ${dotted('data', 'corp')}(1);`,
      `${dotted('settings', 'corp', 'name')} = 2;`,
      `${dotted('db01', 'corp')}x and ${dotted('db01', 'corporate')}`,
      `${dotted('acme', 'corporation')} ${dotted('db01', 'landing')}`,
      `no-at-sign ${dotted('person', 'dev')} and ${at('', unicodeDomain)}`,
      `${at('person', 'localhost')} ${at('x', dotted('e', 'c'))}`,
      '',
    ].join('\n'),
    'Code.java': `import ${dotted('com', 'acme', 'corp')};\npackage ${dotted('org', 'acme', 'lan')};\nclass A {}\n`,
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'hosts.md:1 [internal-host]',
    'hosts.md:2 [internal-host]',
    'hosts.md:3 [internal-host]',
    'hosts.md:4 [internal-host]',
    'hosts.md:5 [internal-host]',
    'unicode.md:1 [email-address]',
    'unicode.md:2 [email-address]',
    'unicode.md:3 [email-address]',
  ]);
});

test('IDN email domains that need combining marks are flagged after IDNA validation; invalid domains are not', (t) => {
  // Devanagari, Thai, Tamil and Bengali labels all contain combining vowel signs or viramas.
  const domains = [
    dotted('\u0909\u0926\u093e\u0939\u0930\u0923', '\u092d\u093e\u0930\u0924'),
    dotted('\u0e15\u0e31\u0e27\u0e2d\u0e22\u0e48\u0e32\u0e07', '\u0e44\u0e17\u0e22'),
    dotted('\u0b89\u0ba4\u0bbe\u0bb0\u0ba3\u0bae\u0bcd', '\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf\u0bbe'),
    dotted('\u09ac\u09cd\u09af\u0995\u09cd\u09a4\u09bf', '\u09ac\u09be\u0982\u09b2\u09be'),
  ];
  const marked = domains[0];
  const dir = makeRepo(t, {
    'idn.md': [
      ...domains.map((domain) => `contact ${at('person', domain)} today`),
      at('\u0935\u094d\u092f\u0915\u094d\u0924\u093f', marked),
      at('person', dotted('mail', marked)),
      '',
    ].join('\n'),
    'invalid.md': [
      at('person', `\u0301${dotted('example', 'dev')}`),
      at('person', dotted('example', '\u0301\u0301')),
      at('person', '\u0915'.repeat(62) + '.dev'),
      at('person', marked.split('.')[0]),
      `${marked} without an at sign`,
      '',
    ].join('\n'),
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'idn.md:1 [email-address]',
    'idn.md:2 [email-address]',
    'idn.md:3 [email-address]',
    'idn.md:4 [email-address]',
    'idn.md:5 [email-address]',
    'idn.md:6 [email-address]',
  ]);
  assert.ok(!output(result).includes(marked));
});

test('IDNA CONTEXTO email domains (middle dot, Hebrew geresh/gershayim, Katakana middle dot) are flagged', (t) => {
  const domains = [
    dotted('l\u00b7l', 'cat'),
    dotted('\u05d0\u05f3\u05d1', 'example'),
    dotted('\u05d0\u05f4\u05d1', 'example'),
    dotted('\u30a2\u30fb\u30a2', 'jp'),
  ];
  const dir = makeRepo(t, {
    'contexto.md': [
      ...domains.map((domain) => `contact ${at('person', domain)}, thanks`),
      `<${at('person', domains[0])}>; (${at('person', domains[3])}).`,
      '',
    ].join('\n'),
    'not-emails.md': [
      at('person', dotted('example', 'c1')),
      at('person', dotted('\u0301example', 'dev')),
      `${at('person', 'example')}, ${dotted('l\u00b7l', 'cat')} without an at sign`,
      '',
    ].join('\n'),
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'contexto.md:1 [email-address]',
    'contexto.md:2 [email-address]',
    'contexto.md:3 [email-address]',
    'contexto.md:4 [email-address]',
    'contexto.md:5 [email-address]',
  ]);
  for (const domain of domains) assert.ok(!output(result).includes(domain));
});

test('a rejected or allowlisted email candidate cannot hide a valid address that overlaps it', (t) => {
  const dir = makeRepo(t, {
    'rejected-prefix.md': `${at('a', dotted('b', 'c1'))}${at('', dotted('real', 'com'))}\n`,
    'allowlisted-prefix.md': `${at('a', dotted('example', 'com'))}${at('', dotted('real', 'com'))}\n`,
    'chain.md': `${at('a', dotted('b', 'c1'))}${at('', dotted('x', 'c1'))}${at('', dotted('real', 'com'))}\n`,
    'all-rejected.md': `${at('a', dotted('b', 'c1'))}${at('', dotted('x', 'c1'))}\n`,
    'all-allowlisted.md': `${at('a', dotted('example', 'com'))}${at('', dotted('example', 'com'))}\n`,
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'allowlisted-prefix.md:1 [email-address]',
    'chain.md:1 [email-address]',
    'rejected-prefix.md:1 [email-address]',
  ]);
});

test('internal-host: package/import exemptions cover only the Java qualified name; URLs and bare hosts are still scanned', (t) => {
  const dir = makeRepo(t, {
    'bare.md': [`x = ${dotted('config', 'corp')};`, `${dotted('data', 'lan')} is down`, `ping ${dotted('svc', 'intra')}`, ''].join('\n'),
    'imports.js': [`import x from '${'https://'}${dotted('db02', 'corp')}/api';`, `import y from '${dotted('db05', 'corp')}';`, ''].join('\n'),
    'package.md': `package docs ${'https://'}${dotted('db03', 'lan')}/x\n`,
    'Mixed.java': [`import ${dotted('com', 'acme', 'corp')}; // see ${'https://'}${dotted('db04', 'corp')}/x`, `package ${dotted('com', 'acme', 'lan')}; ${dotted('db06', 'intra')}`, ''].join('\n'),
    'Clean.java': [
      `package ${dotted('com', 'example', 'corp')};`,
      `import ${dotted('com', 'acme', 'lan', '*')};`,
      `import static ${dotted('org', 'acme', 'intra', 'Util', 'helper')};`,
      `  import ${dotted('org', 'acme', 'corp')} ;`,
      '',
    ].join('\n'),
    'props.js': [`${dotted('obj', 'lan')}.x = 1;`, `${dotted('obj', 'corp')}(2);`, `${dotted('list', 'intra')}[0] = 3;`, `${dotted('this', 'lan')} = 4;`, ''].join('\n'),
  });
  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'bare.md:1 [internal-host]',
    'bare.md:2 [internal-host]',
    'bare.md:3 [internal-host]',
    'imports.js:1 [internal-host]',
    'imports.js:2 [internal-host]',
    'Mixed.java:1 [internal-host]',
    'Mixed.java:2 [internal-host]',
    'package.md:1 [internal-host]',
  ]);
});

test('denylist terms are not matched across line breaks inside other words; within-line and word-boundary splits are', (t) => {
  const term = syntheticTerm();
  const head = term.slice(0, 6);
  const tail = term.slice(6);
  const spaced = `${term.slice(0, 7)} ${term.slice(7)}`;
  const dir = makeRepo(t, {
    // the continuation is the start of a longer word, or the head is the end of a longer word
    'longer-tail.txt': `this is ${head}\n${tail}suffix more\n`,
    'longer-head.txt': `prefix${head}\n${tail} more\n`,
    'unrelated.txt': `${head}\nother words\n${tail}\n`,
    // true splits and separator changes are still found, on one line and across lines
    'split.txt': `see ${head}\n${tail} more\n`,
    'hyphenated.txt': `x ${head}-\n  ${tail}\n`,
    'same-line-separator.txt': `value: ${term.slice(0, 7)}-${term.slice(7)} here\n`,
    'underscored.txt': `${term.slice(0, 7)}_${term.slice(7)}\n`,
  });
  const result = runCheck(dir, [], { LAB_DENYLIST: spaced });
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'hyphenated.txt:1 [denylist-1]',
    'same-line-separator.txt:1 [denylist-1]',
    'split.txt:1 [denylist-1]',
    'underscored.txt:1 [denylist-1]',
  ]);
  assert.ok(!output(result).toLowerCase().includes(term));
});

// Each case is one line of at least 1 MB aimed at one rule's worst case.
const ADVERSARIAL_LINES = {
  'dotted labels (email, sharepoint, internal-host)': () => 'a.'.repeat(600000),
  'at-signs between labels': () => 'a@a.'.repeat(300000),
  'maximum-length local parts': () => `${'a'.repeat(64)}@x.`.repeat(18000),
  'overlapping email candidates': () => 'a@b.c1@'.repeat(150000),
  'long domain chains without a valid TLD': () => `a@${'a.'.repeat(120)}1`.repeat(4500),
  'URL-like prefixes': () => `//${'a.'.repeat(20)}`.repeat(25000),
  'hyphenated labels': () => `${'a-'.repeat(31)}a.`.repeat(18000),
  'unicode letters': () => '\u00e4.'.repeat(400000),
  'digits': () => '1'.repeat(1200000),
  'GUID-like groups': () => '00000000-'.repeat(130000),
  'ARN prefixes': () => 'arn:aws:'.repeat(150000) + 'a-'.repeat(1000),
  'long ARN service names': () => `arn:aws${'a-'.repeat(40)}:${'a-'.repeat(40)}`.repeat(9000),
  'azure credential keys with padding': () => `AccountKey${' '.repeat(40)}`.repeat(25000),
  'one long credential value': () => `SharedAccessKey=${'a'.repeat(1200000)}`,
  'AWS secret key separators': () => `aws_secret_access_key${'='.repeat(40)}`.repeat(20000),
  'SAS and token runs': () => `?sig=${'a'.repeat(1200000)}`,
  'GitHub token run': () => `ghp_${'a'.repeat(1200000)}`,
  'private key header words': () => `-----BEGIN ${'A '.repeat(5)}`.repeat(80000),
  'unbounded private key words': () => `-----BEGIN ${'A '.repeat(600000)}`,
  'repeated short denylist term': () => 'zz '.repeat(400000),
};

test('adversarial single-line files (1 MB or more) finish within a strict budget for every rule and the denylist', async (t) => {
  const budgetMs = 10000;
  const queue = Object.entries(ADVERSARIAL_LINES).map(([label, build]) => {
    const line = build();
    assert.ok(Buffer.byteLength(line) >= 1000000, `${label} must be at least 1 MB`);
    const dir = mkDir(t);
    write(dir, 'big.txt', `${line}\n`);
    return { label, dir };
  });
  const failures = [];
  const worker = async () => {
    for (let item = queue.pop(); item; item = queue.pop()) {
      const started = Date.now();
      const outcome = await new Promise((resolve) => {
        execFile(
          process.execPath,
          [scriptPath],
          {
            cwd: item.dir,
            env: { ...process.env, LAB_DENYLIST: 'zz,zzsyn-never-present', GIT_CEILING_DIRECTORIES: os.tmpdir() },
            timeout: budgetMs,
            killSignal: 'SIGKILL',
            maxBuffer: 64 * 1024 * 1024,
          },
          (error, stdout, stderr) => resolve({ error, stderr }),
        );
      });
      const elapsed = Date.now() - started;
      const status = outcome.error ? outcome.error.code : 0;
      if (outcome.error && outcome.error.killed) failures.push(`${item.label}: did not finish within ${budgetMs} ms`);
      else if (status !== 0 && status !== 1) failures.push(`${item.label}: exit ${status}: ${outcome.stderr}`);
      else if (elapsed >= budgetMs) failures.push(`${item.label}: took ${elapsed} ms`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  assert.deepEqual(failures, []);
});

test('Q15: the allowlist cannot add, remove or substitute an approved built-in definition', (t) => {
  const dir = makeRepo(t, { 'a.md': 'fine\n' });
  const eleventh = { id: syntheticGuid(), name: 'Owner', kind: 'role', source: 'https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/general#owner' };
  const mutate = (change) => {
    const content = realAllowlist();
    change(content.builtInIds);
    return content;
  };
  const cases = {
    'added entry': mutate((ids) => ids.push(eleventh)),
    'removed entry': mutate((ids) => ids.pop()),
    'all removed': mutate((ids) => ids.splice(0)),
    'builtInIds omitted': (() => {
      const content = realAllowlist();
      delete content.builtInIds;
      return content;
    })(),
    'substituted id': mutate((ids) => {
      ids[3] = { ...ids[3], id: eleventh.id };
    }),
    'substituted id, same count and metadata': mutate((ids) => {
      ids[0] = { ...eleventh, name: ids[0].name, source: ids[0].source };
    }),
    'renamed': mutate((ids) => {
      ids[1] = { ...ids[1], name: 'Owner' };
    }),
    'kind changed': mutate((ids) => {
      ids[2] = { ...ids[2], kind: 'policy' };
    }),
    'source changed': mutate((ids) => {
      ids[4] = { ...ids[4], source: 'https://learn.microsoft.com/azure/other' };
    }),
    'duplicate entry replacing another': mutate((ids) => {
      ids[9] = { ...ids[0] };
    }),
    'extra key': mutate((ids) => {
      ids[5] = { ...ids[5], note: 'x' };
    }),
  };
  for (const [label, content] of Object.entries(cases)) {
    const result = runCheck(dir, ['--allowlist', writeAllowlist(t, content)]);
    assert.equal(result.status, 2, `${label}: ${output(result)}`);
    assert.match(result.stderr, /builtInIds/, label);
  }

  // An eleventh GUID is not content-allowed either, with the real allowlist.
  const target = makeRepo(t, { 'b.md': `${eleventh.id}\n` });
  assert.deepEqual(hits(runCheck(target)), ['b.md:1 [guid]']);
});

test('binary and unreadable tracked files are findings, not silent passes', (t) => {
  const dir = makeRepo(t, {});
  const asciiPdf = `%PDF-1.4\n1 0 obj\n<< /Title (${at('someone', 'lookalike-domain.dev')}) >>\nendobj\n%%EOF\n`;
  write(dir, 'doc.pdf', asciiPdf);
  write(dir, 'renamed.txt', asciiPdf);
  write(dir, 'photo.png', 'plain ascii that is not an image\n');
  write(dir, 'archive.dat', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from('ascii only\n')]));
  write(dir, 'latin1.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  write(dir, 'truncated.txt', Buffer.from([0x61, 0xe2, 0x82]));
  write(dir, 'zero-byte.txt', Buffer.from([0x61, 0x00, 0x62]));
  write(dir, 'odd-utf16be.txt', Buffer.from([0xfe, 0xff, 0x00, 0x61, 0x00]));
  write(dir, 'bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${at('lab', 'lookalike-domain.dev')}\n`)]));
  write(dir, 'plain.txt', 'caf\u00e9 and a UTF-8 line\n');
  write(dir, 'gone.txt', 'tracked, then deleted from the work tree\n');
  write(dir, 'swapped.txt', 'tracked file, later replaced by a directory\n');
  git(dir, 'add', '-A');
  fs.rmSync(path.join(dir, 'gone.txt'));
  fs.rmSync(path.join(dir, 'swapped.txt'));
  write(dir, 'swapped.txt/inner.txt', 'inside\n');

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result), [
    'archive.dat:file [binary-file]',
    'bom.txt:1 [email-address]',
    'doc.pdf:file [binary-file]',
    'gone.txt:file [unreadable-file]',
    'latin1.txt:file [invalid-text-encoding]',
    'odd-utf16be.txt:file [invalid-text-encoding]',
    'photo.png:file [binary-file]',
    'renamed.txt:file [binary-file]',
    'swapped.txt:file [unreadable-file]',
    'truncated.txt:file [invalid-text-encoding]',
    'zero-byte.txt:file [binary-file]',
  ]);
  assert.match(result.stdout, /scanned 12 file\(s\)/);
});

test('a reviewed binary pinned by path and sha256 passes; a changed one fails again', (t) => {
  const pdf = Buffer.from('%PDF-1.4\nsynthetic\n%%EOF\n');
  const dir = makeRepo(t, { 'docs/figure.pdf': pdf, 'docs/other.pdf': pdf });
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  const allow = writeAllowlist(t, allowlistWith({ binaryFiles: [{ path: 'docs/figure.pdf', sha256: sha, reason: 'synthetic fixture' }] }));

  const pinned = runCheck(dir, ['--allowlist', allow]);
  assert.deepEqual(hits(pinned), ['docs/other.pdf:file [binary-file]']);

  write(dir, 'docs/figure.pdf', Buffer.concat([pdf, Buffer.from('changed\n')]));
  assert.deepEqual(hits(runCheck(dir, ['--allowlist', allow])), ['docs/figure.pdf:file [binary-file]', 'docs/other.pdf:file [binary-file]']);
});

const NPMJS = 'registry.npmjs.org';
const DENIED_HOST = 'feed.registry.example';
const ARTIFACTS_HOST = 'pkgs.dev.azure.com';
const ARTIFACTS_LEGACY_HOST = 'contoso.pkgs.visualstudio.com';
const NOT_A_URL = 'is not a URL, so it cannot be matched to an authorized registry host';
const tarball = (host, name = 'pkg') => `https://${host}/${name}/-/${name}-1.0.0.tgz`;
const lockfile = (packages) =>
  `${JSON.stringify({ name: 'fixture', version: '0.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'fixture', version: '0.0.0' }, ...packages } }, null, 2)}\n`;
const withResolved = (resolved) => ({ version: '1.0.0', resolved });

test('registry guard: a neutral lockfile passes, including file: and relative links', (t) => {
  const dir = makeRepo(t, {
    'app/package-lock.json': lockfile({
      'node_modules/left': withResolved(tarball(NPMJS, 'left')),
      'node_modules/@scope/right': withResolved(tarball(NPMJS, '@scope/right')),
      'node_modules/local-a': { resolved: 'file:../support', link: true },
      '../support': { version: '0.0.0' },
      'node_modules/local-b': { resolved: '../other', link: true },
    }),
    'npm-shrinkwrap.json': lockfile({ 'node_modules/left': withResolved(tarball(NPMJS, 'left')) }),
  });

  const result = runCheck(dir);
  assert.equal(result.status, 0, output(result));
  assert.deepEqual(hits(result), []);
});

test('registry guard: private feed hosts in committed lockfiles fail with file, package path and host, whatever the file name case', (t) => {
  const bad = (name) => lockfile({ [`node_modules/${name}`]: withResolved(tarball(DENIED_HOST, name)) });
  const dir = makeRepo(t, {
    'app/package-lock.json': lockfile({
      'node_modules/clean': withResolved(tarball(NPMJS, 'clean')),
      'node_modules/via-feed': withResolved(tarball(DENIED_HOST, 'via-feed')),
      'node_modules/via-artifacts': withResolved(tarball(ARTIFACTS_HOST, 'via-artifacts')),
      'node_modules/via-legacy': withResolved(tarball(ARTIFACTS_LEGACY_HOST, 'via-legacy')),
    }),
    'shrink/npm-shrinkwrap.json': bad('via-shrinkwrap'),
    'hidden/node_modules/.package-lock.json': bad('via-hidden'),
    'upper/Package-Lock.json': bad('via-upper'),
    'upper/NPM-SHRINKWRAP.JSON': bad('via-upper-shrinkwrap'),
  });

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  const notAllowed = (host) => `resolved uses host ${host}, which is not in the registry allowlist`;
  assert.deepEqual(hits(result).sort(), [
    `app/package-lock.json:node_modules/via-artifacts [registry-lockfile-host] ${notAllowed(ARTIFACTS_HOST)}`,
    `app/package-lock.json:node_modules/via-feed [registry-lockfile-host] ${notAllowed(DENIED_HOST)}`,
    `app/package-lock.json:node_modules/via-legacy [registry-lockfile-host] ${notAllowed(ARTIFACTS_LEGACY_HOST)}`,
    `hidden/node_modules/.package-lock.json:node_modules/via-hidden [registry-lockfile-host] ${notAllowed(DENIED_HOST)}`,
    `shrink/npm-shrinkwrap.json:node_modules/via-shrinkwrap [registry-lockfile-host] ${notAllowed(DENIED_HOST)}`,
    `upper/NPM-SHRINKWRAP.JSON:node_modules/via-upper-shrinkwrap [registry-lockfile-host] ${notAllowed(DENIED_HOST)}`,
    `upper/Package-Lock.json:node_modules/via-upper [registry-lockfile-host] ${notAllowed(DENIED_HOST)}`,
  ]);
});

test('registry guard: look-alike, port, protocol, credential and host-less resolved values fail; lockfile v1 nesting is walked', (t) => {
  const lock = {
    name: 'fixture',
    lockfileVersion: 1,
    requires: true,
    dependencies: {
      outer: {
        version: '1.0.0',
        resolved: tarball(NPMJS, 'outer'),
        dependencies: {
          lookalike: withResolved(tarball(`${NPMJS}.registry.example.net`, 'lookalike')),
          ported: withResolved(`https://${NPMJS}:8443/ported/-/ported-1.0.0.tgz`),
          plain: withResolved(`http://${NPMJS}/plain/-/plain-1.0.0.tgz`),
          gitplus: withResolved(`git+https://${NPMJS}/gitplus.git`),
          ftp: withResolved(`ftp://${NPMJS}/ftp/-/ftp-1.0.0.tgz`),
          credentialed: withResolved(`https://user:secret-value@${NPMJS}/credentialed/-/credentialed-1.0.0.tgz`),
          shorthand: withResolved('someone/repo'),
          unauthorized: withResolved(tarball('registry.example.net', 'unauthorized')),
          unc: withResolved('file://fileserver/share/pkg.tgz'),
          share: withResolved('\\\\fileserver\\share\\pkg.tgz'),
          numeric: withResolved(42),
          nested: { version: tarball(DENIED_HOST, 'nested'), requires: { dep: `git+ssh://${DENIED_HOST}/dep.git` } },
        },
      },
    },
  };
  const dir = makeRepo(t, { 'package-lock.json': `${JSON.stringify(lock)}\n` });

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  const base = 'package-lock.json:node_modules/outer/node_modules';
  const notAllowed = (host) => `uses host ${host}, which is not in the registry allowlist`;
  assert.deepEqual(hits(result), [
    'package-lock.json:1 [email-address]', // user:secret@host also looks like an email address to the generic rule
    `${base}/credentialed [registry-lockfile-host] resolved embeds credentials in the URL (host ${NPMJS})`,
    `${base}/ftp [registry-lockfile-host] resolved uses protocol ftp: (host ${NPMJS}); only https is allowed`,
    `${base}/gitplus [registry-lockfile-host] resolved uses protocol git+https: (host ${NPMJS}); only https is allowed`,
    `${base}/lookalike [registry-lockfile-host] resolved ${notAllowed(`${NPMJS}.registry.example.net`)}`,
    `${base}/nested#requires.dep [registry-lockfile-host] spec ${notAllowed(DENIED_HOST)}`,
    `${base}/nested#version [registry-lockfile-host] spec ${notAllowed(DENIED_HOST)}`,
    `${base}/numeric [registry-lockfile-host] has a "resolved" value that is not a string`,
    `${base}/plain [registry-lockfile-host] resolved uses protocol http: (host ${NPMJS}); only https is allowed`,
    `${base}/ported [registry-lockfile-host] resolved ${notAllowed(`${NPMJS}:8443`)}`,
    `${base}/share [registry-lockfile-host] resolved is a network share path, so it cannot be matched to an authorized registry host`,
    `${base}/shorthand [registry-lockfile-host] resolved ${NOT_A_URL}`,
    `${base}/unauthorized [registry-lockfile-host] resolved ${notAllowed('registry.example.net')}`,
    `${base}/unc [registry-lockfile-host] resolved is a file: link to another host, so it cannot be matched to an authorized registry host`,
  ]);
  assert.ok(!output(result).includes('secret-value'));

  write(dir, 'package-lock.json', '{ not json');
  git(dir, 'add', '-A');
  assert.deepEqual(hits(runCheck(dir)), ['package-lock.json:file [lockfile-unparseable]']);

  for (const content of ['[]', '[{"packages":{}}]', 'null', '"text"', '42']) {
    write(dir, 'package-lock.json', `${content}\n`);
    git(dir, 'add', '-A');
    assert.deepEqual(hits(runCheck(dir)), ['package-lock.json:file [lockfile-unparseable]'], content);
  }
});

test('registry guard: lockfile entries without resolved are checked through their spec', (t) => {
  const dir = makeRepo(t, {
    'package-lock.json': lockfile({
      'node_modules/by-url': { version: tarball(DENIED_HOST, 'by-url') },
      'node_modules/by-git': { version: `git+https://${DENIED_HOST}/by-git.git#abc123` },
      'node_modules/by-range': { version: '1.2.3', dependencies: { dep: '^1.0.0', alias: 'npm:other@^2.0.0' } },
    }),
  });

  assert.deepEqual(hits(runCheck(dir)), [
    `package-lock.json:node_modules/by-git#version [registry-lockfile-host] spec uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    `package-lock.json:node_modules/by-url#version [registry-lockfile-host] spec uses host ${DENIED_HOST}, which is not in the registry allowlist`,
  ]);
});

test('registry guard: .npmrc is parsed like npm does; hosts are checked even when a placeholder appears elsewhere in the value', (t) => {
  const exampleConfig = fs.readFileSync(path.join(repoRoot, '.npmrc.example'), 'utf8');
  const lines = [
    '# comment',
    `registry=https://${DENIED_HOST}/npm/ ; trailing comment`,
    `registry=https://${DENIED_HOST}/\${FEED_PATH}/`,
    `registry="https://${DENIED_HOST}/"`,
    `"@org:registry"=https://${DENIED_HOST}/`,
    `@org:registry[]=https://${DENIED_HOST}/`,
    `//${DENIED_HOST}:_authToken=\${NPM_TOKEN}`,
    `//${DENIED_HOST}/org/:_authToken=\${NPM_TOKEN}`,
    `//${NPMJS}/:_authToken=literal-value`,
    `//${NPMJS}/:_auth = literal-value`,
    '_password=literal-value',
    'username=someone',
    `//\${FEED_HOST}/:_authToken=\${NPM_TOKEN}`,
    `registry=https://${NPMJS}/ # ${DENIED_HOST}`,
    'registry=${NPM_REGISTRY}',
    'registry=https://${FEED_HOST}/npm/',
    '_authToken=${NPM_TOKEN}',
    `//${NPMJS}/:_authToken=`,
    `; registry=https://${DENIED_HOST}/`,
    '[section]',
    `//${DENIED_HOST}:\${PORT}/:_authToken=\${NPM_TOKEN}`,
    `//${DENIED_HOST}:\${PORT}/org/:_authToken=\${NPM_TOKEN}`,
    `registry=https://${DENIED_HOST}:\${PORT}/npm/`,
    `registry=\${HTTPS}//${DENIED_HOST}/npm/`,
    `registry=\${HTTPS}${DENIED_HOST}/npm/`,
    `//${NPMJS}:\${PORT}/:_authToken=\${NPM_TOKEN}`,
    '//${FEED_HOST}:${PORT}/:_authToken=${NPM_TOKEN}',
    'registry=https://${FEED_HOST}:${PORT}/npm/',
    `registry=\${HTTPS}//${NPMJS}/`,
    'registry=${HTTPS}//${FEED_HOST}/npm/',
    'registry=${NPM_REGISTRY}/npm/',
  ];
  const dir = makeRepo(t, {
    '.npmrc.example': exampleConfig,
    'tools/.npmrc.sample': `registry=https://${DENIED_HOST}/npm/\n`,
    'tools/.npmrc.example': `//pkgs.example.com/npm/:_authToken=literal-value\n`,
    'good/.npmrc': `registry=https://${NPMJS}/\n@org:registry=https://${NPMJS}/\n`,
    'cased/.NPMRC': `registry=https://${DENIED_HOST}/\n`,
    'bad/.npmrc': `${lines.join('\n')}\n`,
  });

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  const notAllowed = (subject) => `${subject} uses host ${DENIED_HOST}, which is not in the registry allowlist`;
  const literal = (key) => `credential ${key} has a literal value; reference an environment variable with a \${NAME} placeholder`;
  const expected = [
    `bad/.npmrc:2 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:3 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:4 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:5 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:6 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:7 [registry-config-host] ${notAllowed('credential scope')}`,
    `bad/.npmrc:8 [registry-config-host] ${notAllowed('credential scope')}`,
    `bad/.npmrc:9 [registry-config-host] ${literal('_authToken')}`,
    `bad/.npmrc:10 [registry-config-host] ${literal('_auth')}`,
    `bad/.npmrc:11 [registry-config-host] ${literal('_password')}`,
    `bad/.npmrc:12 [registry-config-host] ${literal('username')}`,
    `bad/.npmrc:21 [registry-config-host] ${notAllowed('credential scope')}`,
    `bad/.npmrc:22 [registry-config-host] ${notAllowed('credential scope')}`,
    `bad/.npmrc:23 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:24 [registry-config-host] ${notAllowed('registry')}`,
    `bad/.npmrc:25 [registry-config-host] registry ${NOT_A_URL}`,
    `cased/.NPMRC:1 [registry-config-host] ${notAllowed('registry')}`,
    `tools/.npmrc.example:1 [registry-config-host] ${literal('_authToken')}`,
    `tools/.npmrc.sample:1 [registry-config-host] ${notAllowed('registry')}`,
  ];
  assert.deepEqual(hits(result).sort(), expected.sort());
  assert.ok(!output(result).includes('literal-value'));
});

test('registry guard: a local .npmrc that git ignores is not scanned', (t) => {
  const dir = mkDir(t);
  git(dir, 'init', '-q');
  write(dir, '.gitignore', '.npmrc\n');
  write(dir, '.npmrc', `registry=https://${DENIED_HOST}/npm/\n//${DENIED_HOST}/npm/:_authToken=literal-value\n`);
  write(dir, 'README.md', 'notes\n');
  git(dir, 'add', '-A');

  const result = runCheck(dir);
  assert.equal(result.status, 0, output(result));
  assert.deepEqual(hits(result), []);
  assert.match(result.stdout, /scanned 2 file\(s\)/);
});

test('registry guard: publishConfig is parsed like .npmrc; the neutral registry and other fields pass', (t) => {
  const manifest = (publishConfig) => `${JSON.stringify({ name: 'fixture', version: '0.0.0', publishConfig })}\n`;
  const dir = makeRepo(t, {
    'ok/package.json': manifest({ registry: `https://${NPMJS}/`, access: 'public', '//pkgs.example.com/:_authToken': '${NPM_TOKEN}' }),
    'env/package.json': manifest({ registry: '${NPM_REGISTRY}' }),
    'none/package.json': `${JSON.stringify({ name: 'fixture', version: '0.0.0' })}\n`,
    'bad/package.json': manifest({
      registry: 'https://registry.example.net/',
      '@org:registry': `https://${DENIED_HOST}/npm/`,
      'other:registry': `https://${DENIED_HOST}/\${FEED_PATH}/`,
      [`//${DENIED_HOST}/:_authToken`]: '${NPM_TOKEN}',
      [`//${NPMJS}/:_authToken`]: 'literal-value',
      'third:registry': `\${HTTPS}//${DENIED_HOST}/npm/`,
      [`//${DENIED_HOST}:\${PORT}/org/:_authToken`]: '${NPM_TOKEN}',
    }),
  });

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  assert.deepEqual(hits(result).sort(), [
    `bad/package.json:publishConfig.//${DENIED_HOST}:\${PORT}/org/:_authToken [registry-config-host] credential scope uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    `bad/package.json:publishConfig.third:registry [registry-config-host] registry uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    `bad/package.json:publishConfig.//${NPMJS}/:_authToken [registry-config-host] credential _authToken has a literal value; reference an environment variable with a \${NAME} placeholder`,
    `bad/package.json:publishConfig.//${DENIED_HOST}/:_authToken [registry-config-host] credential scope uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    `bad/package.json:publishConfig.@org:registry [registry-config-host] registry uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    `bad/package.json:publishConfig.other:registry [registry-config-host] registry uses host ${DENIED_HOST}, which is not in the registry allowlist`,
    'bad/package.json:publishConfig.registry [registry-config-host] registry uses host registry.example.net, which is not in the registry allowlist',
  ].sort());
});

test('registry guard: package.json dependency specs that name a URL or git host are checked; ranges and local links pass', (t) => {
  const manifest = (fields) => `${JSON.stringify({ name: 'fixture', version: '0.0.0', ...fields })}\n`;
  const dir = makeRepo(t, {
    'ok/package.json': manifest({
      dependencies: { range: '^1.0.0', tag: 'latest', alias: 'npm:other@^2.0.0', local: 'file:../local', relative: '../other', workspace: 'workspace:*', '@demo/color': 'file:../color' },
      devDependencies: { tarball: tarball(NPMJS, 'tarball') },
      overrides: { range: '1.2.3', nested: { deep: '^2.0.0' }, '@demo/color': '$@demo/color', 'left@^1': { '@demo/color': '$@demo/color', range: '$range' } },
    }),
    'bad/package.json': manifest({
      dependencies: { byUrl: tarball(DENIED_HOST, 'by-url'), byGit: `git+https://${DENIED_HOST}/by-git.git`, onGithub: 'github:someone/repo', short: 'someone/repo' },
      devDependencies: { plain: `http://${NPMJS}/plain/-/plain-1.0.0.tgz` },
      optionalDependencies: { unc: 'file://fileserver/share/pkg.tgz', share: '\\\\fileserver\\share\\pkg.tgz' },
      peerDependencies: { viaGit: `git+ssh://${DENIED_HOST}/peer.git` },
      overrides: { top: tarball(DENIED_HOST, 'top'), nested: { deep: tarball(DENIED_HOST, 'deep') }, '@demo/color': '$@demo/missing', viaRef: '$byUrl', scoped: 'someone/repo' },
    }),
    'broken/package.json': '{ not json',
  });

  const result = runCheck(dir);
  assert.equal(result.status, 1, output(result));
  const notAllowed = (host) => `dependency spec uses host ${host}, which is not in the registry allowlist`;
  assert.deepEqual(hits(result).sort(), [
    `bad/package.json:dependencies.byGit [registry-dependency-host] ${notAllowed(DENIED_HOST)}`,
    `bad/package.json:dependencies.byUrl [registry-dependency-host] ${notAllowed(DENIED_HOST)}`,
    'bad/package.json:dependencies.onGithub [registry-dependency-host] dependency spec is a hosted git shorthand, so it cannot be matched to an authorized registry host',
    'bad/package.json:dependencies.short [registry-dependency-host] dependency spec is a git shorthand, so it cannot be matched to an authorized registry host',
    `bad/package.json:devDependencies.plain [registry-dependency-host] dependency spec uses protocol http: (host ${NPMJS}); only https is allowed`,
    `bad/package.json:optionalDependencies.share [registry-dependency-host] dependency spec is a network share path, so it cannot be matched to an authorized registry host`,
    'bad/package.json:optionalDependencies.unc [registry-dependency-host] dependency spec is a file: link to another host, so it cannot be matched to an authorized registry host',
    `bad/package.json:overrides.@demo/color [registry-dependency-host] dependency spec is an override reference to a package that is not a direct dependency, so it cannot be matched to an authorized registry host`,
    `bad/package.json:overrides.nested.deep [registry-dependency-host] ${notAllowed(DENIED_HOST)}`,
    'bad/package.json:overrides.scoped [registry-dependency-host] dependency spec is a git shorthand, so it cannot be matched to an authorized registry host',
    `bad/package.json:overrides.top [registry-dependency-host] ${notAllowed(DENIED_HOST)}`,
    `bad/package.json:peerDependencies.viaGit [registry-dependency-host] ${notAllowed(DENIED_HOST)}`,
    'broken/package.json:file [manifest-unparseable]',
  ]);
});

test('registry guard: the allowlist is fail-closed, validated, and extending it authorizes a reviewed host', (t) => {
  const dir = makeRepo(t, { 'package-lock.json': lockfile({ 'node_modules/pkg': withResolved(tarball('registry.example.net', 'pkg')) }) });
  const entry = { id: 'reviewed-mirror', host: 'registry.example.net', scopes: ['lockfile'], reason: 'synthetic reviewed mirror' };
  const run = (registryHosts) => runCheck(dir, ['--allowlist', writeAllowlist(t, allowlistWith({ registryHosts }))]);

  assert.equal(run([entry]).status, 0);
  const missing = { ...realAllowlist() };
  delete missing.registryHosts;
  assert.deepEqual(hits(runCheck(dir, ['--allowlist', writeAllowlist(t, missing)])), [
    'package-lock.json:node_modules/pkg [registry-lockfile-host] resolved uses host registry.example.net, which is not in the registry allowlist',
  ]);

  for (const invalid of [
    [{ ...entry, host: '*.example.net' }],
    [{ ...entry, host: 'https://registry.example.net/' }],
    [{ ...entry, reason: ' ' }],
    [{ ...entry, scopes: ['everything'] }],
    [{ ...entry, extra: true }],
    [entry, entry],
  ]) {
    const result = run(invalid);
    assert.equal(result.status, 2, JSON.stringify(invalid));
    assert.match(result.stderr, /registryHosts #\d/);
  }
  assert.equal(run('registry.example.net').status, 2);

  const second = writeAllowlist(t, allowlistWith({ registryHosts: [{ ...entry, pathRegex: 'reviewed/.*' }] }));
  write(dir, 'reviewed/package-lock.json', lockfile({ 'node_modules/pkg': withResolved(tarball('registry.example.net', 'pkg')) }));
  git(dir, 'add', '-A');
  assert.deepEqual(hits(runCheck(dir, ['--allowlist', second])), [
    'package-lock.json:node_modules/pkg [registry-lockfile-host] resolved uses host registry.example.net, which is not in the registry allowlist',
  ]);
});

test('registry guard: a denylisted host or package name is redacted from the output', (t) => {
  const term = syntheticTerm();
  const dir = makeRepo(t, { 'package-lock.json': lockfile({ [`node_modules/${term}-lib`]: withResolved(tarball(`feed-${term}.example.net`, 'lib')) }) });

  const result = runCheck(dir, [], { LAB_DENYLIST: term });
  assert.equal(result.status, 1, output(result));
  assert.ok(!output(result).includes(term));
  assert.ok(hits(result).some((line) => line.includes('[registry-lockfile-host]') && line.includes('[redacted-host]')));
});

test('usage and I/O errors exit 2', (t) => {
  const dir = makeRepo(t, { 'a.txt': 'fine\n' });
  assert.equal(runCheck(dir, ['--no-such-option']).status, 2);
  assert.equal(runCheck(dir, [path.join(dir, 'missing')]).status, 2);
  assert.equal(runCheck(dir, ['--allowlist', path.join(dir, 'missing.json')]).status, 2);
  assert.equal(runCheck(dir, ['--commit-range']).status, 2);
});

test('this repository passes with and without a denylist, and the scan is not empty', () => {
  const withTerm = runCheck(repoRoot, ['--require-denylist'], { LAB_DENYLIST: syntheticTerm() });
  assert.equal(withTerm.status, 0, output(withTerm));
  assert.doesNotMatch(withTerm.stdout, /WARNING/);
  const scanned = Number(/scanned (\d+) file/.exec(withTerm.stdout)[1]);
  assert.ok(scanned > 20, withTerm.stdout);

  const without = runCheck(repoRoot);
  assert.equal(without.status, 0, output(without));
  assert.match(without.stdout, /WARNING: LAB_DENYLIST is not set/);
});
