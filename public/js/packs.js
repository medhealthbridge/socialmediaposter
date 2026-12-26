/**
 * Content packs: a .zip of finished posts, as made by the tools in studio/.
 *
 * Inside is a pack.json listing the posts, with their videos and pictures beside it. Adding a
 * pack only ever puts posts in the queue, or on dates you choose. Nothing here publishes.
 *
 * No page code in this file, so the tests can run it on a real pack.
 */
const TYPES = { mp4: 'video/mp4', mov: 'video/quicktime', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

// ---------- reading the zip
/** Opens a zip without unpacking it: files are read one at a time, straight from the disk. */
export async function readZip(file) {
  const damaged = () => new Error('This zip file is damaged. Try downloading it again.');
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  const tail = await view(Math.max(0, file.size - 65_557), file.size); // the index is found from the end
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This is not a zip file, or it did not finish downloading.');
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw new Error('This zip is too big to open here. Add one pack at a time.');
  const dir = await view(start, start + size);
  const files = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== 0x02014b50) throw damaged();
    const named = dir.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, named));
    files.set(name, { method: dir.getUint16(p + 10, true), packed: dir.getUint32(p + 20, true), at: dir.getUint32(p + 42, true) });
    p += 46 + named + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  const blob = async (name) => {
    const f = files.get(name);
    if (!f) throw new Error(`${name.split('/').pop()} is missing from this zip.`);
    const head = await view(f.at, f.at + 30);
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw damaged();
    const from = f.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const raw = file.slice(from, from + f.packed);
    if (f.method === 0) return raw;
    if (f.method !== 8) throw new Error('This zip was packed in a way this app cannot read.');
    return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  };
  return { names: [...files.keys()], has: (n) => files.has(n), blob };
}

