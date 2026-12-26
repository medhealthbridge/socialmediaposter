/**
 * Turns posts into finished files.
 *   node render.mjs <content.txt ...> --out <dir> [--only 1,2,9] [--stills] [--workers 3]
 * Paths to the voice environment, music and caches come from STUDIO_HOME (default /opt/studio).
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { parse } from './lib/parse.mjs';
import { launch, studio, stills, SLIDE, TALL, here } from './lib/browser.mjs';
import { timeline, voiceJobs, VOICE, FPS } from './lib/timeline.mjs';
import { sig } from './lib/sig.mjs';
import { dress, pages } from './lib/pictures.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); if (i < 0) return dflt; const v = args[i + 1]; args.splice(i, v === undefined || v.startsWith('--') ? 1 : 2); return v === undefined || v.startsWith('--') ? true : v; };
const out = opt('out', './out'), only = String(opt('only', '')).split(',').filter(Boolean), justStills = opt('stills', false), workers = Number(opt('workers', 3)), handle = opt('handle', ''), force = opt('force', false);
const HOME = process.env.STUDIO_HOME || '/opt/studio', PY = `${HOME}/tts/bin/python`, CACHE = `${HOME}/voice-cache`, BEDS = `${HOME}/beds`;
const BED = { replies: 'corner-radio', bookings: 'side-street', money: 'slow-tuesday', found: 'opening-time', regulars: 'back-room', running: 'order-pad', ai: 'sweeping-up', owner: 'last-customer' };

const all = args.flatMap((f) => dress(parse(readFileSync(f, 'utf8'), f).flatMap((w) => w.posts), f));
const posts = all.filter((p) => (!only.length || only.includes(String(p.no))));
const dir = (p) => `${out}/${String(p.no).padStart(4, '0')}`;
const was = (p) => { try { return JSON.parse(readFileSync(`${dir(p)}/done`, 'utf8')).sig; } catch { return null; } };
const done = (p) => !force && was(p) === sig(p, handle); // redrawn whenever its words or the design change

const run = (cmd, a, input) => new Promise((ok, bad) => {
  const c = spawn(cmd, a, { stdio: ['pipe', 'pipe', 'pipe'] }); let o = '', e = '';
  c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { e += d; });
  c.on('close', (code) => (code ? bad(new Error(`${cmd} failed: ${e.slice(-800)}`)) : ok(o))); c.stdin.end(input);
});

const todo = posts.filter((p) => !done(p));
if (!justStills) {
  const jobs = voiceJobs(todo).filter((j) => !existsSync(`${CACHE}/${j.key}.json`));
  if (jobs.length) {
    const half = [jobs.filter((_, i) => i % 2), jobs.filter((_, i) => !(i % 2))].filter((x) => x.length);
    await Promise.all(half.map((h) => run(PY, [here('../voice.py'), CACHE, VOICE.name, String(VOICE.speed)], JSON.stringify(h))));
    console.log(`voice: ${jobs.length} passages`);
  }
}
const mixer = justStills ? null : spawn(PY, [here('../sound.py'), BEDS], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = mixer && createInterface({ input: mixer.stdout })[Symbol.asyncIterator]();
let queue = Promise.resolve();
const mix = (job) => (queue = queue.then(async () => { mixer.stdin.write(`${JSON.stringify(job)}\n`); return JSON.parse((await answers.next()).value); }));

async function video(st, p) {
  const d = dir(p), tmp = `/dev/shm/studio-${process.pid}-${p.no}`;
  mkdirSync(tmp, { recursive: true });
  try {
    const tl = timeline(p, CACHE), frames = Math.ceil(tl.duration * FPS);
    const info = await st.load({ no: p.no, handle, pages: tl.scenes.length, duration: tl.duration, scenes: tl.scenes });
    const events = await st.events(), plan = [0, 1, ...(await st.plan(FPS, frames)).filter((f) => f > 1)]; // frame 0 is the finished cover, frame 1 is where it starts to move
    const level = mix({ out: `${tmp}/a.wav`, duration: frames / FPS, bed: BED[p.pillar] || 'corner-radio', voice: tl.voice, events });
    let list = 'ffconcat version 1.0\n';
    for (const [i, f] of plan.entries()) {
      await (f ? st.seek(f / FPS) : st.poster());
      writeFileSync(`${tmp}/${f}.jpg`, await st.shoot(94));
      list += `file ${f}.jpg\nduration ${(((plan[i + 1] ?? frames) - f) / FPS).toFixed(6)}\n`;
    }
    writeFileSync(`${tmp}/list.txt`, `${list}file ${plan.at(-1)}.jpg\n`);
    const lv = await level;
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', `${tmp}/list.txt`, '-i', `${tmp}/a.wav`,
      '-vf', `fps=${FPS},scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
      '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-g', '60', '-threads', '2',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', `${d}/part.mp4`]);
    renameSync(`${d}/part.mp4`, `${d}/video.mp4`);
    return { seconds: Number(tl.duration.toFixed(1)), unique: plan.length, ...lv, k: info.map((x) => x.k), spill: Math.max(...info.map((x) => x.spill)) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const b = await launch(), t0 = Date.now(), report = [];
let at = 0;
await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, async () => {
  const slide = await studio(b, SLIDE), tall = await studio(b, TALL);
  while (at < todo.length) {
    const p = todo[at++], d = dir(p);
    mkdirSync(d, { recursive: true });
    for (const f of readdirSync(d)) if (/\.jpg$/.test(f)) rmSync(`${d}/${f}`);
    let info;
    if (p.format === 'video') {
      // A tall cover for the thumbnail, and the same page at slide size for places that take no video.
      const first = { ...p, scenes: pages(p).slice(0, 1) }, c = await stills(tall, first, handle), q = await stills(slide, first, handle);
      writeFileSync(`${d}/cover.jpg`, c.images[0]); writeFileSync(`${d}/picture.jpg`, q.images[0]); info = [...c.info, ...q.info];
    } else {
      const all = await stills(slide, { ...p, scenes: pages(p) }, handle); info = all.info;
      all.images.forEach((im, i) => writeFileSync(`${d}/${i + 1}.jpg`, im));
    }
    let r = { k: info.map((x) => x.k), spill: Math.max(...info.map((x) => x.spill)) };
    if (p.format === 'video' && !justStills) { const v = await video(tall, p); r = { ...v, k: [...r.k, ...v.k], spill: Math.max(r.spill, v.spill) }; }
    if (!justStills || p.format !== 'video') writeFileSync(`${d}/done`, JSON.stringify({ ...r, sig: sig(p, handle) }));
    report.push({ no: p.no, format: p.format, ...r });
    const errs = [...slide.errors, ...tall.errors]; if (errs.length) throw new Error(`#${p.no}: ${errs[0]}`);
    if (p.format === 'video' && !justStills) console.log(`#${p.no} ${r.seconds}s ${r.unique} frames ${r.lufs} LUFS ${r.peak} dB  min k ${Math.min(...r.k)}`);
  }
}));
await b.close();
if (mixer) { mixer.stdin.end(); await once(mixer, 'close'); }
const low = report.filter((r) => Math.min(...r.k) < 0.72), over = report.filter((r) => r.spill > 0);
if (over.length) { console.log(`RUNS OFF THE PAGE: ${over.map((r) => `#${r.no} by ${r.spill}px`).join(', ')}`); process.exitCode = 1; }
console.log(`${report.length} posts in ${((Date.now() - t0) / 1000).toFixed(0)}s${posts.length - todo.length ? `, ${posts.length - todo.length} already done` : ''}${low.length ? `; small text on: ${low.map((r) => `#${r.no} (${Math.min(...r.k)})`).join(', ')}` : ''}`);
