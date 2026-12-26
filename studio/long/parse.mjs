/**
 * Reads the plain-text format the long videos are written in.
 *
 *   # 3 | 2027-03-07 | money | Title                    a video: number, date, music, title
 *   thumb: They *still* owe you                          words on the thumbnail
 *   art: [receipt]                                       the picture beside them, then its rows, one per art: line
 *   weeks: 9, 29, 8        book: 9, 29, 8                which posts and workbook pages go with it
 *   about: ...  keys: a, b  pin: first comment           for the description
 *   copy: 3 days before | Hi [name]! ...                 texts people can paste, in the description
 *   src: Where a figure comes from
 *   @ Chapter title
 *   [scene] ...  rows  v: ...  stamp: ...                exactly as in the posts (lib/parse.mjs)
 *   intro: said before the first row of a time card, search, price list or bar chart (their extra part comes last otherwise)
 *   you: what to add in your own words                   film: a shot worth taking
 */
import { row, SCENES } from '../lib/parse.mjs';

const split = (s) => s.split(/\s*\|\s*/).map((x) => x.trim());
const nums = (s) => s.split(/[\s,]+/).filter(Boolean).map(Number);

export function parseLong(text, file = 'long') {
  const videos = []; let v = null, ch = null, sc = null;
  text.replace(/\r\n/g, '\n').split('\n').forEach((raw, i) => {
    const line = raw.trim(), at = `${file}:${i + 1}`, fail = (m) => { throw new Error(`${at}: ${m}`); };
    let m;
    if (!line || line.startsWith('//')) return;
    if ((m = /^#\s+(\d+)\s*\|\s*(\d{4}-\d\d-\d\d)\s*\|\s*([\w-]+)\s*\|\s*(.+)$/.exec(line))) {
      v = { no: Number(m[1]), date: m[2], pillar: m[3], title: m[4], thumb: '', art: null, weeks: [], book: [], about: '', keys: [], pin: '', src: [], copy: [], chapters: [], file, line: i + 1 };
      videos.push(v); ch = sc = null; return;
    }
    if (!v) fail(`text before the first video: ${line.slice(0, 40)}`);
    if ((m = /^@\s+(.+)$/.exec(line))) { ch = { title: m[1], scenes: [], you: '', film: '' }; v.chapters.push(ch); sc = null; return; }
    if (!ch) {
      if (!(m = /^(thumb|art|weeks|book|about|keys|pin|src|copy):\s*(.+)$/.exec(line))) fail(`not something a video starts with: ${line.slice(0, 40)}`);
      const [, k, x] = m;
      if (k === 'weeks' || k === 'book') v[k] = nums(x);
      else if (k === 'keys') v.keys = x.split(/\s*,\s*/);
      else if (k === 'src') v.src.push(x);
      else if (k === 'copy') { const [name, ...t] = split(x); v.copy.push({ name, text: t.join(' | ') }); }
      else if (k === 'art') {
        const a = /^\[(\w+)\]\s*(.*)$/.exec(x);
        if (a) v.art = { type: a[1], heading: a[2], rows: [], voice: [], stamp: '' };
        else if (/^stamp:/.test(x)) v.art.stamp = x.slice(6).trim();
        else v.art.rows.push(row(v.art.type, x, at));
      } else v[k] = x;
      return;
    }
    if ((m = /^\[(\w+)\]\s*(.*)$/.exec(line))) {
      if (!SCENES.includes(m[1])) fail(`unknown scene "${m[1]}"`);
      sc = { type: m[1], heading: m[2].trim(), rows: [], voice: [], stamp: '', line: i + 1 }; ch.scenes.push(sc); return;
    }
    if ((m = /^(you|film):\s*(.+)$/.exec(line))) { ch[m[1]] = m[2]; return; }
    if (!sc) fail(`text outside a scene: ${line.slice(0, 40)}`);
    if ((m = /^intro:\s*(.+)$/.exec(line))) { sc.intro = m[1]; return; }
    if ((m = /^v:\s*(.+)$/.exec(line))) { sc.voice = [...(sc.intro ? [sc.intro] : []), ...split(m[1])]; return; }
    if ((m = /^stamp:\s*(.+)$/.exec(line))) { sc.stamp = m[1]; return; }
    try { sc.rows.push(row(sc.type, line, at)); } catch (e) { fail(e.message.replace(/^.*?: /, '')); }
  });
  return videos;
}
