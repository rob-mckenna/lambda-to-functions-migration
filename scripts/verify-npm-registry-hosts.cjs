#!/usr/bin/env node
'use strict';

// verify-npm-registry-hosts: runs `npm ci` for one project and checks the network destinations npm really uses.
// Node.js built-ins only. Exit codes: 0 every check passed, 1 a check failed, 2 usage or setup error.
//
// A committed lockfile names registry.npmjs.org. npm (replace-registry-host=npmjs, the default) sends those
// requests to the registry the user configured instead. Each leg below starts a CONNECT-logging proxy, so the TLS
// destinations are observed on the wire rather than read from the lockfile or from npm's own log.
//   configured  npm ci with the registry already configured for this machine. Every destination must be the
//               configured registry host (plus any --allow-host, for example a feed's blob-storage redirect target).
//   mirror      npm ci with --registry pointing at a local mirror that forwards to --upstream. Every tarball must be
//               requested from the mirror and no connection may go to registry.npmjs.org.
//   contrast    (--contrast) the same with --replace-registry-host=never. The mirror must get no tarball request,
//               which shows the redirect comes from that npm setting and not from the lockfile content.

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const PUBLIC_HOST = 'registry.npmjs.org';

function usage() {
  process.stdout.write(
    [
      'Usage: node scripts/verify-npm-registry-hosts.cjs --project <dir> [options]',
      '',
      '  --project <dir>      Directory with package.json and package-lock.json (npm ci runs there)',
      '  --upstream <url>     Registry the local mirror forwards to (default: https://registry.npmjs.org)',
      '  --allow-host <host>  Extra destination allowed in the configured leg; "*.example.net" matches subdomains',
      '  --npm-cli <path>     npm-cli.js to run (default: the npm that ships with this Node.js)',
      '  --work-dir <dir>     Parent directory for the temporary npm caches (default: the OS temporary directory)',
      '  --contrast           Also run the replace-registry-host=never leg',
      '  --skip-configured    Run only the mirror leg(s)',
      '',
    ].join('\n'),
  );
}

function parseArgs(argv) {
  const options = { upstream: `https://${PUBLIC_HOST}`, allowHosts: [], workDir: os.tmpdir(), contrast: false, skipConfigured: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--contrast') options.contrast = true;
    else if (arg === '--skip-configured') options.skipConfigured = true;
    else if (['--project', '--upstream', '--allow-host', '--npm-cli', '--work-dir'].includes(arg)) {
      const value = argv[i + 1];
      if (!value) throw new Error(`Missing value for ${arg}`);
      i += 1;
      if (arg === '--project') options.project = path.resolve(value);
      if (arg === '--upstream') options.upstream = value.replace(/\/+$/, '');
      if (arg === '--allow-host') options.allowHosts.push(value.toLowerCase());
      if (arg === '--npm-cli') options.npmCli = path.resolve(value);
      if (arg === '--work-dir') options.workDir = path.resolve(value);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function findNpmCli(explicit) {
  const bin = path.dirname(process.execPath);
  const candidates = [explicit, path.join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(bin, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), process.env.npm_execpath];
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (!found) throw new Error('Cannot find npm-cli.js; pass --npm-cli');
  return found;
}

const hostMatches = (host, pattern) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern);

function startProxy() {
  const connects = new Map();
  const server = http.createServer((req, res) => {
    res.writeHead(405);
    res.end();
  });
  server.on('connect', (req, client, head) => {
    const at = req.url.lastIndexOf(':');
    const host = req.url.slice(0, at).toLowerCase();
    connects.set(host, (connects.get(host) || 0) + 1);
    const upstream = net.connect(Number(req.url.slice(at + 1)) || 443, host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, connects, port: server.address().port })));
}

function startMirror(upstream) {
  const counts = { tarballs: 0, other: 0 };
  const server = http.createServer((req, res) => {
    if (req.url.includes('/-/')) counts.tarballs += 1;
    else counts.other += 1;
    https
      .get(`${upstream}${req.url}`, { headers: { accept: req.headers.accept || '*/*' } }, (up) => {
        const headers = { ...up.headers };
        delete headers['transfer-encoding'];
        delete headers.connection;
        res.writeHead(up.statusCode, headers);
        up.pipe(res);
      })
      .on('error', () => {
        res.writeHead(502);
        res.end();
      });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, counts, port: server.address().port })));
}

const closeServer = (server) => new Promise((resolve) => server.close(resolve));

// Async so the proxy and mirror (in this process) keep serving while npm runs.
function runNpm(cli, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: { ...process.env, npm_config_update_notifier: 'false' } });
    let log = '';
    child.stdout.on('data', (chunk) => (log += chunk));
    child.stderr.on('data', (chunk) => (log += chunk));
    child.on('close', (status) => resolve({ status, log }));
  });
}

