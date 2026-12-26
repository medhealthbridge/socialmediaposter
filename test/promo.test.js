/** "Does it sell something?": TikTok asks this of every post, and three more networks have a label for a paid partnership. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, fakeServer, closeAll, chunks, JPEG } from './helpers.js';
import { lengthOf } from '../src/providers/index.js';
import * as META from '../src/providers/meta.js';
import * as TT from '../src/providers/tiktok.js';
import * as YT from '../src/providers/youtube.js';
import * as X from '../src/providers/x.js';

after(closeAll);
const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(200)]);
const later = new Date(Date.now() + 9e6).toISOString();

/** Every network that has a label, faked, with an account on each and a way to post and see what was sent. */
async function world({ privacyLevel = 'PUBLIC_TO_EVERYONE' } = {}) {
  const fake = await fakeServer({
    'POST /v2/post/publish/creator_info/query/': { data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], duet_disabled: true } },
    'POST /v2/post/publish/video/init/': { data: { publish_id: 'PID', upload_url: 'UPLOAD' } },
    'POST /v2/post/publish/content/init/': { data: { publish_id: 'PID' } },
    'PUT /up': { status: 201, body: '' },
    'POST /v2/post/publish/status/fetch/': { data: { status: 'PUBLISH_COMPLETE' } },
    'POST /upload/youtube/v3/videos': { status: 200, headers: { location: 'UPLOAD' }, body: {} },
    'POST /2/tweets': { data: { id: '9' } },
    'POST /v23.0/IG1/media': { id: 'C1' }, 'GET /v23.0/*': { status_code: 'FINISHED', permalink: 'https://i/p' }, 'POST /v23.0/IG1/media_publish': { id: 'P' },
  });
  Object.assign(TT.endpoints, { api: fake.url }); Object.assign(YT.endpoints, { api: fake.url }); Object.assign(X.endpoints, { api: fake.url });
  Object.assign(META.endpoints, { graph: fake.url, video: fake.url, www: fake.url });
  const ctx = await setup(), { svc, u1 } = ctx;
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const tokens = { accessToken: 't', refreshToken: 'r', expiresAt: later };
  const acc = {
    tiktok: await svc.upsertOAuthAccount(u1, { type: 'tiktok', name: 'TT', external_id: '1', config: { ...tokens, privacyLevel, username: 'me' } }),
    youtube: await svc.upsertOAuthAccount(u1, { type: 'youtube', name: 'YT', external_id: '2', config: { ...tokens, privacyStatus: 'private' } }),
    x: await svc.upsertOAuthAccount(u1, { type: 'x', name: 'X', external_id: '3', config: { ...tokens, username: 'me' } }),
    instagram: await svc.upsertOAuthAccount(u1, { type: 'instagram', name: 'IG', external_id: 'IG1', config: { igId: 'IG1', token: 't' } }),
  };
  const save = async (bytes, filename) => (await svc.media.save(u1, chunks(bytes), { filename })).id;
  const f = { clip: await save(MP4, 'v.mp4'), a: await save(JPEG, 'a.jpg'), b: await save(JPEG, 'b.jpg') };
  const post = async (type, media, promo, text = 'hi') => {
    fake.calls.length = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (u, o) => (u === 'UPLOAD' ? realFetch(`${fake.url}/up`, o).then(() => new Response('{"id":"VID"}')) : realFetch(u, o));
    try {
      const p = await svc.createPost(u1, { text, media, accountIds: [acc[type].id], ...(promo !== undefined && { promo }), publishNow: true });
      assert.equal(p.status, 'published', JSON.stringify(p.deliveries));
    } finally { globalThis.fetch = realFetch; }
  };
  return { ...ctx, fake, acc, f, post, sent: (path) => fake.find('POST', path) };
}

test('TikTok gets both answers with every post, whether or not it sells something', async () => {
  const { f, post, sent } = await world();
  const answers = (x) => [x.post_info.brand_organic_toggle, x.post_info.brand_content_toggle];
  for (const [promo, want] of [[undefined, [false, false]], ['', [false, false]], ['own', [true, false]], ['paid', [false, true]]]) {
    await post('tiktok', [f.clip], promo);
    const video = sent('/v2/post/publish/video/init/')[0].json;
    assert.deepEqual(answers(video), want, `video, ${promo}`);
    assert.deepEqual([video.post_info.title, video.post_info.privacy_level, video.post_info.disable_duet, video.post_info.disable_stitch], ['hi', 'PUBLIC_TO_EVERYONE', true, false]);
    await post('tiktok', [f.a, f.b], promo);
    const photo = sent('/v2/post/publish/content/init/')[0].json;
    assert.deepEqual(answers(photo), want, `pictures, ${promo}`);
    assert.deepEqual(Object.keys(photo.post_info).sort(), ['brand_content_toggle', 'brand_organic_toggle', 'description', 'disable_comment', 'privacy_level', 'title'], 'and nothing a picture post has no field for');
  }
});

