/**
 * Two timers can fire at once: Vercel's daily one, cron-job.org's every-fifteen-minutes one, and a
 * person clicking Publish now. A post must still go out exactly once, and the run that arrives second
 * must leave the first one's work alone.
 *
 * The destination is a real HTTP server that answers slowly and counts what it receives, so the second
 * run genuinely overlaps the first.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, closeAll, fakeServer } from './helpers.js';

after(closeAll);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const later = () => new Date(Date.now() + 7200e3);

/** A destination that takes `ms` to answer and remembers how often it was asked. */
async function slowHook(ms) {
  let arrived;
  const first = new Promise((r) => { arrived = r; });
  const hook = await fakeServer({ 'POST /hook': async () => { arrived(); await sleep(ms); return { ok: true }; } });
  return { hook, first };
}

async function onePostDue(ms) {
  const env = await setup();
  const { hook, first } = await slowHook(ms);
  const acc = await env.svc.addAccount(env.u1, { type: 'webhook', config: { url: `${hook.url}/hook` } });
  const post = await env.svc.createPost(env.u1, { text: 'once only', accountIds: [acc.id], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
  return { ...env, hook, first, post, count: () => hook.find('POST', '/hook').length };
}

test('T-RACE-01 three overlapping timer runs deliver a due post exactly once', async () => {
  const { svc, u1, post, count } = await onePostDue(400);
  const now = later();
  await Promise.all([svc.runDue({ uid: u1, now }), svc.runDue({ uid: u1, now }), svc.runDue({ uid: u1, now })]);
  assert.equal(count(), 1, 'the destination was asked once');
  const done = await svc.getPost(u1, post.id);
  assert.equal(done.status, 'published');
  assert.deepEqual(done.deliveries.map((d) => d.status), ['published']);
});

test('T-RACE-02 a run that loses the claim does not mark the winner\'s post as failed', async () => {
  const { svc, db, u1, post, count } = await onePostDue(600);
  const now = later();
  // Watch the post's status the whole time the runs overlap. The winner's final write would hide a
  // wrong 'failed' in the end state, so the end state alone proves nothing.
  const seen = new Set();
  let watching = true;
  const watcher = (async () => {
    while (watching) { seen.add((await db.get('SELECT status FROM posts WHERE id=?', post.id)).status); await sleep(15); }
  })();
  await Promise.all([svc.runDue({ uid: u1, now }), svc.runDue({ uid: u1, now }), svc.runDue({ uid: u1, now })]);
  watching = false; await watcher;

  assert.ok(!seen.has('failed'), `a run that lost the claim must not touch the post (saw ${[...seen]})`);
  assert.ok(seen.has('publishing'), `it was caught mid-delivery (saw ${[...seen]})`);
  assert.equal(count(), 1);
  assert.equal((await svc.getPost(u1, post.id)).status, 'published');
});

test('T-RACE-03 a person clicking Publish now during a timer run cannot send it twice either', async () => {
  const { svc, u1, post, first, count } = await onePostDue(500);
  const timer = svc.runDue({ uid: u1, now: later() });
  await first;
  await assert.rejects(svc.publish(u1, post.id), /already being published/);
  await timer;
  assert.equal(count(), 1);
});
