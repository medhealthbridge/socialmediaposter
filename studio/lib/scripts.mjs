/** Prints [{no, script}] for the videos in these files: input for check_audio.py. */
import { readFileSync } from 'node:fs';
import { parse } from './parse.mjs';
const only = (process.env.ONLY || '').split(',').filter(Boolean).map(Number);
console.log(JSON.stringify(process.argv.slice(2).flatMap((f) => parse(readFileSync(f, 'utf8'), f)).flatMap((w) => w.posts).filter((p) => p.format === 'video' && (!only.length || only.includes(p.no))).map((p) => ({ no: p.no, script: p.scenes.map((s) => s.voice.join(' ')) }))));
