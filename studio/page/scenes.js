/**
 * Draws one page of the receipt book per scene and can show the whole thing at any moment
 * in time. Nothing here runs on its own clock: seek(t) puts every element where it belongs
 * at second t, so the same frame always comes out the same.
 */
(() => {
  const stage = document.getElementById('stage');
  const PAPER = ['#FFE15A', '#FFB8CB', '#F7F9FC', '#BFE5C4', '#F7B733'];
  const TEAR = 0.42;
  let anims = [], events = [], rnd = Math.random, still = true, quiet = 0;

  // ---------- small helpers
  const el = (tag, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const DATE = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) (?=\d{1,2}\b)/g;
  const nice = (s) => (/=[A-Z]+\(/.test(s) ? esc(s) : esc(s).replace(/(\S)'(?=\S)/g, '$1’').replace(/(^|[\s(“])"(?=\S)/g, '$1“').replace(/"/g, '”').replace(/'/g, '’')
    .replace(DATE, '$1\u00a0').replace(/(\d) (?=[ap]m\b)/g, '$1\u00a0')); // June 2 and 3 pm stay on one line
  const seeded = (n) => () => { n |= 0; n = (n + 0x6D2B79F5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ease = { out: (p) => 1 - (1 - p) ** 3, in: (p) => p ** 2.4, lin: (p) => p, back: (p) => 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2 };

  /** fn(eased progress) from second t for d seconds. d = 0 switches it on. */
  const at = (t, d, fn, e = 'out') => anims.push({ t, d, fn, e: ease[e], last: null, on: leaf, pen: inking });
  let leaf = 0, inking = false; // which page is being built, and whether it's the red pen that's moving
  const ink = (fn) => { inking = true; fn(); inking = false; };
  const sound = (t, k) => { if (!still && t > 0 && t >= quiet) events.push({ t: Math.round(t * 1000) / 1000, k }); };
  const show = (e, t) => at(t, 0, (p) => { e.style.visibility = p ? 'visible' : 'hidden'; });
  const pop = (e, t, from = 0.86, k = 'tap') => { show(e, t); sound(t, k); if (t > 0) at(t, 0.2, (p) => { e.style.transform = `scale(${from + (1 - from) * p})`; }, 'back'); };
  const write = (e, t, d = 0.34) => { if (t <= 0) return; ink(() => writing(e, t, d)); };
  const writing = (e, t, d) => { show(e, t); sound(t, 'write'); at(t, d, (p) => { e.style.clipPath = p >= 1 ? 'none' : `inset(-20% ${100 - 100 * p}% -30% -5%)`; }, 'lin'); };
  const draw = (path, t, d = 0.26) => {
    if (t <= 0) return;
    const len = Math.ceil(path.getTotalLength()) + 2;
    path.style.strokeDasharray = `${len} ${len}`;
    ink(() => at(t, d, (p) => { path.style.strokeDashoffset = String(len * (1 - p)); path.style.visibility = p > 0 ? 'visible' : 'hidden'; }, 'out'));
  };

  // ---------- red pen
  const NS = 'http://www.w3.org/2000/svg';
  const jit = (a) => (rnd() - 0.5) * 2 * a;
  const strokes = {
    under: (x, y, w, h) => { const b = y + h * 0.99; return `M${x - 4} ${b + jit(3)} C${x + w * 0.3} ${b - 7 + jit(4)} ${x + w * 0.62} ${b + 8 + jit(4)} ${x + w + 8} ${b - 3 + jit(5)}`; },
    strike: (x, y, w, h) => { const m = y + h * 0.56; return `M${x - 8} ${m + 6 + jit(4)} C${x + w * 0.35} ${m - 6 + jit(4)} ${x + w * 0.7} ${m + 5 + jit(4)} ${x + w + 10} ${m - 5 + jit(5)}`; },
    circle: (x, y, w, h) => {
      const cx = x + w / 2, cy = y + h / 2, rx = w / 2 + Math.min(30, 16 + w * 0.04), ry = h / 2 + 12, pts = [];
      for (let i = 0; i <= 26; i++) { const a = -2.1 + (i / 26) * 6.95, g = 1 + 0.045 * (i / 26) + jit(0.008); pts.push([cx + Math.cos(a) * rx * g, cy + Math.sin(a) * ry * g * 1.02]); }
      return curve(pts);
    },
    tick: (x, y, w, h) => `M${x + w * 0.16} ${y + h * 0.5} L${x + w * 0.42} ${y + h * 0.84} L${x + w * 1.16} ${y - h * 0.3}`,
    cross: (x, y, w, h) => `M${x + w * 0.16} ${y + h * 0.16} L${x + w * 0.84} ${y + h * 0.84} M${x + w * 0.84} ${y + h * 0.14} L${x + w * 0.16} ${y + h * 0.86}`,
  };
  function curve(p) {
    let d = `M${p[0][0]} ${p[0][1]}`;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c;
      d += ` C${b[0] + (c[0] - a[0]) / 6} ${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6} ${c[1] - (e[1] - b[1]) / 6} ${c[0]} ${c[1]}`;
    }
    return d;
  }
  /** Marks are drawn over the finished layout, so they are queued until the page has settled. */
  let marks = [];
  const mark = (target, kind, t, width = 0) => marks.push({ target, kind, t, width });
  function inkMarks(sheet) {
    const host = sheet.querySelector('.content'), o = host.getBoundingClientRect();
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'pen'); svg.setAttribute('width', o.width); svg.setAttribute('height', o.height);
    host.append(svg);
    for (const m of marks) {
      const rects = [m.target].flat().flatMap((e) => [...e.getClientRects()]).filter((r) => r.width > 4);
      const lines = [];
      for (const r of rects) { const l = lines.find((q) => Math.abs(q.y - r.y) < r.height * 0.5); if (l) { const x2 = Math.max(l.x + l.w, r.right); l.x = Math.min(l.x, r.x); l.w = x2 - l.x; } else lines.push({ x: r.x, y: r.y, w: r.width, h: r.height }); }
      const kind = m.kind === 'circle' && lines.length > 1 ? 'under' : m.kind;
      lines.forEach((r, i) => {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', strokes[kind](r.x - o.x, r.y - o.y, r.w, r.h));
        p.setAttribute('stroke-width', m.width || Math.max(8, Math.min(16, r.h * 0.1)));
        svg.append(p);
        const when = m.t > 0 ? m.t + i * 0.16 : m.t;
        draw(p, when); sound(when, kind === 'tick' || kind === 'cross' ? kind : 'pen');
      });
    }
    marks = [];
  }

  /**
   * "*under* ^circle^ ~strike~" to markup. One .w per spoken word, punctuation included, so a word
   * can arrive when it is said and a full stop never starts a line. Marked parts share a data-g.
   */
  let groups = 0;
  function rich(text) {
    const kinds = { '*': 'under', '^': 'circle', '~': 'strike' }, out = [];
    text = text.replace(/([*^])(an?|the) ([^*^]+)\1/g, '$2 $1$3$1');
    let word = null;
    for (const part of text.split(/(\*[^*]+\*|\^[^^]+\^|~[^~]+~)/).filter(Boolean)) {
      const kind = part.length > 2 && part.at(-1) === part[0] ? kinds[part[0]] : undefined, g = kind ? ++groups : 0;
      for (const bit of (kind ? part.slice(1, -1) : part).split(/(\s+)/).filter(Boolean)) {
        if (/^\s+$/.test(bit)) { word = null; out.push(' '); continue; }
        if (!word) { word = []; out.push(word); }
        word.push(kind ? `<span data-pen="${kind}" data-g="${g}">${nice(bit)}</span>` : nice(bit));
      }
    }
    const html = out.map((w) => (w === ' ' ? w : `<span class="w">${w.join('')}</span>`)), bare = out.map((w) => (w === ' ' ? '' : w.join('').replace(/<[^>]+>/g, '')));
    for (let i = 0; i + 2 < html.length; i++) if (/^\W?\d[\d:]*$/.test(bare[i]) && /^[ap]m\b/.test(bare[i + 2])) { html[i] = `<span class="keep">${html[i]}`; html[i + 2] += '</span>'; }
    return html.join('');
  }
  /** The marked phrases inside a node, each as the list of pieces it is made of. */
  const phrases = (node) => { const m = new Map(); for (const e of node.querySelectorAll('[data-pen]')) m.set(e.dataset.g, [...(m.get(e.dataset.g) || []), e]); return [...m.values()]; };
  const starPath = 'M12 1.6l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.7l-6.4 3.5L7 14.100l-5.300-5 7.200-.9z';
  let starNo = 0; // every star names its own fill: one shared with a page that's hidden comes out empty
  const stars = (n) => `<span class="star">${[1, 2, 3, 4, 5].map((i) => { const f = Math.max(0, Math.min(1, n - i + 1)); const id = `star${++starNo}`; return `<svg viewBox="0 0 24 24"><defs><linearGradient id="${id}"><stop offset="${f}" stop-color="currentColor"/><stop offset="${f}" stop-color="transparent"/></linearGradient></defs><path d="${starPath}" fill="url(#${id})" stroke="currentColor" stroke-width="1.700"/></svg>`; }).join('')}</span>`;

  // ---------- timing of rows inside a scene
  const MARKS_LAST = new Set(['tags', 'search', 'bars', 'times', 'week']);
  function times(sc, n) {
    if (still) return { row: Array(n).fill(-1), last: -1 };
    const g = sc.segs || [], s = sc.start, e = sc.end, closing = MARKS_LAST.has(sc.type) && !sc.intro; // an extra part either opens the page or sets off the red pen
    let row;
    if (g.length === n) row = g.slice();
    else if (g.length === n + 1) row = closing ? g.slice(0, n) : g.slice(1);
    else { const a = s + 0.35, b = Math.max(a, e - 1.2); row = Array.from({ length: n }, (_, i) => a + (b - a) * (n === 1 ? 0 : i / (n - 1))); }
    if (sc.first) row[0] = -1;
    const last = closing && g.length === n + 1 ? g[n] : Math.max(row[n - 1] + 0.45, e - 1.3);
    return { row, last };
  }

  // ---------- the scenes
  const build = {
    chat(sc, b) {
      const box = el('div', 'chat'); b.append(box);
      const msgs = sc.rows.filter((r) => !r.gap), T = times(sc, msgs.length);
      let k = 0;
      for (const r of sc.rows) {
        if (r.gap) { const g = el('div', 'gap', `<span>${nice(r.text)}</span>`); box.append(g); show(g, still ? -1 : k < msgs.length ? T.row[k] - 0.32 : Math.min(sc.end - 1.1, (T.row[k - 1] > 0 ? T.row[k - 1] : sc.start) + 1.4)); continue; }
        const m = el('div', `msg ${r.dir}`, `${r.time ? `<time>${esc(r.time)}</time>` : ''}${nice(r.text)}`);
        box.append(m); pop(m, T.row[k++], 0.86, 'pop');
      }
    },
    receipt(sc, b) {
      const s = el('div', 'slip', '<div class="hd"><span>Description</span><span>Amount</span></div>'); b.append(s);
      const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => {
        const l = el('div', `ln${r.total ? ' tot' : ''}`), a = el('span', r.total ? '' : 'hand', r.total ? `<b>${nice(r.label)}</b>` : nice(r.label)), v = el('span', 'hand', nice(r.amount));
        l.append(a, v); s.append(l);
        if (!r.total) write(a, T.row[i]);
        write(v, T.row[i] > 0 ? T.row[i] + 0.22 : -1);
        if (r.total) mark(v, 'under', T.row[i] > 0 ? T.row[i] + 0.6 : -1, 9);
      });
    },
    list(sc, b) {
      const box = el('div', 'rows'); b.append(box);
      const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => {
        const l = el('div', 'li', `<span class="box"></span><span class="tx">${rich(r.text)}</span>`); box.append(l);
        if (!still || r.done) mark(l.firstChild, 'tick', sc.first && i === 0 ? 0.5 : T.row[i] > 0 ? T.row[i] + 0.16 : -1, 12);
      });
    },
    steps(sc, b) {
      const box = el('div', 'rows'); b.append(box);
      const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => {
        const l = el('div', 'li', `<span class="num">${i + 1}</span><span class="tx">${rich(r.text)}${r.small ? `<small>${nice(r.small)}</small>` : ''}</span>`);
        box.append(l); show(l, T.row[i]);
      });
    },
    vs(sc, b) {
      const box = el('div', 'vs'); b.append(box);
      const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => {
        const v = el('div', `vb${r.good ? ' good' : ''}`, `${r.label ? `<b>${nice(r.label)}</b>` : ''}<span class="tx">${nice(r.text)}</span>`);
        box.append(v); pop(v, T.row[i], 0.94);
        if (!r.good) mark(v.querySelector('.tx'), 'strike', T.row[i + 1] > 0 ? T.row[i + 1] - 0.3 : T.row[i] > 0 ? T.row[i] + 1 : -1, 9);
      });
    },
    times(sc, b) {
      const T = times(sc, sc.rows.length), size = Math.min(2.35, 17 / Math.max(...sc.rows.map((r) => r.time.length)));
      sc.rows.forEach((r, i) => { const l = el('div', `tm${r.hot ? ' hot' : ''}`, `<span>${nice(r.label)}</span><b>${nice(r.time)}</b>`); b.append(l); const v = l.lastChild; v.style.fontSize = `${size}em`; if (T.row[i] > 0) pop(v, T.row[i], 1.35); if (r.hot) mark(v, 'circle', still ? -1 : T.last, 10); });
    },
    week(sc, b) {
      const days = sc.rows.filter((r) => r.day), n = Math.max(...days.map((d) => d.slots.length));
      const g = el('div', 'wk'); g.style.gridTemplateColumns = `repeat(${days.length},1fr)`; b.append(g);
      days.forEach((d) => g.append(el('div', 'd', esc(d.day))));
      const xs = [], fix = [];
      for (let i = 0; i < n; i++) for (const d of days) {
        const c = d.slots[i] || '.', e = el('div', `c${c === '#' ? ' on' : c === 'x' ? ' miss' : c === '+' ? ' fix' : ''}`); g.append(e);
        if (c === 'x') xs.push(e); if (c === '+') fix.push(e);
      }
      const g1 = sc.segs?.[1] ?? sc.start + 1, g2 = sc.segs?.[2] ?? sc.end - 1.2;
      xs.forEach((e, i) => mark(e, 'cross', still ? -1 : g1 + i * 0.16, 10));
      fix.forEach((e, i) => { if (!still) pop(e, (xs.length ? g2 : g1) + i * 0.14, 0.5); });
      const key = sc.rows.find((r) => r.key);
      if (key) { const k = el('div', 'wkkey'); b.append(k); for (const s of key.key) { const [c, ...w] = s.split(' '); const i = el('span', '', `<i class="${c === '#' ? 'on' : c === '+' ? 'fix' : ''}"></i>${nice(w.join(' '))}`); k.append(i); if (c === 'x') mark(i.firstChild, 'cross', -1, 6); } }
    },
    big(sc, b) { const T = times(sc, sc.rows.length); sc.rows.forEach((r, i) => { const l = el('div', 'bigl', rich(r.text)); b.append(l); if (!sc.first) show(l, T.row[i]); }); },
    say() {}, cta() {},
    note(sc, b) { const s = el('div', 'note'); b.append(s); const T = times(sc, sc.rows.length); sc.rows.forEach((r, i) => { const l = /^_+$/.test(r.text) ? el('div', 'hand blank', '&nbsp;') : el('div', 'hand', nice(r.text)); s.append(l); write(l, T.row[i], 0.5); }); },
    search(sc, b) {
      b.append(el('div', 'sb', `<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="M15.500 15.500L22 22"/></svg>${nice(sc.query || '')}`));
      const box = el('div', 'sr'); b.append(box); const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => {
        const l = el('div', '', `<div class="nm"><span>${nice(r.name)}</span></div>${r.rating ? `<div class="rt">${r.rating.toFixed(1)} ${stars(r.rating)} ${r.count ? `(${esc(r.count)})` : ''}</div>` : ''}${r.note ? `<div class="nt">${nice(r.note)}</div>` : ''}`);
        box.append(l); show(l, T.row[i]); if (r.pick) mark(l.querySelector('.nm span'), 'circle', T.last, 9);
      });
    },
    prompt(sc, b) {
      const box = el('div', 'pr'); b.append(box); const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => { const l = el('div', r.who, `<b>${r.who === 'you' ? 'You say' : 'It answers'}</b>${nice(r.text)}`); box.append(l); pop(l, T.row[i], 0.96, 'pop'); });
    },
    sheet(sc, b) {
      const t = el('table'); b.append(t); const T = times(sc, sc.rows.length - 1);
      sc.rows.forEach((r, i) => { const tr = el('tr', r.hot ? 'hot' : '', r.cells.map((c) => (i ? `<td>${nice(c)}</td>` : `<th>${nice(c)}</th>`)).join('')); t.append(tr); if (i) [...tr.children].forEach((td) => { const s = el('span', '', td.innerHTML); s.style.display = 'inline-block'; td.replaceChildren(s); show(s, T.row[i - 1]); }); });
    },
    tags(sc, b) {
      const box = el('div', 'tg'); b.append(box); const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => { const l = el('div', 'tag', `<div class="t"><span>${nice(r.name)}</span><span class="p">${nice(r.price)}</span></div>${r.text ? `<div class="x">${nice(r.text)}</div>` : ''}`); box.append(l); pop(l, T.row[i], 0.94); if (r.pick) mark(l.querySelector('.p'), 'circle', T.last, 10); });
    },
    review(sc, b) {
      const T = times(sc, sc.rows.length);
      sc.rows.forEach((r, i) => { const l = r.reply ? el('div', 'rv re', `<b>Your reply</b>${nice(r.text)}`) : el('div', 'rv', `${stars(r.stars)}<div class="nm">${nice(r.name)}</div>${nice(r.text)}`); b.append(l); if (!r.reply && i) l.style.marginTop = 'calc(24px*var(--k))'; pop(l, T.row[i], 0.95); });
    },
    sign(sc, b) {
      b.classList.add('door');
      b.innerHTML = '<svg class="str" viewBox="0 0 880 150" preserveAspectRatio="none"><path d="M150 150L440 14L730 150" fill="none" stroke="currentColor" stroke-width="6" vector-effect="non-scaling-stroke"/></svg><svg class="str" viewBox="0 0 880 150" preserveAspectRatio="xMidYMin meet"><circle cx="440" cy="14" r="13" fill="currentColor"/></svg>';
      const p = el('div', 'plate', [sc.heading, ...sc.rows.map((r) => r.text)].map((x) => `<div>${nice(x)}</div>`).join('')); b.append(p);
      const wide = stage.classList.contains('wide');
      if (wide && !still) { const T = times(sc, sc.rows.length); sc.rows.forEach((r, i) => pop(p.children[i + 1], sc.segs?.[i + 1] ?? T.row[i], 0.8)); }
      if (!still && (!sc.first || wide)) { b.style.transformOrigin = '50% 0'; const s = sc.start; at(s, 1.1, (e, ) => { b.style.transform = `rotate(${Math.sin(e * 11) * 5 * (1 - e)}deg)`; }, 'lin'); }
    },
    phone(sc, b) { const box = el('div', 'nf'); b.append(box); const T = times(sc, sc.rows.length); sc.rows.forEach((r, i) => { const l = el('div', '', `<b>${nice(r.name)}<span>${nice(r.time)}</span></b>${nice(r.text)}`); box.append(l); pop(l, T.row[i], 0.9, 'pop'); }); },
    form(sc, b) { const f = el('div', 'fm'); b.append(f); const T = times(sc, sc.rows.length); sc.rows.forEach((r, i) => { const l = el('div', '', `<label>${nice(r.label)}</label>`), v = el('span', 'hand', nice(r.value) || '&nbsp;'); l.append(v); f.append(l); if (r.value) write(v, T.row[i], 0.4); }); },
    bars(sc, b) {
      const box = el('div', 'br'); b.append(box); const T = times(sc, sc.rows.length), max = Math.max(...sc.rows.map((r) => r.value));
      sc.rows.forEach((r, i) => {
        const l = el('div', r.hot ? 'hot' : '', `<div class="l">${nice(r.label)}</div><div class="q"><div class="b"></div><strong>${nice(r.show)}</strong></div>`); box.append(l);
        // Lengths share what is left beside the widest figure, so they always stay in proportion.
        const bar = l.querySelector('.b'), full = r.value / max, set = (p) => { bar.style.width = `max(8px, calc((100% - var(--lab, 38%)) * ${full * p}))`; };
        set(1);
        if (T.row[i] > 0) { show(l, T.row[i]); at(T.row[i], 0.5, set); }
      });
    },
  };

  // ---------- one page
  function page(spec, sc, i) {
    const sheet = el('section', 'sheet');
    quiet = i ? sc.start - 0.01 : 0; // a page still covered by another makes no sound
    sheet.dataset.type = sc.type;
    const paper = (j) => PAPER[(spec.no - 1 + (spec.papers ? spec.papers[j] : j)) % PAPER.length], wide = spec.W > spec.H;
    sheet.style.setProperty('--paper', paper(i));
    sheet.style.zIndex = String(900 - i);
    sheet.append(el('div', 'perf'), el('div', 'no', `N<sup>o</sup>${esc(spec.label ?? String(spec.no).padStart(4, '0'))}`));
    if (sc.tab || spec.handle) sheet.append(el('div', 'handle', nice(sc.tab || spec.handle)));
    const st = el('div', 'stack');
    for (let j = i + 1; j < Math.min(spec.pages, wide ? i + 7 : Infinity); j++) { const s = el('i'); s.style.setProperty('--c', paper(j)); st.append(s); }
    sheet.append(st);
    const c = el('div', 'content'); sheet.append(c);
    const wordy = ['say', 'cta', 'big'].includes(sc.type);
    if (sc.type === 'say' || sc.type === 'cta') c.classList.add('sayer');
    if (sc.type === 'big') c.classList.add('bigh');
    if (i === 0 && !spec.thumb) c.classList.add('cover');
    if (sc.endpage) c.classList.add('endpage');
    if (sc.type === 'search') { sc.query = sc.heading; sc.heading = ''; }
    let h = null;
    const title = spec.thumb || (sc.type !== 'sign' && sc.heading); // a thumbnail has its own words beside the picture
    if (title) {
      h = el('h1'); h.append(el('p', '', rich(title)));
      if (sc.type === 'say' || sc.type === 'cta') for (const r of sc.rows) h.append(el('p', '', rich(r.text)));
      c.append(h);
    }
    const b = el('div', 'body'); c.append(b);
    stage.append(sheet);
    build[sc.type](sc, b);
    if (!b.childNodes.length) b.remove();

    // words arrive as they are spoken; the opening page shows its headline at once, so any cover frame reads
    if (h) {
      const ws = [...h.querySelectorAll('.w')], spoken = sc.words || [], follow = !still && wordy && sc.type !== 'big' && ws.length === spoken.length;
      if (follow && !sc.first) ws.forEach((w, k) => show(w, spoken[k].s));
      const said = wide && !still && !follow && (sc.type === 'say' || sc.type === 'cta') && spoken.length ? cues(h, ws, sc) : null;
      if (said) ws.forEach((w, k) => { if (said[k] > sc.start + 0.05) show(w, said[k]); });
      for (const m of phrases(h)) {
        const k = ws.indexOf(m.at(-1).closest('.w'));
        const t = still ? -1 : said ? Math.max(said[k], sc.start) + 0.6 : follow ? spoken[k].e - 0.04 : sc.type === 'big' || !sc.first ? sc.start + 0.75 : 0.7;
        mark(m, m[0].dataset.pen, t);
      }
      if (sc.type === 'big' && !still && !sc.first) count(ws, sc);
    }
    for (const m of b.isConnected ? phrases(b) : []) mark(m, m[0].dataset.pen, still ? -1 : sc.end - 1.2);
    if (sc.stamp) {
      const host = b.isConnected ? b : c, s = el('div', 'stamp', nice(sc.stamp));
      host.append(s); if (spec.thumb) { s.style.left = '-56px'; s.style.top = 'calc(100% - .8em)'; } else { s.style.right = '6px'; s.style.top = 'calc(100% - .42em)'; } // YouTube covers a thumbnail's bottom right corner
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      sheet.dataset.stamp = '1';
      const t = still ? -1 : Math.max(sc.start + 0.9, sc.end - 1.15), rot = -8 + jit(2);
      s.style.transform = `rotate(${rot}deg)`;
      if (t > 0) { show(s, t); sound(t + 0.1, 'stamp'); at(t, 0.13, (p) => { s.style.transform = `rotate(${rot}deg) scale(${1.7 - 0.7 * p})`; }, 'in'); }
    }
    if (wide && !wordy && h && b.isConnected && (spec.thumb || !['sheet', 'week'].includes(sc.type))) c.classList.add('two'); // heading beside the page, not above it
    if (!still && !wide && !wordy && sc.words?.length) captions(sheet, sc);
    if (!still && wide && sc.words?.length) subtitles(sheet, sc, wordy ? h : null);
    if (sc.pic?.close) closeup(spec, sheet, c, sc); else if (sc.pic && !wide) stand(spec, sheet, c, sc, paper(i + 1)); else if (sc.pic) poster(spec, sheet, c, sc, paper(i + 1)); else fit(spec, sheet, c, sc);
    inkMarks(sheet);
    if (!still) {
      show(sheet, i === 0 ? -1 : sc.start);
      if (i < spec.scenes.length - 1) {
        const out = sc.end; sound(out, 'tear');
        at(out, TEAR, (p) => { sheet.style.transform = p ? `translate(${-3 * p}%,${-112 * p}%) rotate(${-7 * p}deg)` : 'none'; sheet.style.boxShadow = p ? '0 26px 60px rgba(20,30,90,.34)' : 'none'; }, 'in');
        at(out + TEAR, 0, (p) => { sheet.style.display = p ? 'none' : ''; });
      }
    }
    return sheet;
  }

  /** For a statement that sums up what is being said: when each of its sentences comes up in the voice. */
  function cues(h, ws, sc) {
    const stem = (s) => s.toLowerCase().replace(/[^a-z0-9$]/g, '').slice(0, 5), stems = (list) => new Set(list.map(stem).filter((x) => x.length > 3 || /\d/.test(x)));
    const cut = (list, text, brk) => { const out = [[]]; list.forEach((w, i) => { if (out.at(-1).length && brk?.(w, list[i - 1])) out.push([]); out.at(-1).push(w); if (/[.!?…]["”’]?$/.test(text(w))) out.push([]); }); return out.filter((g) => g.length); };
    const lines = cut(ws, (w) => w.textContent, (w, p) => w.closest('p') !== p.closest('p')), said = cut(sc.words, (w) => w.w).map((g) => ({ t: g[0].s, words: stems(g.map((w) => w.w)) }));
    let from = 0, t = sc.start; const when = new Map();
    lines.forEach((line, i) => {
      if (i) {
        const want = stems(line.map((w) => w.textContent)); let best = -1, score = 0;
        said.forEach((s, k) => { if (k < from) return; const hit = [...want].filter((x) => s.words.has(x)).length; if (hit > score) { score = hit; best = k; } });
        t = Math.min(Math.max(t + 0.7, best < 0 ? 0 : said[best].t - 0.05), sc.end - 1.6); if (best >= 0) from = best;
      }
      line.forEach((w) => when.set(w, t));
    });
    return ws.map((w) => when.get(w));
  }

  function count(ws, sc) {
    const w = ws[0], m = /^(\D*)([\d,]+(?:\.\d+)?)(.*)$/.exec(w.textContent); if (!m) return;
    const goal = Number(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length;
    at(sc.start + 0.1, 0.6, (p) => { w.textContent = m[1] + (goal * p).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[3]; });
  }

  /** The words being spoken, a phrase at a time, for anyone watching with the sound off. */
  function captions(sheet, sc) {
    const box = el('div', 'cap'); sheet.append(box);
    const groups = []; let g = [];
    for (const w of sc.words) { g.push(w); if (/[.!?…]["”]?$/.test(w.w) || g.map((x) => x.w).join(' ').length > 40 || (/[,;:]$/.test(w.w) && g.length > 3)) { groups.push(g); g = []; } }
    if (g.length) groups.push(g);
    if (groups.length > 1 && groups.at(-1).length === 1 && !/[.!?]$/.test(groups.at(-2).at(-1).w)) groups.at(-2).push(...groups.pop());
    groups.forEach((words, k) => {
      const p = el('div', '', words.map((w) => `<span class="up">${nice(w.w)}</span>`).join(' ')); box.append(p);
      const from = k ? words[0].s : sc.start, to = groups[k + 1]?.[0].s ?? sc.end + TEAR;
      at(from, 0, (v) => { p.dataset.on = v ? '1' : ''; p.style.display = p.dataset.on && !p.dataset.off ? '' : 'none'; });
      at(to, 0, (v) => { p.dataset.off = v ? '1' : ''; p.style.display = p.dataset.on && !p.dataset.off ? '' : 'none'; });
      [...p.children].forEach((s, j) => at(words[j].s, 0, (v) => { s.className = v ? '' : 'up'; }));
    });
  }

  /** The same on a widescreen page: one line at its foot, changing with each phrase, so a page that's being talked about never stands still. */
  function subtitles(sheet, sc, shown) {
    const box = el('div', 'cap'), max = sc.endpage || sc.pic ? 46 : 64; sheet.append(box);
    const len = (g) => g.map((x) => x.w).join(' ').length, lines = [[]];
    for (const w of sc.caps || sc.words) { lines.at(-1).push(w); if (/[.!?…]["”’]?$/.test(w.w)) lines.push([]); }
    // "Oh." goes with the sentence after it, or it's gone before anyone has read it
    const said = []; for (const g of lines.filter((x) => x.length)) { const p = said.at(-1); if (p && len(p) < 15 && len(p) + len(g) < max && g[0].s - p.at(-1).e < 0.9) p.push(...g); else said.push(g); }
    const plain = (w) => w.toLowerCase().replace(/[^a-z0-9$’']/g, ''), big = shown ? new Set([...shown.querySelectorAll('.w')].map((w) => plain(w.textContent))) : null;
    const groups = said.filter((g) => !big || g.filter((w) => big.has(plain(w.w))).length < g.length * 0.75) /* else it's on the page already, much larger */.flatMap((g) => split(g, max, len));
    groups.forEach((g, k) => {
      const p = el('div', '', nice(g.map((w) => w.w).join(' '))); box.append(p);
      const from = !k && g[0].s - sc.start < 0.6 ? sc.start : g[0].s, to = Math.min(groups[k + 1]?.[0].s ?? Infinity, g.at(-1).e + 1.6, sc.end + TEAR);
      at(from, 0, (v) => { p.dataset.on = v ? '1' : ''; p.style.display = p.dataset.on && !p.dataset.off ? '' : 'none'; });
      at(to, 0, (v) => { p.dataset.off = v ? '1' : ''; p.style.display = p.dataset.on && !p.dataset.off ? '' : 'none'; });
    });
  }
  /** Cut a long sentence into lines of about the same length, where a reader would take a breath. */
  function split(g, max, len) {
    const n = Math.ceil(len(g) / max); if (n < 2) return [g];
    const want = len(g) / n, cost = (i) => {
      const w = g[i - 1].w.replace("'", '’'), next = g[i].w; if (/[,;:]["”’]?$/.test(w)) return 0;
      return (/^(the|a|an|of|to|in|on|at|for|with|from|by|as|your|my|our|his|her|their|its|it’s|that’s|there’s|he’s|she’s|they’re|you’re|we’re|i’m|is|are|was|were|be|i|he|she|we|they|you|and|but|or|so|if|because|not|don’t|can’t|won’t|very|no|this|these|those|every|who|that|two|three|four|five|six|seven|eight|nine|\d+)$/i.test(w) ? 45 : 0)
        + (/^(and|but|or|so|because|that|which|who|when|while|if|then|than|where|what|how|as)$/i.test(next) ? 8 : /^(for|with|from|in|on|at|to|by|before|after|until|without|about|into)$/i.test(next) ? 14 : 30);
    };
    const best = [[0, []]];
    for (let j = 1; j <= g.length; j++) for (let i = 0; i < j; i++) { const l = len(g.slice(i, j)); if (!best[i] || l > max) continue; const c = best[i][0] + ((l - want) / 5) ** 2 + (i ? cost(i) : 0); if (!best[j] || c < best[j][0]) best[j] = [c, [...best[i][1], g.slice(i, j)]]; }
    return best[g.length]?.[1] || [g];
  }

  // ---------- a picture on the page
  /**
   * A cut-out object under the words, standing on the next sheet of the pad, with a note in red pen beside it.
   * Words and picture share the page: the words shrink, never past what a phone can show, until the picture is
   * large. It may reach up beside a short last line. Nothing is placed by hand: the picture's own map says
   * where it's empty, so it can't cover a word and the note can't cover the picture.
   */
  function stand(spec, sheet, c, sc, under) {
    const tall = spec.H > 1500, wordy = sc.type === 'say' || sc.type === 'cta', P = sc.pic, n = P.map.length, top = c.offsetTop, left = c.offsetLeft;
    const floor = tall ? (sheet.querySelector('.cap') ? 1268 : 1600) : spec.H - sheet.querySelector('.stack').offsetHeight - 46;
    const page = sheet.getBoundingClientRect(), box = (r, m = 0) => ({ l: r.left - page.left - m, t: r.top - page.top - m, r: r.right - page.left + m, b: r.bottom - page.top + m });
    const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const heads = () => [...c.querySelectorAll('h1 .w')].map((e) => box(e.getBoundingClientRect(), 24)), whole = () => [...heads(), ...[...c.querySelectorAll('.body>*,.stamp')].map((e) => box(e.getBoundingClientRect(), 30))];
    /** The lines of writing alone: something can stand in front of the empty part of a form or a list. */
    const lines = () => { const out = heads(), walk = document.createTreeWalker(c.querySelector('.body'), NodeFilter.SHOW_TEXT); for (let t; (t = walk.nextNode());) if (t.data.trim()) { const r = document.createRange(); r.selectNodeContents(t); for (const q of r.getClientRects()) if (q.width > 2) out.push(box(q, 26)); } return out; };
    const open = ['form', 'list', 'note'].includes(sc.type), words = open ? lines : whole;
    const cells = []; for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (P.map[j][k] === '#') cells.push([k, j]);
    const inked = (q, m = 0) => cells.map(([k, j]) => ({ l: q.x + (k / n) * q.w - m, t: q.y + (j / n) * q.h - m, r: q.x + ((k + 1) / n) * q.w + m, b: q.y + ((j + 1) / n) * q.h + m }));
    const size = (q) => Math.sqrt(q.w * q.h) * (cells.length / n / n) ** 0.25, scale = () => Number(sheet.dataset.k);
    const put = (z, side) => { const w = P.w * z, h = P.h * z, edge = Math.max(45, Math.min(110, (spec.W - w) / 2)); return { w, h, side, x: side < 0 ? edge : side > 0 ? spec.W - edge - w : (spec.W - w) / 2, y: floor - h }; };
    const clear = (q, texts) => q.y > top - 40 && !inked(q).some((a) => texts.some((b) => hit(a, b)));
    /** The largest it can be with its foot on the floor, on this side of the page, without touching a word. */
    const largest = (texts, side) => {
      let best = null, lo = 0.2, hi = 1; const most = Math.min((spec.W - 90) / P.w, (tall ? 1180 : 1000) / P.h);
      for (let i = 0; i < 8; i++) { const z = i ? (lo + hi) / 2 : hi, q = put(z * most, side); if (!clear(q, texts)) hi = z; else { best = q; lo = z; if (!i) break; } }
      return best;
    };
    const lean = P.side ?? (open || rnd() < 0.72 ? 1 : -1), goal = wordy ? (tall ? 640 : 520) : open ? 470 : 400, least = wordy ? (tall ? 1 : 0.88) : open && sc.type !== 'list' ? 1 : 0.86;
    /** Words on top, as large as they'd like to be, then a step smaller at a time until the picture has its share. */
    const above = () => {
      let spot = null, room = floor - top - (tall ? 380 : open ? 150 : 300); c.style.width = '';
      for (let i = 0; i < 14; i++) {
        fit(spec, sheet, c, sc, room);
        const texts = words(); let now = null;
        for (const s of open ? [lean] : [lean, 0, -lean]) { const q = largest(texts, s); if (q && (!now || size(q) > size(now) * 1.06)) now = q; }
        if (now) spot = now;
        if ((now && size(now) >= goal) || scale() <= least) break;
        room = Math.min(room, c.offsetHeight) * 0.93;
      }
      return spot;
    };
    /** Something narrow stands on the right, nearly as high as the page, with the words in a column beside it. */
    const beside = (share) => {
      const h = Math.min(floor - top - 10, tall ? 1180 : 1000) * share, w = (h * P.w) / P.h, column = spec.W - 52 - w - 34 - left;
      if (column < 400) return null;
      c.style.width = `${column}px`; fit(spec, sheet, c, sc, floor - top - (P.note ? 200 : 60));
      const q = { w, h, side: 1, x: spec.W - 52 - w, y: floor - h };
      if (new Set([...c.querySelectorAll('h1 .w')].map((e) => Math.round(e.getBoundingClientRect().top / 12))).size > 6) return null; // a column of single words is slow to read
      return clear(q, words().map((r) => ({ ...r, r: r.r - 14 }))) ? q : null;
    };
    const ways = [above, ...(wordy && P.w / P.h < 0.85 ? [1, 0.88, 0.76, 0.66].map((z) => () => beside(z)) : [])];
    const worth = (q) => (q ? Math.min(1.3, size(q) / goal) * Math.min(1, scale() / (tall ? 1.25 : 1.12)) ** 0.9 : 0);
    let way = ways[0], most = 0;
    for (const w of ways) { const v = worth(w()); if (v > most * (w === above ? 1 : 1.16)) { most = v; way = w; } }
    let spot = way();
    if (!spot) throw new Error(`No room for the picture on #${spec.no}`);

    // the note goes in the emptiest place; a picture that leaves none gives up a little of its size
    const texts = words(), all = whole(); let note = null, q = spot;
    if (P.note) for (let z = 1; z > 0.72 && !note; z -= 0.07) { q = { ...put((spot.w / P.w) * z, spot.side), side: spot.side }; if (z === 1 || way !== above) q = { ...q, x: spot.side > 0 ? spot.x + spot.w - q.w : spot.side < 0 ? spot.x : q.x }; if (clear(q, texts)) note = room4note(spec, sheet, sc, q, all, inked(q), floor, hit) || (open && z < 0.8 ? room4note(spec, sheet, sc, q, texts, inked(q), floor, hit) : null); }
    if (P.note && !note) { q = spot; note = room4note(spec, sheet, sc, q, all, inked(q), floor, hit, true); }
    if (note) spot = q; else if (P.note) sheet.dataset.nonote = '1';
    sheet.dataset.pic = String(Math.round(size(spot)));

    const shelf = el('div', 'shelf'); shelf.style.setProperty('--c', under); shelf.style.top = `${floor - Math.min(150, spot.h * 0.2)}px`;
    const pic = el('div', 'pic'), img = el('img'); img.src = P.src; pic.append(img);
    Object.assign(pic.style, { left: `${spot.x}px`, top: `${spot.y}px`, width: `${spot.w}px`, height: `${spot.h}px` });
    sheet.querySelector('.stack').before(shelf); sheet.append(pic);
    if (!still) alive(pic, sc);
    if (note) jot(spec, sheet, sc, note);
  }

  /** Close up, popping up from the bottom edge of a page that has only a few words on it. Of something tall and narrow, only the top half. */
  function closeup(spec, sheet, c, sc) {
    const P = sc.pic, foot = spec.H - sheet.querySelector('.stack').offsetHeight, top = c.offsetTop, tall = spec.H > 1500, wide = spec.W > spec.H;
    if (wide) c.style.width = '1030px'; // beside the words, not under them
    fit(spec, sheet, c, sc, wide ? undefined : foot - top - (tall ? 700 : 520));
    const room = wide ? foot - 150 : foot - top - c.offsetHeight - (tall ? 70 : 50), part = P.whole ? 1 : Math.max(0.5, Math.min(0.72, (P.w / P.h) * 0.85)), z = Math.min(room / part / P.h, (wide ? 760 : 1130) / P.w), w = P.w * z, h = P.h * z, seen = P.whole ? h : Math.min(0.92, room / h) * h;
    const frame = el('div', 'frame'), turned = P.close % 2, pic = el('div', `pic near${turned ? ' turned' : ''}`), img = el('img'); img.src = P.src; pic.append(img); frame.append(pic);
    frame.style.height = `${foot}px`;
    Object.assign(pic.style, { left: `${wide ? 1522 - w / 2 : (spec.W - w) * (w > spec.W ? 0.5 : turned ? 0.78 : 0.22)}px`, top: `${foot - seen}px`, width: `${w}px`, height: `${h}px` });
    sheet.querySelector('.stack').before(frame); sheet.dataset.pic = String(Math.round(Math.sqrt(w * seen)));
    if (still) return;
    sound(sc.start + 0.24, 'pop');
    at(sc.start + 0.17, 0.34, (p) => { pic.style.translate = `0 ${(1 - p) * (seen + 40)}px`; }, 'back');
    sway(pic, sc.start + 0.55, sc.end, 0.8);
  }

  /** A thumbnail: the picture nearly fills the right half, the words fill what is left of the page above the shelf. */
  function poster(spec, sheet, c, sc, under) {
    const P = sc.pic, z = Math.min(930 / P.h, 900 / P.w), w = P.w * z, h = P.h * z, x = spec.W - 74 - w, y = spec.H - 46 - h, top = spec.H - 46 - Math.min(170, h * 0.2);
    c.style.width = `${x - 96 - 40}px`; c.style.top = '96px';
    fit(spec, sheet, c, sc, top - 96 - 44);
    const shelf = el('div', 'shelf'); shelf.style.setProperty('--c', under); shelf.style.top = `${top}px`;
    const pic = el('div', 'pic'), img = el('img'); img.src = P.src; pic.append(img);
    Object.assign(pic.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    sheet.querySelector('.stack').before(shelf); sheet.append(pic);
    if (spec.thumb) return;
    for (const e of sheet.querySelectorAll('.no,.handle')) e.remove(); // the opening of a long video, the same as its thumbnail
    if (!still) alive(pic, sc);
  }

  /** It hops, or lands on a later page, and then moves like stop-motion: a new pose six times a second. */
  function alive(pic, sc) {
    const from = sc.first ? 0 : sc.start;
    sound(from + 0.03, 'pop');
    if (sc.first) at(0.03, 0.3, (p) => { pic.style.scale = String(1 + 0.09 * Math.sin(Math.PI * p)); }, 'lin'); else at(from, 0.22, (p) => { pic.style.scale = String(1.1 - 0.1 * p); }, 'back');
    sway(pic, from + 0.3, sc.end);
  }
  const POSES = [0, -1.1, 0.5, -0.4, 1, 0.1, -0.7, 0.8];
  function sway(pic, from, end, k = 1) { for (let i = 0, t = from; t < end + TEAR; i++, t += 1 / 6) at(t, 0, (p) => { pic.style.transform = `rotate(${k * POSES[(i + (p ? 0 : POSES.length - 1)) % POSES.length]}deg)`; }); }

  /** Where the note in red pen goes: close to the picture, on no word and no part of the picture. */
  function room4note(spec, sheet, sc, spot, texts, solid, floor, hit, loose) {
    const tall = spec.H > 1500, P = sc.pic, e = el('div', 'jot hand', nice(P.note).replace(/ \/ /g, '<br>')); sheet.append(e);
    const mid = P.at ? { x: spot.x + P.at[0] * spot.w, y: spot.y + P.at[1] * spot.h } : null, cx = spot.x + spot.w / 2, cy = spot.y + spot.h * 0.42;
    const near = (x, y) => { let b = null, d = Infinity; for (const q of solid) { const u = Math.max(q.l, Math.min(q.r, x)), v = Math.max(q.t, Math.min(q.b, y)), z = Math.hypot(u - x, v - y); if (z < d) { d = z; b = { x: u, y: v, d: z }; } } return b; };
    let best = null;
    for (const f of [1, 0.88, 0.78]) {
      e.style.fontSize = `${(tall ? 118 : 104) * f}px`;
      const w = e.offsetWidth, h = e.offsetHeight, low = Math.min(...texts.map((q) => q.t));
      for (let y = low; y + h < floor + (tall ? 60 : 14); y += 16) for (let x = 60; x + w < spec.W - 56; x += 16) {
        const r = { l: x, t: y, r: x + w, b: y + h }, air = { l: x - 18, t: y - 6, r: x + w + 18, b: y + h + 2 };
        if (texts.some((q) => hit(q, r)) || solid.some((q) => hit(q, air))) continue;
        const px = Math.max(r.l, Math.min(r.r, cx)), py = Math.max(r.t, Math.min(r.b, cy)), to = mid ? { ...mid, d: Math.hypot(mid.x - px, mid.y - py) } : near(px, py);
        const way = arrow({ x, y, w, h, to }), bare = Boolean(way && way.dots.some(([u, v]) => texts.some((q) => u > q.l && u < q.r && v > q.t && v < q.b))); // no arrow across the words
        if (bare && !loose) continue;
        const cost = (bare ? 500 : 0) + (to.d < 40 ? 30 : Math.abs(to.d - 135)) + Math.max(0, to.d - 230) * 2 + Math.abs(y + h / 2 - (spot.y + spot.h * 0.3)) * 0.35;
        if (!best || cost < best.cost) best = { cost, x, y, w, h, to, f, bare };
      }
      if (best) break;
    }
    e.remove(); return best;
  }

  /** The arrow leaves the side of the note that faces the picture, bows a little, and stops just short of it. */
  function arrow(q) {
    const bx = q.x + q.w / 2, by = q.y + q.h / 2, dx = q.to.x - bx, dy = q.to.y - by, z = Math.min(1, (q.w / 2 + 24) / Math.abs(dx || 1), (q.h / 2 + 10) / Math.abs(dy || 1));
    const a = { x: bx + dx * z, y: by + dy * z }, len = Math.hypot(q.to.x - a.x, q.to.y - a.y);
    if (len < 74) return null;
    const u = { x: (q.to.x - a.x) / len, y: (q.to.y - a.y) / len }, b = { x: q.to.x - u.x * 14, y: q.to.y - u.y * 14 }, bow = (len - 14) * 0.2 * (u.x > 0 ? 1 : -1);
    const m = { x: (a.x + b.x) / 2 + u.y * bow, y: (a.y + b.y) / 2 - u.x * bow }, dots = [];
    for (let i = 1; i < 14; i++) { const t = i / 14, k = 1 - t; dots.push([k * k * a.x + 2 * k * t * m.x + t * t * b.x, k * k * a.y + 2 * k * t * m.y + t * t * b.y]); }
    return { a, b, m, len, dots };
  }

  /** The note itself, with an arrow to the picture when it isn't right beside it. */
  function jot(spec, sheet, sc, best) {
    const tall = spec.H > 1500, e = el('div', 'jot hand', nice(sc.pic.note).replace(/ \/ /g, '<br>')); sheet.append(e);
    const turn = -4 + jit(1.5), t0 = still ? -1 : sc.start + Math.min(1, (sc.end - sc.start) * 0.3);
    Object.assign(e.style, { left: `${best.x}px`, top: `${best.y}px`, transform: `rotate(${turn}deg)`, fontSize: `${(tall ? 118 : 104) * best.f}px` });
    write(e, t0, 0.45);
    const way = best.bare ? null : arrow(best); if (!way) return;
    const { a, b, m, len } = way, ang = Math.atan2(b.y - m.y, b.x - m.x), wing = Math.min(38, len * 0.42);
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'pen'); svg.setAttribute('width', spec.W); svg.setAttribute('height', spec.H); sheet.append(svg);
    [`M${a.x} ${a.y} Q${m.x} ${m.y} ${b.x} ${b.y}`, `M${b.x - Math.cos(ang - 0.55) * wing} ${b.y - Math.sin(ang - 0.55) * wing} L${b.x} ${b.y} L${b.x - Math.cos(ang + 0.55) * wing} ${b.y - Math.sin(ang + 0.55) * wing}`].forEach((d, i) => {
      const l = document.createElementNS(NS, 'path'); l.setAttribute('d', d); l.setAttribute('stroke-width', '10'); svg.append(l);
      draw(l, t0 > 0 ? t0 + 0.5 + i * 0.2 : -1, i ? 0.14 : 0.2); if (!i) sound(t0 + 0.5, 'pen');
    });
  }

  /** Make the page fill its space without spilling: one scale for everything on it. */
  function fit(spec, sheet, c, sc, given) {
    const tall = spec.H > 1500, wide = spec.W > spec.H, wordyPage = sc.type === 'say' || sc.type === 'cta', room = given ?? (tall ? (sheet.querySelector('.cap') ? 1290 : 1450) : wide && sheet.querySelector('.cap') ? (wordyPage ? 900 : 910) : spec.H - 56 - sheet.querySelector('.stack').offsetHeight) - c.offsetTop - (sheet.dataset.stamp ? (spec.thumb ? 120 : 60) : 0);
    // A picture that stands alone may go larger than a page of a set.
    let scaled = c, big = ({ say: tall ? 2.05 : wide ? 2.4 : 1.75, cta: tall ? 2.05 : 1.75, sign: 1.75, big: 1.35, chat: wide ? 1.6 : 1.28, prompt: wide ? 1.5 : 1.28, search: wide ? 1.8 : 1.28, sheet: 1.55, phone: 1.55, note: 1.6, bars: 1.55, form: 1.5, list: 1.45, receipt: 1.42, times: 1.42, tags: 1.4, steps: 1.36 }[sc.type] ?? 1.28) * (wide ? 1.12 : spec.pages === 1 && !tall ? 1.3 : 1);
    const br = c.querySelector('.br'), figs = br ? [...br.querySelectorAll('strong')] : [];
    const over = (k) => {
      scaled.style.setProperty('--k', k);
      if (br) { const lab = Math.max(...figs.map((f) => f.offsetWidth)) + 26; br.style.setProperty('--lab', `${lab}px`); if (lab > br.clientWidth * 0.6) return true; }
      if (c.offsetHeight > room) return true;
      const w = c.clientWidth + 1;
      for (const e of c.querySelectorAll('h1,table,.msg,.ln,.tm,.sb,.tag .t,.plate,.rt,td,th,.hand,.bigl,.q')) if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth || e.offsetWidth > w) return true;
      return [...c.querySelectorAll('.w')].some((e) => e.offsetWidth > w);
    };
    // One big number is sized to the width by itself, so a long one does not shrink the words under it.
    if (sc.type === 'big') { const h = c.querySelector('h1'); let a = 0.2, b = 1.35; c.style.setProperty('--hk', b); if (h.scrollWidth > h.clientWidth) { for (let i = 0; i < 10; i++) { const m = (a + b) / 2; c.style.setProperty('--hk', m); if (h.scrollWidth > h.clientWidth) b = m; else a = m; } c.style.setProperty('--hk', a); } }
    let hi = big;
    const settle = () => { let lo = 0.4; hi = big; if (over(hi)) { for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (over(m)) hi = m; else lo = m; } over(lo); hi = lo; } };
    if (sc.type === 'note') c.classList.add('oneline'); // handwriting keeps the line breaks it was written with
    if (spec.thumb && !sc.pic) { // a thumbnail is seen an inch wide: picture and words each go as large as their half allows
      const h = c.querySelector('h1'); h.style.fontSize = '0'; scaled = c.querySelector('.body'); big = { receipt: 1.8, phone: 2 }[sc.type] ?? 3; settle(); h.style.fontSize = ''; scaled = c; big = 2.4;
    }
    settle();
    if (sc.type === 'note' && hi < 0.85) { c.classList.remove('oneline'); settle(); }
    if (sc.type === 'times') {
      const vals = [...c.querySelectorAll('.tm b')], labels = [...c.querySelectorAll('.tm span')], deep = () => labels.some((e) => e.offsetHeight > parseFloat(getComputedStyle(e).fontSize) * 1.08 * 2.4);
      for (let z = parseFloat(vals[0].style.fontSize); deep() && z > 1.2;) { z *= 0.92; for (const v of vals) v.style.fontSize = `${z}em`; settle(); }
    }
    // A short page breathes under its heading instead of leaving all the space at the foot.
    const spare = room - c.offsetHeight, body = c.querySelector('.body');
    if (wide) c.style.top = `${c.offsetTop + Math.max(0, spare * 0.44)}px`;
    else if (!given && body && c.querySelector('h1') && spare > 60) body.style.marginTop = `${parseFloat(getComputedStyle(body).marginTop) + (spec.pages === 1 && !tall ? Math.min(240, spare * 0.42) : Math.min(90, spare * 0.3))}px`;
    // Anything past the edge of its column (a slightly turned receipt is allowed its corners).
    const edge = c.getBoundingClientRect(), foot = edge.top + room + 34;
    let spill = 0;
    for (const e of c.querySelectorAll('*')) { if (e.closest('.pen,.str,.stamp')) continue; const q = e.getBoundingClientRect(); if (q.width) spill = Math.max(spill, q.right - edge.right - 16, edge.left - q.left - 16, q.bottom - foot); }
    sheet.dataset.spill = Math.max(0, Math.round(spill));
    sheet.dataset.k = hi.toFixed(3);
    sheet.dataset.fill = (c.offsetHeight / room).toFixed(2);
  }

  // ---------- the outside world
  window.studio = {
    async load(spec) {
      stage.replaceChildren(); anims = []; events = []; marks = [];
      rnd = seeded(spec.no * 7919 + (spec.offset || 0) * 31);
      still = !spec.duration;
      stage.className = spec.W > spec.H ? `wide${spec.thumb ? ' thumb' : ''}` : spec.H > 1500 ? 'v' : 's';
      stage.style.width = `${spec.W}px`; stage.style.height = `${spec.H}px`;
      await document.fonts.load('800 90px Archivo'); await document.fonts.load('90px Pen'); await document.fonts.ready;
      const from = spec.offset || 0;
      await Promise.all(spec.scenes.filter((sc) => sc.pic).map((sc) => { const im = new Image(); im.src = sc.pic.src; return im.decode(); }));
      const sheets = spec.scenes.map((sc, i) => { leaf = i; sc.first = i + from === 0; return page(spec, sc, i + from); });
      window.studio.seek(still ? 1e6 : 0);
      await Promise.all([...stage.querySelectorAll('img')].map((im) => im.decode()));
      return sheets.map((s, i) => ({ type: spec.scenes[i].type, k: Number(s.dataset.k), fill: Number(s.dataset.fill), spill: Number(s.dataset.spill), ...(s.dataset.pic && { pic: Number(s.dataset.pic), nonote: !!s.dataset.nonote }) }));
    },
    seek(t) { for (const a of anims) { const raw = a.d ? Math.max(0, Math.min(1, (t - a.t) / a.d)) : t >= a.t ? 1 : 0; if (raw !== a.last) { a.last = raw; a.fn(raw === 0 || raw === 1 ? raw : a.e(raw)); } } },
    /** The first frame is the picture most networks show before the video plays, so on that one everything in red pen is there already. */
    poster() { window.studio.seek(0); for (const a of anims) if (a.pen && a.on === 0) { a.fn(1); a.last = null; } },
    events: () => events.slice().sort((a, b) => a.t - b.t),
    /** Which frames differ from the one before: the only ones worth capturing. */
    plan(fps, frames) {
      const keep = [0]; let prev = anims.map((a) => (a.d ? Math.max(0, Math.min(1, -a.t / a.d)) : 0 >= a.t ? 1 : 0));
      for (let f = 1; f < frames; f++) { const t = f / fps; let diff = false; const now = anims.map((a, i) => { const p = a.d ? Math.max(0, Math.min(1, (t - a.t) / a.d)) : t >= a.t ? 1 : 0; if (p !== prev[i]) diff = true; return p; }); if (diff) keep.push(f); prev = now; }
      return keep;
    },
  };
})();
