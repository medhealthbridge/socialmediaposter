import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cover, pages } from './pictures.mjs';

export const VOICE = { name: 'af_heart', speed: 1.05 };
export const FPS = 30;
export const voiceKey = (segments) => createHash('sha1').update(JSON.stringify([VOICE, segments])).digest('hex').slice(0, 16);

/** Everything the narrator has to say for these posts, once each. */
export function voiceJobs(posts) {
  const jobs = new Map();
  for (const p of posts) if (p.format === 'video') for (const s of p.scenes) if (s.voice.length) jobs.set(voiceKey(s.voice), { key: voiceKey(s.voice), segments: s.voice });
  return [...jobs.values()];
}

/** Lay the scenes end to end, each as long as its narration needs. */
export function timeline(post, cache) {
  let t = 0;
  const voice = [];
  const scenes = post.scenes.map((sc, i) => {
    const key = voiceKey(sc.voice);
    const v = JSON.parse(readFileSync(`${cache}/${key}.json`, 'utf8'));
    const lead = i ? 0.24 : 0.12, tail = i === post.scenes.length - 1 ? 1.1 : 0.3;
    const start = t, from = start + lead;
    t = from + v.dur + tail;
    voice.push({ wav: `${cache}/${key}.wav`, t: from });
    return {
      start, end: t,
      segs: v.segs.map((x) => from + Math.max(0, x - 0.06)),
      words: v.words.map((w) => ({ w: w.w, s: from + w.s, e: from + w.e })),
    };
  });
  if (cover(post)) { // the cover stays up until the voice reaches the end of a phrase, about long enough to read it
    const w = scenes[0].words, ends = w.filter((x, i) => w[i + 1] && (/[.!?,;:…]["”]?$/.test(x.w) || w[i + 1].s - x.e > 0.16)).map((x) => x.e + 0.06).filter((e) => e > 1.15 && e < 2.5);
    const until = Math.min(scenes[0].end - 1, ends.sort((a, b) => Math.abs(a - 1.7) - Math.abs(b - 1.7))[0] ?? 1.7);
    scenes[0].start = until; scenes.unshift({ start: 0, end: until, segs: [], words: [] });
  }
  return { scenes: pages(post).map((p, i) => ({ ...scenes[i], type: p.type, heading: p.heading, rows: p.rows, stamp: p.stamp, ...(p.pic && { pic: p.pic }) })), voice, duration: t };
}
