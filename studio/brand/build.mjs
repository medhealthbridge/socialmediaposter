/**
 * The pictures a new page needs on day one: a profile picture, banners, and the small mark YouTube puts on videos.
 *   node brand/build.mjs --name "Your Page" --word page --line "What it's about, in one line" --out out/brand
 * name: what the page is called. word: two to five letters for the round picture. line: what follows the name on a banner.
 * With --pictures a.webp,b.webp,c.webp,d.webp the banners show those cut-out objects, like the covers of the posts: the first two
 * beside the name, the last two at the far ends, where only wide screens see them. --face a.webp@0.44,0.2,1.5 makes a second round
 * picture of one of them, close up: the point to put in the middle (from its left and top edge) and how many times the picture's width it is.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from '../lib/browser.mjs';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const name = opt('name', 'Your Page'), word = opt('word', 'page'), line = opt('line', 'What it’s about, in one line'), out = opt('out', 'out/brand'), local = (f) => pathToFileURL(resolve(f)).href, pictures = opt('pictures', '').split(',').filter(Boolean).map(local), face = opt('face', '');
const PAPER = ['#FFE15A', '#FFB8CB', '#F7F9FC', '#BFE5C4', '#F7B733'], INK = '#1C2FB0', RED = '#E2231A';
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = new URL('../page/index.html', import.meta.url);

/** Makes the small things as big as the room beside the words allows, and shows fewer of them beside a long name. */
const FIT = `const band = document.querySelector('.band'); if (band) { const words = band.firstChild, bits = band.querySelector('.bits'); if (bits) { const room = band.clientWidth - words.offsetWidth - words.offsetHeight * 0.34;
  const big = () => Math.min(1.25, room / (bits.offsetWidth + 12), band.clientHeight / bits.offsetHeight);
  while (big() < 0.72 && bits.children.length > 1) bits.lastChild.remove();
  bits.style.zoom = big(); } }`;
/** Objects of about the same size in a row, as large as the room beside the words allows, their feet on one line. */
const ROW = `const row = document.querySelector('.row'); if (row) { const band = document.querySelector('.band'), from = band.offsetLeft + band.firstChild.offsetWidth + Number(row.dataset.gap) * 1.6, to = band.offsetLeft + band.clientWidth;
  const foot = Number(row.dataset.foot), top = Number(row.dataset.top), gap = Number(row.dataset.gap), all = [...row.children].map((e) => ({ e, r: e.naturalWidth / e.naturalHeight }));
  let s; for (;;) { const wide = all.reduce((n, q) => n + Math.sqrt(q.r), 0); s = Math.min((to - from - gap * (all.length - 1)) / wide, ...all.map((q) => (foot - top) * Math.sqrt(q.r))); if (s > (foot - top) * 0.62 || all.length < 2) break; all.pop().e.remove(); }
  const wide = all.reduce((n, q) => n + s * Math.sqrt(q.r), 0) + gap * (all.length - 1); let x = to - wide;
  for (const q of all) { const w = s * Math.sqrt(q.r), h = s / Math.sqrt(q.r); Object.assign(q.e.style, { left: x + 'px', top: foot - h + 'px', width: w + 'px', height: h + 'px' }); x += w + gap; }
  for (const e of document.querySelectorAll('.wing')) { const r = e.naturalWidth / e.naturalHeight, w = Math.min(Number(e.dataset.most), (foot - top) * r); Object.assign(e.style, { left: e.dataset.at - w / 2 + 'px', top: foot - w / r + 'px', width: w + 'px', height: w / r + 'px' }); } }`;
/** A line drawn with the red pen under whatever has data-pen, put in after the words have found their place. */
const PEN = `for (const e of document.querySelectorAll('[data-pen]')) { const r = e.getBoundingClientRect(), s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), t = Number(e.dataset.pen) || r.height * 0.07;
  s.setAttribute('style', 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none');
  const y = r.bottom - r.height * (e.dataset.up || 0.02), a = r.left - r.height * 0.05, w = r.width + r.height * 0.1;
  s.innerHTML = '<path fill="none" stroke="${RED}" stroke-linecap="round" stroke-width="' + t + '" d="M' + a + ' ' + (y + t * 0.6) + ' C' + (a + w * 0.3) + ' ' + (y - t * 0.7) + ' ' + (a + w * 0.62) + ' ' + (y + t * 1.1) + ' ' + (a + w) + ' ' + (y - t * 0.3) + '"/>';
  document.body.append(s); }`;

