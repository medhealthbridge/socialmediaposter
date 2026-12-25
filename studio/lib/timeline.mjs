import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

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
      type: sc.type, heading: sc.heading, rows: sc.rows, stamp: sc.stamp, start, end: t,
      segs: v.segs.map((x) => from + Math.max(0, x - 0.06)),
      words: v.words.map((w) => ({ w: w.w, s: from + w.s, e: from + w.e })),
    };
  });
  return { scenes, voice, duration: t };
}
