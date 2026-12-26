/**
 * Reads the plain-text format the posts are written in.
 *
 *   ## 1 | replies | The slow reply              a week: number, pillar, theme
 *   === mon video | She asked your price at 9:12  a post: day, format, title
 *   take: One sentence that stands on its own.    used with the title on short networks
 *   date: 2027-01-24                              only for posts that belong on one particular day
 *   promo: own                                    it offers something you sell, so TikTok has to be told
 *   [chat] Heading shown on the page              a scene (one page of the receipt book)
 *   < 9:12 | Hi! How much?                        its rows; the meaning depends on the scene
 *   v: She was ready. | Three hours passed.       what the narrator says, one part per row
 *   stamp: Lost                                   a rubber stamp over the scene
 *   cap: ...                                      the caption, until the next keyword
 *   tags: smallbusiness salon                     at most five
 *   src: Where a figure comes from
 *
 * Inside headings: *underlined* ^circled^ ~struck out~ in red pen.
 */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const FORMATS = ['video', 'slides', 'text', 'card'];
export const SCENES = ['say', 'cta', 'big', 'sign', 'chat', 'receipt', 'list', 'steps', 'vs', 'times', 'week', 'note', 'search', 'prompt', 'sheet', 'tags', 'review', 'phone', 'form', 'bars'];

const cells = (s) => s.split(/\s*\|\s*/).map((x) => x.trim());
export const plain = (s) => String(s ?? '').replace(/\*([^*]+)\*/g, '$1').replace(/\^([^^]+)\^/g, '$1').replace(/~([^~]+)~/g, '$1');

/** One row of a scene. Each kind of scene reads its rows its own way. */
export function row(type, line, at) {
  const c = cells(line);
  const lead = (re) => { const m = line.match(re); return m ? cells(line.slice(m[0].length)) : null; };
  switch (type) {
    case 'chat': {
      let m;
      if (line.startsWith('~')) return { gap: true, text: line.slice(1).trim() };
      if ((m = lead(/^<\s*/))) return m.length > 1 ? { dir: 'in', time: m[0], text: m.slice(1).join(' | ') } : { dir: 'in', text: m[0] };
      if ((m = lead(/^>\s*/))) return m.length > 1 ? { dir: 'out', time: m[0], text: m.slice(1).join(' | ') } : { dir: 'out', text: m[0] };
      throw new Error(`${at}: a chat row starts with <, > or ~`);
    }
    case 'receipt': { const t = lead(/^=\s*/); return t ? { total: true, label: t[0], amount: t[1] } : { label: c[0], amount: c[1] ?? '' }; }
    case 'list': { const d = lead(/^x\s+(?=\S)/); return d ? { done: true, text: d.join(' | ') } : { text: line }; }
    case 'steps': return { text: c[0], small: c[1] };
    case 'vs': {
      const bad = lead(/^-\s*/), good = lead(/^\+\s*/);
      const r = bad || good;
      if (!r) throw new Error(`${at}: a vs row starts with - or +`);
      return { good: !!good, label: r.length > 1 ? r[0] : '', text: r.length > 1 ? r.slice(1).join(' | ') : r[0] };
    }
    case 'times': { const h = lead(/^!\s*/); const r = h || c; return { hot: !!h, label: r[0], time: r[1] }; }
    case 'week': return c[0] === 'key' ? { key: c.slice(1) } : { day: c[0], slots: c[1] };
    case 'search': { const h = lead(/^\*\s*/); const r = h || c; return { pick: !!h, name: r[0], rating: Number(r[1]) || 0, count: r[2] || '', note: r[3] || '' }; }
    case 'prompt': { const y = lead(/^>\s*/), a = lead(/^<\s*/); if (!y && !a) throw new Error(`${at}: a prompt row starts with > or <`); return { who: y ? 'you' : 'ai', text: (y || a).join(' | ') }; }
    case 'sheet': { const hot = lead(/^\*\s+/); return hot ? { cells: hot, hot: true } : { cells: c }; }
    case 'tags': { const h = lead(/^\*\s*/); const r = h || c; return { pick: !!h, name: r[0], price: r[1], text: r[2] || '' }; }
    case 'review': { const r = lead(/^>\s*/); return r ? { reply: true, text: r.join(' | ') } : { stars: Number(c[0]), name: c[1], text: c.slice(2).join(' | ') }; }
    case 'phone': return { name: c[0], text: c[1], time: c[2] || '' };
    case 'form': return { label: c[0], value: c[1] ?? '' };
    case 'bars': { const h = lead(/^!\s*/); const r = h || c; return { hot: !!h, label: r[0], value: Number(r[1]), show: r[2] ?? r[1] }; }
    default: return { text: line };
  }
}

