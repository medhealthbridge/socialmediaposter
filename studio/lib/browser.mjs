import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PAGE = new URL('../page/index.html', import.meta.url);
export const SLIDE = { W: 1080, H: 1350 }, TALL = { W: 1080, H: 1920 }, WIDE = { W: 1920, H: 1080 };

export const launch = () => chromium.launch({ args: ['--allow-file-access-from-files', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none'] });

/** A page that draws scenes at the given size. shoot() returns JPEG bytes of the current moment. */
export async function studio(browser, size) {
  const page = await browser.newPage({ viewport: { width: size.W, height: size.H }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(PAGE.href);
  const cdp = await page.context().newCDPSession(page);
  return {
    page, errors,
    load: (spec) => page.evaluate((s) => window.studio.load(s), { ...size, ...spec }),
    plan: (fps, frames) => page.evaluate(([a, b]) => window.studio.plan(a, b), [fps, frames]),
    events: () => page.evaluate(() => window.studio.events()),
    seek: (t) => page.evaluate((x) => window.studio.seek(x), t),
    poster: () => page.evaluate(() => window.studio.poster()),
    async shoot(quality = 92) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, optimizeForSpeed: true, clip: { x: 0, y: 0, width: size.W, height: size.H, scale: 1 } });
      return Buffer.from(data, 'base64');
    },
    close: () => page.close(),
  };
}

/** Draw each page of a post as a finished picture. */
export async function stills(st, post, handle = '') {
  const out = [], info = [];
  for (const [i, sc] of post.scenes.entries()) {
    const [r] = await st.load({ no: post.no, handle, offset: i, pages: post.scenes.length, scenes: [structuredClone(sc)] });
    info.push(r); out.push(await st.shoot());
  }
  return { images: out, info };
}
export const here = (p) => fileURLToPath(new URL(p, import.meta.url));
