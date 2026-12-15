const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'build-participant-edition');
const { safeJoinUnderRoot } = require(scriptPath);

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

test('build-participant-edition fails when participant-facing Squad references remain', (t) => {
  const sourceRepo = makeFixtureRepo(t, { 'docs/lab/module-1.md': 'This section mentions Squad.\n' });
  const outputRepo = path.join(mkTempDir(t, 'participant-fail-squad-'), 'edition.git');

  const result = run(['--source', sourceRepo, '--output', outputRepo]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Participant-facing reference check failed/);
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
