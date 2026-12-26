/**
 * Draws every page and measures it: words that run past the inside edge of their box, and words
 * that sit on top of other words. Both are easy to miss by eye in a few hundred pages.
 *   node measure.mjs <content.txt ...>
 */
import { readFileSync } from 'node:fs';
import { parse } from './lib/parse.mjs';
import { launch, studio, SLIDE, TALL } from './lib/browser.mjs';

const posts = process.argv.slice(2).flatMap((f) => parse(readFileSync(f, 'utf8'), f)).flatMap((w) => w.posts);
const NEAR = 2, UNDER = 16; // the handwriting leans over its margin by a pixel or two, and big letters have empty space under them

function measure([near, under]) {
  const out = [], sheet = document.querySelector('.sheet'), walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT), lines = [];
  for (let n; (n = walk.nextNode());) {
    if (!n.data.trim()) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 2), words = n.data.trim().slice(0, 40);
    if (!rects.length) continue;
    for (const r of rects) lines.push({ words, left: r.left, right: r.right, top: r.top + r.height * 0.17, bottom: r.bottom - r.height * 0.17 });
    // The nearest thing around the words that a reader would see as a box.
    let box = n.parentElement;
    for (; box !== sheet && !box.classList.contains('content'); box = box.parentElement) {
      const s = getComputedStyle(box);
      if (s.display !== 'inline' && (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderRightWidth) > 0)) break;
    }
    const s = getComputedStyle(box), b = box.getBoundingClientRect();
    const over = Math.max(...rects.map((r) => r.right)) - (b.right - (parseFloat(s.paddingRight) || 0) - (parseFloat(s.borderRightWidth) || 0));
    if (over > near + 1) out.push(`"${words}" runs ${Math.round(over)}px past its margin`);
    if (Math.max(...rects.map((r) => r.bottom)) > b.bottom + under) out.push(`"${words}" hangs out of the bottom of its box`);
  }
  lines.forEach((a, i) => lines.slice(i + 1).forEach((c) => {
    const x = Math.min(a.right, c.right) - Math.max(a.left, c.left), y = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
    if (x > 3 && y > 2) out.push(`"${a.words}" is on top of "${c.words}"`);
  }));
  return out;
}

const browser = await launch(), found = [];
let pages = 0;
for (const [size, list] of [[TALL, posts.filter((p) => p.format === 'video')], [SLIDE, posts.filter((p) => p.format !== 'video')]]) {
  const st = await studio(browser, size);
  await st.page.addStyleTag({ content: '*{transform:none!important}' }); // tilted paper would measure crooked
  for (const p of list) for (const [i, scene] of p.scenes.entries()) {
    await st.load({ no: p.no, offset: i, pages: p.scenes.length, scenes: [structuredClone(scene)] });
    for (const x of await st.page.evaluate(measure, [NEAR, UNDER])) found.push(`#${p.no} page ${i + 1}: ${x}`);
    pages++;
  }
  await st.close();
}
await browser.close();
console.log(`${pages} pages measured. ${found.length ? `Look at (${found.length}):\n${found.join('\n')}` : 'Nothing sticks out.'}`);
process.exitCode = found.length ? 1 : 0;