const CSS = `*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;background:${PAPER[0]}}body{position:relative;overflow:hidden;color:${INK};font-family:Archivo;font-weight:800;font-stretch:75%}
.mark{position:absolute;inset:0;display:grid;place-items:center}.mark b{line-height:1;letter-spacing:-.02em;font-weight:850}
.band{position:absolute;display:flex;align-items:center;justify-content:space-between}
h1{line-height:.92;letter-spacing:-.012em;white-space:nowrap}
p{font-weight:640;font-stretch:88%;line-height:1.14;letter-spacing:0;text-wrap:balance}
.perf{position:absolute;left:0;right:0;background:radial-gradient(circle at center,#1c2fb03d 0 42%,transparent 46%) 0 0/var(--d) var(--d) repeat-x;height:var(--d)}
.stack{position:absolute;left:0;right:0}.stack i{display:block;border-top:var(--l) solid #1c2fb07a}
.shelf{position:absolute;left:0;right:0;bottom:0;background:${PAPER[1]}}.row img,.wing{position:absolute;filter:drop-shadow(var(--s) calc(var(--s)*.6) 0 #1c2fb03d)}
.bits{display:flex;align-items:center;flex:none}.bits>*{flex:none}
.msg{max-width:none;background:#fff;border:.07em solid;border-radius:.8em .8em .8em .14em;padding:.42em .62em .46em;font-weight:560;font-stretch:100%;line-height:1.1;white-space:nowrap}
.msg.me{background:${INK};color:#fff;border-color:${INK};border-radius:.8em .8em .14em .8em;margin:.34em 0 0 auto;width:fit-content}
.slip{background:#fff;border:.05em solid;transform:rotate(-2deg);font-family:Pen;font-weight:400;font-stretch:100%;line-height:1}
.slip div{display:flex;justify-content:space-between;gap:1em;padding:.24em .42em .16em;border-top:.03em solid #1c2fb066}.slip div:first-child{border:0}
.slip b{font-weight:400;color:${RED}}
.board{text-align:center;position:relative}.board svg{display:block;margin:0 auto -.06em}
.board div{background:${RED};color:#fff;border-radius:.14em;padding:.3em .5em .34em;box-shadow:inset 0 0 0 .07em ${RED},inset 0 0 0 .1em #fff;line-height:1}`;

/** Words on the left, three small things from the posts on the right, all inside the part no app cuts off. */
function banner({ w, h, x, y, bw, bh, k, bits = 3, edge = 10, top = y, foot = y + bh, wings = null }) {
  const stripes = (from, n) => Array.from({ length: n }, (_, i) => `<i style="height:${edge}px;background:${PAPER[(from + i) % 5]}"></i>`).join('');
  const art = [
    `<div style="font-size:${46 * k}px"><div class="msg">How much?</div><div class="msg me">Hi Mia! It’s $45.</div></div>`,
    `<div class="board" style="font-size:${64 * k}px"><svg width="${150 * k}" height="${58 * k}" viewBox="0 0 150 58" fill="none" stroke="${INK}" stroke-width="3"><path d="M8 58L75 8L142 58"/><circle cx="75" cy="8" r="5" fill="${INK}"/></svg><div>Open</div></div>`,
    `<div class="slip" style="font-size:${58 * k}px"><div><span>Owed</span><span>$340</span></div><div><span>Paid</span><b data-pen="${5 * k}" data-up=".16">$340</b></div></div>`,
  ].slice(0, bits).join('');
  const shelf = h - foot + (foot - top) * 0.17, img = (f, more = '') => `<img src="${f}" alt="" ${more}>`, row = pictures.length ? `<div class="shelf" style="height:${shelf}px"></div><div style="--s:${13 * k}px"><div class="row" data-top="${top}" data-foot="${foot}" data-gap="${34 * k}">${pictures.slice(0, 2).map((f) => img(f)).join('')}</div>${wings ? pictures.slice(2, 4).map((f, i) => img(f, `class="wing" data-at="${wings[i]}" data-most="${wings[2]}"`)).join('') : ''}</div>` : '';
  if (row) { bh = h - shelf - top - 20 * k; y = top; } // the words stay above the shelf
  return `<div class="perf" style="top:${Math.min(edge, 30)}px;--d:${Math.round(18 * k)}px"></div>${row}<div class="stack" style="bottom:0;--l:${Math.max(2, 3 * k)}px">${stripes(row ? 2 : 1, 5)}</div>
<div class="band" style="left:${x}px;top:${y}px;width:${bw}px;height:${bh}px"><div style="flex:none"><h1 style="font-size:${150 * k}px">${esc(name).replace(/(\S+)$/, '<span data-pen="' + 9 * k + '" data-up=".08">$1</span>')}</h1><p style="font-size:${40 * k}px;margin-top:${26 * k}px;max-width:${660 * k}px">${esc(line)}</p></div>${row ? '' : `<div class="bits" style="gap:${34 * k}px">${art}</div>`}</div>`;
}
const portrait = (size) => { const [f, at = '0.5,0.5,1'] = face.split('@'), [x, y, z] = at.split(',').map(Number); return `<img src="${local(f)}" alt="" style="position:absolute;left:50%;top:50%;width:${size * z}px;transform:translate(${-x * 100}%,${-y * 100}%);filter:drop-shadow(${size * 0.024}px ${size * 0.014}px 0 #1c2fb03d)">`; };
const mark = (size, k) => `<div class="mark"><b style="font-size:${size * k}px" data-pen="${size * 0.05}" data-up=".04">${esc(word)}</b></div>`;
const fit = word.length <= 3 ? 0.5 : 1.55 / word.length;