function lockfileTarballCount(project) {
  const lock = JSON.parse(fs.readFileSync(path.join(project, 'package-lock.json'), 'utf8'));
  const urls = Object.values(lock.packages || {}).map((entry) => entry.resolved).filter((resolved) => typeof resolved === 'string' && /^https?:/.test(resolved));
  const foreign = urls.filter((resolved) => new URL(resolved).host !== PUBLIC_HOST);
  if (foreign.length > 0) throw new Error(`The lockfile names ${foreign.length} URL(s) outside ${PUBLIC_HOST}; run check-agnostic first`);
  return urls.length;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return usage();
  if (!options.project || !fs.existsSync(path.join(options.project, 'package-lock.json'))) throw new Error('--project must be a directory with a package-lock.json');
  const cli = findNpmCli(options.npmCli);
  const expectedTarballs = lockfileTarballCount(options.project);
  const version = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' }).stdout.trim();
  const configuredRegistry = spawnSync(process.execPath, [cli, 'config', 'get', 'registry'], { encoding: 'utf8' }).stdout.trim();
  const workRoot = fs.mkdtempSync(path.join(options.workDir, 'npm-hosts-'));
  const failures = [];
  const check = (ok, message) => {
    process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${message}\n`);
    if (!ok) failures.push(message);
  };
  const common = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel', 'http'];
  const tally = (connects) => {
    const grouped = new Map();
    for (const [host, count] of connects) {
      const pattern = options.allowHosts.find((candidate) => candidate.startsWith('*.') && hostMatches(host, candidate)) || host;
      grouped.set(pattern, (grouped.get(pattern) || 0) + count);
    }
    return [...grouped].sort((a, b) => a[0].localeCompare(b[0])).map(([host, count]) => `${host} x${count}`).join(', ') || '(none)';
  };

  process.stdout.write(`node ${process.version}, npm ${version}, configured registry ${configuredRegistry}, lockfile registry.npmjs.org tarballs: ${expectedTarballs}\n`);
  try {
    if (!options.skipConfigured) {
      const proxy = await startProxy();
      const run = await runNpm(cli, [...common, '--cache', path.join(workRoot, 'cache-configured'), '--https-proxy', `http://127.0.0.1:${proxy.port}`, '--proxy', `http://127.0.0.1:${proxy.port}`], options.project);
      await closeServer(proxy.server);
      const registryHost = new URL(configuredRegistry).host.toLowerCase();
      const allowed = [registryHost, ...options.allowHosts];
      const unexpected = [...proxy.connects.keys()].filter((host) => !allowed.some((pattern) => hostMatches(host, pattern)));
      process.stdout.write(`configured leg connections: ${tally(proxy.connects)}\n`);
      check(run.status === 0, 'configured: npm ci succeeded');
      check(proxy.connects.size > 0, 'configured: npm made network connections (clean cache)');
      check(unexpected.length === 0, `configured: every destination is the configured registry${options.allowHosts.length ? ' or an allowed redirect target' : ''}${unexpected.length ? ` (unexpected: ${unexpected.join(', ')})` : ''}`);
      if (registryHost !== PUBLIC_HOST) check(!proxy.connects.has(PUBLIC_HOST), `configured: no connection to ${PUBLIC_HOST}`);
    }

    const legs = [{ name: 'mirror', extra: [], expectTarballs: true }];
    if (options.contrast) legs.push({ name: 'contrast', extra: ['--replace-registry-host=never', '--fetch-retries=0', '--fetch-timeout=30000'], expectTarballs: false });
    for (const leg of legs) {
      const proxy = await startProxy();
      const mirror = await startMirror(options.upstream);
      const registry = `http://127.0.0.1:${mirror.port}/`;
      const run = await runNpm(
        cli,
        [...common, '--cache', path.join(workRoot, `cache-${leg.name}`), '--registry', registry, '--https-proxy', `http://127.0.0.1:${proxy.port}`, '--proxy', `http://127.0.0.1:${proxy.port}`, '--noproxy', '127.0.0.1', ...leg.extra],
        options.project,
      );
      await closeServer(proxy.server);
      await closeServer(mirror.server);
      process.stdout.write(`${leg.name} leg: mirror served ${mirror.counts.tarballs} tarball request(s); proxy connections: ${tally(proxy.connects)}\n`);
      if (leg.expectTarballs) {
        check(run.status === 0, 'mirror: npm ci succeeded against the configured mirror');
        check(mirror.counts.tarballs === expectedTarballs, `mirror: all ${expectedTarballs} lockfile tarballs were requested from the configured registry (got ${mirror.counts.tarballs})`);
        check(!proxy.connects.has(PUBLIC_HOST), `mirror: no connection to ${PUBLIC_HOST}`);
      } else {
        check(mirror.counts.tarballs === 0, `contrast: replace-registry-host=never sends no tarball request to the configured registry (got ${mirror.counts.tarballs})`);
        check(proxy.connects.has(PUBLIC_HOST), `contrast: npm dialled ${PUBLIC_HOST} directly, as written in the lockfile`);
      }
    }
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
  return failures.length === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code || 0;
  },
  (error) => {
    process.stderr.write(`verify-npm-registry-hosts: ${error.message}\n`);
    process.exitCode = 2;
  },
);