export function parse(text, file = 'content') {
  const weeks = [];
  let week = null, post = null, scene = null, block = null;
  const fail = (n, msg) => { throw new Error(`${file}:${n}: ${msg}`); };
  text.replace(/\r\n/g, '\n').split('\n').forEach((raw, i) => {
    const n = i + 1, line = raw.trim();
    let m;
    if (line.startsWith('//')) return;
    if ((m = /^##\s+(\d+)\s*\|\s*([\w-]+)\s*\|\s*(.+)$/.exec(line))) {
      week = { week: Number(m[1]), pillar: m[2], theme: m[3], posts: [] };
      weeks.push(week); post = scene = block = null; return;
    }
    if ((m = /^===\s+(\w+)\s+(\w+)\s*\|\s*(.+)$/.exec(line))) {
      if (!week) fail(n, 'a post needs a week above it');
      const [, day, format, title] = m;
      const d = DAYS.indexOf(day);
      if (d < 0) fail(n, `unknown day "${day}"`);
      if (!FORMATS.includes(format)) fail(n, `unknown format "${format}"`);
      post = {
        no: (week.week - 1) * 7 + d + 1, week: week.week, day, format, pillar: week.pillar, theme: week.theme,
        title: title.trim(), take: '', caption: '', tags: [], src: '', scenes: [], line: n, file,
      };
      week.posts.push(post); scene = block = null; return;
    }
    if (!post) { if (line) fail(n, `unexpected text: ${line.slice(0, 40)}`); return; }
    if ((m = /^(take|date|promo|cap|tags|src):\s*(.*)$/.exec(line))) {
      const [, key, rest] = m;
      scene = null; block = null;
      if (key === 'take') post.take = rest;
      if (key === 'src') post.src = rest;
      if (key === 'promo') { if (rest !== 'own') fail(n, `promo is "own" or nothing, not "${rest}"`); post.promo = rest; }
      if (key === 'date') { if (!/^\d{4}-\d\d-\d\d$/.test(rest)) fail(n, `a date looks like 2027-01-24, not "${rest}"`); post.date = rest; }
      if (key === 'tags') post.tags = rest.split(/[\s,]+/).filter(Boolean).map((t) => t.replace(/^#/, ''));
      if (key === 'cap') { block = 'cap'; post.caption = rest; }
      return;
    }
    if (block !== 'cap' && (m = /^\[(\w+)\]\s*(.*)$/.exec(line))) {
      if (!SCENES.includes(m[1])) fail(n, `unknown scene "${m[1]}"`);
      scene = { type: m[1], heading: m[2].trim(), rows: [], voice: null, stamp: '', line: n };
      post.scenes.push(scene); return;
    }
    if (block === 'cap') { post.caption += (post.caption || !line ? '\n' : '') + raw.trimEnd(); return; }
    if (!line) return;
    if (!scene) fail(n, `text outside a scene: ${line.slice(0, 40)}`);
    if ((m = /^v:\s*(.+)$/.exec(line))) { scene.voice = cells(m[1]); return; }
    if ((m = /^stamp:\s*(.+)$/.exec(line))) { scene.stamp = m[1]; return; }
    try { scene.rows.push(row(scene.type, line, `${file}:${n}`)); } catch (e) { fail(n, e.message.replace(/^.*?: /, '')); }
  });
  for (const w of weeks) for (const p of w.posts) {
    p.caption = p.caption.replace(/\n{3,}/g, '\n\n').trim();
    for (const s of p.scenes) s.voice ??= defaultVoice(s);
  }
  return weeks;
}

const stop = (s) => (/[.!?…:]["”']?$/.test(s) ? s : `${s}.`);
/** What the narrator says when the scene does not spell it out: the words on the page. */
function defaultVoice(s) {
  const say = (x) => stop(plain(x).trim());
  const out = s.heading ? [say(s.heading)] : [];
  for (const r of s.rows) if (typeof r.text === 'string' && !r.gap) out.push(say(r.text));
  return out;
}

/** Everything a network needs, worked out once. */
export function texts(p) {
  const tags = p.tags.map((t) => `#${t}`).join(' ');
  const src = p.src ? `\n\nSource: ${p.src}` : '';
  const caption = `${p.caption}${src}`.trim();
  return {
    caption: tags ? `${caption}\n\n${tags}` : caption,
    plain: caption,
    short: `${p.title}\n\n${p.take}`.trim(),
    youtube: `${p.title}\n\n${caption}${tags ? `\n\n${tags}` : ''}`,
  };
}
