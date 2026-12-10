/**
 * Safeguards a public deployment needs that the feature tests would never notice are missing:
 * the server fetching addresses it was handed, and guessing at passwords.
 *
 * Every attempt here uses a real socket. A fixture counts how many requests actually reach it,
 * so "refused" means the connection was never made, not that an error message was nicer.
 */
import { test, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVault } from '../src/vault.js';
import { createContext, createHandler } from '../src/server.js';
import { createAuth } from '../src/auth.js';
import { isBlockedAddress, safeFetch } from '../src/netguard.js';
import { freshDb } from './helpers.js';

// helpers.js lets the other suites talk to fixtures on localhost. These tests are about refusing that.
delete process.env.ALLOW_PRIVATE_URLS;

const dbs = [];
const servers = [];
after(async () => {
  for (const s of servers) { s.closeAllConnections(); await new Promise((r) => s.close(r)); }
  for (const d of dbs) await d.close();
});

/** A server that counts what reaches it. Bound to every loopback address so 127.0.0.2 works too. */
async function fixture(routes = {}) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url);
    const r = routes[req.url];
    if (r) { res.writeHead(r.status ?? 200, r.headers ?? {}); return res.end(r.body ?? ''); }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('reached');
  }).listen(0, '0.0.0.0');
  servers.push(srv);
  await new Promise((r) => srv.once('listening', r));
  return { hits, port: srv.address().port };
}

async function boot() {
  const db = await freshDb();
  dbs.push(db);
  const ctx = await createContext(db, { vault: createVault(randomBytes(32)), mediaDir: mkdtempSync(join(tmpdir(), 'sp-hard-')), blobToken: '', allowSignup: true });
  const srv = http.createServer(createHandler(ctx)).listen(0, '127.0.0.1');
  servers.push(srv);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (path, { method = 'GET', body, cookie } = {}) => {
    const r = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(cookie && { cookie }) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], json, text };
  };
  return { ctx, db, call, base };
}

test('T-SSRF-01 private, loopback, link-local and embedded-IPv4 addresses are refused; public ones are not', () => {
  const refused = [
    '127.0.0.1', '127.8.9.10', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '2002:7f00:1::1',
  ];
  const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.255.255', '172.32.0.1', '100.63.255.255', '2606:4700:4700::1111', '::ffff:8.8.8.8'];
  for (const a of refused) assert.equal(isBlockedAddress(a), true, `${a} must be refused`);
  for (const a of allowed) assert.equal(isBlockedAddress(a), false, `${a} must be allowed`);
});

test('T-SSRF-02 every way of writing a local address is refused before a connection is made', async () => {
  const { hits, port } = await fixture();
  const spellings = [
    `http://127.0.0.1:${port}/`, `http://2130706433:${port}/`, `http://0x7f.0.0.1:${port}/`,
    `http://127.1:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`, `http://localhost:${port}/`,
    `http://0.0.0.0:${port}/`,
  ];
  for (const u of spellings) {
    await assert.rejects(() => safeFetch(u, { timeout: 5000 }), (e) => e.status === 400, `${u} must be refused`);
  }
  assert.deepEqual(hits, [], 'nothing reached the fixture');
});

test('T-SSRF-03 a redirect to a forbidden address is refused, and loops end', async () => {
  const { hits, port } = await fixture({
    '/start': { status: 302, headers: { location: `http://127.0.0.2:${0}/secret` } },
    '/loop': { status: 302, headers: { location: '/loop' } },
  });
  // Point /start at the real port now that we know it.
  const second = await fixture({ '/start': { status: 302, headers: { location: `http://127.0.0.2:${port}/secret` } }, '/loop': { status: 302, headers: { location: '/loop' } } });
  // Only 127.0.0.2 is forbidden here, so the first hop is allowed and the second is not.
  const blocked = (a) => a === '127.0.0.2';

  await assert.rejects(() => safeFetch(`http://127.0.0.1:${second.port}/start`, { blocked, timeout: 5000 }), (e) => e.status === 400);
  assert.ok(!hits.includes('/secret'), 'the forbidden hop never connected');

  // Same redirect with nothing forbidden: proves the refusal above is the guard and not a broken fixture.
  const ok = await safeFetch(`http://127.0.0.1:${second.port}/start`, { blocked: () => false, timeout: 5000 });
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'reached');
  assert.ok(hits.includes('/secret'));

  await assert.rejects(() => safeFetch(`http://127.0.0.1:${second.port}/loop`, { blocked: () => false, timeout: 5000 }), (e) => e.status === 502);
});

