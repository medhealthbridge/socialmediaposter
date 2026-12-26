/** Content packs: reading the zip, choosing what each network gets, and never publishing anything. */
import { test, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { setup, closeAll, JPEG } from './helpers.js';
import { createHandler } from '../src/server.js';
import { publicProviders, lengthOf } from '../src/providers/index.js';
import { readZip, openPack, planPost, addPack, addDays, schedule, mark } from '../public/js/packs.js';

const servers = [];
after(async () => { for (const s of servers) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } await closeAll(); });

const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(200)]);
const providers = publicProviders();

/** A small zip writer: enough to make stored and compressed files. */
function zip(files, { compress = false } = {}) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(data), body = compress ? deflateRawSync(raw) : raw;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(compress ? 8 : 0, 8); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26); head.writeUInt16LE(4, 28);
    const extra = Buffer.alloc(4);
    parts.push(head, n, extra, body);
    const d = Buffer.alloc(46);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(compress ? 8 : 0, 10); d.writeUInt32LE(body.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    dir.push(d, n);
    at += 30 + n.length + 4 + body.length;
  }
  const index = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(at, 16);
  return new File([Buffer.concat([...parts, index, end])], 'pack.zip', { type: 'application/zip' });
}

const slides = (n) => Array.from({ length: n }, (_, i) => `002-tue-list-${i + 1}.jpg`);
const POSTS = [
  { no: 1, week: 1, title: 'She asked your price', caption: `${'A long caption. '.repeat(30)}\n\n#smallbusiness`, short: 'She asked your price\n\nShort.', youtube: 'She asked your price\n\nFor YouTube.', media: ['001-mon-price.mp4'], cover: '001-mon-price-cover.jpg', picture: '001-mon-price-picture.jpg', script: ['Hello.'] },
  { no: 2, week: 1, title: 'Nine pages', caption: 'Nine pages of help.', short: 'Nine pages\n\nHelp.', media: slides(9), alts: { '002-tue-list-1.jpg': 'Nine ways to help' } },
  { no: 12, week: 2, title: 'One card', caption: 'What would you do?', short: 'One card\n\nTell me.', media: ['012-fri-card.jpg'] },
];
const files = (posts = POSTS) => ({
  'weeks-01-04/pack.json': JSON.stringify({ format: 'social-content-pack', version: 1, name: 'Weeks 1 to 4', posts }),
  ...Object.fromEntries(posts.flatMap((p) => [...p.media, ...(p.picture ? [p.cover, p.picture] : [])]).map((f) => [`weeks-01-04/${f}`, f.endsWith('.mp4') ? MP4 : JPEG])),
});

test('a pack opens whether the zip is stored or compressed, and ignores the copies a Mac adds', async () => {
  for (const compress of [false, true]) {
    const all = files();
    const pack = await openPack(zip({ '__MACOSX/pack.json': 'junk', ...all }, { compress }));
    assert.equal(pack.name, 'Weeks 1 to 4');
    assert.deepEqual(pack.posts.map((p) => [p.no, p.narrated]), [[1, true], [2, false], [12, false]]);
    const f = await pack.file('001-mon-price.mp4');
    assert.equal(f.type, 'video/mp4');
    assert.deepEqual(Buffer.from(await f.arrayBuffer()), MP4, compress ? 'compressed' : 'stored');
  }
});

