import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, fakeServer, chunks, PNG, JPEG, closeAll } from './helpers.js';
import * as X from '../src/providers/x.js';
import * as LI from '../src/providers/linkedin.js';
import * as META from '../src/providers/meta.js';
import * as TH from '../src/providers/threads.js';
import * as SIMPLE from '../src/providers/simple.js';
import * as BSKY from '../src/providers/bluesky.js';
import * as TT from '../src/providers/tiktok.js';
import * as YT from '../src/providers/youtube.js';
import * as PIN from '../src/providers/pinterest.js';
import * as AI from '../src/ai.js';
import * as DRIVE from '../src/drive.js';

after(closeAll);
const publishOne = (svc, uid, acc, body = {}) => svc.createPost(uid, { text: 'hello #world https://ex.com', accountIds: [acc.id], publishNow: true, ...body });

test('Mastodon: login flow registers an app automatically, then posts with media', async () => {
  const fake = await fakeServer({
    'POST /api/v1/apps': { client_id: 'cid', client_secret: 'csec' },
    'POST /oauth/token': { access_token: 'tok' },
    'GET /api/v1/accounts/verify_credentials': { id: '42', acct: 'me', display_name: 'Me', avatar: 'https://a/av.png', url: 'https://m/@me' },
    'POST /api/v2/media': { status: 202, body: { id: 'm1', url: null } },
    'GET /api/v1/media/m1': { id: 'm1', url: 'https://m/file.png' },
    'POST /api/v1/statuses': { id: 's1', url: 'https://m/@me/s1' },
    'GET /api/v1/statuses/s1': { favourites_count: 5, reblogs_count: 2, replies_count: 1 },
  });
  const { svc, oauth, analytics, u1 } = await setup();
  const { url } = await oauth.start(u1, 'mastodon', { instance: fake.url });
  const u = new URL(url);
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.match(u.searchParams.get('redirect_uri'), /\/oauth\/callback\/mastodon$/);
  await oauth.start(u1, 'mastodon', { instance: fake.url });
  assert.equal(fake.find('POST', '/api/v1/apps').length, 1, 'app registration is reused');
  const r = await oauth.callback('mastodon', { code: 'c', state: u.searchParams.get('state') });
  assert.equal(r.accounts[0].handle, `@me@${new URL(fake.url).host}`);
  await assert.rejects(oauth.callback('mastodon', { code: 'c', state: u.searchParams.get('state') }), /expired/, 'state is single-use');
  const m = await svc.media.save(u1, chunks(PNG), { filename: 'p.png' });
  await svc.media.setAlt(u1, m.id, 'a cat');
  const post = await publishOne(svc, u1, r.accounts[0], { media: [m.id] });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  assert.equal(post.deliveries[0].remote_url, 'https://m/@me/s1');
  assert.match(fake.find('POST', '/api/v2/media')[0].raw, /a cat/);
  assert.deepEqual(fake.find('POST', '/api/v1/statuses')[0].json.media_ids, ['m1']);
  await analytics.refreshMetrics({ uid: u1 });
  assert.deepEqual((await svc.getPost(u1, post.id)).deliveries[0].metrics, { likes: 5, reposts: 2, replies: 1 });
  await fake.close();
});

test('X: PKCE login, token refresh before posting, image upload', async () => {
  const fake = await fakeServer({
    'POST /2/oauth2/token': (c) => ({ access_token: c.form.grant_type === 'refresh_token' ? 'new-tok' : 'tok', refresh_token: 'r2', expires_in: c.form.grant_type === 'refresh_token' ? 7200 : 1 }),
    'GET /2/users/me': { data: { id: '7', username: 'me', name: 'Me', profile_image_url: 'https://x/p.png' } },
    'POST /2/media/upload': { data: { id: 'media1' } },
    'POST /2/media/metadata': {},
    'POST /2/tweets': { data: { id: '99' } },
  });
  Object.assign(X.endpoints, { api: fake.url, authorize: `${fake.url}/authorize` });
  const { svc, oauth, u1 } = await setup();
  await assert.rejects(oauth.start(u1, 'x'), /Set up your X/);
  await svc.settings.update(u1, { apps: { x: { clientId: 'cid', clientSecret: 'sec' } } });
  const { url } = await oauth.start(u1, 'x');
  const u = new URL(url);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.match(u.searchParams.get('scope'), /offline\.access/);
  const { accounts: [acc] } = await oauth.callback('x', { code: 'c', state: u.searchParams.get('state') });
  const tokenCall = fake.find('POST', '/2/oauth2/token')[0];
  assert.equal(tokenCall.headers.authorization, 'Basic ' + Buffer.from('cid:sec').toString('base64'));
  assert.ok(tokenCall.form.code_verifier.length >= 43);
  const m = await svc.media.save(u1, chunks(PNG), { filename: 'p.png' });
  await svc.media.setAlt(u1, m.id, 'alt text');
  const post = await publishOne(svc, u1, acc, { media: [m.id] });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  assert.equal(fake.find('POST', '/2/oauth2/token')[1].form.grant_type, 'refresh_token', 'expired token refreshed');
  const tweet = fake.find('POST', '/2/tweets')[0];
  assert.equal(tweet.headers.authorization, 'Bearer new-tok');
  assert.deepEqual(tweet.json.media, { media_ids: ['media1'] });
  assert.equal(post.deliveries[0].remote_url, 'https://x.com/me/status/99');
  await fake.close();
});

