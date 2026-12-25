/** The "made with AI" label: each network has its own name and its own place for it. */
import { test, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { setup, fakeServer, closeAll, chunks, PNG, JPEG } from './helpers.js';
import { createHandler } from '../src/server.js';
import * as META from '../src/providers/meta.js';
import * as TH from '../src/providers/threads.js';
import * as TT from '../src/providers/tiktok.js';
import * as YT from '../src/providers/youtube.js';
import * as X from '../src/providers/x.js';

after(closeAll);
const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(200)]);
const later = new Date(Date.now() + 9e6).toISOString();
const files = async (svc, uid) => ({
  clip: (await svc.media.save(uid, chunks(MP4), { filename: 'v.mp4' })).id,
  a: (await svc.media.save(uid, chunks(JPEG), { filename: 'a.jpg' })).id,
  b: (await svc.media.save(uid, chunks(JPEG), { filename: 'b.jpg' })).id,
});

test('Instagram and Threads: on the post itself, never on the pages of a carousel', async () => {
  const fake = await fakeServer({
    'POST /v23.0/IG1/media': { id: 'C1' }, 'GET /v23.0/*': { status_code: 'FINISHED', permalink: 'https://i/p' }, 'POST /v23.0/IG1/media_publish': { id: 'P' },
    'POST /v1.0/U/threads': { id: 'T1' }, 'GET /v1.0/*': { body: { status: 'FINISHED', permalink: 'https://t/p' } }, 'POST /v1.0/U/threads_publish': { id: 'P' },
  });
  Object.assign(META.endpoints, { graph: fake.url, video: fake.url, www: fake.url });
  Object.assign(TH.endpoints, { graph: fake.url, auth: fake.url });
  const { svc, u1 } = await setup();
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const ig = await svc.upsertOAuthAccount(u1, { type: 'instagram', name: 'IG', external_id: 'IG1', config: { igId: 'IG1', token: 't' } });
  const th = await svc.upsertOAuthAccount(u1, { type: 'threads', name: 'TH', external_id: 'U', config: { userId: 'U', token: 't', expiresAt: new Date(Date.now() + 50 * 864e5).toISOString() } });
  const f = await files(svc, u1);
  const go = async (media, aiLabel) => {
    fake.calls.length = 0;
    const p = await svc.createPost(u1, { text: 'hi', media, accountIds: [ig.id, th.id], aiLabel, publishNow: true });
    assert.equal(p.status, 'published', JSON.stringify(p.deliveries));
    return { ig: fake.find('POST', '/v23.0/IG1/media').map((c) => c.form), th: fake.find('POST', '/v1.0/U/threads').map((c) => c.form) };
  };
  const one = await go([f.clip], true);
  assert.deepEqual([one.ig[0].is_ai_generated, one.th[0].is_made_with_ai], ['true', 'true']);
  const many = await go([f.a, f.b], true);
  assert.deepEqual(many.ig.map((x) => x.is_ai_generated), [undefined, undefined, 'true']);
  assert.deepEqual(many.th.map((x) => x.is_made_with_ai), [undefined, undefined, 'true']);
  const off = await go([f.clip], false);
  assert.deepEqual([off.ig[0].is_ai_generated, off.th[0].is_made_with_ai], [undefined, undefined], 'nothing is claimed unless you say so');
});

