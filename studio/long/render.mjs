/**
 * Turns the long scripts into widescreen videos, with everything YouTube asks for beside them.
 *   node long/render.mjs <long-*.txt ...> --out out/long [--only 1,4] [--workers 3] [--cards]
 * Each video gets: video.mp4, thumbnail.jpg, captions.srt, youtube.txt, script.txt and cards/ (every page as a picture).
 *   --cards  only the pictures and texts, no video       --voice  only the narration       --thumbs  only the thumbnails
 *   --mine <recording>  your own voice: read script.txt aloud in one go, then name the file, with --only for which video it is
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, renameSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { launch, studio, WIDE, here } from '../lib/browser.mjs';
import { FPS } from '../lib/timeline.mjs';
import { parseLong } from './parse.mjs';
import { VOICE, PAUSE, TAG, key, pages, furnish, sign } from './plan.mjs';
import { figures } from './figures.mjs';
import { youtube, script, srt, clock, facts } from './texts.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); if (i < 0) return dflt; const v = args[i + 1], flag = v === undefined || v.startsWith('--'); args.splice(i, flag ? 1 : 2); return flag ? true : v; };
let mine = opt('mine', '');
const out = opt('out', mine ? 'out/mine' : 'out/long'), only = String(opt('only', '')).split(',').filter(Boolean), workers = Number(opt('workers', 3)), cardsOnly = opt('cards', false), force = opt('force', false), thumbsOnly = opt('thumbs', false), voiceOnly = opt('voice', false), speakers = Number(opt('speakers', 3));
const LONG = (f) => fileURLToPath(new URL(f, import.meta.url));
const HOME = process.env.STUDIO_HOME || '/opt/studio', PY = `${HOME}/tts/bin/python`, CACHE = `${HOME}/voice-cache`, BEDS = `${HOME}/beds`;
const TUNES = ['corner-radio', 'side-street', 'slow-tuesday', 'opening-time', 'back-room', 'order-pad', 'sweeping-up', 'last-customer'];
const START = { replies: 0, bookings: 1, money: 2, found: 3, regulars: 4, running: 5, ai: 6, owner: 7 };

const videos = args.flatMap((f) => parseLong(readFileSync(f, 'utf8'), f.split('/').pop()).map((v) => furnish(v, f))).filter((v) => !only.length || only.includes(String(v.no)));
const dir = (v) => `${out}/${String(v.no).padStart(4, '0')}`;
const run = (cmd, a, input) => new Promise((ok, bad) => {
  const c = spawn(cmd, a, { stdio: ['pipe', 'pipe', 'pipe'] }); let o = '', e = '';
  c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { e += d; });
  c.on('close', (code) => (code ? bad(new Error(`${cmd} failed: ${e.slice(-800)}`)) : ok(o))); c.stdin.end(input);
});

const said = (words) => ({ words, caps: figures(words) }); // as spoken, and as shown in a caption
function timeline(v) {
  let t = 0; const voice = [], list = pages(v), chapters = [];
  const scenes = list.map((sc, i) => {
    const file = mine ? `${mine}/${String(i + 1).padStart(2, '0')}` : `${CACHE}/${key(sc.voice)}${TAG}`, r = JSON.parse(readFileSync(`${file}.json`, 'utf8'));
    const last = i === list.length - 1, lead = i ? 0.34 : 0.2, tail = last ? 3 : list[i + 1].opens ? 0.95 : 0.5;
    if (sc.opens) chapters.push({ t, title: sc.tab });
    const start = t, from = start + lead; t = from + r.dur + tail;
    voice.push({ wav: `${file}.wav`, t: from });
    return { type: sc.type, heading: sc.heading, rows: sc.rows, stamp: sc.stamp, intro: Boolean(sc.intro), tab: sc.tab, endpage: sc.endpage, ...(sc.pic && { pic: sc.pic }), start, end: t, segs: r.segs.map((x) => from + Math.max(0, x - 0.06)), ...said(r.words.map((w) => ({ w: w.w, s: from + w.s, e: from + w.e }))) };
  });
  if (v.pic) { // the thumbnail first, torn off when the voice reaches the end of a phrase
    const ends = scenes[0].words.filter((x, i, all) => all[i + 1] && (/[.!?,;:…]["”]?$/.test(x.w) || all[i + 1].s - x.e > 0.16)).map((x) => x.e + 0.06).filter((e) => e > 1.15 && e < 2.8);
    const until = Math.min(scenes[0].end - 1, ends.sort((a, b) => Math.abs(a - 1.9) - Math.abs(b - 1.9))[0] ?? 1.9);
    scenes[0].start = until; scenes.unshift({ type: 'say', heading: v.thumb, rows: [], stamp: '', pic: v.pic, start: 0, end: until, segs: [], words: [] });
  }
  return { scenes, voice, chapters, duration: t };
}

if (mine) {
  if (videos.length !== 1) { console.error('Say which video the recording is for, like --only 3'); process.exit(1); }
  const folder = `${dir(videos[0])}/my-voice`;
  try { console.log((await run(`${HOME}/asr/bin/python`, [LONG('mine.py'), mine, folder], JSON.stringify(pages(videos[0]).map((s) => s.voice)))).trim() || 'Your recording fits the script.'); }
  catch (e) { console.error(e.message.trim().split('\n').at(-1)); process.exit(1); }
  mine = folder;
}
if (!mine && !cardsOnly && !thumbsOnly) {
  const jobs = [...new Map(videos.flatMap(pages).map((s) => [key(s.voice), { key: key(s.voice), segments: s.voice }])).values()].filter((j) => !existsSync(`${CACHE}/${j.key}.json`));
  if (jobs.length) {
    const t0 = Date.now(), share = Array.from({ length: speakers }, (_, k) => jobs.filter((_, i) => i % speakers === k)).filter((x) => x.length);
    await Promise.all(share.map((h) => run(PY, [here('../voice.py'), CACHE, VOICE.name, String(VOICE.speed)], JSON.stringify(h))));
    console.log(`voice: ${jobs.length} passages in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  const all = [...new Map(videos.flatMap(pages).map((s) => [key(s.voice), { key: key(s.voice), segments: s.voice }])).values()];
  const cuts = await run(PY, [LONG('breathe.py'), CACHE, TAG, String(PAUSE.sentence), String(PAUSE.point)], JSON.stringify(all));
  if (cuts.trim()) console.log(`pauses: ${cuts.trim()}`);
  if (voiceOnly) process.exit(0);
}
const mixer = cardsOnly || thumbsOnly ? null : spawn(PY, [here('../sound.py'), BEDS], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = mixer && createInterface({ input: mixer.stdout })[Symbol.asyncIterator]();
let queue = Promise.resolve();
const mix = (job) => (queue = queue.then(async () => { mixer.stdin.write(`${JSON.stringify(job)}\n`); return JSON.parse((await answers.next()).value); }));

async function film(st, v, tl) {
  const d = dir(v), tmp = `/dev/shm/long-${process.pid}-${v.no}`, frames = Math.ceil(tl.duration * FPS);
  mkdirSync(tmp, { recursive: true });
  try {
    const info = await st.load({ no: v.no, label: String(v.no), pages: tl.scenes.length, duration: tl.duration, scenes: structuredClone(tl.scenes) });
    const events = await st.events(), plan = await st.plan(FPS, frames), first = START[v.pillar] ?? 0;
    const level = mix({ out: `${tmp}/a.wav`, duration: frames / FPS, beds: TUNES.map((_, i) => TUNES[(first + i * 3) % TUNES.length]), voice: tl.voice, events });
    let list = 'ffconcat version 1.0\n';
    for (const [i, f] of plan.entries()) {
      await st.seek(f / FPS);
      writeFileSync(`${tmp}/${f}.jpg`, await st.shoot(93));
      list += `file ${f}.jpg\nduration ${(((plan[i + 1] ?? frames) - f) / FPS).toFixed(6)}\n`;
    }
    writeFileSync(`${tmp}/list.txt`, `${list}file ${plan.at(-1)}.jpg\n`);
    const lv = await level;
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', `${tmp}/list.txt`, '-i', `${tmp}/a.wav`,
      '-vf', `fps=${FPS},scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
      '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-g', '60', '-threads', '2',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', `${d}/part.mp4`]);
    renameSync(`${d}/part.mp4`, `${d}/video.mp4`);
    return { seconds: Number(tl.duration.toFixed(1)), unique: plan.length, ...lv, spill: Math.max(...info.map((x) => x.spill)), k: Math.min(...info.map((x) => x.k)) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The words beside the object of line L1, L2... in pictures.txt, or beside the page the script names. */
