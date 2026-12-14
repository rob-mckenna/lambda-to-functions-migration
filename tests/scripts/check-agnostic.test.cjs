const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'check-agnostic');
const allowlistPath = path.join(repoRoot, 'scripts', 'check-agnostic.allowlist.json');
const tempParent = path.join(repoRoot, 'tests', '.tmp');

fs.mkdirSync(tempParent, { recursive: true });

function runCheck(cwd, args = [], env = {}) {
  return spawnSync(process.execPath, [scriptPath, '--allowlist', allowlistPath, ...args], {
    cwd,
    env: { ...process.env, LAB_DENYLIST: '', LAB_DENYLIST_FILE: '', ...env },
    encoding: 'utf8',
  });
}

function mkFixture(t) {
  const dir = fs.mkdtempSync(path.join(tempParent, 'check-agnostic-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function syntheticEmail(localPart, domainPart) {
  return `${localPart}@${domainPart}`;
}

function syntheticGuid(chunks) {
  return chunks.join('-');
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
}

test('fails on denylist match and redacts term from output', (t) => {
  const fixture = mkFixture(t);
  fs.writeFileSync(path.join(fixture, 'notes.txt'), 'Account owner: Contoso\n', 'utf8');

  const result = runCheck(fixture, [], { LAB_DENYLIST: 'Contoso' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /notes\.txt:1/);
  assert.doesNotMatch(result.stdout, /Contoso/);
});

test('reads denylist terms from file when provided', (t) => {
  const fixture = mkFixture(t);
  fs.writeFileSync(path.join(fixture, 'notes.txt'), 'Legacy alias: Fabrikam\n', 'utf8');
  fs.writeFileSync(path.join(fixture, 'deny.txt'), 'Fabrikam\n', 'utf8');

  const result = runCheck(fixture, ['--denylist-file', 'deny.txt']);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /notes\.txt:1/);
  assert.doesNotMatch(result.stdout, /Fabrikam/);
});

test('applies N-06 scope skips on main mode and scans all files in participant mode', (t) => {
  const fixture = mkFixture(t);
  const squadFile = path.join(fixture, '.squad', 'notes.md');
  const skillFile = path.join(fixture, '.github', 'skills', 'squad', 'notes.md');
  const sharepointHost = ['tenant', 'sharepoint', 'com'].join('.');

  fs.mkdirSync(path.dirname(squadFile), { recursive: true });
  fs.mkdirSync(path.dirname(skillFile), { recursive: true });
  fs.writeFileSync(squadFile, `Owner: ${syntheticEmail('lab', 'contoso.dev')}\n`, 'utf8');
  fs.writeFileSync(skillFile, `Portal: ${sharepointHost}\n`, 'utf8');

  const mainScope = runCheck(fixture);
  assert.equal(mainScope.status, 0);

  const participantScope = runCheck(fixture, ['--participant-edition']);
  assert.equal(participantScope.status, 1);
  assert.match(participantScope.stdout, /\.squad\/notes\.md:1/);
  assert.match(participantScope.stdout, /\.github\/skills\/squad\/notes\.md:1/);
});

test('allows documented placeholders and blocks non-placeholder generic patterns', (t) => {
  const fixture = mkFixture(t);
  const zeroGuid = syntheticGuid(['00000000', '0000', '0000', '0000', '000000000000']);
  const realGuid = syntheticGuid(['11111111', '2222', '3333', '4444', '555555555555']);
  const lines = [
    `Allowed email: ${syntheticEmail('person', 'example.com')}`,
    `Allowed guid: ${zeroGuid}`,
    `Blocked guid: ${realGuid}`,
    `Blocked email: ${syntheticEmail('person', 'contoso.dev')}`,
  ];

  fs.writeFileSync(path.join(fixture, 'content.md'), `${lines.join('\n')}\n`, 'utf8');

  const result = runCheck(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /content\.md:3 \[guid\]/);
  assert.match(result.stdout, /content\.md:4 \[email-address\]/);
  assert.doesNotMatch(result.stdout, /content\.md:1/);
  assert.doesNotMatch(result.stdout, /content\.md:2/);
});

test('optional commit-message mode scans commit bodies', (t) => {
  const fixture = mkFixture(t);
  fs.writeFileSync(path.join(fixture, 'README.md'), '# fixture\n', 'utf8');

  git(fixture, 'init');
  git(fixture, 'config', 'user.name', 'tester');
  git(fixture, 'config', 'user.email', syntheticEmail('tester', 'example.com'));
  git(fixture, 'add', '.');
  const commitMessage = `Adds docs for ${syntheticEmail('owner', 'contoso.dev')}`;
  git(fixture, 'commit', '-m', commitMessage);

  const withoutCommitMode = runCheck(fixture);
  assert.equal(withoutCommitMode.status, 0);

  const withCommitMode = runCheck(fixture, ['--commit-messages', '--commit-range', 'HEAD']);
  assert.equal(withCommitMode.status, 1);
  assert.match(withCommitMode.stdout, /commit:/);
  assert.match(withCommitMode.stdout, /\[email-address\]/);
});