test('anything that is not a complete pack is refused, in words that say what to do', async () => {
  await assert.rejects(openPack(new File(['hello'], 'notes.zip')), /not a zip file, or it did not finish/);
  const whole = Buffer.from(await zip(files()).arrayBuffer());
  await assert.rejects(openPack(new File([whole.subarray(0, whole.length - 400)], 'half.zip')), /did not finish downloading/);
  await assert.rejects(openPack(zip({ 'a.txt': 'x' })), /no pack\.json/);
  await assert.rejects(openPack(zip({ 'pack.json': '{' })), /damaged/);
  await assert.rejects(openPack(zip({ 'pack.json': '{"format":"something-else","posts":[1]}' })), /not a content pack/);
  await assert.rejects(openPack(zip({ 'pack.json': JSON.stringify({ format: 'social-content-pack', version: 2, posts: [1] }) })), /newer than your app/);
  const missing = files(); delete missing['weeks-01-04/002-tue-list-7.jpg'];
  await assert.rejects(openPack(zip(missing)), /Post 2 is missing its file 002-tue-list-7\.jpg, so nothing was added/);
  const bad = files([{ ...POSTS[0], caption: '' }]);
  await assert.rejects(openPack(zip(bad)), /incomplete/);
  const z = await readZip(zip(files()));
  await assert.rejects(z.blob('weeks-01-04/nope.jpg'), /nope\.jpg is missing/);
});