test('T-SSRF-04 the intake address will not fetch a local address for whoever holds its key', async () => {
  const { call } = await boot();
  const me = await call('/api/auth/signup', { method: 'POST', body: { email: 'owner@x.io', password: 'ownerpass1' } });
  const { url } = (await call('/api/intake-url', { cookie: me.cookie })).json;
  const key = new URL(url).searchParams.get('key');
  const { hits, port } = await fixture();
  const post = (target) => call(`/api/intake?key=${encodeURIComponent(key)}`, { method: 'POST', body: { text: 'hi', url: target } });

  for (const target of [`http://127.0.0.1:${port}/img.png`, `http://localhost:${port}/img.png`, `http://[::1]:${port}/img.png`, 'http://169.254.169.254/latest/meta-data/']) {
    const r = await post(target);
    assert.equal(r.status, 400, `${target} -> ${r.status} ${r.text}`);
    assert.match(r.json.error, /not allowed/, `${target}: refused by the guard`);
  }
  assert.deepEqual(hits, [], 'no request reached the local fixture');

  // The owner can turn the guard off for a deliberate LAN setup; the same request then gets through the guard.
  process.env.ALLOW_PRIVATE_URLS = '1';
  try {
    await post(`http://127.0.0.1:${port}/img.png`);
  } finally { delete process.env.ALLOW_PRIVATE_URLS; }
  assert.deepEqual(hits, ['/img.png'], 'with the switch on, the fetch is attempted');
});

test('T-SSRF-05 a feed cannot be pointed at a local address either', async () => {
  const { call } = await boot();
  const me = await call('/api/auth/signup', { method: 'POST', body: { email: 'owner@x.io', password: 'ownerpass1' } });
  const acc = await call('/api/accounts', { method: 'POST', cookie: me.cookie, body: { type: 'mock', name: 'A', config: {} } });
  const { hits, port } = await fixture();
  const r = await call('/api/feeds', { method: 'POST', cookie: me.cookie, body: { url: `http://127.0.0.1:${port}/feed.xml`, accountIds: [acc.json.id] } });
  assert.equal(r.status, 400, `got ${r.status} ${r.text}`);
  assert.match(r.json.error, /not allowed/, 'refused by the guard, not by something else going wrong');
  assert.deepEqual(hits, []);

  // With the switch on, the same address is fetched: the refusal above was the guard doing its job.
  process.env.ALLOW_PRIVATE_URLS = '1';
  try {
    const ok = await call('/api/feeds', { method: 'POST', cookie: me.cookie, body: { url: `http://127.0.0.1:${port}/feed.xml`, accountIds: [acc.json.id] } });
    assert.match(ok.json?.error ?? '', /not an RSS or Atom feed|could not read/, 'the fixture answered with text that is not a feed');
  } finally { delete process.env.ALLOW_PRIVATE_URLS; }
  assert.deepEqual(hits, ['/feed.xml'], 'with the switch on, the feed address is fetched');
});

/** Two Auth objects over one database stand in for two serverless instances. */
async function twoInstances() {
  const db = await freshDb();
  dbs.push(db);
  const a = createAuth(db);
  const b = createAuth(db);
  await a.createUser({ email: 'owner@x.io', password: 'correct-horse-1' });
  await a.createUser({ email: 'other@x.io', password: 'other-pass-22' });
  return { a, b };
}
const status = (p) => p.then(() => 200, (e) => e.status);

