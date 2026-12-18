#!/usr/bin/env node
'use strict';

// verify-npm-registry-hosts: runs `npm ci` for one project and checks the network destinations npm really uses.
// Node.js built-ins only. Exit codes: 0 every check passed, 1 a check failed, 2 usage or setup error.
//
// A committed lockfile names registry.npmjs.org. npm (replace-registry-host=npmjs, the default) sends those
// requests to the registry the user configured instead. Each leg below starts a recording proxy, so the destinations
// are observed on the wire rather than read from the lockfile or from npm's own log. The proxy records a destination
// before it decides whether to connect, and refuses every destination the leg does not expect. Proxy exclusions
// inherited from the environment or from npm config are removed, so no traffic can bypass the recorder.
//   configured  npm ci with the registry in effect for the project (read in the project directory). The configured
//               registry host itself must be observed, and every destination must be that host or an --allow-host.
//   mirror      npm ci with --registry pointing at a local mirror that forwards to --upstream. The set of requested
//               tarball paths must equal the set the lockfile names, and npm must not connect to anything else.
//   contrast    (--contrast) the same with --replace-registry-host=never. The mirror must get no tarball request and
//               npm must try registry.npmjs.org, which shows the redirect comes from that npm setting.
// Registry URLs are reported by host only; paths and user info are never printed.

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const PUBLIC_HOST = 'registry.npmjs.org';
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '[::1]', 'localhost']);
const PROXY_ENV_NAMES = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NOPROXY', 'NPM_CONFIG_PROXY', 'NPM_CONFIG_HTTPS_PROXY', 'NPM_CONFIG_HTTP_PROXY', 'NPM_CONFIG_NOPROXY']);

function usage() {
  process.stdout.write(
    [
      'Usage: node scripts/verify-npm-registry-hosts.cjs --project <dir> [options]',
      '',
      '  --project <dir>      Directory with package.json and package-lock.json (npm ci runs there)',
      '  --upstream <url>     Registry the local mirror forwards to (default: https://registry.npmjs.org); https only,',
      '                       or http on a loopback address',
      '  --allow-host <host>  Extra destination allowed in the configured leg; "*.example.net" matches subdomains',
      '  --npm-cli <path>     npm-cli.js to run (default: the npm that ships with this Node.js)',
      '  --work-dir <dir>     Parent directory for the temporary npm caches (default: the OS temporary directory)',
      '  --contrast           Also run the replace-registry-host=never leg',
      '  --skip-configured    Run only the mirror leg(s)',
      '',
    ].join('\n'),
  );
}

function parseUpstream(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('--upstream must be a URL');
  }
  const loopback = LOOPBACK_HOSTNAMES.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('--upstream must use https (http is accepted only for a loopback address)');
  if (url.username !== '' || url.password !== '') throw new Error('--upstream must not contain credentials');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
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
      if (arg === '--upstream') options.upstream = parseUpstream(value);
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

// `host` is a URL host: lower-case, IPv6 in brackets, no port when it is the scheme default.
const hostnameOf = (host) => (host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, ''));
function hostMatches(host, pattern) {
  const name = hostnameOf(host);
  return pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : host === pattern || name === pattern;
}

// A CONNECT target is "host:port", "[ipv6]:port" or a bare host (port 443).
function parseConnectTarget(target) {
  try {
    const url = new URL(`https://${target}/`);
    if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.hostname === '') return null;
    return { host: url.host.toLowerCase(), dialHost: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 443) };
  } catch {
    return null;
  }
}

// Records every destination (a Map of host to count) before deciding anything, then connects only when allow(host)
// says so. Supports CONNECT tunnels and plain-HTTP absolute-form requests.
function startProxy({ allow }) {
  const destinations = new Map();
  const record = (host) => destinations.set(host, (destinations.get(host) || 0) + 1);
  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      url = null;
    }
    if (!url || url.protocol !== 'http:' || url.hostname === '') {
      res.writeHead(400);
      res.end();
      return;
    }
    const host = url.host.toLowerCase();
    record(host);
    if (!allow(host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    delete headers['proxy-authorization'];
    const upstream = http.request({ hostname: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80), path: `${url.pathname}${url.search}`, method: req.method, headers }, (up) => {
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    });
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(502);
        res.end();
      }
    });
    req.pipe(upstream);
  });
  server.on('connect', (req, client, head) => {
    client.on('error', () => client.destroy());
    const target = parseConnectTarget(req.url);
    if (!target) {
      client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    record(target.host);
    if (!allow(target.host)) {
      client.destroy();
      return;
    }
    const upstream = net.connect(target.port, target.dialHost, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, destinations, port: server.address().port })));
}