test('LinkedIn: posts with escaped text and an uploaded image', async () => {
  const fake = await fakeServer({
    'POST /oauth/v2/accessToken': { access_token: 'tok', expires_in: 5184000 },
    'GET /v2/userinfo': { sub: 'abc', name: 'Me', picture: 'https://li/p.jpg' },
    'POST /rest/images': { value: { uploadUrl: 'PLACEHOLDER', image: 'urn:li:image:1' } },
    'PUT /upload': { status: 201, body: '' },
    'POST /rest/posts': { status: 201, headers: { 'x-restli-id': 'urn:li:share:5' }, body: '' },
  });
  Object.assign(LI.endpoints, { oauth: `${fake.url}/oauth/v2`, api: fake.url });
  const { svc, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { linkedin: { clientId: 'cid', clientSecret: 'sec' } } });
  const { url } = await oauth.start(u1, 'linkedin');
  const { accounts: [acc] } = await oauth.callback('linkedin', { code: 'c', state: new URL(url).searchParams.get('state') });
  fake.calls.length = 0;
  // the upload URL must point at our fake too
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => realFetch(u === 'PLACEHOLDER' ? `${fake.url}/upload` : u, o);
  const m = await svc.media.save(u1, chunks(JPEG), { filename: 'p.jpg' });
  const post = await publishOne(svc, u1, acc, { media: [m.id] });
  globalThis.fetch = realFetch;
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const body = fake.find('POST', '/rest/posts')[0];
  assert.equal(body.json.author, 'urn:li:person:abc');
  assert.equal(body.json.commentary, 'hello {hashtag|\\#|world} https://ex.com');
  assert.equal(body.json.content.media.id, 'urn:li:image:1');
  assert.match(body.headers['linkedin-version'], /^\d{6}$/);
  assert.equal(post.deliveries[0].remote_url, 'https://www.linkedin.com/feed/update/urn:li:share:5/');
  await fake.close();
});

test('Meta: one login adds Facebook Pages and linked Instagram accounts; Instagram carousel', async () => {
  let polls = 0;
  const fake = await fakeServer({
    'GET /v23.0/oauth/access_token': (c) => ({ access_token: c.query.grant_type ? 'long' : 'short' }),
    'GET /v23.0/me/accounts': { data: [{ id: 'P1', name: 'My Page', access_token: 'ptok', picture: { data: { url: 'https://fb/p.jpg' } }, instagram_business_account: { id: 'IG1', username: 'me.ig' } }] },
    'POST /v23.0/IG1/media': (c) => ({ id: c.form.media_type === 'CAROUSEL' ? 'CAR' : `C${fake.calls.length}` }),
    'GET /v23.0/*': (c) => (c.query.fields === 'permalink' ? { permalink: 'https://instagram.com/p/xyz' } : { status_code: ++polls > 1 ? 'FINISHED' : 'IN_PROGRESS' }),
    'POST /v23.0/IG1/media_publish': { id: 'IGPOST' },
    'POST /v23.0/P1/feed': { id: 'P1_55' },
  });
  Object.assign(META.endpoints, { www: fake.url, graph: fake.url, video: fake.url });
  const { svc, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { meta: { clientId: 'app', clientSecret: 'sec' } } });
  const { url } = await oauth.start(u1, 'meta');
  const { accounts } = await oauth.callback('meta', { code: 'c', state: new URL(url).searchParams.get('state') });
  assert.deepEqual(accounts.map((a) => a.type), ['facebook', 'instagram']);
  const fbPost = await publishOne(svc, u1, accounts[0]);
  assert.equal(fbPost.status, 'published');
  assert.equal(fake.find('POST', '/v23.0/P1/feed')[0].form.link, 'https://ex.com');
  const m1 = await svc.media.save(u1, chunks(JPEG), { filename: 'a.jpg' });
  const m2 = await svc.media.save(u1, chunks(JPEG), { filename: 'b.jpg' });
  // without a public HTTPS address Instagram can't fetch media
  let post = await publishOne(svc, u1, accounts[1], { media: [m1.id, m2.id] });
  assert.match(post.deliveries[0].error, /public HTTPS address/);
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  post = await publishOne(svc, u1, accounts[1], { media: [m1.id, m2.id] });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const containers = fake.find('POST', '/v23.0/IG1/media');
  assert.equal(containers.length, 3);
  assert.match(containers[0].form.image_url, /^https:\/\/poster\.example\.com\/media\//);
  assert.equal(containers[2].form.media_type, 'CAROUSEL');
  assert.equal(post.deliveries[0].remote_url, 'https://instagram.com/p/xyz');
  await fake.close();
});

test('Threads: text post via container + publish', async () => {
  const fake = await fakeServer({
    'POST /oauth/access_token': { access_token: 'short', user_id: 'U' },
    'GET /access_token': { access_token: 'long', expires_in: 5184000 },
    'GET /v1.0/me': { id: 'U', username: 'me' },
    'POST /v1.0/U/threads': { id: 'CONT' },
    'POST /v1.0/U/threads_publish': { id: 'T1' },
    'GET /v1.0/T1': { permalink: 'https://threads.net/@me/post/T1' },
  });
  Object.assign(TH.endpoints, { auth: fake.url, graph: fake.url });
  const { svc, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { threads: { clientId: 'a', clientSecret: 's' } } });
  const { url } = await oauth.start(u1, 'threads');
  const { accounts: [acc] } = await oauth.callback('threads', { code: 'c', state: new URL(url).searchParams.get('state') });
  const post = await publishOne(svc, u1, acc);
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  assert.equal(fake.find('POST', '/v1.0/U/threads')[0].form.media_type, 'TEXT');
  assert.equal(post.deliveries[0].remote_url, 'https://threads.net/@me/post/T1');
  await fake.close();
});

test('Telegram: verifies chat, sends media group and a separate long message', async () => {
  const fake = await fakeServer({
    'GET /botTOKEN/getChat': { ok: true, result: { id: -100, title: 'My Channel', username: 'mychan' } },
    'POST /botTOKEN/sendMediaGroup': { ok: true, result: [{ message_id: 10 }, { message_id: 11 }] },
    'POST /botTOKEN/sendMessage': { ok: true, result: { message_id: 12 } },
  });
  SIMPLE.endpoints.telegram = fake.url;
  const { svc, u1 } = await setup();
  const acc = await svc.addAccount(u1, { type: 'telegram', config: { token: 'TOKEN', chatId: '@mychan' } });
  assert.equal(acc.name, 'My Channel');
  const a = await svc.media.save(u1, chunks(PNG), { filename: 'a.png' });
  const b = await svc.media.save(u1, chunks(JPEG), { filename: 'b.jpg' });
  const post = await publishOne(svc, u1, acc, { text: 'x'.repeat(2000), media: [a.id, b.id] });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  assert.doesNotMatch(fake.find('POST', '/botTOKEN/sendMediaGroup')[0].raw, /caption/, 'caption too long → sent separately');
  assert.equal(fake.find('POST', '/botTOKEN/sendMessage')[0].json.text.length, 2000);
  assert.equal(post.deliveries[0].remote_url, 'https://t.me/mychan/10');
  await assert.rejects(svc.addAccount(u1, { type: 'telegram', config: { token: 'BAD', chatId: '1' } }), /Could not connect/);
  await fake.close();
});