test('TikTok: a paid partnership only you can see is stopped before it is sent, and one for your own shop is not', async () => {
  const { svc, u1, acc, f, post, fake } = await world({ privacyLevel: 'SELF_ONLY' });
  const check = (promo) => svc.problems(u1, { text: 'hi', media: [f.clip], accountIds: [acc.tiktok.id], promo });
  assert.match((await check('paid')).join(), /everyone or your friends can see/);
  assert.deepEqual([await check('own'), await check('')], [[], []]);
  await assert.rejects(post('tiktok', [f.clip], 'paid'), /everyone or your friends/);
  assert.deepEqual(fake.calls, []);
  await assert.rejects(TT.provider.publish({ config: { accessToken: 't', expiresAt: later, privacyLevel: 'SELF_ONLY' }, text: 'hi', media: [], promo: 'paid' }), /everyone or your friends/);
  assert.deepEqual(fake.calls, [], 'nor if it gets that far some other way');
  await post('tiktok', [f.clip], 'own');
});

test('YouTube, X and Instagram are told about a paid partnership, and about nothing else', async () => {
  const { f, post, sent } = await world();
  for (const promo of ['', 'own', 'paid']) {
    const paid = promo === 'paid';
    await post('youtube', [f.clip], promo);
    const yt = sent('/upload/youtube/v3/videos')[0];
    assert.equal(yt.query.part, paid ? 'snippet,status,paidProductPlacementDetails' : 'snippet,status');
    assert.deepEqual(yt.json.paidProductPlacementDetails, paid ? { hasPaidProductPlacement: true } : undefined);
    await post('x', [], promo);
    assert.equal(sent('/2/tweets')[0].json.paid_partnership, paid || undefined);
    await post('instagram', [f.clip], promo);
    assert.equal(sent('/v23.0/IG1/media')[0].form.is_paid_partnership, paid ? 'true' : undefined);
    await post('instagram', [f.a, f.b], promo);
    assert.deepEqual(sent('/v23.0/IG1/media').map((c) => c.form.is_paid_partnership), [undefined, undefined, paid ? 'true' : undefined], 'on the carousel, not its pages');
  }
});

test('the choice is stored, survives an edit, and is carried by copies, repeats, intake and the assistant', async () => {
  const { svc, serviceAs, intake, mcp, u1 } = await setup();
  const acc = await svc.addAccount(u1, { type: 'mock' });
  const p = await svc.createPost(u1, { text: 'hi', accountIds: [acc.id], promo: 'own' });
  assert.equal(p.promo, 'own');
  assert.equal((await svc.updatePost(u1, p.id, { text: 'edited' })).promo, 'own', 'an edit that does not mention it keeps it');
  assert.equal((await svc.duplicatePost(u1, p.id)).promo, 'own');
  assert.equal((await svc.updatePost(u1, p.id, { promo: 'paid' })).promo, 'paid');
  assert.equal((await svc.updatePost(u1, p.id, { promo: '' })).promo, '');
  assert.equal((await svc.createPost(u1, { text: 'plain' })).promo, '');
  for (const promo of ['ad', true, 1, {}]) await assert.rejects(svc.createPost(u1, { text: 'x', promo }), /promo can be "own"/, 'never dropped without a word');

  await svc.createPost(u1, { text: 'again', accountIds: [acc.id], promo: 'own', scheduledAt: new Date(Date.now() - 1000).toISOString(), recycleDays: 7 });
  await serviceAs('timer').runDue({ uid: u1 });
  assert.equal((await svc.listPosts(u1, { status: 'scheduled' }))[0].promo, 'own');

  const got = await intake.receive(u1, { text: 'from a generator', promo: 'paid' });
  assert.equal((await svc.getPost(u1, got.id)).promo, 'paid');
  await assert.rejects(intake.receive(u1, { text: 'x', promo: 'yes' }), /promo can be/);

  const out = await mcp.handle(u1, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_to_queue', arguments: { text: 'from Claude', promo: 'own' } } });
  assert.equal(out.result?.isError, undefined, JSON.stringify(out));
  assert.equal((await svc.listPosts(u1, { q: 'from Claude' }))[0].promo, 'own');
});

test('TikTok: emoji count as two, and a picture post’s title never stops in the middle of a word', () => {
  assert.equal(lengthOf('tiktok', 'ok 😀'), 5);
  const { photoTitle } = TT;
  assert.equal(photoTitle('Seven messages to copy\n\nThe rest'), 'Seven messages to copy');
  assert.equal(photoTitle('x'.repeat(90)).length, 90);
  const long = photoTitle('Save this one for the next time you are staring at a message, and typing nothing, and it is getting late.');
  assert.equal(long, 'Save this one for the next time you are staring at a message, and typing nothing, and it…');
  assert.equal(photoTitle('one two three four five six seven eight nine ten, eleven twelve thirteen fourteen, , , , fifteen').at(-2), 'n', 'and leaves no comma hanging');
  const emoji = photoTitle('😀'.repeat(60));
  assert.ok(emoji.length <= 90 && emoji.isWellFormed(), 'an emoji is never cut in half');
  assert.equal(photoTitle(''), '');
});