// A registry stand-in on loopback that forwards to `upstream` and records which tarball paths npm asked for.
// Only origin-form GET/HEAD requests without dot segments are forwarded.
function startMirror(upstream) {
  const counts = { tarballRequests: 0, otherRequests: 0, rejected: 0 };
  const tarballPaths = new Set();
  const server = http.createServer((req, res) => {
    const reject = () => {
      counts.rejected += 1;
      res.writeHead(400);
      res.end();
    };
    const raw = req.url || '';
    if (!['GET', 'HEAD'].includes(req.method) || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return reject();
    let target;
    let decoded;
    try {
      // Dot segments are checked on the raw path, before URL parsing would silently resolve them.
      const rawPath = raw.split(/[?#]/)[0];
      const segments = rawPath.split('/').map(decodeURIComponent);
      if (segments.some((segment) => segment === '.' || segment === '..')) return reject();
      target = new URL(raw, 'http://mirror.invalid');
      decoded = target.pathname.split('/').map(decodeURIComponent).join('/');
    } catch {
      return reject();
    }
    if (decoded.includes('/-/')) {
      counts.tarballRequests += 1;
      tarballPaths.add(decoded);
    } else counts.otherRequests += 1;
    const fetchUpstream = (url, redirectsLeft) => {
      const client = url.startsWith('https:') ? https : http;
      client
        .get(url, { headers: { accept: req.headers.accept || '*/*' } }, (up) => {
          // A feed may answer a tarball request with a redirect to blob storage; the mirror follows it (https only)
          // so npm only ever talks to the mirror.
          const location = up.headers.location;
          if ([301, 302, 303, 307, 308].includes(up.statusCode) && location && redirectsLeft > 0) {
            up.resume();
            let next;
            try {
              next = new URL(location, url);
            } catch {
              next = null;
            }
            if (next && next.protocol === 'https:') return fetchUpstream(next.href, redirectsLeft - 1);
          }
          const headers = { ...up.headers };
          delete headers['transfer-encoding'];
          delete headers.connection;
          res.writeHead(up.statusCode, headers);
          up.pipe(res);
          return undefined;
        })
        .on('error', () => {
          res.writeHead(502);
          res.end();
        });
    };
    fetchUpstream(`${upstream}${target.pathname}${target.search}`, 5);
    return undefined;
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, counts, tarballPaths, port: server.address().port })));
}

const closeServer = (server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });

function compareTarballPaths(expected, observed) {
  return {
    missing: [...expected].filter((item) => !observed.has(item)).sort(),
    unexpected: [...observed].filter((item) => !expected.has(item)).sort(),
  };
}