test('Bluesky: facets, image embed, size limit', async () => {
  const fake = await fakeServer({
    'POST /xrpc/com.atproto.server.createSession': { did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'jwt' },
    'GET /xrpc/app.bsky.actor.getProfile': { displayName: 'Me', avatar: 'https://b/a.jpg' },
    'POST /xrpc/com.atproto.repo.uploadBlob': { blob: { $type: 'blob', ref: { $link: 'x' }, mimeType: 'image/png', size: 29 } },
    'POST /xrpc/com.atproto.repo.createRecord': { uri: 'at://did:plc:me/app.bsky.feed.post/3abc' },
  });
  BSKY.endpoints.appview = fake.url;
  const { svc, u1 } = await setup();
  const acc = await svc.addAccount(u1, { type: 'bluesky', config: { handle: 'me.bsky.social', password: 'app-pw', service: fake.url } });
  assert.equal(acc.name, 'Me');
  const m = await svc.media.save(u1, chunks(PNG), { filename: 'a.png' });
  const post = await publishOne(svc, u1, acc, { media: [m.id] });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const rec = fake.find('POST', '/xrpc/com.atproto.repo.createRecord')[0].json.record;
  assert.equal(rec.facets.length, 2);
  assert.equal(rec.embed.$type, 'app.bsky.embed.images');
  assert.equal(post.deliveries[0].remote_url, 'https://bsky.app/profile/me.bsky.social/post/3abc');
  await fake.close();
});

test('AI assistant: Gemini by default, with its own key, model list and limits', async () => {
  let shape = null;
  const fake = await fakeServer({
    'GET /v1beta/models': { models: [
      { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', displayName: 'Embeddings', supportedGenerationMethods: ['embedContent'] },
    ] },
    'POST /v1beta/models/gemini-2.5-flash:generateContent': (c) => {
      shape = c.json.generationConfig.responseFormat ? 'responseFormat' : 'responseSchema';
      return { candidates: [{ content: { parts: [{ text: JSON.stringify({ options: ['One', 'Two', 'Three'] }) }] }, finishReason: 'STOP' }], modelVersion: 'gemini-2.5-flash' };
    },
  });
  AI.endpoints.gemini = fake.url;
  const { svc, ai, u1 } = await setup();
  assert.equal((await svc.settings.view(u1)).ai.provider, 'gemini', 'Gemini is the default');
  await assert.rejects(ai.assist(u1, { action: 'improve', text: 'hi' }), /Google Gemini API key/);

  await svc.settings.update(u1, { ai: { apiKey: 'AIza-test' } });
  const models = await ai.models(u1);
  assert.deepEqual(models.map((m) => m.id), ['gemini-2.5-flash', 'gemini-2.5-pro'], 'free Flash models first, embeddings hidden');

  const r = await ai.assist(u1, { action: 'improve', text: 'hello world', networks: ['x', 'bluesky'] });
  assert.deepEqual(r.options, ['One', 'Two', 'Three']);
  assert.equal(r.provider, 'gemini');
  const call = fake.find('POST', '/v1beta/models/gemini-2.5-flash:generateContent')[0];
  assert.equal(call.headers['x-goog-api-key'], 'AIza-test');
  assert.match(call.json.contents[0].parts[0].text, /fit in 280 characters/);
  assert.match(call.json.systemInstruction.parts[0].text, /copywriter/);
  assert.equal(shape, 'responseSchema');

  const view = await svc.settings.view(u1);
  assert.deepEqual(view.ai.hasKey, { gemini: true, anthropic: false });
  assert.equal(JSON.stringify(view).includes('AIza-test'), false, 'the key is never sent back');
  await fake.close();
});

test('AI assistant: Gemini quota, refusal and the newer request shape are all handled', async () => {
  let newShapeOnly = true;
  const fake = await fakeServer({
    'POST /v1beta/models/m1:generateContent': (c) => {
      if (newShapeOnly && !c.json.generationConfig.responseFormat) {
        return { status: 400, body: { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseSchema"', status: 'INVALID_ARGUMENT' } } };
      }
      return { candidates: [{ content: { parts: [{ text: '```json\n{"options":["A","B"]}\n```' }] }, finishReason: 'STOP' }] };
    },
    'POST /v1beta/models/m2:generateContent': { status: 429, body: { error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } } },
    'POST /v1beta/models/m3:generateContent': { promptFeedback: { blockReason: 'SAFETY' } },
    'POST /v1beta/models/m4:generateContent': { status: 400, body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } } },
  });
  AI.endpoints.gemini = fake.url;
  const { svc, ai, u1 } = await setup();
  await svc.settings.update(u1, { ai: { apiKey: 'AIza', model: 'm1' } });
  // Falls back to the newer responseFormat shape and copes with fenced JSON.
  assert.deepEqual((await ai.assist(u1, { action: 'improve', text: 'x' })).options, ['A', 'B']);
  newShapeOnly = false;

  await svc.settings.update(u1, { ai: { model: 'm2' } });
  await assert.rejects(ai.assist(u1, { action: 'improve', text: 'x' }), /free limit is reached/);
  await svc.settings.update(u1, { ai: { model: 'm3' } });
  await assert.rejects(ai.assist(u1, { action: 'improve', text: 'x' }), /declined this request/);
  await svc.settings.update(u1, { ai: { model: 'm4' } });
  await assert.rejects(ai.assist(u1, { action: 'improve', text: 'x' }), /key was rejected/);
  await fake.close();
});