/** x, y, bw, bh: the part every device shows. Phones cut the sides off a Facebook cover, TVs show all of a YouTube one, and X and LinkedIn put your round picture over the bottom left corner. */
const files = {
  'profile-picture.png': [1024, 1024, mark(1024, fit)],
  ...(face && { 'profile-picture-2.png': [1024, 1024, portrait(1024)] }),
  'youtube-small-mark.png': [150, 150, mark(150, fit)],
  'youtube-banner.png': [2560, 1440, banner({ w: 2560, h: 1440, x: 507, y: 508, bw: 1546, bh: 423, k: 1.06, edge: 66, top: 520, foot: 902, wings: [190, 2370, 320] })],
  'facebook-cover.png': [1702, 630, banner({ w: 1702, h: 630, x: 316, y: 90, bw: 1070, bh: 380, k: 0.74, edge: 13, top: 120, foot: 540, wings: [158, 1544, 250] })],
  'x-header.png': [1500, 500, banner({ w: 1500, h: 500, x: 110, y: 70, bw: 1290, bh: 260, k: 0.82, edge: 10, top: 80, foot: 420 })],
  'linkedin-cover.png': [1584, 396, banner({ w: 1584, h: 396, x: 330, y: 52, bw: 1180, bh: 260, k: 0.75, edge: 8, top: 40, foot: 338 })],
};
mkdirSync(out, { recursive: true });
const b = await launch(), p = await b.newPage();
for (const [f, [w, h, html]] of Object.entries(files)) {
  await p.setViewportSize({ width: w, height: h });
  await p.goto(page.href);
  await p.evaluate(async ([css, body, pen]) => {
    document.body.innerHTML = body; const s = document.createElement('style'); s.textContent = css; document.head.append(s);
    await Promise.all([document.fonts.load('800 80px Archivo'), document.fonts.load('80px Pen')]); await document.fonts.ready;
    await Promise.all([...document.images].map((im) => im.decode()));
    new Function(pen)();
  }, [CSS, html, `${FIT}${ROW}${PEN}`]);
  const spill = await p.evaluate(() => { const band = document.querySelector('.band'); if (!band) return 0; const r = band.getBoundingClientRect(); return Math.round(Math.max(0, ...[...band.querySelectorAll('*')].map((e) => { const q = e.getBoundingClientRect(); return Math.max(r.left - q.left, q.right - r.right, r.top - q.top, q.bottom - r.bottom); }))); });
  writeFileSync(`${out}/${f}`, await p.screenshot());
  console.log(`${f} ${w}×${h}${spill > 1 ? `, ${spill}px outside the safe part` : ''}`);
}
await b.close();
