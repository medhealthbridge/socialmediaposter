/** Checks the long scripts for anything a viewer or YouTube would trip over. node long/check.mjs <long-*.txt ...> */
import { readFileSync } from 'node:fs';
import { parseLong } from './parse.mjs';
import { plain } from '../lib/parse.mjs';

const videos = process.argv.slice(2).flatMap((f) => parseLong(readFileSync(f, 'utf8'), f.split('/').pop()));
const bad = [], look = [];
const FILLER = /\b(game.?chang\w*|unlock\w*(?! the door)|elevat(e|ing)|fast-paced|div(e|ing) (in|into|deep)|revolutioni\w+|leverag\w+|seamless\w*|supercharg\w*|skyrocket\w*|effortless\w*|cutting.edge|next level|secret sauce|let that sink in|here's the thing|the truth is|at the end of the day|it's not about|no-brainer|crush(ing)? it|10x|delve\w*|robust|streamlin\w+|holistic|synergy|empower\w*|studies show|research shows|experts say|guaranteed|welcome back|smash|without further ado|in this video)\b/i;
const BRITISH = /\b((?:flav|neighb|fav|col|behavi|hon|rum|lab|hum|harb|parl)our\w*|tyres?|(?:real|apolog|organ|recogn|critic|custom|emphas|summar|special|minim|maxim|prior)is(?:e|es|ed|ing)|cent(?:re|res)|cancell(?:ed|ing)|travell\w+|practis\w+|grey|programmes?|maths|car park|queues?|the till|adverts?|cheques?|whilst|mum|rubbish|fortnight|(?:half|quarter|five|ten|twenty) past|(?<!(?:forty|thirty|twenty|fifty) )(?:five|quarter|twenty) to\b|tick(?:s|ed|ing)?|ten to (?:one|two|three|four|five|six|seven|eight|nine|ten)|\d{1,2}(?:st|nd|rd|th)? (?:January|February|March|April|May|June|July|August|September|October|November|December))\b/i;
const FREE = /Elevate your mornings|Indulge in|welcome back to my page|lock\w* up/; // said on purpose, as what not to write
const ROWS = new Set(['chat', 'receipt', 'list', 'steps', 'vs', 'times', 'note', 'search', 'prompt', 'tags', 'review', 'phone', 'form', 'bars', 'big', 'sign', 'sheet']);
const money = (s) => { const m = /^-?\s*[$₱]\s?([\d,]+(?:\.\d+)?)$/.exec(String(s).trim()); return m ? Number(m[1].replace(/,/g, '')) * (String(s).trim().startsWith('-') ? -1 : 1) : /^\d+$/.test(String(s).trim()) ? Number(s) : null; };
let all = 0;
for (const v of videos) {
  const say = (l, m, s) => l.push(`#${v.no}${s?.line ? ` line ${s.line}` : ''}: ${m}`);
  const scenes = v.chapters.flatMap((c) => c.scenes), words = scenes.flatMap((s) => s.voice).join(' ').split(/\s+/).length;
  all += words;
  if (v.title.length > 70) say(bad, `title is ${v.title.length} characters`);
  if (!v.thumb || plain(v.thumb).split(/\s+/).length > 6) say(bad, `thumbnail has ${plain(v.thumb).split(/\s+/).length} words`);
  if (!v.art) say(bad, 'no thumbnail picture');
  if (v.chapters.length < 5) say(bad, `${v.chapters.length} chapters`);
  if (v.keys.join(',').length > 480) say(bad, 'tags are over 480 characters');
  for (const x of [v.title, v.about, ...v.keys, ...v.copy.flatMap((c) => [c.name, c.text]), ...v.chapters.map((c) => c.title), ...[v.src].flat().map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))]) if (/[<>]/.test(x)) say(bad, `YouTube refuses < and > in a title or description: ${x.slice(0, 70)}`);
  if (!v.pin || !v.about || !v.copy.length) say(bad, 'no pinned comment, summary or texts to copy');
  if (v.chapters.filter((c) => c.you).length !== 1) say(bad, `${v.chapters.filter((c) => c.you).length} places for your own words`);
  if (!v.chapters.some((c) => c.film)) say(look, 'nothing to film');
  if (words < 900 || words > 1800) say(look, `${words} words`);
  if (new Date(`${v.date}T12:00:00Z`).getUTCDay() !== 0) say(bad, `${v.date} is not a Sunday`);
  v.chapters.forEach((c) => { const n = c.scenes.flatMap((s) => s.voice).join(' ').split(/\s+/).length; if (n < 35) say(bad, `chapter "${c.title}" has ${n} words, under ten seconds`); if (c.title.length > 60) say(bad, `chapter title too long: ${c.title}`); });
  for (const s of [...scenes, v.art].filter(Boolean)) {
    const rows = s.rows.filter((r) => !r.gap).length - (s.type === 'sheet' ? 1 : 0);
    if (s !== v.art) {
      if (!s.voice.length) say(bad, `[${s.type}] says nothing`, s);
      if (ROWS.has(s.type) && rows > 0 && ![rows, rows + 1].includes(s.voice.length)) say(bad, `[${s.type}] ${rows} rows, ${s.voice.length} spoken parts`, s);
      if (!ROWS.has(s.type) && s.type !== 'week' && s.voice.length > 1) say(bad, `[${s.type}] has ${s.voice.length} spoken parts but nothing to show them on`, s);
      if (['tags', 'search', 'bars', 'times'].includes(s.type) && s.voice.length === rows + 1 && !s.intro && /^(so|and|but)?\W*(here|let|you don't|a woman|if )/i.test(s.voice[0])) say(look, `[${s.type}] should "${s.voice[0].slice(0, 40)}" be an intro: line?`, s);
      const n = s.voice.join(' ').split(/\s+/).length;
      if (n > 78) say(look, `[${s.type}] stays up for ${n} words`, s);
    }
    if (s.type === 'receipt') { const p = s.rows.filter((r) => !r.total).map((r) => money(r.amount)), t = s.rows.find((r) => r.total); if (t && p.every((x) => x !== null) && money(t.amount) !== null && p.reduce((a, b) => a + b, 0) !== money(t.amount)) say(look, `receipt adds up to ${p.reduce((a, b) => a + b, 0)}, says ${t.amount}`, s); }
    if (s.type === 'week' && new Set(s.rows.filter((r) => r.day).map((r) => r.slots?.length)).size !== 1) say(bad, 'uneven week', s);
    if (s.type === 'sheet' && new Set(s.rows.map((r) => r.cells.length)).size !== 1) say(bad, `table rows of ${s.rows.map((r) => r.cells.length)} cells`, s);
    const seen = [s.heading, ...s.rows.flatMap((r) => Object.values(r).flat())].filter((x) => typeof x === 'string').join(' '), odd = /[^\u0000-\u024F\u2010-\u2027\u20A0-\u20BF\u2122\u2212]/u.exec(seen);
    if (odd) say(bad, `the page font has no ${odd[0]}`, s);
  }
  const text = [v.title, v.thumb, v.about, v.pin, ...v.keys, ...v.copy.flatMap((c) => [c.name, c.text]), ...v.chapters.flatMap((c) => [c.title, c.you, c.film, ...c.scenes.flatMap((s) => [s.heading, ...s.voice, ...s.rows.flatMap((r) => Object.values(r).flat())])])].filter((x) => typeof x === 'string');
  for (const x of text) {
    if (!FREE.test(x)) { const f = FILLER.exec(x); if (f) say(bad, `filler "${f[0]}" in: ${x.slice(0, 60)}`); }
    const b = BRITISH.exec(x); if (b) say(bad, `British "${b[0]}" in: ${x.slice(0, 70)}`);
    if (/[—–]/.test(x)) say(bad, `long dash: ${x.slice(0, 50)}`);
    const r = /\b(\w+) \1\b/i.exec(x); if (r && !/that that|had had|so so/i.test(r[0])) say(look, `repeated word "${r[0]}"`);
  }
  console.log(`#${v.no} ${v.date} ${String(words).padStart(5)} words, about ${(words / 158).toFixed(1)} min, ${v.chapters.length} chapters, ${scenes.length} pages  ${v.title}`);
}
console.log(`${videos.length} videos, ${all} words`);
if (look.length) console.log(`\nLook at (${look.length}):\n${look.join('\n')}`);
if (bad.length) { console.log(`\nFix (${bad.length}):\n${bad.join('\n')}`); process.exitCode = 1; } else console.log('\nNothing to fix.');