test('every network gets files and words it can take, and nothing over its limits', async () => {
  const pack = await openPack(zip(files()));
  const types = Object.keys(providers);
  const accounts = types.map((type, i) => ({ id: i + 1, type, name: type }));
  const id = (t) => accounts.find((a) => a.type === t).id;
  const of = (plan, t) => plan.items.find((x) => x.accountIds.includes(id(t)));
  const words = (item, t) => item.overrides[id(t)] ?? item.text;

  for (const post of pack.posts) {
    const plan = planPost(pack, post, accounts, providers, lengthOf);
    for (const item of plan.items) for (const a of item.accountIds) {
      const { type } = accounts[a - 1], net = providers[type], m = net.media;
      for (const part of [item, ...item.parts]) {
        assert.ok(part.files.length <= m.max, `${type}: ${part.files.length} files`);
        if (!m.video) assert.ok(part.files.every((f) => f.endsWith('.jpg')), `${type} never gets a video`);
        assert.ok(lengthOf(type, part === item ? words(item, type) : part.text) <= net.limit, `${type}: text fits`);
      }
      if (m.required) assert.ok(item.files.length, `${type} needs a file`);
      if (item.parts.length) assert.notEqual(net.thread, 'none');
    }
    const seen = plan.items.flatMap((x) => x.accountIds);
    assert.equal(new Set(seen).size, seen.length, 'no account gets the same post twice');
    assert.equal(seen.length + plan.skipped.length, accounts.length, 'every account is either used or named as skipped');
  }

  const [video, carousel] = pack.posts.map((p) => planPost(pack, p, accounts, providers, lengthOf));
  assert.deepEqual(of(video, 'instagram').files, ['001-mon-price.mp4']);
  assert.equal(of(video, 'instagram').aiLabel, true, 'a computer voice is labelled');
  assert.deepEqual(of(video, 'bluesky').files, ['001-mon-price-picture.jpg']);
  assert.equal(of(video, 'bluesky').aiLabel, false, 'a drawn picture is not');
  const made = (await openPack(zip(files(POSTS.map((p) => ({ ...p, ai: { pictures: true } })))))).posts.map((p) => planPost(pack, p, accounts, providers, lengthOf));
  for (const plan of made) for (const item of plan.items) assert.equal(item.aiLabel, item.files.length > 0, 'photos made with AI are labelled wherever they go');
  assert.match(words(of(video, 'youtube'), 'youtube'), /For YouTube/);
  assert.match(words(of(video, 'x'), 'x'), /Short\.$/, 'the long caption does not fit on X');
  assert.match(words(of(video, 'instagram'), 'instagram'), /#smallbusiness$/);

  assert.equal(of(carousel, 'instagram').files.length, 9);
  assert.deepEqual([of(carousel, 'bluesky').files.length, ...of(carousel, 'bluesky').parts.map((p) => p.files.length)], [4, 4, 1], 'a long carousel carries on in replies');
  assert.deepEqual(of(carousel, 'bluesky').parts.map((p) => p.text), ['2/3', '3/3']);
  assert.deepEqual(of(carousel, 'pinterest').files, ['002-tue-list-1.jpg']);
  assert.deepEqual(carousel.skipped.map((a) => a.type), ['youtube']);
});

/** A real server with the real routes, driven the way the browser drives it. */
async function app() {
  const ctx = await setup();
  const srv = http.createServer(createHandler(ctx)).listen(0, '127.0.0.1');
  servers.push(srv);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@x.io', password: 'password1' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body) => {
    const r = await fetch(`${base}/api${path}`, { method, headers: { cookie, ...(body && !(body instanceof File) && { 'content-type': 'application/json' }), ...(body instanceof File && { 'content-type': body.type, 'x-filename': body.name }) }, body: body instanceof File ? body : body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
    return j;
  };
  let uploads = 0;
  const io = {
    existing: () => call('GET', '/posts?limit=10000'),
    upload: async (f, alt) => { uploads++; const m = await call('POST', '/media', f); if (alt) await call('PATCH', `/media/${m.id}`, { alt }); return m.id; },
    create: (b) => call('POST', '/posts', b),
    update: (id, b) => call('PUT', `/posts/${id}`, b),
  };
  const add = (type, name, config = {}) => ctx.svc.upsertOAuthAccount(ctx.u1, { type, name, external_id: name, config });
  return { ...ctx, call, io, add, uploads: () => uploads };
}

test('posts that offer something of yours are marked, whether the pack says so or only the caption does', async () => {
  const { io, call } = await app();
  const caption = (no, text, more) => ({ ...POSTS[1], no, title: `Post ${no}`, caption: text, ...more });
  const posts = [
    caption(1, 'Want it set up for you? Send me a message.\n\n#tips'),
    caption(2, 'Nobody writes "message me" when the price is there.\n\nThey write “please message me” when it is not.'),
    caption(3, 'The link is in the bio.', { promo: 'own' }),
    caption(4, 'Message me and I will do it.', { promo: '' }),
    caption(5, 'If you want one, ask me about the one I built.'),
  ];
  const pack = await openPack(zip(files(posts)));
  assert.deepEqual(pack.posts.map((p) => p.promo), ['own', '', 'own', '', 'own']);
  await addPack({ pack, posts: pack.posts.slice(0, 2), accounts: [], providers, count: lengthOf, io });
  await addPack({ pack, posts: pack.posts.slice(2, 3), accounts: [], providers, count: lengthOf, io, promo: false });
  assert.deepEqual((await call('GET', '/posts?status=queued')).map((p) => [p.notes.match(/post (\d)/)[1], p.promo]), [['1', 'own'], ['2', ''], ['3', '']], 'and the switch turns it off');
});

test('adding a pack fills the queue in order and publishes nothing', async () => {
  const { io, add, call, svc, u1, uploads } = await app();
  const accounts = [await add('bluesky', 'Sky'), await add('instagram', 'IG'), await add('youtube', 'YT')];
  const pack = await openPack(zip(files()));
  const steps = [];
  const r = await addPack({ pack, posts: pack.posts, accounts, providers, count: lengthOf, io, onStep: (i, p) => steps.push([i, p.no]) });
  assert.deepEqual([r.added, r.made, r.already, r.failed, r.stopped], [3, 5, 0, [], false]);
  assert.deepEqual(steps, [[0, 1], [1, 2], [2, 12]]);
  assert.deepEqual(r.skipped.map((s) => [s.post.no, s.accounts.map((a) => a.type)]), [[2, ['youtube']], [12, ['youtube']]]);

  const counts = await call('GET', '/counts');
  assert.deepEqual([counts.published, counts.failed, counts.scheduled], [0, 0, 0], 'nothing went out');
  const queue = await call('GET', '/posts?status=queued');
  // Post by post, the whole version first even though Bluesky was picked first.
  assert.deepEqual(queue.map((p) => p.notes), [
    mark(pack, pack.posts[0], 'video'), mark(pack, pack.posts[0], 'picture'),
    mark(pack, pack.posts[1], 'pictures'), mark(pack, pack.posts[1], 'thread'),
    mark(pack, pack.posts[2], 'pictures'),
  ]);
  assert.deepEqual(queue.map((p) => p.ai_label), [1, 0, 0, 0, 0]);
  assert.deepEqual(queue[2].mediaItems.map((m) => m.filename), slides(9), 'pages stay in order');
  assert.equal(queue[2].mediaItems[0].alt, 'Nine ways to help');
  assert.equal(uploads(), 1 + 1 + 9 + 1, 'a file two posts share is uploaded once, and unused files never');
  for (const p of queue) assert.deepEqual(await svc.problems(u1, { text: p.text, media: p.media, parts: p.parts, accountIds: p.deliveries.map((d) => d.account_id), overrides: p.overrides }), [], p.notes);
});

test('adding the same pack again makes no copies, and new accounts join what is still waiting', async () => {
  const { io, add, call, db, uploads } = await app();
  const pack = await openPack(zip(files()));
  const run = (accounts, more) => addPack({ pack, posts: pack.posts, accounts, providers, count: lengthOf, io, ...more });

  // First without any accounts: the posts wait whole.
  assert.equal((await run([])).added, 3);
  let queue = await call('GET', '/posts?status=queued');
  assert.deepEqual(queue.map((p) => [p.media.length, p.deliveries.length]), [[1, 0], [9, 0], [1, 0]]);
  assert.equal((await run([])).already, 3);
  assert.equal(uploads(), 11);

  // Then with accounts: the same posts get them, and only what needs other files is new.
  const ig = await add('instagram', 'IG'), fb = await add('facebook', 'FB'), sky = await add('bluesky', 'Sky');
  const r = await run([ig, fb]);
  assert.deepEqual([r.added, r.changed, r.already], [0, 3, 0]);
  queue = await call('GET', '/posts?status=queued');
  assert.deepEqual(queue.map((p) => p.deliveries.map((d) => d.account_name)), [['IG', 'FB'], ['IG', 'FB'], ['IG', 'FB']]);
  assert.equal((await run([ig, fb])).already, 3);
  assert.equal(uploads(), 11, 'nothing was uploaded a second time');

  // Bluesky needs a picture and a thread for the first two, and can share the third.
  const s = await run([ig, fb, sky]);
  assert.deepEqual([s.added, s.changed], [2, 1]);
  assert.equal((await call('GET', '/posts?status=queued')).length, 5);

  // Once a post is out it is left alone: a new account gets a post of its own.
  await db.run("UPDATE posts SET status='published' WHERE notes=?", mark(pack, pack.posts[2], 'pictures'));
  const li = await add('linkedin', 'LI');
  const t = await run([ig, li]);
  assert.deepEqual([t.added, t.changed], [1, 2]);
  const card = (await call('GET', '/posts?status=queued')).filter((p) => p.notes === mark(pack, pack.posts[2], 'pictures'));
  assert.deepEqual(card.map((p) => p.deliveries.map((d) => d.account_name)), [['LI']]);
});

test('post 1 is never mistaken for post 12', async () => {
  const { io, add } = await app();
  const ig = await add('instagram', 'IG');
  const pack = await openPack(zip(files()));
  const go = (posts) => addPack({ pack, posts, accounts: [ig], providers, count: lengthOf, io });
  assert.equal((await go([pack.posts[2]])).added, 1);
  assert.equal((await go([pack.posts[0]])).added, 1);
});

test('one a day: each post gets its own date, and posts already waiting get theirs', async () => {
  const { io, add, call } = await app();
  const ig = await add('instagram', 'IG'), sky = await add('bluesky', 'Sky');
  const pack = await openPack(zip(files()));
  const run = (posts, accounts, when) => addPack({ pack, posts, accounts, providers, count: lengthOf, io, when });
  await run([pack.posts[0]], [ig]);
  const when = (i) => `${addDays('2099-02-27', i)}T09:00:00.000Z`;
  const r = await run(pack.posts, [ig, sky], when);
  assert.deepEqual([r.added, r.failed], [3, []]);
  const all = await call('GET', '/posts?status=scheduled');
  assert.deepEqual(all.map((p) => [p.notes, p.scheduled_at.slice(0, 10)]), [
    [mark(pack, pack.posts[0], 'video'), '2099-02-27'], [mark(pack, pack.posts[0], 'picture'), '2099-02-27'],
    [mark(pack, pack.posts[1], 'pictures'), '2099-02-28'], [mark(pack, pack.posts[1], 'thread'), '2099-02-28'],
    [mark(pack, pack.posts[2], 'pictures'), '2099-03-01'],
  ]);
  assert.deepEqual(await call('GET', '/counts'), { queued: 0, scheduled: 5, failed: 0, published: 0 });
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
});

test('a pack made for particular days uses those, and a day that has passed stays in the queue', async () => {
  const { io, add, call } = await app();
  const ig = await add('instagram', 'IG');
  const on = (...dates) => files(POSTS.map((p, i) => ({ ...p, date: dates[i] })));
  const pack = await openPack(zip(on('2020-01-05', '2099-02-01', '2099-06-14')));
  assert.equal(pack.ownDays, true);
  const at = (day) => `${day}T09:00:00.000Z`, plan = schedule(pack, pack.posts, '2099-01-01', at);
  assert.deepEqual(plan, [null, '2099-02-01T09:00:00.000Z', '2099-06-14T09:00:00.000Z']);
  const r = await addPack({ pack, posts: pack.posts, accounts: [ig], providers, count: lengthOf, io, when: (i) => plan[i] });
  assert.deepEqual([r.added, r.failed], [3, []]);
  assert.deepEqual((await call('GET', '/posts?status=queued')).map((p) => p.notes), [mark(pack, pack.posts[0], 'video')]);
  assert.deepEqual((await call('GET', '/posts?status=scheduled')).map((p) => p.scheduled_at.slice(0, 10)), ['2099-02-01', '2099-06-14']);

  // One post without a day, or with something that isn't one, and the whole pack goes one a day.
  for (const odd of [undefined, 'soon', 20990614]) {
    const plain = await openPack(zip(on('2020-01-05', '2099-02-01', odd)));
    assert.equal(plain.ownDays, false);
    assert.deepEqual(schedule(plain, plain.posts, '2099-12-31', at).map((t) => t.slice(0, 10)), ['2099-12-31', '2100-01-01', '2100-01-02']);
  }
});

test('it says what went wrong, stops when it keeps going wrong, and can be stopped', async () => {
  const { io, add, call } = await app();
  const ig = await add('instagram', 'IG');
  const many = Array.from({ length: 6 }, (_, i) => ({ ...POSTS[2], no: i + 1, media: [`${i + 1}.jpg`] }));
  const pack = await openPack(zip(files(many)));
  const go = (more) => addPack({ pack, posts: pack.posts, accounts: [ig], providers, count: lengthOf, io, ...more });

  const bad = await go({ io: { ...io, upload: async () => { throw new Error('storage is full'); } } });
  assert.deepEqual([bad.added, bad.failed.length, bad.stopped], [0, 3, true]);
  assert.match(bad.failed[0].error, /storage is full/);
  assert.equal((await call('GET', '/posts')).length, 0, 'a post is only made once its files are in');

  let seen = 0;
  const half = await go({ stopped: () => seen >= 2, onStep: () => { seen++; } });
  assert.deepEqual([half.added, half.stopped], [2, true]);
  const rest = await go();
  assert.deepEqual([rest.added, rest.already], [4, 2], 'carrying on picks up where it stopped');
});
