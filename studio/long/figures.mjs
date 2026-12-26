/**
 * What the voice says as words, shown as figures: "forty five dollars" becomes "$45". Takes timed words and gives timed words,
 * so a number is one word in a caption and never breaks across two lines. The script for reading aloud keeps its words.
 */
const list = (s) => s.split(' ');
const ONES = list('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NTH = list('zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth');
const MONTH = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/;
const bare = (w) => w.toLowerCase().replace(/^[“"‘'(]+|[^a-z]+$/g, ''), ends = (w) => /[^A-Za-z]$/.test(w);
const th = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

export function figures(words) {
  const at = (i) => (words[i] ? bare(words[i].w) : ''), stop = (i) => ends(words[i].w), out = [];
  /** 1 to 99, then hundreds and thousands. Gives [value, first word after it]. */
  const small = (i) => { const o = ONES.indexOf(at(i)); if (o > 0) return [o, i + 1]; const t = TENS[at(i)]; if (!t) return null; const u = stop(i) ? 0 : ONES.indexOf(at(i + 1)); return u > 0 && u < 10 ? [t + u, i + 2] : [t, i + 1]; };
  const number = (i) => {
    let a = /^an?$/.test(at(i)) && /^(hundred|thousand)$/.test(at(i + 1)) ? [1, i + 1] : small(i); if (!a) return null; let [v, j] = a;
    const go = () => j < words.length && !stop(j - 1);
    if (go() && at(j) === 'hundred') { v *= 100; j++; const k = go() && at(j) === 'and' ? j + 1 : j, r = go() ? small(k) : null; if (r) { v += r[0]; j = r[1]; } }
    if (go() && at(j) === 'thousand') { v *= 1000; j++; const k = go() && at(j) === 'and' ? j + 1 : j, r = go() ? number(k) : null; if (r && r[0] < 1000) { v += r[0]; j = r[1]; } }
    return [v, j];
  };
  /** Small numbers stay words, except on the clock ("at four", "three o'clock") and in a list with a bigger one ("8, 28 and 9"). */
  const clock = (i, j, v) => /^o.?clock$/.test(at(j)) || (/^(at|until|till|by)$/.test(at(i - 1)) && (v > 1 || stop(j - 1) || /^(or|and)$/.test(at(j)))) || (/^(after|before)$/.test(at(i - 1)) && stop(j - 1));
  const listed = (i, j, v) => { if (v < 2) return false; const back = at(i - 1) === 'and' || at(i - 1) === 'to' || at(i - 1) === 'or' ? i - 2 : i > 0 && stop(i - 1) && /,$/.test(words[i - 1].w) ? i - 1 : -1, k = /^(and|to|or)$/.test(at(j)) ? j + 1 : j < words.length && /,$/.test(words[j - 1].w) ? j : -1; const a = k < 0 ? null : number(k); let b = null; for (let q = back; q >= 0 && q > back - 4; q--) { const c = number(q); if (c && c[1] === back + 1) b = c; } return Math.max(a?.[0] || 0, b?.[0] || 0) > 9; };
  const put = (i, j, text) => { const first = words[i].w, last = words[j - 1].w; out.push({ w: `${/^[“"‘'(]*/.exec(first)[0]}${text}${/[^A-Za-z]*$/.exec(last)[0].replace(/^['’]/, '')}`, s: words[i].s, e: words[j - 1].e }); return j; };
  for (let i = 0; i < words.length;) {
    // the twenty second of June, June twenty second, the fifteenth
    const month = MONTH.test(at(i - 1)) && !stop(i - 1), t = TENS[at(i)], u = t && !stop(i) ? NTH.indexOf(at(i + 1)) : -1, n = NTH.indexOf(at(i));
    if (t && u > 0 && u < 10 && (month || at(i - 1) === 'the')) { i = put(i, i + 2, month ? t + u : th(t + u)); continue; }
    if (n > 0 && (month || (n > 9 && at(i - 1) === 'the'))) { i = put(i, i + 1, month ? n : th(n)); continue; }
    const a = number(i); if (!a) { out.push(words[i++]); continue; }
    let [v, j] = a; const next = stop(j - 1) ? '' : at(j), big = v.toLocaleString('en-US');
    if (/^dollars?$/.test(next)) { const c = stop(j) ? null : small(at(j + 1) === 'and' ? j + 2 : j + 1); if (c && (at(c[1]) === 'cents' || at(j + 1) !== 'and') && c[0] < 100 && (at(c[1]) === 'cents' || c[0] > 9)) { i = put(i, at(c[1]) === 'cents' ? c[1] + 1 : c[1], `$${big}.${String(c[0]).padStart(2, '0')}`); continue; } i = put(i, j + 1, `$${big}`); continue; }
    if (/^(million|billion)$/.test(next)) { const d = !stop(j) && at(j + 1) === 'dollars'; i = put(i, d ? j + 2 : j + 1, `${d ? '$' : ''}${big} ${next}`); continue; }
    if (next === 'percent') { i = put(i, j + 1, `${big}%`); continue; }
    if (/^[ap]m$/.test(next)) { i = put(i, j, v); continue; }
    const b = next ? small(j) : null;
    if (b && (v === 20 || v === 19) && b[0] > 9) { i = put(i, b[1], v * 100 + b[0]); continue; } // twenty twenty two
    if (b && v < 13 && b[0] > 9 && b[0] < 60) { i = put(i, b[1], `${v}:${b[0]}`); continue; } // eight thirty
    if (/^(to|or)$/.test(next)) { const c = number(j + 1); if (c && !stop(c[1] - 1) && /^dollars$/.test(at(c[1]))) { i = put(i, j, `$${big}`); continue; } }
    i = v > 9 || clock(i, j, v) || listed(i, j, v) ? put(i, j, big) : (out.push(...words.slice(i, j)), j);
  }
  return out;
}