test('Facebook: a labelled video goes up as a reel, and everything else is labelled once it is out', async () => {
  let phase = 'in_progress', edit = { success: true };
  const fake = await fakeServer({
    'POST /v27.0/P1/video_reels': (c) => (c.json?.upload_phase === 'start' ? { video_id: 'V9', upload_url: 'UPLOAD' } : { success: true }),
    'POST /reel-upload': { success: true },
    'GET /v27.0/V9': () => { const s = phase; phase = 'completed'; return { body: { status: { video_status: 'processing', publishing_phase: { status: s } } } }; },
    'POST /v23.0/P1/videos': { id: 'V1' },
    'POST /v23.0/P1/photos': { id: 'PH1', post_id: 'P1_7' },
    'POST /v23.0/P1/feed': { id: 'P1_8' },
    'POST /v27.0/P1_7': () => edit, 'POST /v27.0/P1_8': () => edit,
  });
  Object.assign(META.endpoints, { graph: fake.url, video: fake.url, www: fake.url });
  const { svc, events, u1 } = await setup();
  const fb = await svc.upsertOAuthAccount(u1, { type: 'facebook', name: 'My Page', external_id: 'P1', config: { pageId: 'P1', token: 'ptok' } });
  const f = await files(svc, u1);
  const go = (media, aiLabel = true) => svc.createPost(u1, { text: 'hello', media, accountIds: [fb.id], aiLabel, publishNow: true });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => realFetch(u === 'UPLOAD' ? `${fake.url}/reel-upload` : u, o);
  try {
    const reel = await go([f.clip]);
    assert.equal(reel.status, 'published', JSON.stringify(reel.deliveries));
    assert.equal(reel.deliveries[0].remote_url, 'https://www.facebook.com/reel/V9');
    const [start, finish] = fake.find('POST', '/v27.0/P1/video_reels');
    assert.deepEqual(start.json, { upload_phase: 'start', access_token: 'ptok' });
    assert.deepEqual(finish.form, { access_token: 'ptok', video_id: 'V9', upload_phase: 'finish', video_state: 'PUBLISHED', description: 'hello', is_ai_generated: 'true' });
    const up = fake.find('POST', '/reel-upload')[0];
    assert.deepEqual([up.headers.authorization, up.headers.offset, up.headers.file_size, up.raw.length], ['OAuth ptok', '0', String(MP4.length), MP4.length]);
  } finally { globalThis.fetch = realFetch; }

  assert.equal((await go([f.clip], false)).deliveries[0].remote_url, 'https://www.facebook.com/V1', 'without the label a video goes up as before');
  assert.equal((await go([f.a])).status, 'published');
  assert.deepEqual(fake.find('POST', '/v27.0/P1_7')[0].form, { access_token: 'ptok', is_ai_generated: 'true' });
  assert.equal((await go([])).status, 'published');
  assert.equal(fake.find('POST', '/v27.0/P1_8').length, 1);

  // The post is out even if the label is refused, so it must not look failed and be sent twice.
  edit = { status: 400, body: { error: { message: 'Unsupported' } } };
  const p = await go([f.a]);
  assert.equal(p.status, 'published');
  const log = (await events.list(u1, { level: 'problem' })).find((e) => /did not take the AI label/.test(e.summary));
  assert.match(log.summary, /My Page: published, but Facebook did not take the AI label \(400 Unsupported\)\. Add it by hand/);
});

test('Facebook: a video that cannot be a reel says what to do instead', async () => {
  const fake = await fakeServer({
    'POST /v27.0/P1/video_reels': (c) => (c.json ? { video_id: 'V9', upload_url: `${META.endpoints.graph}/up` } : { status: 400, body: { error: { message: 'Invalid parameter', error_subcode: 1363128 } } }),
    'POST /up': { success: true },
  });
  Object.assign(META.endpoints, { graph: fake.url, video: fake.url, www: fake.url });
  const { svc, u1 } = await setup();
  const fb = await svc.upsertOAuthAccount(u1, { type: 'facebook', name: 'My Page', external_id: 'P1', config: { pageId: 'P1', token: 'ptok' } });
  const f = await files(svc, u1);
  const p = await svc.createPost(u1, { text: 'hello', media: [f.clip], accountIds: [fb.id], aiLabel: true, publishNow: true });
  assert.equal(p.status, 'failed');
  assert.match(p.deliveries[0].error, /Invalid parameter — a labelled video has to be a reel: upright \(9:16\) and 3 to 90 seconds/);
});