test('AI assistant: Claude still works and keeps its own key', async () => {
  const fake = await fakeServer({
    'POST /v1/messages': { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ options: ['One', 'Two'] }) }] },
  });
  process.env.ANTHROPIC_BASE_URL = fake.url;
  const { svc, ai, u1 } = await setup();
  await svc.settings.update(u1, { ai: { apiKey: 'AIza-gemini' } });              // gemini key first
  await svc.settings.update(u1, { ai: { provider: 'anthropic', apiKey: 'sk-ant-test' } });
  const r = await ai.assist(u1, { action: 'improve', text: 'hello' });
  assert.deepEqual(r.options, ['One', 'Two']);
  assert.equal(r.provider, 'anthropic');
  const call = fake.calls[0];
  assert.equal(call.json.model, 'claude-opus-5-5', 'switching provider resets the model');
  assert.equal(call.json.fallbacks, 'default');
  assert.match(call.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  const view = await svc.settings.view(u1);
  assert.deepEqual(view.ai.hasKey, { gemini: true, anthropic: true }, 'both keys are kept');
  delete process.env.ANTHROPIC_BASE_URL;
  await fake.close();
});

const MP4 = Buffer.concat([Buffer.from('0000001c', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(200)]);

test('TikTok: PKCE login, creator info, chunked file upload, privacy must be chosen', async () => {
  const puts = [];
  let status = 'PROCESSING_UPLOAD';
  const fake = await fakeServer({
    'POST /v2/oauth/token/': (c) => ({ access_token: c.form.grant_type === 'refresh_token' ? 'tok2' : 'tok', refresh_token: 'r', expires_in: 86400, open_id: 'OID' }),
    'GET /v2/user/info/': { data: { user: { open_id: 'OID', username: 'me', display_name: 'Me', avatar_url: 'https://t/a.jpg' } } },
    'POST /v2/post/publish/creator_info/query/': { data: { creator_username: 'me', privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], comment_disabled: false, duet_disabled: true, stitch_disabled: false } },
    'POST /v2/post/publish/video/init/': { data: { publish_id: 'PID', upload_url: 'UPLOAD' } },
    'PUT /tt-upload': { status: 201, body: '' },
    'POST /v2/post/publish/status/fetch/': () => { const s = status; status = 'PUBLISH_COMPLETE'; return { data: { status: s, publicaly_available_post_id: ['VID1'] } }; },
  });
  Object.assign(TT.endpoints, { auth: fake.url, api: fake.url });
  const { svc, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { tiktok: { clientKey: 'ck', clientSecret: 'cs' } } });
  const { url } = await oauth.start(u1, 'tiktok');
  const u = new URL(url);
  assert.equal(u.searchParams.get('client_key'), 'ck');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.match(u.searchParams.get('scope'), /video\.publish/);
  const { accounts: [acc] } = await oauth.callback('tiktok', { code: 'c', state: u.searchParams.get('state') });
  assert.equal(acc.handle, '@me');
  assert.equal(acc.needs_setup, true, 'privacy must be chosen before posting');

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url2, o) => realFetch(url2 === 'UPLOAD' ? `${fake.url}/tt-upload` : url2, o);
  const m = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });
  let post = await svc.createPost(u1, { text: 'my clip', media: [m.id], accountIds: [acc.id], publishNow: true });
  assert.match(post.deliveries[0].error, /Choose who can see/);

  const opts = await svc.accountOptions(u1, acc.id);
  assert.deepEqual(opts[0].choices.map((c) => c.value), ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']);
  assert.equal(opts[0].value, null, 'no default is pre-selected');
  await assert.rejects(svc.setAccountOption(u1, acc.id, 'privacyLevel', 'NOPE'), /not available/);
  const saved = await svc.setAccountOption(u1, acc.id, 'privacyLevel', 'SELF_ONLY');
  assert.equal(saved.needs_setup, false);

  post = await svc.publish(u1, post.id);
  globalThis.fetch = realFetch;
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const init = fake.find('POST', '/v2/post/publish/video/init/')[0].json;
  assert.equal(init.post_info.privacy_level, 'SELF_ONLY');
  assert.equal(init.post_info.disable_duet, true, 'creator settings are respected');
  assert.equal(init.source_info.source, 'FILE_UPLOAD');
  assert.equal(init.source_info.video_size, MP4.length);
  const up = fake.find('PUT', '/tt-upload')[0];
  assert.equal(up.headers['content-range'], `bytes 0-${MP4.length - 1}/${MP4.length}`);
  assert.equal(post.deliveries[0].remote_url, 'https://www.tiktok.com/@me/video/VID1');
  await fake.close();
});

test('TikTok reports its own error bodies, which arrive with HTTP 200', async () => {
  const fake = await fakeServer({
    'POST /v2/oauth/token/': { access_token: 'tok', refresh_token: 'r', expires_in: 86400, open_id: 'O' },
    'POST /v2/post/publish/creator_info/query/': { error: { code: 'access_token_invalid', message: 'The access token is invalid', log_id: 'L1' } },
  });
  Object.assign(TT.endpoints, { auth: fake.url, api: fake.url });
  const { svc, u1 } = await setup();
  const acc = await svc.upsertOAuthAccount(u1, { type: 'tiktok', name: 'TT', external_id: 'O', config: { accessToken: 'tok', refreshToken: 'r', expiresAt: new Date(Date.now() + 9e6).toISOString(), privacyLevel: 'SELF_ONLY', username: 'me' } });
  const m = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });
  const post = await svc.createPost(u1, { text: 'x', media: [m.id], accountIds: [acc.id], publishNow: true });
  assert.equal(post.status, 'failed');
  assert.match(post.deliveries[0].error, /access token is invalid.*log L1/);
  await fake.close();
});

