/** What the long-video tools agree on: the voice and its pauses, the pages in order, and the fingerprint of a finished video. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dress } from '../lib/pictures.mjs';

export const VOICE = { name: 'af_heart', speed: 0.95 }, PAUSE = { sentence: 0.17, point: 0.42 }, TAG = `-p${PAUSE.sentence * 100}-${PAUSE.point * 100}`;
export const key = (segments) => createHash('sha1').update(JSON.stringify([VOICE, segments])).digest('hex').slice(0, 16);

/** Every page of a video in order, each knowing its chapter. */
export const pages = (v) => v.chapters.flatMap((c, i) => c.scenes.map((s, j) => ({ ...s, tab: c.title, chapter: i, opens: j === 0, endpage: i === v.chapters.length - 1 && j === c.scenes.length - 1 })));

/** Objects from pictures.txt: line L3 goes on the thumbnail and the opening of video 3, line L3/5 beside the words on its fifth page. */
export function furnish(v, file) {
  const find = (no) => dress([{ no }], file)[0].pic; let n = 0;
  v.pic = find(`L${v.no}`);
  for (const c of v.chapters) for (const s of c.scenes) { const pic = find(`L${v.no}/${++n}`); if (pic) s.pic = { ...pic, note: '', close: 2 }; }
  return v;
}

const code = ['../page/style.css', '../page/scenes.js', '../lib/browser.mjs', '../lib/pictures.mjs', '../sound.py', '../voice.py', '../music.py', 'render.mjs', 'plan.mjs', 'breathe.py', 'figures.mjs'].map((f) => readFileSync(new URL(f, import.meta.url)));
/** Changes whenever anything that decides how the video looks or sounds changes. mine: the folder of your own recording. */
export function sign(v, mine = '') {
  const h = createHash('sha1');
  for (const c of code) h.update(c);
  if (mine) h.update(readFileSync(`${mine}/heard.json`));
  return h.update(JSON.stringify([v.no, v.pillar, v.thumb, v.art, v.pic?.id, pages(v).map(({ line, pic, ...s }) => [s, pic?.id, pic?.whole])])).digest('hex');
}
