// Turns the list of picture ideas into requests for sheets of six objects each, 3 across and 2 down.
//   node pictures/sheets.mjs <ideas.txt> <plan.json> [numbers to make, or -numbers to leave out]
import fs from 'node:fs';
import { ideas } from '../lib/pictures.mjs';

export const PLACES = ['Top left', 'Top center', 'Top right', 'Bottom left', 'Bottom center', 'Bottom right'];

export const ask = (things) => `A sheet of six separate cut-out studio photographs on a fully transparent background, arranged in a clean grid of 3 columns and 2 rows. Each subject shows every detail that is named, is complete, never cropped, compact, and large enough to nearly fill its own cell, with an empty gap all around it so that none of them touch or overlap. No ground, no backdrop, no cast shadow, no frames, no text, no letters, no numbers, no logos. Every paper, tag, sign, book and screen is blank.

Style for all six: playful surreal prop photography for a bold magazine cover. Real materials, crisp detail, natural anatomy, smooth plain fur on the belly and between the legs of every animal, hard direct flash from the front left, rich saturated color, strong contrast, clean sharp edges, one clear silhouette that reads at the size of a postage stamp.

${things.map((t, i) => `${PLACES[i]}: ${t[0].toLowerCase()}${t.slice(1)}.`).join('\n')}`;

if (process.argv[1].endsWith('sheets.mjs')) {
  const [file, out, ...pick] = process.argv.slice(2);
  const skip = new Set(pick.filter((x) => x.startsWith('-')).map((x) => x.slice(1)));
  const only = pick.filter((x) => !x.startsWith('-'));
  const all = ideas(file).filter((x) => !x.what.startsWith('='));
  let list = only.length ? only.map((n) => all.find((x) => x.no === n) || (() => { throw new Error(`No idea ${n}`); })()) : all.filter((x) => !skip.has(x.no));
  const sheets = [];
  while (list.length) sheets.push(list.splice(0, 6));
  const plan = { names: {}, batches: [] };
  sheets.forEach((six, i) => {
    while (six.length < 6) six.push({ no: '-', what: 'a plain red rubber ball' });
    if (i % 12 === 0) plan.batches.push([]);
    plan.names[i + 1] = six.map((x) => x.no);
    plan.batches.at(-1).push({ index: i + 1, params: { model: 'auto', use_case: 'product', aspect_ratio: '3:2', resolution: '2k', background: 'transparent', output_format: 'png', thinking_level: 'high', count: 1, prompt: ask(six.map((x) => x.what)) } });
  });
  fs.writeFileSync(out, JSON.stringify(plan));
  console.log(`${sheets.length} sheets in ${plan.batches.length} batches, longest request ${Math.max(...plan.batches.flat().map((r) => r.params.prompt.length))} letters`);
}
