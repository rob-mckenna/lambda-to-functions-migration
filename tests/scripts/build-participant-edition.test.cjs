const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'build-participant-edition');
const { assertSafeOutputPath, isExcludedPath, safeJoinUnderRoot, stripMaintainerOnlyBlocks, transformFile } = require(scriptPath);

function run(args, cwd = repoRoot) {
  return spawnSync(process.execPath, [scriptPath, ...args], { cwd, encoding: 'utf8' });
}

function git(cwd, args, options = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: options.encoding ?? 'utf8',
    input: options.input,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() },
  });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function gitBare(gitDir, args, options = {}) {
  const result = spawnSync('git', ['--git-dir', gitDir, ...args], {
    encoding: options.encoding ?? 'utf8',
    input: options.input,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() },
  });
  assert.equal(result.status, 0, `git --git-dir ${gitDir} ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function mkTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(root, relativePath, content) {
  const fullPath = path.join(root, ...relativePath.split('/'));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function makeFixtureRepo(t, extraFiles = {}) {
  const repo = mkTempDir(t, 'participant-src-');
  git(repo, ['init', '-q', '--initial-branch=main']);
  git(repo, ['config', 'user.name', 'Tester']);
  git(repo, ['config', 'user.email', 'tester@example.com']);

  const files = {
    '.gitattributes': [
      '* text=auto eol=lf',
      '# Squad line removed in participant output',
      '.squad/decisions.md merge=union',
      '',
    ].join('\n'),
    '.gitignore': ['# Squad runtime state', '.squad/log/', '', 'node_modules/', ''].join('\n'),
    '.mcp.json': JSON.stringify(
      {
        mcpServers: {
          squad_state: { command: 'squad', args: ['state-mcp'] },
          terraform: { command: 'docker', args: ['run', 'example/terraform-mcp'] },
          mslearn: { type: 'http', url: 'https://learn.microsoft.com/api/mcp' },
        },
      },
      null,
      2,
    ),
    '.vscode/settings.json': JSON.stringify({ 'chat.newSession.defaultMode': 'Squad' }, null, 2),
    'README.md': [
      '# Lab',
      '',
      'Participant intro.',
      '<!-- maintainer-only:start -->',
      'Maintainer note mentioning Squad should be removed.',
      '<!-- maintainer-only:end -->',
      '',
    ].join('\n'),
    'docs/lab/module-0.md': '# Module 0\n\nWelcome.\n',
    'scripts/check-agnostic': '#!/usr/bin/env node\nprocess.exit(0);\n',
    '.squad/decisions.md': 'remove me\n',
    '.copilot/mcp-config.json': '{"note":"remove me"}\n',
    'docs/build/versions-build.md': '# remove me\n',
    '.github/agents/squad.agent.md': '# remove me\n',
    '.github/workflows/squad-heartbeat.yml': 'name: remove\n',
    '.github/workflows/sync-squad-labels.yml': 'name: remove\n',
    '.github/skills/squad/SKILL.md': '# remove me\n',
    '.github/skills/functions-migration-standards/SKILL.md': '# keep me\n',
    ...extraFiles,
  };
  for (const [relativePath, content] of Object.entries(files)) writeFile(repo, relativePath, content);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'fixture']);
  git(repo, ['tag', 'v1.0.0']);
  git(repo, ['tag', 'draft-tag']);
  return repo;
}

function cloneBranch(t, bareRepoPath, branchName) {
  const cloneDir = mkTempDir(t, `participant-clone-${branchName.replace(/[\\/]/g, '-')}-`);
  git(cloneDir, ['clone', '-q', '--branch', branchName, '--single-branch', bareRepoPath, cloneDir]);
  return cloneDir;
}

test('build-participant-edition excludes maintainer-only content and applies transforms', (t) => {
  const sourceRepo = makeFixtureRepo(t);
  const outputRepo = path.join(mkTempDir(t, 'participant-out-'), 'edition.git');

  const result = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Main file count: \d+ in -> \d+ out/);

  const refs = gitBare(outputRepo, ['show-ref', '--heads', '--tags']).split(/\r?\n/);
  assert.ok(refs.some((line) => /refs\/heads\/main$/.test(line)));
  assert.ok(refs.some((line) => /refs\/tags\/v1\.0\.0$/.test(line)));
  assert.ok(!refs.some((line) => /refs\/tags\/draft-tag$/.test(line)));

  const cloneDir = cloneBranch(t, outputRepo, 'main');
  assert.ok(fs.existsSync(path.join(cloneDir, '.github', 'skills', 'functions-migration-standards', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.squad')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.copilot')));
  assert.ok(!fs.existsSync(path.join(cloneDir, 'docs', 'build')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.github', 'agents', 'squad.agent.md')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.github', 'workflows', 'squad-heartbeat.yml')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.github', 'workflows', 'sync-squad-labels.yml')));
  assert.ok(!fs.existsSync(path.join(cloneDir, '.vscode', 'settings.json')));

  const readme = fs.readFileSync(path.join(cloneDir, 'README.md'), 'utf8');
  assert.ok(!/maintainer-only:start/.test(readme));
  assert.ok(!/Maintainer note/.test(readme));

  const gitignore = fs.readFileSync(path.join(cloneDir, '.gitignore'), 'utf8');
  assert.ok(!/squad/i.test(gitignore));
  const gitattributes = fs.readFileSync(path.join(cloneDir, '.gitattributes'), 'utf8');
  assert.ok(!/squad/i.test(gitattributes));

  const mcp = JSON.parse(fs.readFileSync(path.join(cloneDir, '.mcp.json'), 'utf8'));
  assert.ok(mcp.mcpServers.mslearn);
  assert.equal(mcp.mcpServers.squad_state, undefined);
  assert.equal(mcp.mcpServers.terraform, undefined);

  const mainCommit = gitBare(outputRepo, ['rev-parse', 'refs/heads/main']);
  const baseCommit = gitBare(outputRepo, ['rev-parse', `${mainCommit}^`]);
  const rootFiles = gitBare(outputRepo, ['ls-tree', '-r', '--name-only', baseCommit]).split(/\r?\n/).filter(Boolean);
  assert.deepEqual(rootFiles, ['.gitattributes']);
});

test('build-participant-edition is deterministic for the same input', (t) => {
  const sourceRepo = makeFixtureRepo(t);
  const outputBase = mkTempDir(t, 'participant-deterministic-');
  const outputA = path.join(outputBase, 'a.git');
  const outputB = path.join(outputBase, 'b.git');

  const first = run(['--source', sourceRepo, '--output', outputA]);
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  const second = run(['--source', sourceRepo, '--output', outputB]);
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);

  const refsA = gitBare(outputA, ['show-ref', '--heads', '--tags']);
  const refsB = gitBare(outputB, ['show-ref', '--heads', '--tags']);
  assert.equal(refsA, refsB);

  const objectsA = gitBare(outputA, ['rev-list', '--objects', '--all']).split(/\r?\n/).sort().join('\n');
  const objectsB = gitBare(outputB, ['rev-list', '--objects', '--all']).split(/\r?\n/).sort().join('\n');
  assert.equal(objectsA, objectsB);
});

test('build-participant-edition fails and removes the output when any path or file anywhere mentions Squad', (t) => {
  const sourceRepo = makeFixtureRepo(t, {
    'docs/lab/module-1.md': 'This section mentions Squad.\n',
    'scripts/squad-helper.js': 'module.exports = 1;\n',
    'tests/unit.test.js': '// covers the SQUAD flow\n',
    'infra/main.tf': '# owned by squad\n',
  });
  const outputRepo = path.join(mkTempDir(t, 'participant-fail-squad-'), 'edition.git');

  const result = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Squad reference check failed/);
  assert.match(result.stderr, /paths: .*scripts\/squad-helper\.js/);
  for (const file of ['docs/lab/module-1.md', 'tests/unit.test.js', 'infra/main.tf']) {
    assert.match(result.stderr, new RegExp(`content: .*${file.replace(/[./]/g, '\\$&')}`));
  }
  assert.ok(!fs.existsSync(outputRepo), 'a failed build must not leave an output behind');
});

test('build-participant-edition drops secrets, local-only, ignored and hook-test files but keeps examples', (t) => {
  const sourceRepo = makeFixtureRepo(t, {
    '.gitignore': 'node_modules/\nlocal-notes.txt\n',
    '.env': 'TOKEN=synthetic\n',
    '.env.local': 'TOKEN=synthetic\n',
    '.env.example': 'TOKEN=\n',
    'certs/server.pem': 'synthetic\n',
    'certs/server.key': 'synthetic\n',
    '.devcontainer/extra-ca/corp.crt': 'synthetic\n',
    '.devcontainer/extra-ca/.gitkeep': '',
    'devcontainer.local.json': '{}\n',
    'infra/terraform.tfvars': 'a = 1\n',
    'infra/terraform.tfvars.example': 'a = 1\n',
    'infra/terraform.tfstate': '{}\n',
    'tests/hooks/deny-destructive.test.cjs': '// maintainer-only hook tests\n',
    'tests/scripts/other.test.cjs': '// kept\n',
    'local-notes.txt': 'tracked by mistake\n',
  });
  git(sourceRepo, ['add', '-f', 'local-notes.txt']);
  git(sourceRepo, ['commit', '-q', '-m', 'track an ignored file']);
  const outputRepo = path.join(mkTempDir(t, 'participant-local-only-'), 'edition.git');

  const result = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Dropped 1 tracked file\(s\) covered by ignore rules in main: local-notes\.txt/);

  const files = gitBare(outputRepo, ['ls-tree', '-r', '--name-only', 'refs/heads/main']).split(/\r?\n/);
  for (const forbidden of [
    '.env',
    '.env.local',
    'certs/server.pem',
    'certs/server.key',
    '.devcontainer/extra-ca/corp.crt',
    'devcontainer.local.json',
    'infra/terraform.tfvars',
    'infra/terraform.tfstate',
    'tests/hooks/deny-destructive.test.cjs',
    'local-notes.txt',
  ]) {
    assert.ok(!files.includes(forbidden), `${forbidden} must not be published`);
  }
  for (const kept of ['.env.example', 'infra/terraform.tfvars.example', '.devcontainer/extra-ca/.gitkeep', 'tests/scripts/other.test.cjs']) {
    assert.ok(files.includes(kept), `${kept} must be published`);
  }
});

test('exclusion rules cover local-only files, hook tests and the builder itself', () => {
  for (const excluded of [
    '.env',
    'app/.env.production',
    'keys/id.pem',
    '.devcontainer/extra-ca/corp.crt',
    'devcontainer.local.json',
    'local.settings.json',
    'infra/prod.tfvars',
    'infra/terraform.tfstate.backup',
    '.terraform/providers/x',
    'tests/hooks/deny-destructive.test.cjs',
    'scripts/build-participant-edition',
    'tests/scripts/build-participant-edition.test.cjs',
  ]) {
    assert.equal(isExcludedPath(excluded), true, excluded);
  }
  for (const kept of ['.env.example', 'infra/terraform.tfvars.example', '.terraform.lock.hcl', 'tests/scripts/check-agnostic.test.cjs']) {
    assert.equal(isExcludedPath(kept), false, kept);
  }
});

test('maintainer-only blocks are stripped from every text file and malformed markers fail', () => {
  const start = '<!-- maintainer-only:start -->';
  const end = '<!-- maintainer-only:end -->';
  const stripped = transformFile('docs/lab/module-1.md', Buffer.from(`Intro\n\n${start}\nmaintainer text\n${end}\n\nOutro\n`)).toString('utf8');
  assert.equal(stripped, 'Intro\n\nOutro\n');
  const script = transformFile('scripts/helper.sh', Buffer.from(`echo a\n${start}\necho b\n${end}\necho c\n`)).toString('utf8');
  assert.equal(script, 'echo a\necho c\n');

  const malformed = [
    [`${start}\na\n${start}\nb\n${end}\n${end}\n`, /Nested maintainer-only start marker at f\.md:3/],
    [`a\n${end}\n`, /end marker without a start marker at f\.md:2/],
    [`a\n${start}\nb\n`, /start marker at f\.md:2 has no end marker/],
    [`text ${start} more ${end}\n`, /Malformed maintainer-only marker at f\.md:1/],
    ['<!-- maintainer-only:begin -->\nleak\n', /Malformed maintainer-only marker/],
  ];
  for (const [text, message] of malformed) {
    assert.throws(() => stripMaintainerOnlyBlocks(text, 'f.md'), message);
    assert.throws(() => transformFile('f.md', Buffer.from(text)), message);
  }
});

test('MCP servers are stripped defensively and anything outside the allowlist fails', () => {
  const stripped = transformFile(
    '.mcp.json',
    Buffer.from(JSON.stringify({ mcpServers: { squad_state: {}, terraform: {}, mslearn: { type: 'http' } } })),
  ).toString('utf8');
  assert.deepEqual(Object.keys(JSON.parse(stripped).mcpServers), ['mslearn']);

  const unexpected = Buffer.from(JSON.stringify({ mcpServers: { mslearn: {}, 'local-tool': {} } }));
  assert.throws(() => transformFile('.mcp.json', unexpected), /not allowed in the participant edition: local-tool/);
});

test('--force never removes the source, its parents, unknown directories or roots', (t) => {
  const sourceRepo = makeFixtureRepo(t);
  const refusal = /Refusing to (?:use|remove)/;

  const intoSource = run(['--source', sourceRepo, '--output', sourceRepo, '--force']);
  assert.equal(intoSource.status, 1, `${intoSource.stdout}\n${intoSource.stderr}`);
  assert.match(intoSource.stderr, refusal);
  assert.ok(fs.existsSync(path.join(sourceRepo, '.git')) && fs.existsSync(path.join(sourceRepo, 'README.md')));

  const insideSource = path.join(sourceRepo, 'edition.git');
  const insideResult = run(['--source', sourceRepo, '--output', insideSource, '--force']);
  assert.equal(insideResult.status, 1, `${insideResult.stdout}\n${insideResult.stderr}`);
  assert.match(insideResult.stderr, /inside the source repository/);
  assert.ok(!fs.existsSync(insideSource));

  const parent = mkTempDir(t, 'participant-parent-');
  const nestedSource = path.join(parent, 'src');
  git(parent, ['clone', '-q', sourceRepo, nestedSource]);
  fs.writeFileSync(path.join(parent, 'keep.txt'), 'keep');
  const ancestorResult = run(['--source', nestedSource, '--output', parent, '--force']);
  assert.equal(ancestorResult.status, 1, `${ancestorResult.stdout}\n${ancestorResult.stderr}`);
  assert.match(ancestorResult.stderr, refusal);
  assert.equal(fs.readFileSync(path.join(parent, 'keep.txt'), 'utf8'), 'keep');
  assert.ok(fs.existsSync(path.join(nestedSource, '.git')));

  const unknown = path.join(mkTempDir(t, 'participant-unknown-'), 'user-data');
  fs.mkdirSync(unknown);
  fs.writeFileSync(path.join(unknown, 'important.txt'), 'keep');
  const unknownResult = run(['--source', sourceRepo, '--output', unknown, '--force']);
  assert.equal(unknownResult.status, 1, `${unknownResult.stdout}\n${unknownResult.stderr}`);
  assert.match(unknownResult.stderr, /not empty and was not created by build-participant-edition/);
  assert.equal(fs.readFileSync(path.join(unknown, 'important.txt'), 'utf8'), 'keep');

  assert.throws(() => assertSafeOutputPath(path.parse(os.tmpdir()).root, sourceRepo), /filesystem root/);
  assert.throws(() => assertSafeOutputPath(os.homedir(), sourceRepo), /Refusing to use/);
});

test('--force replaces an output the builder created and only then', (t) => {
  const sourceRepo = makeFixtureRepo(t);
  const outputRepo = path.join(mkTempDir(t, 'participant-replace-'), 'edition.git');

  const first = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  assert.ok(fs.existsSync(path.join(outputRepo, '.participant-edition-builder')));
  const refsBefore = gitBare(outputRepo, ['show-ref', '--heads', '--tags']);

  const withoutForce = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(withoutForce.status, 1);
  assert.match(withoutForce.stderr, /already exists/);

  const forced = run(['--source', sourceRepo, '--output', outputRepo, '--force']);
  assert.equal(forced.status, 0, `${forced.stdout}\n${forced.stderr}`);
  assert.equal(gitBare(outputRepo, ['show-ref', '--heads', '--tags']), refsBefore);
});

test('path safety guards and symlink rejection', (t) => {
  assert.throws(() => safeJoinUnderRoot(path.join('C:', 'out'), '../escape.txt'), /outside output directory/);

  const sourceRepo = makeFixtureRepo(t);
  const symlinkBlob = git(sourceRepo, ['hash-object', '-w', '--stdin'], { input: '../outside.txt\n' });
  git(sourceRepo, ['update-index', '--add', '--cacheinfo', `120000,${symlinkBlob},docs/link-to-outside.txt`]);
  git(sourceRepo, ['commit', '-q', '-m', 'add symlink entry']);

  const outputRoot = mkTempDir(t, 'participant-fail-symlink-');
  const outputRepo = path.join(outputRoot, 'edition.git');
  const sentinelPath = path.join(outputRoot, 'sentinel.txt');
  fs.writeFileSync(sentinelPath, 'unchanged');

  const result = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Symlinks are not allowed/);
  assert.equal(fs.readFileSync(sentinelPath, 'utf8'), 'unchanged');
});