/** Opens a pack and checks that everything it lists is really in the zip. */
export async function openPack(file) {
  const zip = await readZip(file);
  // A Mac adds a shadow copy of every file when it re-zips a folder. Those are not the real ones.
  const index = zip.names.filter((n) => /(^|\/)pack\.json$/.test(n) && !n.startsWith('__MACOSX/')).sort((a, b) => a.length - b.length)[0];
  if (!index) throw new Error('This zip is not a content pack: there is no pack.json in it.');
  let pack;
  try { pack = JSON.parse(await (await zip.blob(index)).text()); } catch { throw new Error('The list of posts in this pack is damaged. Try downloading it again.'); }
  if (pack?.format !== 'social-content-pack' || !Array.isArray(pack.posts) || !pack.posts.length) throw new Error('This zip is not a content pack.');
  if (pack.version !== 1) throw new Error('This pack is newer than your app. Update the app, then try again.');
  const folder = index.slice(0, -'pack.json'.length);
  const text = (v) => (typeof v === 'string' ? v : '');
  /**
   * Does a post offer something you sell? A pack can say so. The first packs didn't, so there it
   * is read from the caption: an invitation to message you that isn't inside quotes.
   */
  const sells = (p) => (p.promo === 'own' || (p.promo === undefined && /\b(message me|send me a message|ask me about)\b/i.test(p.caption.replace(/"[^"]*"|“[^”]*”/g, ' '))) ? 'own' : '');
  const posts = pack.posts.map((p) => {
    if (!Number.isInteger(p?.no) || !Array.isArray(p.media) || !p.media.length || !text(p.caption).trim()) throw new Error('A post in this pack is incomplete, so nothing was added.');
    const media = p.media.map(String), picture = text(p.picture);
    for (const name of [...media, ...(picture ? [picture] : [])]) if (!zip.has(folder + name)) throw new Error(`Post ${p.no} is missing its file ${name}, so nothing was added.`);
    return { no: p.no, week: Number(p.week) || 0, title: text(p.title) || `Post ${p.no}`, caption: p.caption, promo: sells(p), short: text(p.short), youtube: text(p.youtube), media, picture, alts: p.alts && typeof p.alts === 'object' ? p.alts : {}, narrated: Array.isArray(p.script), aiPictures: p.ai?.pictures === true, day: /^\d{4}-\d\d-\d\d$/.test(p.date) ? p.date : '' };
  });
  return {
    name: text(pack.name) || file.name.replace(/\.zip$/i, ''), posts,
    ownDays: posts.every((p) => p.day), // made for particular days, like the teasers for a video
    async file(name) {
      const type = TYPES[name.split('.').pop().toLowerCase()];
      if (!type) throw new Error(`${name} is not a picture or a video.`);
      return new File([await zip.blob(folder + name)], name, { type });
    },
  };
}

// ---------- deciding what each account gets
const isVideo = (name) => /^video\//.test(TYPES[name.split('.').pop().toLowerCase()] || '');
const most = (list) => { const n = new Map(); for (const x of list) n.set(x, (n.get(x) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };

/**
 * One account, one post of the pack: which files, which words. Null when that network can't
 * take it at all (a picture on YouTube).
 */
export function fit(post, type, net, count) {
  const m = net.media || {}, max = m.max ?? 0;
  const words = () => [post.caption, post.short, post.title].find((t) => t && count(type, t) <= net.limit) ?? post.title;
  const plain = { parts: [], text: words() };
  if (post.media.some(isVideo)) {
    if (m.videoOnly) return { ...plain, kind: 'video', files: post.media, text: post.youtube && count(type, post.youtube) <= net.limit ? post.youtube : plain.text };
    if (m.video) return { ...plain, kind: 'video', files: post.media };
    if (max && post.picture) return { ...plain, kind: 'picture', files: [post.picture] };
    return m.required ? null : { ...plain, kind: 'text', files: [] };
  }
  if (m.videoOnly) return null;
  if (post.media.length <= max) return { ...plain, kind: 'pictures', files: post.media };
  if (!max) return { ...plain, kind: 'text', files: [] };
  // More pages than the network shows at once: carry on in replies, so no page is lost.
  if (max > 1 && ['native', 'sequential'].includes(net.thread)) {
    const groups = [];
    for (let i = 0; i < post.media.length; i += max) groups.push(post.media.slice(i, i + max));
    return { ...plain, kind: 'thread', files: groups[0], parts: groups.slice(1).map((files, i) => ({ text: `${i + 2}/${groups.length}`, files })) };
  }
  return { ...plain, kind: 'first page', files: post.media.slice(0, max) };
}

/** The first line of a post's private notes. It is also how a post is recognized next time. */
export const mark = (pack, post, kind) => `From “${pack.name}”, post ${post.no} (${kind})`;

/**
 * Turns one post of the pack into the posts the app needs: accounts that get the same files
 * share one, and the ones that need something different get their own.
 */
export function planPost(pack, post, accounts, providers, count) {
  const groups = new Map(), skipped = [];
  for (const a of accounts) {
    const f = fit(post, a.type, providers[a.type], count);
    if (!f) { skipped.push(a); continue; }
    const key = JSON.stringify([f.files, f.parts]);
    if (!groups.has(key)) groups.set(key, { ...f, accounts: [] });
    groups.get(key).accounts.push({ id: a.id, text: f.text });
  }
  // With no accounts picked it still goes in the queue, whole, to be given accounts later.
  if (!accounts.length) groups.set('', { kind: post.media.some(isVideo) ? 'video' : 'pictures', files: post.media, parts: [], accounts: [], text: post.caption });
  // The version with the post's own files goes first, the ones made to fit follow it.
  const whole = (g) => Number(g.files === post.media && !g.parts.length);
  return { skipped, items: [...groups.values()].sort((a, b) => whole(b) - whole(a)).map((g) => {
    const text = g.accounts.length ? most(g.accounts.map((a) => a.text)) : g.text;
    return {
      mark: mark(pack, post, g.kind), files: g.files, parts: g.parts, text, accountIds: g.accounts.map((a) => a.id),
      overrides: Object.fromEntries(g.accounts.filter((a) => a.text !== text).map((a) => [a.id, a.text])),
      aiLabel: (post.narrated && g.files.some(isVideo)) || (post.aiPictures && g.files.length > 0), promo: post.promo,
    };
  }) };
}

// ---------- adding it
const WAITING = ['queued', 'scheduled'];
const firstLine = (s) => String(s || '').split('\n')[0];

/** What the app already holds of one post of the pack, in whichever shapes it was added. */
const already = (pack, post, existing) => existing.filter((p) => firstLine(p.notes).startsWith(mark(pack, post, '').slice(0, -1)));

/**
 * Compares a planned post with those, so adding the same pack twice never makes a second copy.
 * Accounts that already have this post are left alone; new ones join it while it is waiting.
 */
export function reconcile(item, mine) {
  if (!mine.length) return { create: item };
  const have = new Set(mine.flatMap((p) => p.deliveries.map((d) => d.account_id)));
  const add = item.accountIds.filter((id) => !have.has(id));
  if (!add.length) return { skip: true };
  const same = mine.find((p) => firstLine(p.notes) === item.mark && WAITING.includes(p.status));
  const words = (id) => item.overrides[id] ?? item.text;
  if (!same) return { create: { ...item, accountIds: add, text: most(add.map(words)), overrides: Object.fromEntries(add.filter((id) => words(id) !== most(add.map(words))).map((id) => [id, words(id)])) } };
  return { update: { id: same.id, accountIds: [...same.deliveries.map((d) => d.account_id), ...add], overrides: { ...same.overrides, ...Object.fromEntries(add.filter((id) => words(id) !== same.text).map((id) => [id, words(id)])) } } };
}

/**
 * Adds posts from a pack.
 *   io.existing()            posts already in the app
 *   io.upload(file, alt)     stores a file, returns its id
 *   io.create(body)          adds a post      io.update(id, body)   changes one
 *   when(index)              an ISO date for the n-th post, or null to leave it in the queue.
 *                            Posts of this pack already waiting in the queue get their date too.
 */
export async function addPack({ pack, posts, accounts, providers, count, io, when = () => null, aiLabel = true, promo = true, onStep = () => {}, stopped = () => false }) {
  const existing = await io.existing();
  const stored = new Map(); // a file used by two posts is only uploaded once
  const store = async (name, alts) => {
    if (!stored.has(name)) stored.set(name, await io.upload(await pack.file(name), String(alts[name] || '')));
    return stored.get(name);
  };
  const result = { added: 0, made: 0, changed: 0, already: 0, skipped: [], failed: [], stopped: false };
  for (const [i, post] of posts.entries()) {
    if (stopped()) { result.stopped = true; break; }
    onStep(i, post);
    const { items, skipped } = planPost(pack, post, accounts, providers, count);
    if (skipped.length) result.skipped.push({ post, accounts: skipped });
    const mine = already(pack, post, existing), date = when(i);
    let made = 0, changed = 0;
    try {
      for (const item of items) {
        const todo = reconcile(item, mine);
        if (todo.skip) continue;
        if (todo.update) { const { id, ...body } = todo.update; await io.update(id, body); changed++; continue; }
        const c = todo.create;
        const media = [];
        for (const f of c.files) media.push(await store(f, post.alts));
        const parts = [];
        for (const part of c.parts) { const ids = []; for (const f of part.files) ids.push(await store(f, post.alts)); parts.push({ text: part.text, media: ids }); }
        const at = c.accountIds.length ? date : null;
        await io.create({ text: c.text, media, parts, accountIds: c.accountIds, overrides: c.overrides, notes: c.mark, aiLabel: aiLabel && c.aiLabel, promo: promo ? c.promo : '', ...(at && { scheduledAt: at }) });
        made++;
      }
      if (date) for (const p of mine) if (p.status === 'queued' && (p.deliveries.length || changed)) { await io.update(p.id, { scheduledAt: date }); changed++; }
      result.made += made;
      if (made) result.added++; else if (changed) result.changed++; else if (items.length) result.already++;
    } catch (e) {
      result.failed.push({ post, error: e.message || String(e) });
      if (e.status === 401 || e.fatal || result.failed.length >= 3) { result.stopped = true; break; } // it is not going to get better
    }
  }
  return result;
}

/**
 * When each post goes out: on its own day if the pack has them, or one a day from `from`.
 * An own day that has passed gives null, which leaves that post in the queue.
 *   at(day)   that day at the chosen time, as an ISO date
 */
export const schedule = (pack, posts, from, at, now = new Date()) => posts.map((p, i) => {
  if (!pack.ownDays) return at(addDays(from, i));
  const iso = at(p.day);
  return new Date(iso) < now ? null : iso;
});

/** "2027-01-04" plus n days, counted on the calendar so a clock change never shifts it. */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
