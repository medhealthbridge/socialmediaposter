/**
 * One zip for each finished long video: the video, its thumbnail and captions, the texts for YouTube, every page as a
 * picture, and the script it was made from, so it can be made again.
 *   node long/pack.mjs <long-*.txt ...> --out out/long --to packs [--only 1,4]
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, copyFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseLong } from './parse.mjs';
import { furnish, sign } from './plan.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const out = opt('out', 'out/long'), to = resolve(opt('to', 'packs')), only = opt('only', '').split(',').filter(Boolean);
/** "How to plan next year on one page" becomes how-to-plan-next-year-on-one-page: whole words, and none left hanging at the end. */
function slug(s) {
  let name = '';
  for (const w of s.toLowerCase().replace(/[’'"“”]/g, '').split(/[^a-z0-9]+/).filter(Boolean)) { if (`${name}-${w}`.length > 64) break; name += name ? `-${w}` : w; }
  return name.replace(/(-(a|an|and|by|for|in|it|its|of|on|or|so|the|to|with|without|your|\d+))+$/, '');
}
let bad = 0;
for (const file of args) {
  const text = readFileSync(file, 'utf8'), lines = text.split('\n'), all = parseLong(text, file.split('/').pop()).map((v) => furnish(v, file));
  for (const [i, v] of all.entries()) {
    if (only.length && !only.includes(String(v.no))) continue;
    const d = `${out}/${String(v.no).padStart(4, '0')}`, name = `youtube-${String(v.no).padStart(2, '0')}-${slug(v.title)}`, tmp = `${to}/.${name}`, root = `${tmp}/${name}`;
    const done = existsSync(`${d}/done`) ? JSON.parse(readFileSync(`${d}/done`, 'utf8')) : {};
    if (done.sig !== sign(v)) { console.error(`#${v.no} isn't rendered yet, or has changed since`); bad++; continue; }
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(`${root}/pages`, { recursive: true });
    for (const f of ['video.mp4', 'thumbnail.jpg', 'captions.srt', 'youtube.txt', 'script.txt']) copyFileSync(`${d}/${f}`, `${root}/${f}`);
    for (const f of readdirSync(`${d}/cards`)) copyFileSync(`${d}/cards/${f}`, `${root}/pages/${f}`);
    writeFileSync(`${root}/source.txt`, `// Keep this. The video is made from it, and it's needed to change the video or put your own voice on it.\n${lines.slice(v.line - 1, all[i + 1] ? all[i + 1].line - 1 : lines.length).join('\n').trimEnd()}\n`);
    rmSync(`${to}/${name}.zip`, { force: true });
    execFileSync('zip', ['-q', '-r', '-n', '.mp4:.jpg', `${to}/${name}.zip`, name], { cwd: tmp });
    rmSync(tmp, { recursive: true, force: true });
    console.log(`${name}.zip ${(statSync(`${to}/${name}.zip`).size / 1048576).toFixed(0)} MB`);
  }
}
if (bad) process.exitCode = 1;