test('YouTube: resumable upload, title from the first line, visibility choice, stats', async () => {
  let seen = 'unlisted';
  const fake = await fakeServer({
    'POST /token': (c) => ({ access_token: c.form.grant_type === 'refresh_token' ? 'new' : 'tok', refresh_token: 'r', expires_in: 3600 }),
    'GET /youtube/v3/channels': { items: [{ id: 'CH1', snippet: { title: 'My Channel', customUrl: '@mych', thumbnails: { default: { url: 'https://y/a.jpg' } } } }] },
    'POST /upload/youtube/v3/videos': { status: 200, headers: { location: 'RESUMABLE' }, body: {} },
    'PUT /resume': () => ({ status: 200, body: { id: 'VID9', status: { privacyStatus: seen } } }),
    'GET /youtube/v3/videos': { items: [{ statistics: { viewCount: '120', likeCount: '7', commentCount: '2' } }] },
  });
  Object.assign(YT.endpoints, { auth: fake.url, token: fake.url, api: fake.url });
  const { svc, analytics, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { youtube: { clientId: 'cid', clientSecret: 'cs' } } });
  const { url } = await oauth.start(u1, 'youtube');
  const u = new URL(url);
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('prompt'), 'consent', 'needed to receive a refresh token');
  const { accounts: [acc] } = await oauth.callback('youtube', { code: 'c', state: u.searchParams.get('state') });
  assert.equal(acc.name, 'My Channel');
  assert.equal(acc.needs_setup, true);
  await svc.setAccountOption(u1, acc.id, 'privacyStatus', 'unlisted');

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url2, o) => realFetch(url2 === 'RESUMABLE' ? `${fake.url}/resume` : url2, o);
  const m = await svc.media.save(u1, chunks(MP4), { filename: 'v.mp4' });
  const png = await svc.media.save(u1, chunks(PNG), { filename: 'p.png' });
  assert.match((await svc.problems(u1, { text: 'x', media: [png.id], accountIds: [acc.id] })).join(), /only videos/);
  assert.match((await svc.problems(u1, { text: 'x'.repeat(120) + '\nbody', media: [m.id], accountIds: [acc.id] })).join(), /100 characters or fewer/);
  assert.match((await svc.problems(u1, { text: 'Stock sheet\n=IF(B2<=C2,1,0)', media: [m.id], accountIds: [acc.id] })).join(), /< and > signs/);
  const post = await svc.createPost(u1, { text: 'My holiday video\nShot last week.', media: [m.id], accountIds: [acc.id], publishNow: true });
  seen = 'private';
  const other = await svc.createPost(u1, { text: 'Another one', media: [m.id], accountIds: [acc.id], publishNow: true });
  globalThis.fetch = realFetch;
  assert.equal(other.status, 'published');
  assert.match(other.deliveries[0].error, /YouTube made it private and you chose unlisted/);
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const init = fake.find('POST', '/upload/youtube/v3/videos')[0];
  assert.equal(init.json.snippet.title, 'My holiday video');
  assert.equal(init.json.snippet.description, 'Shot last week.');
  assert.equal(init.json.status.privacyStatus, 'unlisted');
  assert.equal(init.headers['x-upload-content-length'], String(MP4.length));
  assert.equal(post.deliveries[0].remote_url, 'https://www.youtube.com/watch?v=VID9');
  assert.equal(post.deliveries[0].error, null, 'nothing to say when YouTube did what was asked');
  await analytics.refreshMetrics({ uid: u1 });
  assert.deepEqual((await svc.getPost(u1, post.id)).deliveries[0].metrics, { likes: 7, replies: 2, reposts: 0, views: 120 });
  await fake.close();
});

test('Pinterest: one account per board, pin posted as base64 with a link', async () => {
  const fake = await fakeServer({
    'POST /v5/oauth/token': { access_token: 'tok', refresh_token: 'r', expires_in: 2592000 },
    'GET /v5/user_account': { username: 'me', profile_image: 'https://p/a.jpg' },
    'GET /v5/boards': { items: [{ id: 'B1', name: 'Recipes' }, { id: 'B2', name: 'Travel' }] },
    'POST /v5/pins': { id: 'PIN1' },
  });
  Object.assign(PIN.endpoints, { auth: fake.url, api: fake.url });
  const { svc, oauth, u1 } = await setup();
  await svc.settings.update(u1, { apps: { pinterest: { clientId: 'cid', clientSecret: 'cs' } } });
  const { url } = await oauth.start(u1, 'pinterest');
  const { accounts } = await oauth.callback('pinterest', { code: 'c', state: new URL(url).searchParams.get('state') });
  assert.deepEqual(accounts.map((a) => a.name), ['Recipes', 'Travel']);
  const tokenCall = fake.find('POST', '/v5/oauth/token')[0];
  assert.equal(tokenCall.headers.authorization, 'Basic ' + Buffer.from('cid:cs').toString('base64'));

  const jpg = await svc.media.save(u1, chunks(JPEG), { filename: 'food.jpg' });
  const png = await svc.media.save(u1, chunks(PNG), { filename: 'p.png' });
  assert.match((await svc.problems(u1, { text: 'x', media: [], accountIds: [accounts[0].id] })).join(), /needs at least one image/);
  assert.equal((await svc.problems(u1, { text: 'x', media: [png.id], accountIds: [accounts[0].id] })).length, 0, 'PNG is allowed');
  const post = await svc.createPost(u1, { text: 'Best pasta\nQuick midweek dinner https://blog.ex/pasta', media: [jpg.id], accountIds: [accounts[0].id], publishNow: true });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const pin = fake.find('POST', '/v5/pins')[0].json;
  assert.equal(pin.board_id, 'B1');
  assert.equal(pin.title, 'Best pasta');
  assert.equal(pin.description, 'Quick midweek dinner https://blog.ex/pasta');
  assert.equal(pin.link, 'https://blog.ex/pasta');
  assert.equal(pin.media_source.source_type, 'image_base64');
  assert.equal(Buffer.from(pin.media_source.data, 'base64').length, JPEG.length);
  assert.equal(post.deliveries[0].remote_url, 'https://www.pinterest.com/pin/PIN1/');
  await fake.close();
});

