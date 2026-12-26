/** Checks everything a reader or a network would trip over. node lint.mjs <content.txt ...> */
import { readFileSync } from 'node:fs';
import { parse, texts, plain, DAYS } from './lib/parse.mjs';

const files = process.argv.slice(2);
const weeks = files.flatMap((f) => parse(readFileSync(f, 'utf8'), f));
const posts = weeks.flatMap((w) => w.posts);
const bad = [], note = [];
const say = (list, p, msg) => list.push(`${p.file?.split('/').pop() ?? ''}:${p.line ?? ''} #${p.no ?? ''} ${msg}`);
const len = (s) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length;
const FORMAT = { mon: 'video', tue: 'slides', wed: 'video', thu: 'text', fri: 'slides', sat: 'video', sun: 'card' };
const FILLER = /\b(game.?chang\w*|unlock\w*|elevat(e|ing)|fast-paced|div(e|ing) (in|into|deep)|revolutioni\w+|leverag\w+|seamless\w*|supercharg\w*|skyrocket\w*|effortless\w*|cutting.edge|next level|secret sauce|let that sink in|here's the thing|the truth is|at the end of the day|it's not about|no-brainer|crush(ing)? it|10x|delve\w*|robust|streamlin\w+|holistic|synergy|empower\w*|studies show|research shows|experts say|guaranteed)\b/i;
// One kind of English throughout, the one the narrator speaks.
const BRITISH = /\b((?:flav|neighb|fav|col|behavi|hon|rum|lab|hum|harb|parl)our\w*|tyres?|(?:real|apolog|organ|recogn|critic|custom|emphas|summar|special|minim|maxim|prior)is(?:e|es|ed|ing)|cent(?:re|res)|cancell(?:ed|ing)|travell\w+|practis\w+|grey|programmes?|maths|car park|queues?|the till|adverts?|cheques?|whilst|mum|rubbish|fortnight|half past|tick(?:s|ed|ing)?|chopping board|gets? round|pick-up|twenty to|ten to (?:one|two|three|four|five|six|seven|eight|nine|ten)|\d{1,2}(?:st|nd|rd|th)? (?:January|February|March|April|May|June|July|August|September|October|November|December))\b/i;
const ROWS = new Set(['chat', 'receipt', 'list', 'steps', 'vs', 'times', 'note', 'search', 'prompt', 'tags', 'review', 'phone', 'form', 'bars']);
const money = (s) => { const m = /^-?\s*[$₱]\s?([\d,]+(?:\.\d+)?)$/.exec(String(s).trim()); return m ? Number(m[1].replace(/,/g, '')) * (String(s).trim().startsWith('-') ? -1 : 1) : null; };