// The environment npm sees: inherited proxy settings and exclusions are removed, then the observer is set.
function npmEnvironment(base, { proxyPort, noProxy }) {
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (!PROXY_ENV_NAMES.has(name.toUpperCase())) env[name] = value;
  }
  env.npm_config_update_notifier = 'false';
  if (proxyPort !== undefined) {
    env.HTTP_PROXY = `http://127.0.0.1:${proxyPort}`;
    env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`;
  }
  if (noProxy) env.NO_PROXY = noProxy;
  return env;
}

// Async so the proxy and mirror (in this process) keep serving while npm runs.
function runNpm(cli, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env });
    let log = '';
    child.stdout.on('data', (chunk) => (log += chunk));
    child.stderr.on('data', (chunk) => (log += chunk));
    child.on('close', (status) => resolve({ status, log }));
  });
}

// The registry npm uses for an install in `project`, which can differ from the one in the caller's directory.
function effectiveRegistry(cli, project, env) {
  const result = spawnSync(process.execPath, [cli, 'config', 'get', 'registry'], { cwd: project, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('npm config get registry failed in the project directory');
  return result.stdout.trim();
}

function lockfileTarballPaths(project) {
  const lock = JSON.parse(fs.readFileSync(path.join(project, 'package-lock.json'), 'utf8'));
  const urls = Object.values(lock.packages || {}).map((entry) => entry.resolved).filter((resolved) => typeof resolved === 'string' && /^https?:/.test(resolved));
  const foreign = urls.filter((resolved) => new URL(resolved).host !== PUBLIC_HOST);
  if (foreign.length > 0) throw new Error(`The lockfile names ${foreign.length} URL(s) outside ${PUBLIC_HOST}; run check-agnostic first`);
  return new Set(urls.map((resolved) => decodeURIComponent(new URL(resolved).pathname)));
}

const describeList = (items) => (items.length > 0 ? items.join(', ') : 'none');

async function main(argv, baseEnv = process.env, write = (text) => process.stdout.write(text)) {
  const options = parseArgs(argv);
  if (options.help) {
    usage();
    return 0;
  }
  if (!options.project || !fs.existsSync(path.join(options.project, 'package-lock.json'))) throw new Error('--project must be a directory with a package-lock.json');
  const cli = findNpmCli(options.npmCli);
  const expectedPaths = lockfileTarballPaths(options.project);
  const version = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8', env: npmEnvironment(baseEnv, {}) }).stdout.trim();
  const configuredRegistry = effectiveRegistry(cli, options.project, npmEnvironment(baseEnv, {}));
  let registryHost;
  try {
    registryHost = new URL(configuredRegistry).host.toLowerCase();
  } catch {
    throw new Error('The configured registry is not a valid URL');
  }
  const workRoot = fs.mkdtempSync(path.join(options.workDir, 'npm-hosts-'));
  const failures = [];
  const check = (ok, message) => {
    write(`${ok ? 'PASS' : 'FAIL'}  ${message}\n`);
    if (!ok) failures.push(message);
  };
  const common = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel', 'http'];
  const tally = (destinations) => {
    const grouped = new Map();
    for (const [host, count] of destinations) {
      const pattern = options.allowHosts.find((candidate) => candidate.startsWith('*.') && hostMatches(host, candidate)) || host;
      grouped.set(pattern, (grouped.get(pattern) || 0) + count);
    }
    return [...grouped].sort((a, b) => a[0].localeCompare(b[0])).map(([host, count]) => `${host} x${count}`).join(', ') || '(none)';
  };
  // --proxy and --https-proxy send every request to the observer; --noproxy names a domain that matches nothing.
  const throughObserver = (proxy) => ['--https-proxy', `http://127.0.0.1:${proxy.port}`, '--proxy', `http://127.0.0.1:${proxy.port}`];

  write(`node ${process.version}, npm ${version}, configured registry host ${registryHost}, lockfile tarballs: ${expectedPaths.size}\n`);
  try {
    if (!options.skipConfigured) {
      const allowed = (host) => hostMatches(host, registryHost) || options.allowHosts.some((pattern) => hostMatches(host, pattern));
      const proxy = await startProxy({ allow: allowed });
      const run = await runNpm(cli, [...common, '--cache', path.join(workRoot, 'cache-configured'), ...throughObserver(proxy), '--noproxy', 'no-bypass.invalid'], options.project, npmEnvironment(baseEnv, { proxyPort: proxy.port }));
      await closeServer(proxy.server);
      const unexpected = [...proxy.destinations.keys()].filter((host) => !allowed(host));
      write(`configured leg destinations: ${tally(proxy.destinations)}\n`);
      check(run.status === 0, 'configured: npm ci succeeded');
      check(proxy.destinations.size > 0, 'configured: npm made network connections (clean cache)');
      check(proxy.destinations.has(registryHost), `configured: the configured registry host (${registryHost}) was observed on the wire`);
      check(unexpected.length === 0, `configured: every destination is the configured registry${options.allowHosts.length ? ' or an allowed redirect target' : ''}${unexpected.length ? ` (unexpected: ${unexpected.join(', ')})` : ''}`);
      if (registryHost !== PUBLIC_HOST) check(!proxy.destinations.has(PUBLIC_HOST), `configured: no connection to ${PUBLIC_HOST}`);
    }

    const legs = [{ name: 'mirror', extra: [], expectTarballs: true }];
    if (options.contrast) legs.push({ name: 'contrast', extra: ['--replace-registry-host=never', '--fetch-retries=0', '--fetch-timeout=30000'], expectTarballs: false });
    for (const leg of legs) {
      // Nothing may go through the observer except the contrast leg's attempt to reach the lockfile host, which is
      // recorded and refused.
      const proxy = await startProxy({ allow: () => false });
      const mirror = await startMirror(options.upstream);
      const run = await runNpm(
        cli,
        [...common, '--cache', path.join(workRoot, `cache-${leg.name}`), '--registry', `http://127.0.0.1:${mirror.port}/`, ...throughObserver(proxy), '--noproxy', '127.0.0.1', ...leg.extra],
        options.project,
        npmEnvironment(baseEnv, { proxyPort: proxy.port, noProxy: '127.0.0.1' }),
      );
      await closeServer(proxy.server);
      await closeServer(mirror.server);
      write(`${leg.name} leg: mirror got ${mirror.counts.tarballRequests} tarball request(s) for ${mirror.tarballPaths.size} path(s); proxy destinations: ${tally(proxy.destinations)}\n`);
      if (leg.expectTarballs) {
        const { missing, unexpected } = compareTarballPaths(expectedPaths, mirror.tarballPaths);
        check(run.status === 0, 'mirror: npm ci succeeded against the configured mirror');
        check(missing.length === 0 && unexpected.length === 0, `mirror: the requested tarball paths equal the ${expectedPaths.size} lockfile tarballs (missing: ${describeList(missing)}; unexpected: ${describeList(unexpected)})`);
        check(proxy.destinations.size === 0, `mirror: npm made no connection through the observer (destinations: ${tally(proxy.destinations)})`);
      } else {
        check(mirror.tarballPaths.size === 0, `contrast: replace-registry-host=never sends no tarball request to the configured registry (got ${mirror.tarballPaths.size})`);
        check(proxy.destinations.has(PUBLIC_HOST), `contrast: npm tried ${PUBLIC_HOST} directly, as written in the lockfile`);
      }
    }
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
  return failures.length === 0 ? 0 : 1;
}

module.exports = { parseArgs, parseConnectTarget, startProxy, startMirror, compareTarballPaths, npmEnvironment, effectiveRegistry, hostMatches, main };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code || 0;
    },
    (error) => {
      process.stderr.write(`verify-npm-registry-hosts: ${error.message}\n`);
      process.exitCode = 2;
    },
  );
}
