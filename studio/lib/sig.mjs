/** A fingerprint of everything that decides how a post looks and sounds, so nothing stale is ever kept or packed. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { VOICE, FPS } from './timeline.mjs';

const code = ['page/index.html', 'page/style.css', 'page/scenes.js', 'lib/timeline.mjs', 'lib/browser.mjs', 'lib/pictures.mjs', 'sound.py', 'voice.py', 'music.py'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url)));
export function sig(p, handle = '') {
  const h = createHash('sha1');
  for (const c of code) h.update(c);
  return h.update(JSON.stringify([VOICE, FPS, handle, p.no, p.format, p.pillar, p.scenes.map(({ line, ...s }) => s), ...(p.pic ? [p.pic.id, p.pic.note, p.pic.words, ...(p.pic.whole ? ['whole'] : [])] : [])])).digest('hex');
}
