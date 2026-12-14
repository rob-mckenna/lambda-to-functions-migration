const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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
    fs.writeFileSync(file, JSON.stringify({ version: 2, rules: [rule] }));
    const loaded = runCheck(dir, ['--allowlist', file], { LAB_DENYLIST: term });
    assert.equal(loaded.status, 2, `${label}: ${output(loaded)}`);
  }
});

test('allowlist regexes are full-match: an entry cannot be widened by a substring', (t) => {
  const dir = makeRepo(t, { 'a.md': `mail ${at('p', 'x-example.com')}\n` });
  const file = path.join(mkDir(t), 'allow.json');
  fs.writeFileSync(file, JSON.stringify({ version: 2, rules: [{ id: 'x', ruleId: 'email-address', matchRegex: 'example\\.com' }] }));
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
    '.squad-templates/notes.md': bad,
    '.github/skills/test-discipline/SKILL.md': bad,
    '.github/skills/functions-migration-standards/SKILL.md': bad,
    '.github/skills/other-skill/SKILL.md': bad,
    'docs/ok.md': 'fine\n',
  });

  const main = runCheck(dir);
  assert.equal(main.status, 1);
  assert.deepEqual(hits(main), [
    '.github/skills/functions-migration-standards/SKILL.md:1 [email-address]',
    '.github/skills/other-skill/SKILL.md:1 [email-address]',
  ]);
  assert.match(main.stdout, /scanned 3 file\(s\)/);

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
    'hosts.md': [`curl ${'https://svc.team.'}${'corp/x'}`, `${'db01.team.'}${'internal:5432'}`, `${'build.team.'}${'corp'}`, `${at('svc', 'host.corp')}`, ''].join('\n'),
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
