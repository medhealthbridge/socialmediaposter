/**
 * Bundles rendered posts into one zip that a person can use by hand and the app can import.
 *   node pack.mjs <content.txt> --out out --to packs/weeks-01-04.zip
 * Inside: every video and slide in posting order, a .txt with the caption beside each post,
 * the video scripts for anyone who wants to record their own voice, and pack.json.
 *   node pack.mjs <teasers.txt> --out out --to packs/teasers.zip --name "Teasers for the long videos"
 * Posts that all have a date: line are named by it, and the app offers to put them on those days.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { parse, texts, plain } from './lib/parse.mjs';
import { sig } from './lib/sig.mjs';
import { dress, pages, told } from './lib/pictures.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const title = opt('name', ''), handle = opt('handle', ''), out = opt('out', 'out'), to = resolve(opt('to', 'packs/pack.zip')), file = args[0];
const weeks = parse(readFileSync(file, 'utf8'), file), posts = dress(weeks.flatMap((w) => w.posts), file), dated = posts.every((p) => p.date);
const slug = (s) => plain(s).toLowerCase().normalize('NFKD').replace(/[’'"“”]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48).replace(/-$/, '');
const name = basename(to, '.zip'), tmp = `${dirname(to)}/.${name}`, root = `${tmp}/${name}`;
rmSync(tmp, { recursive: true, force: true }); mkdirSync(root, { recursive: true });

/** The words on one page, read top to bottom, then the picture, for people using a screen reader. Pinterest takes 500 characters. */
function describe(scene) {
  const end = (x) => (/[.!?…:]["”']?$/.test(x) ? x : `${x}.`), join = (...x) => x.filter(Boolean).join(', ');
  const pair = (a, b) => (b ? `${a}: ${b}` : a);
  const line = {
    chat: (r) => (r.gap ? r.text : pair(`${r.dir === 'in' ? 'Customer' : 'You'}${r.time ? `, ${r.time}` : ''}`, r.text)),
    receipt: (r) => pair(r.label, r.amount),
    steps: (r) => [r.text, r.small].filter(Boolean).map(end).join(' '),
    list: (r) => (r.done ? `Done: ${r.text}` : r.text),
    vs: (r) => `${r.good ? 'Good' : 'Not good'}: ${pair(r.label, r.text) || r.text}`,
    times: (r) => pair(r.label, r.time),
    search: (r) => join(r.name, r.rating && `${r.rating} stars`, r.count && `${r.count} reviews`, r.note),
    prompt: (r) => `${r.who === 'you' ? 'You' : 'AI'}: ${r.text}`,
    sheet: (r) => r.cells.filter(Boolean).join(', '),
    tags: (r) => join(pair(r.name, r.price), r.text),
    review: (r) => (r.reply ? `The reply: ${r.text}` : `${r.stars} ${r.stars === 1 ? 'star' : 'stars'}, ${pair(r.name, r.text)}`),
    phone: (r) => pair(join(r.name, r.time), r.text),
    form: (r) => pair(r.label, r.value || 'blank'),
    bars: (r) => pair(r.label, r.show),
  }[scene.type] || ((r) => r.text);
  const rows = scene.type === 'week' ? ['A drawing of a week’s calendar'] : scene.rows.map(line);
  const all = [scene.heading, ...rows, scene.stamp && `Stamped “${scene.stamp}”`].filter(Boolean).map((x) => end(plain(x).replace(/\s+/g, ' ').trim())).join(' ');
  const short = all.length <= 480 ? all : `${all.slice(0, 479).replace(/\s+\S*$/, '')}…`;
  return [scene.pic && `${short} ${told(scene.pic)}`, scene.pic && `${short} ${told({ ...scene.pic, note: '' })}`].find((x) => x && x.length <= 480) ?? short;
}

const DAY = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const KIND = { video: 'Video', slides: 'Carousel', text: 'Picture and story', card: 'Question card' };
const list = [], missing = [];
for (const p of posts) {
  const d = `${out}/${String(p.no).padStart(4, '0')}`, base = `${dated ? p.date : `${String(p.no).padStart(3, '0')}-${p.day}`}-${slug(p.title)}`, t = texts(p);
  const info = existsSync(`${d}/done`) ? JSON.parse(readFileSync(`${d}/done`, 'utf8')) : {};
  if (info.sig !== sig(p, handle)) { missing.push(p.no); continue; }
  const media = p.format === 'video' ? [`${base}.mp4`] : readdirSync(d).filter((f) => /^\d+\.jpg$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((f, i, all) => `${base}${all.length > 1 ? `-${i + 1}` : ''}.jpg`);
  if (p.format === 'video') { copyFileSync(`${d}/video.mp4`, `${root}/${media[0]}`); copyFileSync(`${d}/cover.jpg`, `${root}/${base}-cover.jpg`); copyFileSync(`${d}/picture.jpg`, `${root}/${base}-picture.jpg`); } else media.forEach((m, i) => copyFileSync(`${d}/${i + 1}.jpg`, `${root}/${m}`));
  writeFileSync(`${root}/${base}.txt`, `${t.caption}\n`);
  const drawn = pages(p), alts = p.format === 'video' ? { [`${base}-picture.jpg`]: describe(drawn[0]) } : Object.fromEntries(media.map((m, i) => [m, describe(drawn[i])]));
  list.push({ no: p.no, week: p.week, day: p.day, ...(p.date && { date: p.date }), ...(p.promo && { promo: p.promo }), ...(p.pic && { ai: { pictures: true } }), kind: p.format, topic: p.theme, title: p.title, caption: t.caption, short: t.short, youtube: t.youtube, media, alts, ...(p.format === 'video' ? { cover: `${base}-cover.jpg`, picture: `${base}-picture.jpg`, seconds: info.seconds, script: p.scenes.map((s) => s.voice.join(' ')) } : {}) });
}
if (missing.length) { console.error(`Not rendered yet, or changed since: ${missing.join(', ')}`); process.exit(1); }

const a = posts[0].week, b = posts.at(-1).week;
writeFileSync(`${root}/pack.json`, JSON.stringify({ format: 'social-content-pack', version: 1, name: title || `Weeks ${a} to ${b}`, posts: list }, null, 1));
const long = (d) => new Date(`${d}T12:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const drawn = list.some((p) => p.ai?.pictures), video = list.some((p) => p.script);
const AI_NOTE = [
  drawn ? `- The photos in these posts were made with AI${video ? ', and so was the voice in the videos' : ''}. Switch on the "AI" label each time you post one by hand. Instagram and Facebook stop recommending realistic AI content that isn't labeled, still pictures included (their rule since December 2, 2026: https://about.fb.com/news/2024/04/metas-approach-to-labeling-ai-generated-content-and-manipulated-media/). The app's import button switches the label on for you.`
    : video && `- The voice in the videos is made by a computer. Instagram, Facebook, Threads and TikTok want that said, so switch on their AI label each time you post one of the videos by hand. The app's import button does it for you.`,
  video && `- To use your own voice, read from 000-video-scripts.txt. YouTube is likelier to pay for videos with a real person's voice.`,
].filter(Boolean).join('\n');
writeFileSync(`${root}/000-start-here.txt`, dated ? `${(title || 'Posts for particular days').toUpperCase()}

${list.length} short videos, one for each long video. Post each on the same day, after its long video is up. Nothing here has been posted.

${posts.map((p) => `${long(p.date).padEnd(13)} ${p.title}\n${' '.repeat(14)}goes with: ${p.theme}`).join('\n')}

HOW TO POST ONE
1. Put the long video on YouTube first.
2. Post the short one everywhere you post short videos. The .txt beside it is the caption, and -cover.jpg is its thumbnail.
3. On YouTube, link the two. On a computer, open YouTube Studio, choose Content, click the short video, pick the long one under Related video, and press Save. People get a link they can tap. YouTube wants your channel to have "advanced features" for this, and its help page explains how to get them: https://support.google.com/youtube/answer/14075157
4. Everywhere else, put the link to your YouTube channel in your bio.

GOOD TO KNOW
${AI_NOTE}
- To load them into the app: open Queue, press Import / export, and choose this zip under Add a content pack. Pick your accounts, then On their own days. Nothing goes out before its day.
` : `${title ? title.toUpperCase() : `WEEKS ${a} TO ${b}`}

${list.length} posts, one a day, numbered in posting order. Nothing here has been posted.

${weeks.map((w) => `${title && weeks.length === 1 ? '' : `Week ${w.week}: ${w.theme}\n`}${w.posts.map((p) => `  ${String(p.no).padStart(3, '0')}  ${DAY[p.day].padEnd(10)} ${KIND[p.format].padEnd(18)} ${p.title}`).join('\n')}`).join('\n\n')}

HOW TO POST ONE
1. Find the number. The pictures or video come first, and the .txt beside them is the caption.
2. A carousel is several pictures with -1, -2, -3 at the end. Post them together, in that order.
3. A video's -cover.jpg is its thumbnail. Its -picture.jpg is for places that don't take video, like Bluesky or Pinterest.

GOOD TO KNOW
${AI_NOTE}
- Prices are in dollars and are examples.${posts.some((p) => p.src?.length) ? ' Sources for every study are at the end of the caption.' : ''}
${posts.some((p) => p.promo) ? `- These posts sell something of yours, and TikTok wants to be told. If you post by hand there, switch on its setting for promoting something and choose "Your brand". The app does it for you.\n` : ''}- To load all of these into the app at once: open Queue, press Import / export, and choose this zip under Add a content pack. They wait in the queue until you post them. pack.json is the list the app reads.
`);
writeFileSync(`${root}/000-video-scripts.txt`, list.filter((p) => p.script).map((p) => `${dated ? long(p.date) : String(p.no).padStart(3, '0')}  ${p.title}  (${Math.round(p.seconds)} seconds)\n\n${p.script.join('\n')}\n`).join('\n----------------------------------------\n\n'));
rmSync(to, { force: true });
execFileSync('zip', ['-0', '-q', '-r', '-X', to, name], { cwd: tmp });
rmSync(tmp, { recursive: true, force: true });
console.log(`${basename(to)}: ${list.length} posts, ${(statSync(to).size / 1048576).toFixed(1)} MB`);