test('agent: Gemini decides, calls the app’s tools, and reports back', async () => {
  const turns = [];
  const fake = await fakeServer({
    'POST /v1beta/models/m:generateContent': (c) => {
      turns.push(c.json);
      const n = turns.length;
      if (n === 1) return { candidates: [{ content: { parts: [{ functionCall: { name: 'list_accounts', args: {} } }] } }] };
      if (n === 2) return { candidates: [{ content: { parts: [{ functionCall: { name: 'add_to_queue', args: { text: 'Fresh bread today', account_ids: [1] } } }] } }] };
      return { candidates: [{ content: { parts: [{ text: 'Added one post about fresh bread to your queue.' }] } }] };
    },
  });
  AI.endpoints.gemini = fake.url;
  const { svc, agent, events, u1 } = await setup();
  await svc.addAccount(u1, { type: 'mock', name: 'Bakery' });
  await svc.settings.update(u1, { ai: { apiKey: 'AIza', model: 'm' } });

  const r = await agent.chat(u1, { message: 'write a post about fresh bread and queue it' });
  assert.match(r.reply, /Added one post/);
  assert.deepEqual(r.used.map((u) => u.name), ['list_accounts', 'add_to_queue']);
  assert.equal(r.used.every((u) => u.ok), true);

  const queued = await svc.listPosts(u1, { status: 'queued' });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].text, 'Fresh bread today');
  assert.equal(queued[0].source, 'agent');

  // the tools it was offered, and the shape Gemini expects
  const decl = turns[0].tools[0].functionDeclarations;
  assert.ok(decl.find((d) => d.name === 'publish_post'));
  assert.equal(decl.find((d) => d.name === 'add_to_queue').parameters.type, 'OBJECT');
  assert.equal(decl.find((d) => d.name === 'add_to_queue').parameters.properties.account_ids.type, 'ARRAY');
  assert.equal(JSON.stringify(decl).includes('additionalProperties'), false, 'Gemini rejects additionalProperties');
  assert.equal(decl.find((d) => d.name === 'list_accounts').parameters, undefined, 'no empty parameter object');
  assert.equal(turns[1].contents.at(-1).parts[0].functionResponse.name, 'list_accounts');

  const log = await events.list(u1, { kind: 'agent' });
  assert.ok(log.some((e) => /Agent used add_to_queue/.test(e.summary)));
  assert.ok(log.every((e) => e.actor === 'agent'));
  await fake.close();
});

test('agent: publishing is off until you allow it, and tool errors are reported not thrown', async () => {
  let turn = 0;
  const fake = await fakeServer({
    'POST /v1beta/models/m:generateContent': () => {
      turn++;
      if (turn % 2 === 1) return { candidates: [{ content: { parts: [{ functionCall: { name: 'publish_post', args: { post_id: 1 } } }] } }] };
      return { candidates: [{ content: { parts: [{ text: 'Reported back.' }] } }] };
    },
  });
  AI.endpoints.gemini = fake.url;
  const { svc, agent, u1 } = await setup();
  const a = await svc.addAccount(u1, { type: 'mock' });
  const p = await svc.createPost(u1, { text: 'ready', accountIds: [a.id] });
  await svc.settings.update(u1, { ai: { apiKey: 'AIza', model: 'm' } });

  await agent.chat(u1, { message: 'publish it' });
  assert.equal((await svc.getPost(u1, p.id)).status, 'queued', 'not published while switched off');

  await svc.settings.update(u1, { agentCanPublish: true });
  await agent.chat(u1, { message: 'publish it' });
  assert.equal((await svc.getPost(u1, p.id)).status, 'published');

  // a failing tool comes back as a message, it does not break the turn
  turn = 0;
  const r = await agent.chat(u1, { message: 'publish post 999' });
  assert.match(r.reply, /Reported back/);
  await fake.close();
});

test('agent: Claude drives the same tools', async () => {
  let n = 0;
  const fake = await fakeServer({
    'POST /v1/messages': () => {
      n++;
      const base = { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } };
      if (n === 1) return { ...base, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'list_posts', input: { status: 'queued' } }] };
      return { ...base, stop_reason: 'end_turn', content: [{ type: 'text', text: 'You have one post waiting.' }] };
    },
  });
  process.env.ANTHROPIC_BASE_URL = fake.url;
  const { svc, agent, u1 } = await setup();
  const a = await svc.addAccount(u1, { type: 'mock' });
  await svc.createPost(u1, { text: 'waiting', accountIds: [a.id] });
  await svc.settings.update(u1, { ai: { provider: 'anthropic', apiKey: 'sk-ant' } });
  const r = await agent.chat(u1, { message: "what's in my queue?" });
  assert.match(r.reply, /one post waiting/);
  assert.deepEqual(r.used.map((u) => u.name), ['list_posts']);
  assert.equal(fake.calls[0].json.tools.find((t) => t.name === 'add_to_queue').input_schema.type, 'object');
  delete process.env.ANTHROPIC_BASE_URL;
  await fake.close();
});

test('the log credits the right actor: you, the agent, the assistant or the timer', async () => {
  let n = 0;
  const fake = await fakeServer({
    'POST /v1beta/models/m:generateContent': () => (++n === 1
      ? { candidates: [{ content: { parts: [{ functionCall: { name: 'add_to_queue', args: { text: 'by the agent', account_ids: [1] } } }] } }] }
      : { candidates: [{ content: { parts: [{ text: 'Queued it.' }] } }] }),
  });
  AI.endpoints.gemini = fake.url;
  const { svc, agent, events, serviceAs, u1 } = await setup();
  const a = await svc.addAccount(u1, { type: 'mock' });                       // you
  await svc.settings.update(u1, { ai: { apiKey: 'AIza', model: 'm' } });
  await agent.chat(u1, { message: 'queue something' });                        // agent
  const due = new Date(Date.now() - 1000).toISOString();
  await svc.createPost(u1, { text: 'timed', accountIds: [a.id], scheduledAt: due });
  await serviceAs('timer').runDue({ uid: u1 });                                // timer

  const by = (kind) => (log.filter((e) => e.kind === kind));
  const log = await events.list(u1);
  assert.equal(by('account')[0].actor, 'you');
  assert.equal(by('agent')[0].actor, 'agent');
  const queuedByAgent = log.find((e) => e.kind === 'queued' && e.detail?.source === 'agent');
  assert.equal(queuedByAgent.actor, 'agent', 'a post the agent queued is not credited to you');
  assert.equal(log.find((e) => e.kind === 'published').actor, 'timer', 'the timer publishing is credited to the timer');
  await fake.close();
});

