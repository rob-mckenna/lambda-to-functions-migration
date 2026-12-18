const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const test = require('node:test');

const verifier = require('../../scripts/verify-npm-registry-hosts.cjs');

function mkDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-npm-hosts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tarEntry(name, content) {
  const body = Buffer.from(content);
  const header = Buffer.alloc(512);
  header.write(name, 0, 'utf8');
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.fill(' ', 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const sum = [...header].reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

function packageTarball(name) {
  const files = [tarEntry('package/package.json', JSON.stringify({ name, version: '1.0.0' })), tarEntry('package/index.js', 'module.exports = 1;\n'), Buffer.alloc(1024)];
  return zlib.gzipSync(Buffer.concat(files));
}

// A project whose lockfile names registry.npmjs.org, plus a loopback registry that serves its tarballs.
async function fixture(t, names, { configure }) {
  const dir = mkDir(t);
  const tarballs = new Map(names.map((name) => [`/${name}/-/${name}-1.0.0.tgz`, packageTarball(name)]));
  const requests = [];
  const registry = http.createServer((req, res) => {
    requests.push(req.url);
    const body = tarballs.get(req.url);
    res.writeHead(body ? 200 : 404);
    res.end(body);
  });
  await new Promise((resolve) => registry.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    registry.close();
    registry.closeAllConnections();
  });
  const origin = `http://127.0.0.1:${registry.address().port}`;

  const project = path.join(dir, 'project');
  fs.mkdirSync(project);
  const packages = Object.fromEntries(
    names.map((name) => [
      `node_modules/${name}`,
      { version: '1.0.0', resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`, integrity: `sha512-${crypto.createHash('sha512').update(tarballs.get(`/${name}/-/${name}-1.0.0.tgz`)).digest('base64')}` },
    ]),
  );
  const dependencies = Object.fromEntries(names.map((name) => [name, '1.0.0']));
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', dependencies }));
  fs.writeFileSync(path.join(project, 'package-lock.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'fixture', version: '1.0.0', dependencies }, ...packages } }));
  if (configure) fs.writeFileSync(path.join(project, '.npmrc'), `registry=${origin}/\n`);
  return { dir, project, origin, requests, tarballs };
}

async function runMain(argv, env) {
  const chunks = [];
  const code = await verifier.main(argv, env, (text) => chunks.push(text));
  return { code, log: chunks.join('') };
}

// Sends raw bytes to a server and returns what comes back until the connection ends.
function rawExchange(port, payload) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(payload));
    let data = '';
    socket.on('data', (chunk) => (data += chunk));
    socket.on('close', () => resolve(data));
    socket.on('error', () => resolve(data));
    setTimeout(() => socket.destroy(), 3000);
  });
}

test('compareTarballPaths: one retried path passes, one missing path fails, an extra path is reported', () => {
  const expected = new Set(['/a/-/a-1.0.0.tgz', '/b/-/b-1.0.0.tgz']);
  const observed = new Set();
  for (const request of ['/a/-/a-1.0.0.tgz', '/a/-/a-1.0.0.tgz', '/b/-/b-1.0.0.tgz']) observed.add(request);
  assert.deepEqual(verifier.compareTarballPaths(expected, observed), { missing: [], unexpected: [] });

  assert.deepEqual(verifier.compareTarballPaths(expected, new Set(['/a/-/a-1.0.0.tgz'])), { missing: ['/b/-/b-1.0.0.tgz'], unexpected: [] });
  assert.deepEqual(verifier.compareTarballPaths(expected, new Set([...expected, '/c/-/c-1.0.0.tgz'])), { missing: [], unexpected: ['/c/-/c-1.0.0.tgz'] });
});

test('npmEnvironment removes inherited proxy settings and exclusions, whatever their case', () => {
  const env = verifier.npmEnvironment({ PATH: 'p', no_proxy: '127.0.0.1', NO_PROXY: 'example.net', npm_config_noproxy: '127.0.0.1', http_proxy: 'http://upstream.invalid:1', HTTPS_PROXY: 'http://upstream.invalid:1' }, { proxyPort: 4321 });
  assert.equal(env.PATH, 'p');
  assert.equal(env.NO_PROXY, undefined);
  assert.equal(env.no_proxy, undefined);
  assert.equal(env.npm_config_noproxy, undefined);
  assert.equal(env.http_proxy, undefined);
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:4321');
  assert.equal(verifier.npmEnvironment({}, { proxyPort: 1, noProxy: '127.0.0.1' }).NO_PROXY, '127.0.0.1');
});

test('parseConnectTarget handles bracketed IPv6, portless targets and rejects malformed ones', () => {
  assert.deepEqual(verifier.parseConnectTarget('[::1]:443'), { host: '[::1]', dialHost: '::1', port: 443 });
  assert.deepEqual(verifier.parseConnectTarget('Registry.NPMJS.org'), { host: 'registry.npmjs.org', dialHost: 'registry.npmjs.org', port: 443 });
  assert.deepEqual(verifier.parseConnectTarget('registry.example.net:8443'), { host: 'registry.example.net:8443', dialHost: 'registry.example.net', port: 8443 });
  assert.equal(verifier.parseConnectTarget(['someone', 'registry.example.net:443'].join('@')), null);
  assert.equal(verifier.parseConnectTarget('registry.example.net/path'), null);
  assert.equal(verifier.parseConnectTarget(''), null);
});

test('--upstream accepts https and loopback http only, without credentials', () => {
  assert.equal(verifier.parseArgs(['--upstream', 'https://registry.example.net/npm/']).upstream, 'https://registry.example.net/npm');
  assert.equal(verifier.parseArgs(['--upstream', 'http://127.0.0.1:8080']).upstream, 'http://127.0.0.1:8080');
  for (const bad of ['http://registry.example.net/', 'ftp://127.0.0.1/', `https://${['user:pass', 'registry.example.net'].join('@')}/`, 'not a url']) {
    assert.throws(() => verifier.parseArgs(['--upstream', bad]), /--upstream/);
  }
});

test('proxy records a destination before refusing it, and forwards plain-HTTP absolute-form requests it allows', async (t) => {
  const upstream = http.createServer((req, res) => res.end(`seen ${req.url}`));
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    upstream.close();
    upstream.closeAllConnections();
  });
  const upstreamHost = `127.0.0.1:${upstream.address().port}`;
  const proxy = await verifier.startProxy({ allow: (host) => host === upstreamHost });
  t.after(() => {
    proxy.server.close();
    proxy.server.closeAllConnections();
  });

  const allowed = await rawExchange(proxy.port, `GET http://${upstreamHost}/pkg HTTP/1.1\r\nHost: ${upstreamHost}\r\nConnection: close\r\n\r\n`);
  assert.match(allowed, /seen \/pkg/);
  const refusedPlain = await rawExchange(proxy.port, 'GET http://registry.example.net/pkg HTTP/1.1\r\nHost: registry.example.net\r\nConnection: close\r\n\r\n');
  assert.match(refusedPlain, /^HTTP\/1\.1 403/);
  const refusedConnect = await rawExchange(proxy.port, 'CONNECT [::1]:443 HTTP/1.1\r\nHost: [::1]:443\r\n\r\n');
  assert.doesNotMatch(refusedConnect, /200 Connection Established/);
  await rawExchange(proxy.port, 'CONNECT registry.example.net HTTP/1.1\r\nHost: registry.example.net\r\n\r\n');

  assert.equal(proxy.destinations.get(upstreamHost), 1);
  assert.equal(proxy.destinations.get('registry.example.net'), 2);
  assert.equal(proxy.destinations.get('[::1]'), 1);
});

test('mirror forwards origin-form GET requests, records the set of tarball paths, and rejects everything else', async (t) => {
  const { origin } = await fixture(t, ['tiny'], { configure: false });
  const mirror = await verifier.startMirror(origin);
  t.after(() => {
    mirror.server.close();
    mirror.server.closeAllConnections();
  });

  const get = (target) => rawExchange(mirror.port, `GET ${target} HTTP/1.1\r\nHost: mirror\r\nConnection: close\r\n\r\n`);
  assert.match(await get('/tiny/-/tiny-1.0.0.tgz'), /^HTTP\/1\.1 200/);
  assert.match(await get('/tiny/-/tiny-1.0.0.tgz'), /^HTTP\/1\.1 200/);
  for (const bad of ['http://registry.example.net/tiny/-/tiny-1.0.0.tgz', '//registry.example.net/tiny', '/tiny/../other/-/x.tgz', '/tiny/%2e%2e/other', '/tiny\\other']) {
    assert.match(await get(bad), /^HTTP\/1\.1 400/, bad);
  }
  assert.match(await rawExchange(mirror.port, 'POST /tiny/-/tiny-1.0.0.tgz HTTP/1.1\r\nHost: mirror\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'), /^HTTP\/1\.1 400/);

  assert.deepEqual([...mirror.tarballPaths], ['/tiny/-/tiny-1.0.0.tgz']);
  assert.equal(mirror.counts.tarballRequests, 2);
  assert.equal(mirror.counts.rejected, 6);
});

test('configured leg reads the project-local registry and observes it even when the environment excludes it from proxying', async (t) => {
  const { project, origin, requests } = await fixture(t, ['tiny', 'other'], { configure: true });
  const work = mkDir(t);
  const inherited = { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', npm_config_noproxy: '127.0.0.1,localhost' };

  const { code, log } = await runMain(['--project', project, '--upstream', origin, '--work-dir', work], inherited);

  assert.equal(code, 0, log);
  const host = origin.replace('http://', '');
  assert.ok(log.includes(`configured registry host ${host}`), log);
  assert.ok(log.includes(`PASS  configured: the configured registry host (${host}) was observed on the wire`), log);
  assert.ok(log.includes('PASS  mirror: the requested tarball paths equal the 2 lockfile tarballs'), log);
  assert.ok(log.includes('PASS  mirror: npm made no connection through the observer'), log);
  assert.ok(requests.length >= 4, `the loopback registry served the configured and the mirror leg: ${requests.join(', ')}`);
});

test('mirror leg fails when the lockfile names a tarball the mirror cannot serve', async (t) => {
  const { project, origin, tarballs } = await fixture(t, ['tiny', 'other'], { configure: true });
  tarballs.delete('/other/-/other-1.0.0.tgz');
  const work = mkDir(t);

  const { code, log } = await runMain(['--project', project, '--upstream', origin, '--work-dir', work], process.env);

  assert.equal(code, 1, log);
  assert.ok(log.includes('FAIL  configured: npm ci succeeded') && log.includes('FAIL  mirror: npm ci succeeded'), log);
});