test('T-RATE-01 failed logins are counted across instances, not per process', async () => {
  const { a, b } = await twoInstances();
  for (let i = 0; i < 5; i++) assert.equal(await status(a.login({ email: 'owner@x.io', password: 'nope' }, '1.2.3.4')), 401);
  // A different instance, and even the right password: still locked.
  assert.equal(await status(b.login({ email: 'owner@x.io', password: 'correct-horse-1' }, '1.2.3.4')), 429);
});

test('T-RATE-02 rotating the source address does not buy more guesses at one account', async () => {
  const { a, b } = await twoInstances();
  for (let i = 0; i < 20; i++) await status((i % 2 ? a : b).login({ email: 'owner@x.io', password: 'nope' }, `9.9.9.${i}`));
  assert.equal(await status(a.login({ email: 'owner@x.io', password: 'correct-horse-1' }, '8.8.8.8')), 429, 'the account itself is slowed down');
  assert.equal(await status(a.login({ email: 'other@x.io', password: 'other-pass-22' }, '8.8.8.8')), 200, 'other accounts are untouched');
});

test('T-RATE-03 a successful sign-in clears that person\'s own counter', async () => {
  const { a } = await twoInstances();
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 4; i++) assert.equal(await status(a.login({ email: 'owner@x.io', password: 'nope' }, '5.5.5.5')), 401);
    assert.equal(await status(a.login({ email: 'owner@x.io', password: 'correct-horse-1' }, '5.5.5.5')), 200);
  }
});

test('T-RATE-04 the limiter is atomic: parallel guesses cannot slip under the limit', async () => {
  const { a, b } = await twoInstances();
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => status((i % 2 ? a : b).login({ email: 'owner@x.io', password: 'nope' }, '7.7.7.7'))));
  assert.equal(results.filter((s) => s === 401).length, 5, `exactly the allowed number of guesses were evaluated: ${results}`);
  assert.equal(results.filter((s) => s === 429).length, 7);
});

test('T-ENUM-01 an unknown email costs the same as a wrong password, and says the same thing', async () => {
  const { a } = await twoInstances();
  const time = async (email, ip) => { const t = process.hrtime.bigint(); const s = await status(a.login({ email, password: 'wrong-password' }, ip)); return { s, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };
  const known = [], unknown = [];
  for (let i = 0; i < 7; i++) { known.push(await time('other@x.io', `1.1.1.${i}`)); unknown.push(await time(`nobody${i}@x.io`, `2.2.2.${i}`)); }
  const median = (xs) => xs.map((x) => x.ms).sort((p, q) => p - q)[3];
  assert.ok(known.every((r) => r.s === 401) && unknown.every((r) => r.s === 401), 'same status for both');
  assert.ok(median(unknown) > median(known) * 0.5, `unknown ${median(unknown).toFixed(1)}ms vs known ${median(known).toFixed(1)}ms: the difference tells an attacker which emails exist`);
});

test('T-HDR-01 browsers are told to stay on HTTPS only when the request came over HTTPS, and powerful features stay off', async () => {
  const { base } = await boot();
  const over = async (headers) => (await fetch(`${base}/api/nope`, { headers })).headers;
  const https = await over({ 'x-forwarded-proto': 'https' });
  assert.match(https.get('strict-transport-security') ?? '', /max-age=\d{7,}/, 'HSTS on an HTTPS request');
  const http_ = await over({});
  assert.equal(http_.get('strict-transport-security'), null, 'never sent over plain HTTP, where it would be ignored or wrong');
  for (const h of [https, http_]) {
    const pp = h.get('permissions-policy') ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation']) assert.match(pp, new RegExp(`${feature}=\\(\\)`), `${feature} is switched off`);
  }
});
