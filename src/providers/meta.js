import { request, waitFor, ProviderError, stillWorking } from './http.js';
import { hashtagCount, urlsIn } from './text.js';

/** The first Graph API version that can put Facebook's "AI info" label on something. */
const LABEL_VERSION = 27;
const labelVersion = (app) => (parseFloat(v(app).slice(1)) >= LABEL_VERSION ? v(app) : `v${LABEL_VERSION}.0`);

export const endpoints = { www: 'https://www.facebook.com', graph: 'https://graph.facebook.com', video: 'https://graph-video.facebook.com' };
const DEFAULT_VERSION = 'v23.0';
const v = (app) => app?.version || DEFAULT_VERSION;
const SCOPES = 'pages_show_list,pages_read_engagement,pages_manage_posts,business_management,instagram_basic,instagram_content_publish';

export const connector = {
  id: 'meta',
  label: 'Facebook Pages & Instagram',
  app: {
    fields: [
      { key: 'clientId', label: 'App ID' },
      { key: 'clientSecret', label: 'App Secret', secret: true },
      { key: 'version', label: 'Graph API version (optional)', optional: true, placeholder: DEFAULT_VERSION },
    ],
    docs: 'https://developers.facebook.com/apps',
    legal: true,
    steps: [
      'At Meta for Developers, create an app (type “Business”, or use case “Manage everything on your Page” + “Manage messaging & content on Instagram”).',
      'Add “Facebook Login for Business”. Under its Settings, add the Valid OAuth Redirect URI shown below (needs HTTPS).',
      'Instagram must be a Professional (Business/Creator) account linked to one of your Facebook Pages.',
      'Copy the App ID and App Secret (App settings → Basic) here. On that same page, fill in the privacy policy address shown below.',
      'Before your first real post, take the app live: Publish → Go live, or the App Mode switch at the top. Until then, only people with a role on the app can see what it posts.',
      'You don’t need App Review if you only connect Pages and Instagram accounts that you manage yourself.',
      'To check, open your first post’s link in a private window. If it isn’t there, the app isn’t live yet.',
    ],
  },
  start({ app, redirectUri, state }) {
    return { url: `${endpoints.www}/${v(app)}/dialog/oauth?` + new URLSearchParams({ client_id: app.clientId, redirect_uri: redirectUri, state, scope: SCOPES, response_type: 'code' }) };
  },
  async callback({ app, code, redirectUri }) {
    const g = `${endpoints.graph}/${v(app)}`;
    const { data: short } = await request(`${g}/oauth/access_token`, { query: { client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri, code } });
    const { data: long } = await request(`${g}/oauth/access_token`, { query: { grant_type: 'fb_exchange_token', client_id: app.clientId, client_secret: app.clientSecret, fb_exchange_token: short.access_token } });
    const { data } = await request(`${g}/me/accounts`, { query: { access_token: long.access_token, limit: 100, fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}' } });
    const out = [];
    for (const p of data.data || []) {
      out.push({ type: 'facebook', name: p.name, handle: p.name, external_id: p.id, avatar: p.picture?.data?.url, profile_url: `https://www.facebook.com/${p.id}`, config: { pageId: p.id, token: p.access_token } });
      const ig = p.instagram_business_account;
      if (ig) out.push({ type: 'instagram', name: ig.name || ig.username, handle: `@${ig.username}`, external_id: ig.id, avatar: ig.profile_picture_url, profile_url: `https://www.instagram.com/${ig.username}`, config: { igId: ig.id, token: p.access_token } });
    }
    if (!out.length) throw new ProviderError('400 no Facebook Pages found — make sure you selected your Page(s) in the login dialog', 400);
    return out;
  },
};

/**
 * Facebook can only label a video as made with AI while it is being published as a reel, so a
 * labelled video goes up that way: open an upload, send the file, then publish it.
 */
async function publishReel({ config, app, text, video }) {
  const url = `${endpoints.graph}/${labelVersion(app)}/${config.pageId}/video_reels`;
  const { data: up } = await request(url, { json: { upload_phase: 'start', access_token: config.token } });
  await request(up.upload_url, {
    method: 'POST', body: await video.read(), timeout: 600_000,
    headers: { authorization: `OAuth ${config.token}`, offset: '0', file_size: String(video.size), 'content-type': 'application/octet-stream' },
  });
  const page = { id: up.video_id, url: `https://www.facebook.com/reel/${up.video_id}`, ref: up.video_id };
  let sent = false;
  try {
    await request(url, { once: true, form: { access_token: config.token, video_id: up.video_id, upload_phase: 'finish', video_state: 'PUBLISHED', description: text, is_ai_generated: 'true' } });
    sent = true;
    await waitFor(async () => {
      const { data } = await request(`${endpoints.graph}/${labelVersion(app)}/${up.video_id}`, { query: { access_token: config.token, fields: 'status' } });
      const s = data.status || {};
      const bad = [s.uploading_phase, s.processing_phase, s.publishing_phase].find((x) => x?.status === 'error');
      if (bad || s.video_status === 'error' || s.video_status === 'upload_failed') {
        throw new ProviderError(`400 Facebook could not publish the reel: ${bad?.error?.message || bad?.errors?.[0]?.message || s.video_status || 'unknown error'}`, 400);
      }
      return /^complete/.test(s.publishing_phase?.status || '') || s.video_status === 'ready';
    }, { tries: 60, every: 3000, what: 'Facebook reel processing', patient: true });
  } catch (e) {
    // Facebook has it and has not said no. Calling that a failure would invite a second copy.
    if (sent && e.status !== 400) return { ...page, note: stillWorking('Facebook') };
    // Shape, size, length and frame rate.
    if (e.codes?.some((c) => [1363040, 1363127, 1363128, 1363129].includes(Number(c))) || /aspect ratio|resolution|duration|frame rate/i.test(e.message)) {
      e.message += ' — a labelled video has to be a reel: upright (9:16) and 3 to 90 seconds. For any other video, turn the AI label off here and add it on Facebook by hand.';
    }
    throw e;
  }
  return page;
}

/** Pictures and text get the label just after they are published. The post is out either way. */
async function labelPost({ config, app, id }) {
  try {
    await request(`${endpoints.graph}/${labelVersion(app)}/${id}`, { form: { access_token: config.token, is_ai_generated: 'true' } });
    return {};
  } catch (e) {
    return { note: `published, but Facebook did not take the AI label (${e.message}). Add it by hand on the post.` };
  }
}

export const facebook = {
  id: 'facebook', label: 'Facebook Page', color: '#0866ff', limit: 63206,
  adult: 'no',
  media: { max: 10, video: true, videoAlone: true },
  thread: 'comment',
  aiLabel: 'auto',
  connector: 'meta',
  async comment({ config, app, text, replyTo }) {
    const { data } = await request(`${endpoints.graph}/${v(app)}/${replyTo}/comments`, { once: true, form: { access_token: config.token, message: text } });
    return { id: data.id, url: null, ref: replyTo };
  },
  async publish({ config, app, text, media, aiLabel }) {
    const g = `${endpoints.graph}/${v(app)}`;
    const token = config.token;
    const video = media.find((m) => m.mime.startsWith('video/'));
    if (video && aiLabel) return publishReel({ config, app, text, video });
    if (video) {
      const fd = new FormData();
      fd.append('access_token', token); fd.append('description', text); fd.append('source', await video.blob(), video.filename);
      const { data } = await request(`${endpoints.video}/${v(app)}/${config.pageId}/videos`, { once: true, form: fd, timeout: 600_000 });
      return { id: data.id, url: `https://www.facebook.com/${data.id}`, ref: data.id };
    }
    if (media.length === 1) {
      const fd = new FormData();
      fd.append('access_token', token); fd.append('caption', text); fd.append('source', await media[0].blob(), media[0].filename);
      const { data } = await request(`${g}/${config.pageId}/photos`, { once: true, form: fd });
      const id = data.post_id || data.id;
      return { id, url: `https://www.facebook.com/${id}`, ref: id, ...(aiLabel && await labelPost({ config, app, id })) };
    }
    const form = { access_token: token, message: text };
    if (media.length > 1) {
      for (let i = 0; i < media.length; i++) {
        const fd = new FormData();
        fd.append('access_token', token); fd.append('published', 'false'); fd.append('source', await media[i].blob(), media[i].filename);
        const { data } = await request(`${g}/${config.pageId}/photos`, { form: fd });
        form[`attached_media[${i}]`] = { media_fbid: data.id };
      }
    } else {
      const link = urlsIn(text)[0];
      if (link) form.link = link;
    }
    const { data } = await request(`${g}/${config.pageId}/feed`, { once: true, form });
    return { id: data.id, url: `https://www.facebook.com/${data.id}`, ref: data.id, ...(aiLabel && await labelPost({ config, app, id: data.id })) };
  },
  async metrics({ config, app, remoteId }) {
    const { data } = await request(`${endpoints.graph}/${v(app)}/${remoteId}`, { query: { access_token: config.token, fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares' } });
    return { likes: data.reactions?.summary?.total_count, replies: data.comments?.summary?.total_count, reposts: data.shares?.count || 0 };
  },
};

/** Instagram & Threads both fetch media from a public URL, then publish a container. */
export function publicUrlOf(m, network) {
  if (!m.url || !m.url.startsWith('https://')) {
    throw new ProviderError(`400 ${network} downloads media from your server, so it needs a public HTTPS address. Set “Public URL” in Settings → General.`, 400);
  }
  return m.url;
}

export const instagram = {
  id: 'instagram', label: 'Instagram', color: '#e1306c', limit: 2200,
  adult: 'no',
  media: { max: 10, video: true, required: true, imageTypes: ['image/jpeg'] },
  thread: 'comment',
  aiLabel: 'auto',
  promo: ['paid'],
  connector: 'meta',
  async comment({ config, app, text, replyTo }) {
    const { data } = await request(`${endpoints.graph}/${v(app)}/${replyTo}/comments`, { once: true, form: { access_token: config.token, message: text } });
    return { id: data.id, url: null, ref: replyTo };
  },
  validate(text) { if (hashtagCount(text) > 30) return 'Instagram allows at most 30 hashtags'; },
  async publish({ config, app, text, media, aiLabel, promo }) {
    if (!media.length) throw new ProviderError('400 Instagram posts need at least one image or video', 400);
    const g = `${endpoints.graph}/${v(app)}`;
    const token = config.token;
    const container = async (params) => (await request(`${g}/${config.igId}/media`, { form: { access_token: token, ...params } })).data.id;
    const ready = (id) => waitFor(async () => {
      const { data } = await request(`${g}/${id}`, { query: { access_token: token, fields: 'status_code,status' } });
      if (data.status_code === 'ERROR') throw new ProviderError(`400 Instagram rejected the media: ${data.status || 'unknown error'}`, 400);
      return data.status_code === 'FINISHED';
    }, { tries: 80, every: 3000, what: 'Instagram media processing' });
    const item = (m, extra) => {
      if (m.mime.startsWith('image/') && m.mime !== 'image/jpeg') throw new ProviderError(`400 Instagram only accepts JPEG images (${m.filename})`, 400);
      return m.mime.startsWith('video/') ? { media_type: extra.is_carousel_item ? 'VIDEO' : 'REELS', video_url: publicUrlOf(m, 'Instagram'), ...extra } : { image_url: publicUrlOf(m, 'Instagram'), ...extra };
    };
    // Labels go on the outer container; Instagram refuses "AI info" on a carousel's children.
    const label = { ...(aiLabel && { is_ai_generated: 'true' }), ...(promo === 'paid' && { is_paid_partnership: 'true' }) };
    let id;
    if (media.length === 1) id = await container(item(media[0], { caption: text, ...label }));
    else {
      const children = [];
      for (const m of media) { const c = await container(item(m, { is_carousel_item: true })); await ready(c); children.push(c); }
      id = await container({ media_type: 'CAROUSEL', children: children.join(','), caption: text, ...label });
    }
    await ready(id);
    const { data } = await request(`${g}/${config.igId}/media_publish`, { once: true, form: { access_token: token, creation_id: id } });
    let url = null;
    try { url = (await request(`${g}/${data.id}`, { query: { access_token: token, fields: 'permalink' } })).data.permalink; } catch { /* cosmetic */ }
    return { id: data.id, url, ref: data.id };
  },
  async metrics({ config, app, remoteId }) {
    const { data } = await request(`${endpoints.graph}/${v(app)}/${remoteId}`, { query: { access_token: config.token, fields: 'like_count,comments_count' } });
    return { likes: data.like_count, replies: data.comments_count };
  },
};
