/** A post must never go out twice: not when a reply fails, a network is slow, or a connection drops. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setup, fakeServer, closeAll, chunks, JPEG } from './helpers.js';
import { waitFor } from '../src/providers/http.js';
import * as META from '../src/providers/meta.js';
import * as TT from '../src/providers/tiktok.js';

waitFor.pace = 0.001;
after(closeAll);
const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(200)]);
const later = new Date(Date.now() + 9e6).toISOString();
const mastodon = (svc, u, instance) => svc.upsertOAuthAccount(u, { type: 'mastodon', name: 'M', external_id: 'm:1', config: { instance, token: 't' } });
const thread = { text: 'one', parts: [{ text: 'two' }, { text: 'three' }] };

test('a reply that fails for a moment is sent again, the post before it is not', async () => {
  let n = 0;
  const fake = await fakeServer({ 'POST /api/v1/statuses': (c) => (++n === 2 ? { status: 503, body: { error: 'busy' } } : { id: `s${n}`, url: `https://m/${c.json.status}` }) });
  const { svc, u1 } = await setup();
  const m = await mastodon(svc, u1, fake.url);
  const p = await svc.createPost(u1, { ...thread, accountIds: [m.id], publishNow: true });
  assert.deepEqual([p.status, p.deliveries[0].error, p.deliveries[0].remote_url], ['published', null, 'https://m/one']);
  assert.deepEqual(fake.calls.map((c) => c.json.status), ['one', 'two', 'two', 'three']);
  assert.deepEqual(fake.calls.map((c) => c.json.in_reply_to_id), [undefined, 's1', 's1', 's3'], 'the chain carries on where it stopped');
});

test('a reply that is refused leaves the post published, with a note, and nothing to retry', async () => {
  const fake = await fakeServer({ 'POST /api/v1/statuses': (c) => (c.json.status === 'two' ? { status: 422, body: { error: 'too long' } } : { id: 's1', url: 'https://m/1' }) });
  const { svc, events, u1 } = await setup();
  const m = await mastodon(svc, u1, fake.url);
  const p = await svc.createPost(u1, { ...thread, accountIds: [m.id], publishNow: true });
  assert.equal(p.status, 'published');
  assert.match(p.deliveries[0].error, /^published, but something went wrong with part 2 of 3 \(422 too long\)\. Look at it there/);
  assert.ok((await events.list(u1, { level: 'problem' })).some((e) => /part 2 of 3/.test(e.summary)));
  await assert.rejects(svc.publish(u1, p.id), /already published/);
  assert.deepEqual(fake.calls.map((c) => c.json.status), ['one', 'two']);
});

test('a connection that drops at the moment of posting is not tried again by itself', async () => {
  let hits = 0;
  const srv = http.createServer((req, res) => { hits++; req.resume(); req.on('end', () => res.destroy()); }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const { svc, u1 } = await setup();
  const m = await mastodon(svc, u1, url);
  try {
    const p = await svc.createPost(u1, { text: 'x', accountIds: [m.id], publishNow: true });
    assert.equal(p.status, 'failed');
    assert.match(p.deliveries[0].error, /network error: .* — it may have gone out anyway\. Look there before you try again\./);
    assert.deepEqual([hits, p.deliveries[0].attempts], [1, 1]);
  } finally { srv.closeAllConnections(); await new Promise((r) => srv.close(r)); }

  // When it never got through at all there is no doubt, so the usual quick retry still happens.
  const q = await svc.createPost(u1, { text: 'y', accountIds: [m.id], publishNow: true });
  assert.equal(q.deliveries[0].attempts, 2);
  assert.doesNotMatch(q.deliveries[0].error, /gone out anyway/);
});

test('a gateway error while posting is in doubt too, but “busy” is a clear no', async () => {
  for (const [status, attempts, doubt] of [[502, 1, true], [500, 1, true], [503, 2, false], [429, 2, false]]) {
    const fake = await fakeServer({ 'POST /api/v1/statuses': { status, body: { error: 'oops' } } });
    const { svc, u1 } = await setup();
    const m = await mastodon(svc, u1, fake.url);
    const p = await svc.createPost(u1, { text: 'x', accountIds: [m.id], publishNow: true });
    assert.deepEqual([status, p.status, p.deliveries[0].attempts, /gone out anyway/.test(p.deliveries[0].error)], [status, 'failed', attempts, doubt]);
  }
});

test('TikTok and Facebook still working on it is not a failure', async () => {
  let polls = 0;
  const tt = await fakeServer({
    'POST /v2/post/publish/creator_info/query/': { data: { privacy_level_options: ['SELF_ONLY'] } },
    'POST /v2/post/publish/content/init/': { data: { publish_id: 'PID' } },
    'POST /v2/post/publish/status/fetch/': () => (++polls === 2 ? { status: 503, body: {} } : { data: { status: 'PROCESSING_DOWNLOAD' } }),
  });
  const fb = await fakeServer({
    'POST /v27.0/P1/video_reels': (c) => (c.json ? { video_id: 'V9', upload_url: `${META.endpoints.graph}/up` } : { success: true }),
    'POST /up': { success: true },
    'GET /v27.0/V9': { body: { status: { video_status: 'processing' } } },
  });
  Object.assign(TT.endpoints, { api: tt.url }); Object.assign(META.endpoints, { graph: fb.url, video: fb.url, www: fb.url });
  const { svc, u1 } = await setup();
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const tiktok = await svc.upsertOAuthAccount(u1, { type: 'tiktok', name: 'TT', external_id: '1', config: { accessToken: 't', refreshToken: 'r', expiresAt: later, privacyLevel: 'SELF_ONLY' } });
  const page = await svc.upsertOAuthAccount(u1, { type: 'facebook', name: 'Page', external_id: 'P1', config: { pageId: 'P1', token: 'x' } });
  const pic = await svc.media.save(u1, chunks(JPEG), { filename: 'a.jpg' }), clip = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });

  const a = await svc.createPost(u1, { text: 'x', media: [pic.id], accountIds: [tiktok.id], publishNow: true });
  assert.equal(a.status, 'published');
  assert.match(a.deliveries[0].error, /sent, and TikTok is still working on it/);
  assert.deepEqual([tt.find('POST', '/v2/post/publish/content/init/').length, polls], [1, 60], 'it keeps asking through a hiccup, and posts once');

  const b = await svc.createPost(u1, { text: 'x', media: [clip.id], aiLabel: true, accountIds: [page.id], publishNow: true });
  assert.equal(b.status, 'published');
  assert.match(b.deliveries[0].error, /sent, and Facebook is still working on it/);
  assert.equal(b.deliveries[0].remote_url, 'https://www.facebook.com/reel/V9');
  assert.equal(fb.find('POST', '/v27.0/P1/video_reels').length, 2, 'one start, one finish');
});

test('a network that says no is still a failure', async () => {
  const fb = await fakeServer({
    'POST /v27.0/P1/video_reels': (c) => (c.json ? { video_id: 'V9', upload_url: `${META.endpoints.graph}/up` } : { success: true }),
    'POST /up': { success: true },
    'GET /v27.0/V9': { body: { status: { video_status: 'error', processing_phase: { status: 'error', error: { message: 'Video too short' } } } } },
  });
  Object.assign(META.endpoints, { graph: fb.url, video: fb.url, www: fb.url });
  const { svc, u1 } = await setup();
  const page = await svc.upsertOAuthAccount(u1, { type: 'facebook', name: 'Page', external_id: 'P1', config: { pageId: 'P1', token: 'x' } });
  const clip = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });
  const p = await svc.createPost(u1, { text: 'x', media: [clip.id], aiLabel: true, accountIds: [page.id], publishNow: true });
  assert.equal(p.status, 'failed');
  assert.match(p.deliveries[0].error, /could not publish the reel: Video too short/);
});

test('waiting out a slow video ends once, before anything was posted', async () => {
  const ig = await fakeServer({ 'POST /v23.0/IG1/media': { id: 'C1' }, 'GET /v23.0/C1': { status_code: 'IN_PROGRESS' }, 'POST /v23.0/IG1/media_publish': { id: 'P' } });
  Object.assign(META.endpoints, { graph: ig.url, video: ig.url, www: ig.url });
  const { svc, u1 } = await setup();
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const acc = await svc.upsertOAuthAccount(u1, { type: 'instagram', name: 'IG', external_id: 'IG1', config: { igId: 'IG1', token: 't' } });
  const clip = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });
  const p = await svc.createPost(u1, { text: 'x', media: [clip.id], accountIds: [acc.id], publishNow: true });
  assert.deepEqual([p.status, p.deliveries[0].attempts], ['failed', 1]);
  assert.match(p.deliveries[0].error, /timed out waiting for Instagram/);
  assert.equal(ig.find('POST', '/v23.0/IG1/media_publish').length, 0);
});

test('a thread cut off by a crash is not started over', async () => {
  const fake = await fakeServer({ 'POST /api/v1/statuses': { id: 's1', url: 'https://m/1' } });
  const { svc, db, u1 } = await setup();
  const m = await mastodon(svc, u1, fake.url);
  const p = await svc.createPost(u1, { ...thread, accountIds: [m.id] });
  // The first post went out, then the server stopped: still “publishing”, an hour later.
  await db.run('UPDATE deliveries SET remote_id=?, remote_url=? WHERE post_id=?', 's1', 'https://m/1', p.id);
  await db.run("UPDATE posts SET status='publishing', claimed_at=? WHERE id=?", new Date(Date.now() - 3600e3).toISOString(), p.id);
  const after = await svc.publish(u1, p.id);
  assert.equal(after.status, 'published');
  assert.match(after.deliveries[0].error, /cut off before the rest of the thread/);
  assert.equal(after.deliveries[0].remote_url, 'https://m/1');
  assert.equal(fake.calls.length, 0);
});