test('TikTok, YouTube and X: videos, photos and text', async () => {
  const fake = await fakeServer({
    'POST /v2/post/publish/creator_info/query/': { data: { privacy_level_options: ['SELF_ONLY'] } },
    'POST /v2/post/publish/video/init/': { data: { publish_id: 'PID', upload_url: 'UPLOAD' } },
    'POST /v2/post/publish/content/init/': { data: { publish_id: 'PID' } },
    'PUT /up': { status: 201, body: '' },
    'POST /v2/post/publish/status/fetch/': { data: { status: 'PUBLISH_COMPLETE' } },
    'POST /upload/youtube/v3/videos': { status: 200, headers: { location: 'UPLOAD' }, body: {} },
    'POST /2/media/upload': { data: { id: 'm1' } },
    'POST /2/tweets': { data: { id: '9' } },
  });
  Object.assign(TT.endpoints, { api: fake.url }); Object.assign(YT.endpoints, { api: fake.url }); Object.assign(X.endpoints, { api: fake.url });
  const { svc, u1 } = await setup();
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const tokens = { accessToken: 't', refreshToken: 'r', expiresAt: later };
  const tt = await svc.upsertOAuthAccount(u1, { type: 'tiktok', name: 'TT', external_id: '1', config: { ...tokens, privacyLevel: 'SELF_ONLY', username: 'me' } });
  const yt = await svc.upsertOAuthAccount(u1, { type: 'youtube', name: 'YT', external_id: '2', config: { ...tokens, privacyStatus: 'private' } });
  const x = await svc.upsertOAuthAccount(u1, { type: 'x', name: 'X', external_id: '3', config: { ...tokens, username: 'me' } });
  const f = await files(svc, u1);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => (u === 'UPLOAD' ? realFetch(`${fake.url}/up`, o).then(() => new Response('{"id":"VID"}')) : realFetch(u, o));
  const go = async (acc, media, aiLabel) => {
    fake.calls.length = 0;
    const p = await svc.createPost(u1, { text: 'hi', media, accountIds: [acc.id], aiLabel, publishNow: true });
    assert.equal(p.status, 'published', JSON.stringify(p.deliveries));
  };
  try {
    for (const on of [true, false]) {
      const want = on || undefined;
      await go(tt, [f.clip], on);
      const video = fake.find('POST', '/v2/post/publish/video/init/')[0].json;
      assert.deepEqual([video.post_info.is_aigc, video.is_aigc], [want, undefined], 'inside post_info for a video');
      await go(tt, [f.a, f.b], on);
      const photo = fake.find('POST', '/v2/post/publish/content/init/')[0].json;
      assert.deepEqual([photo.is_aigc, photo.post_info.is_aigc], [want, undefined], 'beside it for photos');
      await go(yt, [f.clip], on);
      assert.equal(fake.find('POST', '/upload/youtube/v3/videos')[0].json.status.containsSyntheticMedia, want);
      await go(x, [f.a], on);
      assert.equal(fake.find('POST', '/2/tweets')[0].json.made_with_ai, want);
      await go(x, [], on);
      assert.equal(fake.find('POST', '/2/tweets')[0].json.made_with_ai, undefined, 'X only has it for pictures and video');
    }
  } finally { globalThis.fetch = realFetch; }
});