async function thumbnail(st, v) {
  await st.load({ no: v.no, thumb: v.thumb, pages: 1, scenes: [v.pic ? { type: 'say', heading: '', rows: [], stamp: '', pic: v.pic } : structuredClone(v.art)] });
  writeFileSync(`${dir(v)}/thumbnail.jpg`, await st.shoot(92));
}

const b = await launch(), t0 = Date.now(); let at = 0, wrong = 0;
await Promise.all(Array.from({ length: Math.min(workers, videos.length) }, async () => {
  const st = await studio(b, WIDE);
  while (at < videos.length) {
    const v = videos[at++], d = dir(v), list = pages(v), was = (() => { try { return JSON.parse(readFileSync(`${d}/done`, 'utf8')); } catch { return {}; } })();
    mkdirSync(`${d}/cards`, { recursive: true });
    if (thumbsOnly) { await thumbnail(st, v); continue; }
    const tl = cardsOnly && !list.every((s) => existsSync(`${CACHE}/${key(s.voice)}${TAG}.json`)) ? null : timeline(v);
    if (tl) { writeFileSync(`${d}/youtube.txt`, youtube(v, tl)); writeFileSync(`${d}/captions.srt`, srt(tl)); writeFileSync(`${d}/facts.json`, JSON.stringify(facts(v, tl))); }
    writeFileSync(`${d}/script.txt`, script(v, tl));
    if (!force && !cardsOnly && was.sig === sign(v, mine) && existsSync(`${d}/video.mp4`)) { console.log(`#${v.no} already done`); continue; }
    await thumbnail(st, v);
    const low = [];
    for (const [i, sc] of list.entries()) {
      const [r] = await st.load({ no: v.no, label: String(v.no), offset: i, pages: list.length, scenes: [structuredClone(sc)] });
      writeFileSync(`${d}/cards/${String(i + 1).padStart(2, '0')}.jpg`, await st.shoot(92));
      if (r.spill > 0 || r.k < 0.85) { low.push(`${i + 1} ${r.type} k ${r.k} spill ${r.spill}`); if (r.spill) wrong++; }
    }
    if (low.length) console.log(`#${v.no} look at: ${low.join('; ')}`);
    if (!cardsOnly) {
      const r = await film(st, v, tl); if (r.spill) wrong++;
      writeFileSync(`${d}/done`, JSON.stringify({ ...r, sig: sign(v, mine) }));
      console.log(`#${v.no} ${clock(r.seconds)} ${r.unique} frames, ${(statSync(`${d}/video.mp4`).size / 1048576).toFixed(0)} MB, ${r.lufs} LUFS, ${r.peak} dB, smallest scale ${r.k}${r.spill ? `, RUNS OFF by ${r.spill}px` : ''}, at ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    if (st.errors.length) throw new Error(`#${v.no}: ${st.errors[0]}`);
  }
}));
await b.close();
if (mixer) { mixer.stdin.end(); await once(mixer, 'close'); }
if (wrong) process.exitCode = 1;
console.log(`${videos.length} videos in ${((Date.now() - t0) / 1000).toFixed(0)}s${wrong ? `, ${wrong} pages run off the edge` : ''}`);
