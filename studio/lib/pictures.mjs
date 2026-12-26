/**
 * Which cut-out object goes with which post. Beside a file of posts there can be a pictures.txt, one line a post:
 *   number | note in red pen | what the picture shows | words for the cover
 * and a pictures/ folder with the objects that pictures/cut.py made. "=12" in place of what it shows borrows
 * the object of line 12. A post without a line, or whose object isn't there, looks as it did before.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function ideas(file) {
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('//')).map((l) => {
    const [no, note = '', what = '', words = ''] = l.split('|').map((x) => x.trim());
    return { no, note, what, words };
  });
}
export const fileOf = (no) => (/^\d+$/.test(no) ? String(no).padStart(4, '0') : String(no));

/** Give each post its picture: where it is, how big, which parts of it are empty, and what is written beside it. */
export function dress(posts, file) {
  const folder = dirname(resolve(file)), list = join(folder, 'pictures.txt');
  if (!existsSync(list)) return posts;
  const by = new Map(ideas(list).map((x) => [x.no, x]));
  for (const p of posts) {
    const q = by.get(String(p.no)); if (!q) continue;
    const from = q.what.startsWith('=') ? by.get(q.what.slice(1).trim()) : q, f = from && join(folder, 'pictures', fileOf(from.no));
    if (!f || !existsSync(`${f}.webp`)) continue;
    const { w, h, map, whole } = JSON.parse(readFileSync(`${f}.json`, 'utf8')); // whole: true for something whose lower end matters, so a close-up never cuts it off
    p.pic = { src: pathToFileURL(`${f}.webp`).href, w, h, map, ...(whole && { whole }), note: q.note, shows: from.what, words: q.words, id: createHash('sha1').update(readFileSync(`${f}.webp`)).digest('hex').slice(0, 12) };
  }
  return posts;
}

const HEADLINE = ['say', 'cta', 'big'];
/** A video that opens with a chat or a list gets a cover in front of it: a few words and the picture, torn off once they've been read. */
export const cover = (p) => (p.pic && p.format === 'video' && !HEADLINE.includes(p.scenes[0].type) ? { type: 'say', heading: p.pic.words || p.title, rows: [], stamp: '', cover: true } : null);

/** The pages as they are drawn: the picture on the first, with its note, and once more on a last page that is only words. */
export function pages(p) {
  const front = cover(p), list = [...(front ? [front] : []), ...p.scenes].map((s) => ({ ...s }));
  if (!p.pic) return list;
  list[0].pic = p.pic;
  if (list.length > 2 && HEADLINE.slice(0, 2).includes(list.at(-1).type)) list.at(-1).pic = { ...p.pic, note: '' };
  // a page in the middle with only a few words on it gets a close-up: the first one faces the other way, the next one the same way as the cover
  list.slice(1, -1).filter((s) => HEADLINE.includes(s.type)).forEach((s, k) => { s.pic = { ...p.pic, note: '', close: k + 1 }; });
  return list;
}

/** What someone who can't see the picture is told about it. */
export const told = (pic) => `The picture: ${pic.shows[0].toLowerCase()}${pic.shows.slice(1)}.${pic.note ? ` Written beside it in red pen: “${pic.note.replace(/ \/ /g, ' ')}”.` : ''}`;
