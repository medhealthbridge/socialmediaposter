/** The words that go with a long video: YouTube's boxes, the captions file, and a script to read from. */
import { plain } from '../lib/parse.mjs';

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const clock = (s) => { const t = Math.floor(s); return t >= 3600 ? `${Math.floor(t / 3600)}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}` : `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (d) => { const [, m, n] = d.split('-').map(Number); return `${MONTH[m - 1]} ${n}`; };
const day = (d) => { const [y, m, n] = d.split('-').map(Number); return `Sunday, ${MONTH[m - 1]} ${n}, ${y}`; };
/** Workbook page of fix n: three pages come before the first one. */
export const bookPages = (v) => v.book.map((n) => n + 3);

export function description(v, tl) {
  return [
    v.about,
    'Free workbook, 52 small fixes: [PUT YOUR LINK HERE]\n' + `This video goes with page${v.book.length > 1 ? 's' : ''} ${bookPages(v).join(', ')}.${v.no === 9 ? '\nThe finished spreadsheet: [PUT YOUR LINK HERE]' : ''}`,
    `CHAPTERS\n${tl.chapters.map((c) => `${clock(c.t)} ${plain(c.title)}`).join('\n')}`,
    `COPY AND PASTE\nChange anything in [brackets].\n\n${v.copy.map((c) => `${c.name}:\n${c.text}`).join('\n\n')}`,
    v.src.length ? `SOURCES\n${v.src.join('\n')}` : '',
    'Rosa, Ben and Omar are made up, and the prices are examples. If you’d rather have any of this set up for you, send me a message.',
  ].filter(Boolean).join('\n\n');
}

export function youtube(v, tl) {
  const d = description(v, tl), line = '-'.repeat(48);
  return `VIDEO ${v.no}   for ${day(v.date)}   ${clock(tl.duration)} long

TITLE (${v.title.length} of 100 characters)
${v.title}

${line}
DESCRIPTION (${d.length} of 5,000 characters)

${d}

${line}
TAGS (${v.keys.join(',').length} of 500 characters)
${v.keys.join(', ')}

${line}
FIRST COMMENT, TO PIN
${v.pin}

${line}
WHEN YOU UPLOAD
1. In the description, put your links where it says [PUT YOUR LINK HERE].
2. Upload video.mp4, then add thumbnail.jpg.
3. "Made for kids": no.
4. AI or altered content: say yes. The voice and the photos of things were made with AI. YouTube only insists on a yes for things that look like they really happened, and nothing here does, but its rules don't mention computer voices, and it says a yes doesn't limit who sees a video or what it can earn. (https://support.google.com/youtube/answer/14328491)
5. Under Subtitles, upload captions.srt (choose "with timing").
6. End screen: the last ${Math.min(20, Math.round(tl.duration - tl.scenes.at(-1).start))} seconds leave the right side free for a "next video" box.
7. Choose Schedule and pick the date at the top of this page. You can upload several in one sitting and give each its own date.
8. When it's live, post the first comment and pin it.
`;
}

/** Everything the review page shows about a video. */
export const facts = (v, tl) => ({
  n: v.no, d: short(v.date), len: clock(tl.duration).replace(/^0/, ''), t: v.title, desc: description(v, tl), tags: v.keys.join(', '), pin: v.pin,
  ch: v.chapters.map((c) => ({ t: plain(c.title), you: c.you || '', film: c.film || '', p: c.scenes.map((s) => s.voice) })),
});

/** Two short lines at a time, cut where the sentence breathes. */
export function srt(tl) {
  const cues = []; let g = [];
  const text = (ws) => ws.map((w) => w.w).join(' '), flush = () => { if (g.length) cues.push(g); g = []; };
  for (const sc of tl.scenes) {
    const words = sc.caps || sc.words;
    for (const [i, w] of words.entries()) {
      if (g.length && text([...g, w]).length > 78) flush();
      g.push(w);
      const next = words[i + 1];
      if (!next || (/[.!?…]["”]?$/.test(w.w) && text(g).length > 24) || (/[,;:]["”]?$/.test(w.w) && text(g).length > 58)) flush();
    }
    flush();
  }
  const stamp = (s) => { const ms = Math.round(s * 1000); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`; };
  const wrap = (s) => { if (s.length <= 42) return s; const mid = s.length / 2; let best = -1; for (let i = s.indexOf(' '); i > 0; i = s.indexOf(' ', i + 1)) if (best < 0 || Math.abs(i - mid) < Math.abs(best - mid)) best = i; return `${s.slice(0, best)}\n${s.slice(best + 1)}`; };
  return `${cues.map((c, i) => { const s = c[0].s, stop = Math.max(c.at(-1).e + 0.15, s + 0.9), e = Math.min(stop, (cues[i + 1]?.[0].s ?? Infinity) - 0.02); return `${i + 1}\n${stamp(s)} --> ${stamp(e)}\n${wrap(text(c))}`; }).join('\n\n')}\n`;
}

/** For recording it yourself: what to say on each page, with the places to add something of your own. */
export function script(v, tl) {
  let n = 0;
  return `VIDEO ${v.no}: ${v.title}
${tl ? `About ${Math.round(tl.duration / 60)} minutes` : ''}

HOW TO RECORD IT IN YOUR OWN VOICE
1. Read it out loud once. If there's a line you'd never say, change it here and in source.txt, so the captions match your words.
2. Record the whole thing on your phone, in one go, in a quiet room. Leave a second of silence between pages.
3. If you trip over a line, stop, breathe, and say the whole line again. The bad try gets cut out.
4. Where it says YOUR TURN, tell a short story of your own. The picture waits until you finish. Or skip it.
5. Give Claude the recording and source.txt, and ask for this video in your own voice.
The number in front of each part is the number of its picture. WORTH FILMING is only an idea, if you want to add a clip of your own later.

${v.chapters.map((c) => `==== ${c.title} ====\n\n${c.scenes.map((s) => { n++; return `[${pad(n)}]  ${s.voice.join('\n      ')}`; }).join('\n\n')}${c.you ? `\n\n      YOUR TURN: ${c.you}` : ''}${c.film ? `\n\n      WORTH FILMING: ${c.film}` : ''}`).join('\n\n\n')}
`;
}