const titles = new Map(), lines = new Map();
for (const w of weeks) {
  if (!w.posts.every((p) => p.date) && w.posts.map((p) => p.day).join() !== DAYS.join()) say(bad, { file: files.find((f) => f), no: `week ${w.week}` }, `has ${w.posts.map((p) => p.day).join(' ')}`);
}
for (const p of posts) {
  const t = texts(p);
  if (p.date) { if (DAYS[(new Date(`${p.date}T12:00Z`).getUTCDay() + 6) % 7] !== p.day) say(bad, p, `${p.date} isn't a ${p.day}`); } else if (FORMAT[p.day] !== p.format) say(bad, p, `${p.day} should be ${FORMAT[p.day]}, is ${p.format}`);
  if (len(p.title) > 70) say(bad, p, `title is ${len(p.title)} characters`);
  const key = p.title.toLowerCase(); if (titles.has(key)) say(bad, p, `same title as #${titles.get(key)}`); titles.set(key, p.no);
  if (!p.take) say(bad, p, 'no take');
  if (len(t.short) > 280) say(bad, p, `short version is ${len(t.short)}/280`);
  if (len(t.caption) > 2200) say(bad, p, `caption is ${len(t.caption)}/2200`);
  if (len(p.caption) < 120) say(bad, p, `caption is only ${len(p.caption)} characters`);
  if (p.tags.length < 3 || p.tags.length > 5) say(bad, p, `${p.tags.length} tags`);
  if (new Set(p.tags).size !== p.tags.length) say(bad, p, 'a tag twice');
  const n = p.scenes.length;
  if (p.format === 'video' && (n < 3 || n > 8)) say(bad, p, `${n} scenes`);
  if (p.format === 'slides' && (n < 5 || n > 9)) say(bad, p, `${n} slides`);
  if (['text', 'card'].includes(p.format) && n !== 1) say(bad, p, `${n} pictures`);
  let words = 0;
  for (const s of p.scenes) {
    if (p.format === 'video') {
      if (!s.voice.length) say(bad, p, `[${s.type}] has no narration`);
      words += s.voice.join(' ').split(/\s+/).length;
      const rows = s.rows.filter((r) => !r.gap).length;
      if (ROWS.has(s.type) && rows && ![rows, rows + 1].includes(s.voice.length)) say(bad, p, `[${s.type}] line ${s.line}: ${rows} rows but ${s.voice.length} spoken parts`);
    }
    if (s.type === 'receipt') {
      const parts = s.rows.filter((r) => !r.total).map((r) => money(r.amount)), tot = s.rows.find((r) => r.total);
      if (tot && parts.every((x) => x !== null) && money(tot.amount) !== null && Math.abs(parts.reduce((a, b) => a + b, 0) - money(tot.amount)) > 0.001) say(bad, p, `receipt adds up to ${parts.reduce((a, b) => a + b, 0)}, says ${tot.amount}`);
    }
    if (s.type === 'week') { const L = s.rows.filter((r) => r.day).map((r) => r.slots?.length); if (new Set(L).size !== 1) say(bad, p, `appointment book has uneven days (${L})`); }
    if (s.type === 'sheet' && new Set(s.rows.map((r) => r.cells.length)).size !== 1) say(bad, p, 'table rows have different lengths');
    const seen = [s.heading, ...s.rows.flatMap((r) => Object.values(r)).filter((x) => typeof x === 'string')].join(' ');
    if (/[^\u0000-\u024F\u2010-\u2027\u20A0-\u20BF\u2122\u2212]/.test(seen)) say(bad, p, `[${s.type}] has a character the page font lacks: ${seen.match(/[^\u0000-\u024F\u2010-\u2027\u20A0-\u20BF\u2122\u2212]/)[0]}`);
  }
  if (p.format === 'video' && (words < 45 || words > 115)) say(words > 135 || words < 38 ? bad : note, p, `${words} spoken words`);
  const everything = [p.title, p.take, p.caption, ...p.scenes.flatMap((s) => [s.heading, ...s.voice, ...s.rows.flatMap((r) => Object.values(r).flat())])].filter((x) => typeof x === 'string');
  for (const x of everything) {
    const f = /words that give AI away/.test(p.title) ? null : FILLER.exec(x); if (f) say(bad, p, `filler: "${f[0]}"`); // that post is about the words themselves
    const brit = BRITISH.exec(x); if (brit) say(bad, p, `British: "${brit[0]}"`);
    if (/[—–]/.test(x)) say(bad, p, `long dash: ${x.slice(0, 50)}`);
    if (/\b(\w+) \1\b/i.test(x) && !/\b(that that|had had|bye bye|knock knock|so so|very very)\b/i.test(x)) say(note, p, `repeated word: ${/\b(\w+) \1\b/i.exec(x)[0]}`);
  }
  if (/\b(\d+)\s?%/.test([p.caption, p.take].join(' ')) && !p.src && !/example|say you|if you|suppose|off\b|deposit|tip|discount|commission|raise|half|markup|margin|fee/i.test(p.caption)) say(note, p, 'a percentage without a source');
  for (const s of new Set([p.take, ...p.caption.split(/\n+/).flatMap((x) => x.split(/(?<=[.!?])\s+/))].map((x) => plain(x).trim().toLowerCase()).filter((x) => x.split(' ').length >= 7))) {
    if (lines.has(s) && lines.get(s) !== p.no) say(note, p, `same sentence as #${lines.get(s)}: ${s.slice(0, 70)}`); lines.set(s, p.no);
  }
}
const count = (f) => posts.filter((p) => p.format === f).length;
console.log(`${weeks.length} weeks, ${posts.length} posts: ${count('video')} videos, ${count('slides')} carousels (${posts.filter((p) => p.format === 'slides').reduce((a, p) => a + p.scenes.length, 0)} slides), ${count('text')} text, ${count('card')} cards`);
if (note.length) console.log(`\nLook at (${note.length}):\n${note.join('\n')}`);
if (bad.length) { console.log(`\nFix (${bad.length}):\n${bad.join('\n')}`); process.exitCode = 1; } else console.log('Nothing to fix.');