test('threads: X and Bluesky chain replies, Mastodon too', async () => {
  const xCalls = [];
  const xFake = await fakeServer({
    'POST /2/tweets': (c) => { xCalls.push(c.json); return { data: { id: `t${xCalls.length}` } }; },
  });
  const bskyFake = await fakeServer({
    'POST /xrpc/com.atproto.server.createSession': { did: 'did:me', handle: 'me.bsky.social', accessJwt: 'j' },
    'POST /xrpc/com.atproto.repo.createRecord': (c) => ({ uri: `at://me/post/${c.json.record.text.length}`, cid: `cid${c.json.record.text.length}` }),
  });
  Object.assign(X.endpoints, { api: xFake.url });
  const { svc, u1 } = await setup();
  const x = await svc.upsertOAuthAccount(u1, { type: 'x', name: 'X', external_id: '1', config: { accessToken: 't', refreshToken: 'r', expiresAt: new Date(Date.now() + 9e6).toISOString(), username: 'me' } });
  const bsky = await svc.addAccount(u1, { type: 'bluesky', config: { handle: 'me.bsky.social', password: 'p', service: bskyFake.url } });

  const post = await svc.createPost(u1, {
    text: 'one', parts: [{ text: 'two' }, { text: 'three!' }],
    accountIds: [x.id, bsky.id], publishNow: true,
  });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  assert.equal(post.parts.length, 2);

  // X: each reply points at the one before it
  assert.deepEqual(xCalls.map((c) => c.text), ['one', 'two', 'three!']);
  assert.equal(xCalls[0].reply, undefined);
  assert.equal(xCalls[1].reply.in_reply_to_tweet_id, 't1');
  assert.equal(xCalls[2].reply.in_reply_to_tweet_id, 't2');

  // Bluesky: every reply names the parent and the first post of the thread
  const recs = bskyFake.find('POST', '/xrpc/com.atproto.repo.createRecord').map((c) => c.json.record);
  assert.equal(recs[0].reply, undefined);
  assert.equal(recs[1].reply.root.uri, 'at://me/post/3');
  assert.equal(recs[1].reply.parent.uri, 'at://me/post/3');
  assert.equal(recs[2].reply.root.uri, 'at://me/post/3', 'root stays the first post');
  assert.equal(recs[2].reply.parent.uri, 'at://me/post/3');
  assert.ok(recs[2].reply.parent.cid, 'replies carry the cid Bluesky needs');
  await xFake.close(); await bskyFake.close();
});

test('threads: extra parts become comments on Instagram and LinkedIn', async () => {
  const meta = await fakeServer({
    'POST /v23.0/IG1/media': { id: 'C1' },
    'GET /v23.0/C1': { status_code: 'FINISHED' },
    'POST /v23.0/IG1/media_publish': { id: 'IGPOST' },
    'GET /v23.0/IGPOST': { permalink: 'https://instagram.com/p/x' },
    'POST /v23.0/IGPOST/comments': { id: 'CMT1' },
  });
  Object.assign(META.endpoints, { graph: meta.url, video: meta.url, www: meta.url });
  const { svc, u1 } = await setup();
  await svc.settings.update(u1, { publicUrl: 'https://poster.example.com' });
  const ig = await svc.upsertOAuthAccount(u1, { type: 'instagram', name: 'IG', external_id: 'IG1', config: { igId: 'IG1', token: 't' } });
  const jpg = await svc.media.save(u1, chunks(JPEG), { filename: 'a.jpg' });

  // media in a comment is refused up front
  assert.match((await svc.problems(u1, { text: 'hi', media: [jpg.id], accountIds: [ig.id], parts: [{ text: 'tags', media: [jpg.id] }] })).join(), /comments can only be text/);

  const post = await svc.createPost(u1, { text: 'Look at this', media: [jpg.id], parts: [{ text: '#food #recipe' }], accountIds: [ig.id], publishNow: true });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const cmt = meta.find('POST', '/v23.0/IGPOST/comments')[0];
  assert.equal(cmt.form.message, '#food #recipe', 'the hashtags land in the first comment');
  await meta.close();
});

