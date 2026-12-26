/** Contact sheets for checking pages by eye: node sheet.mjs <file> <outdir> [week-day ...] */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parse } from './lib/parse.mjs';
import { launch, studio, stills, SLIDE } from './lib/browser.mjs';
import { dress, pages } from './lib/pictures.mjs';
const [file, out, ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const posts = dress(parse(readFileSync(file, 'utf8'), file).flatMap((w) => w.posts), file).filter((p) => !only.length || only.includes(p.day) || only.includes(String(p.no)));
const b = await launch();
await Promise.all([0, 1, 2].map(async (w) => {
  const st = await studio(b, SLIDE);
  for (const p of posts.filter((_, i) => i % 3 === w)) {
    const { images, info } = await stills(st, { ...p, scenes: pages(p) });
    const files = images.map((im, i) => { const f = `${out}/${p.no}-${i + 1}.jpg`; writeFileSync(f, im); return f; });
    execFileSync('montage', [...files, '-tile', '5x', '-geometry', '432x540+8+8', '-background', '#777', `${out}/${p.no}-sheet.jpg`]);
    console.log(p.no, p.title, info.map((x) => `${x.type}:${x.k}/${x.fill}`).join(' '), st.errors.join('; '));
  }
}));
await b.close();