test('the choice is stored, survives an edit, and is carried by copies, repeats, intake and the assistant', async () => {
  const { svc, serviceAs, intake, mcp, u1 } = await setup();
  const acc = await svc.addAccount(u1, { type: 'mock' });
  const p = await svc.createPost(u1, { text: 'hi', accountIds: [acc.id], aiLabel: true });
  assert.equal(p.ai_label, 1);
  assert.equal((await svc.updatePost(u1, p.id, { text: 'edited' })).ai_label, 1, 'an edit that does not mention it keeps it');
  assert.equal((await svc.duplicatePost(u1, p.id)).ai_label, 1);
  assert.equal((await svc.updatePost(u1, p.id, { aiLabel: false })).ai_label, 0);
  assert.equal((await svc.createPost(u1, { text: 'plain' })).ai_label, 0);

  const due = await svc.createPost(u1, { text: 'again', parts: [{ text: 'part two' }], accountIds: [acc.id], aiLabel: true, scheduledAt: new Date(Date.now() - 1000).toISOString(), recycleDays: 7 });
  await serviceAs('timer').runDue({ uid: u1 });
  const [next] = await svc.listPosts(u1, { status: 'scheduled' });
  assert.notEqual(next.id, due.id);
  assert.deepEqual([next.ai_label, next.parts.map((x) => x.text)], [1, ['part two']], 'a repeat is the whole post again');

  const got = await intake.receive(u1, { text: 'from a generator', aiLabel: true });
  assert.equal((await svc.getPost(u1, got.id)).ai_label, 1);

  const out = await mcp.handle(u1, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_to_queue', arguments: { text: 'from Claude', made_with_ai: true } } });
  assert.equal(out.result?.isError, undefined, JSON.stringify(out));
  assert.equal((await svc.listPosts(u1, { q: 'from Claude' }))[0].ai_label, 1);
});

test('photos kept in storage are also served from this app’s own address, without a redirect', async () => {
  const store = await fakeServer({ 'GET /u1/pic.jpg': (c) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(c.headers.range || '');
    return { status: m ? 206 : 200, headers: { 'content-type': 'image/jpeg' }, body: m ? 'abcdefgh'.slice(+m[1], +m[2] + 1) : 'abcdefgh' };
  } });
  const ctx = await setup();
  const { svc, db, u1 } = ctx;
  const srv = http.createServer(createHandler(ctx)).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const m = await svc.media.save(u1, chunks(PNG), { filename: 'pic.png' });
    await db.run("UPDATE media SET url=?, mime='image/jpeg', size=8 WHERE id=?", `${store.url}/u1/pic.jpg`, m.id);
    const [item] = await svc.media.resolve(u1, [m.id], 'https://poster.example.com');
    assert.equal(item.url, `${store.url}/u1/pic.jpg`, 'other networks still fetch it straight from storage');
    assert.match(item.ownUrl, /^https:\/\/poster\.example\.com\/media\/[\w-]+\.jpg$/);

    const path = new URL(item.ownUrl).pathname;
    const whole = await fetch(base + path, { redirect: 'manual' });
    assert.deepEqual([whole.status, whole.headers.get('content-type'), whole.headers.get('content-length'), await whole.text()], [200, 'image/jpeg', '8', 'abcdefgh']);
    const part = await fetch(base + path, { headers: { range: 'bytes=2-4' } });
    assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, 'bytes 2-4/8', 'cde']);
    store.calls.length = 0;
    const head = await fetch(base + path, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-length'), store.calls.length], [200, '8', 0]);
    assert.equal((await fetch(`${base}/media/${'x'.repeat(24)}.jpg`)).status, 404);
    assert.equal((await fetch(`${base}${path.replace('.jpg', '.mp4')}`)).status, 404);

    // TikTok only takes photos from an address you have proved is yours, so it gets that one.
    const tiktok = await fakeServer({
      'POST /v2/post/publish/creator_info/query/': { data: { privacy_level_options: ['SELF_ONLY'] } },
      'POST /v2/post/publish/content/init/': { data: { publish_id: 'PID' } },
      'POST /v2/post/publish/status/fetch/': { data: { status: 'PUBLISH_COMPLETE' } },
    });
    Object.assign(TT.endpoints, { api: tiktok.url });
    await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
    const tt = await svc.upsertOAuthAccount(u1, { type: 'tiktok', name: 'TT', external_id: '1', config: { accessToken: 't', refreshToken: 'r', expiresAt: later, privacyLevel: 'SELF_ONLY' } });
    const p = await svc.createPost(u1, { text: 'hi', media: [m.id], accountIds: [tt.id], publishNow: true });
    assert.equal(p.status, 'published', JSON.stringify(p.deliveries));
    assert.deepEqual(tiktok.find('POST', '/v2/post/publish/content/init/')[0].json.source_info.photo_images, [item.ownUrl]);

    // If storage has lost the file, say so instead of sending an empty picture.
    await db.run('UPDATE media SET url=? WHERE id=?', `${store.url}/gone.jpg`, m.id);
    assert.equal((await fetch(base + path)).status, 502);
  } finally { srv.closeAllConnections(); await new Promise((r) => srv.close(r)); }
});