test('threads: networks that cannot do them say so, and Telegram replies', async () => {
  const tg = await fakeServer({
    'GET /botT/getChat': { ok: true, result: { id: -1, title: 'Chan', username: 'chan' } },
    'POST /botT/sendMessage': (c) => ({ ok: true, result: { message_id: c.json.text.length } }),
  });
  SIMPLE.endpoints.telegram = tg.url;
  const { svc, u1 } = await setup();
  const pin = await svc.upsertOAuthAccount(u1, { type: 'pinterest', name: 'Board', external_id: 'b1', config: { accessToken: 't', refreshToken: 'r', expiresAt: new Date(Date.now() + 9e6).toISOString(), boardId: 'B1' } });
  const tel = await svc.addAccount(u1, { type: 'telegram', config: { token: 'T', chatId: '@chan' } });
  const jpg = await svc.media.save(u1, chunks(JPEG), { filename: 'a.jpg' });

  assert.match((await svc.problems(u1, { text: 'a', media: [jpg.id], accountIds: [pin.id], parts: [{ text: 'b' }] })).join(), /can't do threads/);

  const post = await svc.createPost(u1, { text: 'first', parts: [{ text: 'second' }], accountIds: [tel.id], publishNow: true });
  assert.equal(post.status, 'published', JSON.stringify(post.deliveries));
  const msgs = tg.find('POST', '/botT/sendMessage');
  assert.equal(msgs[0].json.reply_parameters, undefined);
  assert.equal(msgs[1].json.reply_parameters.message_id, 5, 'the second message replies to the first');
  await tg.close();
});

test('Google Drive: links are parsed, videos pair with their .txt, and importing stores both', async () => {
  const MP4 = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(84)]);
  const fake = await fakeServer({
    // The folder itself, then its contents.
    'GET /files/FOLDER': (c) => (c.query.key !== 'AIza-drive' ? { status: 403, body: { error: { message: 'API key not valid' } } }
      : { id: 'FOLDER', name: 'Clips', mimeType: 'application/vnd.google-apps.folder' }),
    'GET /files': {
      files: [
        { id: 'v1', name: 'Launch Day.mp4', mimeType: 'video/mp4', size: '96', modifiedTime: '2026-02-01T00:00:00Z', videoMediaMetadata: { durationMillis: '9000' } },
        { id: 't1', name: 'launch day.txt', mimeType: 'text/plain', modifiedTime: '2026-02-01T00:00:00Z' },
        { id: 'v2', name: 'orphan.mp4', mimeType: 'video/mp4', size: '96', modifiedTime: '2026-01-01T00:00:00Z' },
        { id: 'z', name: 'notes.pdf', mimeType: 'application/pdf' },
      ],
    },
    'GET /files/v1': (c) => (c.query.alt === 'media' ? { body: MP4.toString('latin1') } : { id: 'v1', name: 'Launch Day.mp4', mimeType: 'video/mp4', size: '96' }),
    'GET /files/t1': { body: '﻿Our launch day!\r\nIts been a long time comming.' },
  });
  DRIVE.endpoints.drive = fake.url;
  const { svc, drive, events, u1 } = await setup();

  // Link parsing is pure, and refuses anything that is not a Google address.
  assert.deepEqual(DRIVE.parseDriveLink('https://drive.google.com/drive/folders/FOLDER?usp=sharing'), { kind: 'folder', id: 'FOLDER' });
  assert.deepEqual(DRIVE.parseDriveLink('https://drive.google.com/file/d/v1/view'), { kind: 'file', id: 'v1' });
  assert.equal(DRIVE.parseDriveLink('https://drive.evil.example/drive/folders/FOLDER'), null);

  await assert.rejects(drive.list(u1, 'https://drive.google.com/drive/folders/FOLDER'), /Google API key/, 'no key yet');
  await svc.settings.update(u1, { drive: { apiKey: 'AIza-drive' } });

  const { folder, items } = await drive.list(u1, 'https://drive.google.com/drive/folders/FOLDER');
  assert.equal(folder, 'Clips');
  assert.deepEqual(items.map((i) => i.name), ['Launch Day.mp4', 'orphan.mp4'], 'newest first, non-media skipped');
  assert.equal(items[0].textName, 'launch day.txt', 'pairs across different capitalisation');
  assert.equal(items[0].duration, 9);
  assert.equal(items[1].textId, null, 'a video with no twin is still offered');

  const got = await drive.import(u1, { fileId: 'v1', textId: 't1' });
  assert.equal(got.media.mime, 'video/mp4');
  assert.equal(got.media.size, 96);
  assert.equal(got.description, 'Our launch day!\nIts been a long time comming.', 'BOM and CRLF cleaned off');
  assert.equal((await svc.media.list(u1)).length, 1, 'the video is in the library');

  // Everything shows up in the activity log, and the key never comes back out.
  const log = await events.list(u1, { kind: 'drive' });
  assert.match(log.map((e) => e.summary).join(' | '), /Imported “Launch Day.mp4”/);
  assert.equal(JSON.stringify(await svc.settings.view(u1)).includes('AIza-drive'), false, 'the key is never sent to the browser');
  assert.equal((await svc.settings.view(u1)).drive.hasKey, true);
  await fake.close();
});

test('Google Drive: Google’s errors are turned into instructions you can act on', async () => {
  const fake = await fakeServer({
    'GET /files/PRIVATE': { status: 404, body: { error: { message: 'File not found: PRIVATE.' } } },
    'GET /files/CLOSED': { status: 403, body: { error: { message: 'The caller does not have permission' } } },
    'GET /files/OFF': { status: 403, body: { error: { message: 'Google Drive API has not been used in project 1 before or it is disabled' } } },
  });
  DRIVE.endpoints.drive = fake.url;
  const { svc, drive, u1 } = await setup();
  await svc.settings.update(u1, { drive: { apiKey: 'k' } });
  await assert.rejects(drive.list(u1, 'https://drive.google.com/drive/folders/PRIVATE'), /not found.*shared as/is);
  await assert.rejects(drive.list(u1, 'https://drive.google.com/drive/folders/CLOSED'), /Anyone with the link/);
  await assert.rejects(drive.list(u1, 'https://drive.google.com/drive/folders/OFF'), /Enable .Google Drive API./);
  await assert.rejects(drive.list(u1, 'nonsense'), /does not look like a Google Drive link/);
  await fake.close();
});

test('grammar check: fixes are reported, a clean post is left alone', async () => {
  const fake = await fakeServer({
    'POST /v1beta/models/g:generateContent': (c) => {
      const asked = c.json.contents[0].parts[0].text;
      const body = /comming/.test(asked)
        ? { corrected: 'Its been a long time coming.', changes: [{ before: 'comming', after: 'coming', why: 'spelling' }, { before: 'same', after: 'same', why: 'ignored' }] }
        : { corrected: 'All good here.', changes: [] };
      return { candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] }, finishReason: 'STOP' }], modelVersion: 'g' };
    },
  });
  AI.endpoints.gemini = fake.url;
  const { svc, ai, u1 } = await setup();
  await svc.settings.update(u1, { ai: { apiKey: 'AIza', model: 'g' } });

  const fixed = await ai.grammar(u1, 'Its been a long time comming.');
  assert.equal(fixed.changed, true);
  assert.equal(fixed.corrected, 'Its been a long time coming.');
  assert.deepEqual(fixed.changes, [{ before: 'comming', after: 'coming', why: 'spelling' }], 'no-op changes are dropped');

  const clean = await ai.grammar(u1, 'All good here.');
  assert.equal(clean.changed, false, 'unchanged text is reported as clean');
  assert.equal(clean.corrected, 'All good here.');

  // It proofreads, it does not rewrite — the instructions must say so.
  const sent = fake.find('POST', '/v1beta/models/g:generateContent')[0].json;
  assert.match(sent.systemInstruction.parts[0].text, /proofreader/i);
  assert.match(sent.systemInstruction.parts[0].text, /Do not rewrite/i);
  await assert.rejects(ai.grammar(u1, '   '), /nothing to check/);
  await fake.close();
});
