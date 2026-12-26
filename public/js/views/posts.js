import { $, $$, api, state, esc, icon, toast, modal, debounce, refreshCounts, busy, avatar, netLabel, countFor, fmt, fromLocalInput, uploadFile, NEEDS_BLOB } from '../core.js';
import { openPack, addPack, addDays, schedule } from '../packs.js';
import { postItem, postAction, publishToast } from './postcard.js';

const TABS = [['queued', 'Queue'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['failed', 'Needs attention'], ['all', 'All']];

export async function render(root, qs) {
  let tab = TABS.some(([k]) => k === qs.get('tab')) ? qs.get('tab') : 'queued';
  let search = '';
  root.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Queue</h1><p class="sub">Your posts wait here until you click Post — nothing goes out on its own.</p></div>
      <input type="search" id="q" placeholder="Search…" style="max-width:220px" aria-label="Search">
      <button class="btn" id="more">${icon('download')} Import / export</button>
      <a class="btn primary" href="#/compose">${icon('plus')} New post</a></div>
    <div id="hero"></div>
    <div class="card"><div class="tabs" id="tabs" style="padding:0 12px"></div><div class="list" id="list"></div></div>
  </div>`;

  async function draw() {
    const [posts, counts] = await Promise.all([
      api(`/posts?${new URLSearchParams({ ...(tab !== 'all' && { status: tab }), ...(search && { q: search }), limit: 300 })}`),
      api('/counts'),
    ]);
    state.counts = counts;
    window.dispatchEvent(new Event('state'));
    const next = tab === 'queued' && !search ? posts[0] : null;
    $('#hero', root).innerHTML = counts.queued ? `<div class="card queue-hero">
        <div><div class="big">${counts.queued}</div><div class="text-2 small">post${counts.queued === 1 ? '' : 's'} waiting</div></div>
        <div class="grow" style="min-width:200px">${next ? `<div class="small muted">Up next</div><div class="ellipsis bold">${esc(next.text.slice(0, 140)) || '(media only)'}</div>` : '<div class="text-2 small">Ready when you are.</div>'}</div>
        <button class="btn primary" id="postNext">${icon('send')} Post next</button></div>` : '';
    $('#postNext', root)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { publishToast(await api('/queue/next', { method: 'POST' })); await refreshCounts(); await draw(); })());
    $('#tabs', root).innerHTML = TABS.map(([k, l]) => {
      const n = counts[k] ?? null;
      return `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}${n ? `<span class="n">${n}</span>` : ''}</button>`;
    }).join('');
    const empty = {
      queued: ['Your queue is empty', 'Write a few posts now, then publish them with one click whenever you like.'],
      scheduled: ['Nothing scheduled', 'Pick a date in the composer to have a post go out on its own.'],
      published: ['Nothing published yet', ''], failed: ['All good', 'No failed posts.'], all: ['No posts yet', ''],
    }[tab];
    $('#list', root).innerHTML = posts.length ? posts.map((p, i) => postItem(p, tab === 'queued' && !search ? i + 1 : 0)).join('')
      : `<div class="empty">${icon(tab === 'failed' ? 'check' : 'queue')}<b>${empty[0]}</b><span>${search ? 'Try a different search.' : empty[1]}</span>${tab !== 'failed' ? `<a class="btn primary" href="#/compose">${icon('plus')} Create post</a>` : ''}</div>`;
  }
  $('#tabs', root).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; history.replaceState(null, '', `#/queue?tab=${tab}`); draw(); } };
  $('#list', root).onclick = (e) => postAction(e, draw);
  $('#q', root).oninput = debounce((e) => { search = e.target.value.trim(); draw(); }, 250);
  $('#more', root).onclick = () => importExport(draw);
  await draw();
}

function importExport(after) {
  modal({ title: 'Import & export', wide: true, body: `
    <div id="packBox" class="col"></div>
    <div class="divider"></div>
    <h3>Add many posts from a CSV</h3>
    <p class="text-2 small">Up to 500 rows, added to the end of your queue. Columns: <code>text</code> and <code>accounts</code> (account names separated by <code>;</code>).</p>
    <textarea id="csv" rows="7" style="font-family:ui-monospace,monospace;font-size:12.5px" placeholder='text,accounts\n"Hello world!","My Bluesky;My Mastodon"\n"Another one","My Bluesky"'></textarea>
    <div class="row"><input type="file" id="csvFile" accept=".csv,text/csv" style="max-width:260px"><span class="grow"></span><button class="btn primary" id="doImport">${icon('upload')} Import</button></div>
    <div id="importRes"></div>
    <div class="divider"></div>
    <h3>Export</h3>
    <p class="text-2 small">Download your posts and results (including likes, reposts and replies).</p>
    <div class="row"><a class="btn" href="/api/export.csv" download>${icon('download')} History (CSV)</a><a class="btn" href="/api/export.json" download>${icon('download')} Everything (JSON)</a></div>`,
  onOpen: (d) => {
    contentPack($('#packBox', d), d, after);
    $('#csvFile', d).onchange = async (e) => { $('#csv', d).value = await e.target.files[0].text(); };
    $('#doImport', d).onclick = async (e) => {
      const b = e.currentTarget; b.classList.add('loading');
      try {
        const r = await api('/bulk', { method: 'POST', raw: $('#csv', d).value, headers: { 'content-type': 'text/csv' } });
        $('#importRes', d).innerHTML = `<div class="callout">${icon('check')}<div><b>${r.created} post${r.created === 1 ? '' : 's'} added to your queue.</b>${r.errors.map((x) => `<div class="small" style="color:var(--bad)">Row ${x.row}: ${esc(x.error)}</div>`).join('')}</div></div>`;
        if (r.created) { await refreshCounts(); after(); }
      } catch (err) { toast(err.message, 'bad'); } finally { b.classList.remove('loading'); }
    };
  } });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Add a content pack: a .zip of finished posts. They go to the queue, where nothing is
 * published until you post it, unless you choose dates here.
 */
function contentPack(box, dialog, after) {
  // An 18+ group is kept apart from everything else, so it never takes part in this.
  const adult = new Set((state.adultGroups || []).map((g) => g.toLowerCase()));
  const accounts = state.accounts.filter((a) => !(a.groups || []).some((g) => adult.has(g.toLowerCase())));
  const picked = new Set();
  let pack = null, running = false, stop = false;

  box.innerHTML = `<h3>Add a content pack</h3>
    <p class="text-2 small">A .zip of finished posts. They wait in your queue, and nothing goes out until you post it.</p>
    <input type="file" id="packFile" accept=".zip,application/zip" aria-label="Content pack (.zip)" style="max-width:320px">
    <div id="packForm" class="col" hidden></div><div id="packRes" aria-live="polite"></div>`;
  const form = $('#packForm', box), res = $('#packRes', box);

  const chosen = () => { const w = Number($('#packWeek', form).value); return w ? pack.posts.filter((p) => p.week === w) : pack.posts; };
  const dated = () => $('#packWhen .on', form)?.dataset.w === 'dates' && picked.size > 0;
  const times = (posts) => schedule(pack, posts, $('#packDay', form).value, (day) => fromLocalInput(`${day}T${$('#packTime', form).value || '09:00'}`));
  function redraw() {
    const n = chosen().length, offers = chosen().filter((p) => p.promo).length;
    $$('.chip', form).forEach((c) => { const on = picked.has(Number(c.dataset.id)); c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
    const types = accounts.filter((a) => picked.has(a.id)).map((a) => a.type), twice = types.find((t, i) => types.indexOf(t) !== i);
    $('#packNone', form).textContent = !accounts.length ? 'No accounts connected yet. The posts will wait in your queue. Add the same pack again once you have connected some.'
      : !picked.size ? 'None picked: the posts will wait in your queue without accounts. Add the same pack again later to give them some.'
      : twice ? `You picked more than one ${netLabel(twice)} account. The same post on several accounts of one network can be treated as spam, so it is safer to give each account its own posts.` : '';
    $('#packWhen', form).hidden = !picked.size;
    $('#packSells', form).hidden = !offers;
    $('#packSells > span:last-child', form).textContent = `${plural(offers, 'post')} ${offers === 1 ? 'offers' : 'offer'} something of yours: say so on TikTok, which asks for it`;
    $('#packDates', form).hidden = !dated();
    if (dated()) {
      const from = $('#packDay', form).value, date = (day) => esc(fmt.date(fromLocalInput(`${day}T12:00`)));
      const past = pack.ownDays ? times(chosen()).filter((t) => !t).length : 0;
      const span = pack.ownDays ? `each on its own day, from ${date(pack.posts[0].day)} to ${date(pack.posts.at(-1).day)}.${past ? ` ${past === 1 ? 'One of those days has passed, so that post waits' : `${past} of those days have passed, so those posts wait`} in your queue.` : ''}` : from && `one a day until ${date(addDays(from, n - 1))}.`;
      $('#packSpan', form).innerHTML = past === n ? 'All of these days have passed. Keep the posts in the queue instead.' : span ? `These go out <b>by themselves</b>, ${span}${state.settings.autoPublish ? '' : ' Automatic publishing is not switched on yet: <a href="#/settings?s=schedule">set it up</a> first.'}` : '';
    }
    $('#packGo', form).innerHTML = dated() ? `${icon('clock')} Schedule ${plural(n, 'post')}` : `${icon('queue')} Add ${plural(n, 'post')} to the queue`;
  }

  $('#packFile', box).onchange = async (e) => {
    const file = e.target.files[0];
    res.innerHTML = ''; form.hidden = true;
    if (!file) return;
    try { pack = await openPack(file); } catch (err) { res.innerHTML = `<div class="callout bad">${icon('alert')}<div>${esc(err.message)}</div></div>`; return; }
    const count = (f) => pack.posts.filter(f).length, videos = count((p) => p.narrated), many = count((p) => p.media.length > 1), drawn = count((p) => p.aiPictures);
    const weeks = [...new Set(pack.posts.map((p) => p.week))].filter(Boolean);
    const next = new Date(); next.setDate(next.getDate() + ((8 - next.getDay()) % 7 || 7));
    form.innerHTML = `<div><b>${esc(pack.name)}</b><div class="muted small">${plural(pack.posts.length, 'post')}: ${[videos && plural(videos, 'video'), many && plural(many, 'carousel'), pack.posts.length - videos - many && plural(pack.posts.length - videos - many, 'picture')].filter(Boolean).join(', ')}</div></div>
      ${weeks.length > 1 && !pack.ownDays ? `<label class="field" style="max-width:220px">Which posts<select id="packWeek"><option value="0">All of them</option>${weeks.map((w) => `<option value="${w}">Week ${w}</option>`).join('')}</select></label>` : '<input type="hidden" id="packWeek" value="0">'}
      <div class="col" style="gap:6px"><span class="small bold">Post to</span>
        <div class="row">${accounts.map((a) => `<button type="button" class="chip" data-id="${a.id}" data-tip="${esc(`${netLabel(a.type)} · ${a.handle || a.name}`)}">${avatar(a, 'sm')}<span class="ellipsis" style="max-width:150px">${esc(a.name)}</span></button>`).join('')}</div>
        <span class="muted small" id="packNone"></span></div>
      <div class="col" id="packWhen" style="gap:8px"><div class="seg" style="justify-self:start"><button type="button" class="on" data-w="queue">${icon('queue')} Keep in the queue</button><button type="button" data-w="dates">${icon('clock')} ${pack.ownDays ? 'On their own days' : 'One a day'}</button></div>
        <div id="packDates" class="col" style="gap:6px"><div class="row" style="align-items:end"><label class="field"${pack.ownDays ? ' hidden' : ''}>First post<input type="date" id="packDay" value="${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}"></label><label class="field">Time<input type="time" id="packTime" value="09:00"></label><span class="muted small" style="padding-bottom:9px">${esc(state.user.tz)}</span></div><p class="small" id="packSpan"></p></div></div>
      ${videos || drawn ? `<label class="check small"><span class="switch"><input type="checkbox" id="packAi" checked><span></span></span> ${!drawn ? 'The voice in the videos is made by a computer' : videos ? 'The photos and the voice in the videos are made with AI' : 'The photos are made with AI'}: add the AI label</label>` : ''}
      <label class="check small" id="packSells"><span class="switch"><input type="checkbox" id="packPromo" checked><span></span></span> <span></span></label>
      <div class="row"><button type="button" class="btn primary" id="packGo"></button><button type="button" class="btn ghost" id="packStop" hidden>Stop</button></div>
      <div id="packProg" hidden><progress max="1" value="0" style="width:100%"></progress><div class="small text-2" id="packStep"></div></div>`;
    form.hidden = false;
    $$('.chip', form).forEach((c) => { c.onclick = () => { const id = Number(c.dataset.id); picked.has(id) ? picked.delete(id) : picked.add(id); redraw(); }; });
    $('#packWhen', form).onclick = (ev) => { const b = ev.target.closest('[data-w]'); if (!b) return; $$('[data-w]', form).forEach((x) => x.classList.toggle('on', x === b)); redraw(); };
    for (const id of ['#packWeek', '#packDay', '#packTime']) $(id, form).onchange = redraw;
    $('#packStop', form).onclick = () => { stop = true; $('#packStep', form).textContent = 'Stopping after this one…'; };
    $('#packGo', form).onclick = busy($('#packGo', form), run);
    redraw();
  };

  async function run() {
    if (state.storage === 'none') throw new Error(NEEDS_BLOB);
    const posts = chosen(), dates = dated(), day = $('#packDay', form).value, time = $('#packTime', form).value;
    if (dates && (!day || !time)) throw new Error('Pick the first day and a time');
    const plan = dates ? times(posts) : [], when = (i) => plan[i] ?? null;
    if (dates && !plan.some(Boolean)) throw new Error('All of these days have passed. Keep the posts in the queue instead.');
    if (dates && !pack.ownDays && new Date(plan[0]) < new Date()) throw new Error('The first post would be in the past. Pick a later day or time.');
    running = true; stop = false; res.innerHTML = '';
    const bar = $('progress', form), fields = $$('input, select, .chip, .seg button', box);
    fields.forEach((el) => { el.disabled = true; });
    $('#packProg', form).hidden = false; $('#packStop', form).hidden = false;
    let r;
    try {
      r = await addPack({
        pack, posts, accounts: accounts.filter((a) => picked.has(a.id)), providers: state.providers, count: countFor, when,
        aiLabel: $('#packAi', form)?.checked ?? false, promo: $('#packPromo', form).checked,
        stopped: () => stop,
        onStep: (i, p) => { bar.value = i / posts.length; $('#packStep', form).textContent = `${i + 1} of ${posts.length}: ${p.title}`; },
        io: {
          existing: () => api('/posts?limit=10000'),
          upload: async (f, alt) => { const m = await uploadFile(f); if (alt) await api(`/media/${m.id}`, { method: 'PATCH', body: { alt } }).catch(() => {}); return m.id; },
          create: (body) => api('/posts', { method: 'POST', body }),
          update: (id, body) => api(`/posts/${id}`, { method: 'PUT', body }),
        },
      });
    } finally {
      running = false;
      fields.forEach((el) => { el.disabled = false; });
      $('#packProg', form).hidden = true; $('#packStop', form).hidden = true;
      await refreshCounts();
    }
    const left = r.skipped.length ? [...new Set(r.skipped.flatMap((x) => x.accounts.map((a) => a.name)))] : [];
    const head = r.added ? `${plural(r.added, 'post')} ${dates ? 'scheduled' : 'added to your queue'}.` : r.changed ? `${plural(r.changed, 'post')} updated.` : r.already ? 'You already have all of these.' : 'Nothing was added.';
    res.innerHTML = `<div class="callout ${r.failed.length ? 'warn' : ''}">${icon(r.failed.length ? 'alert' : 'check')}<div><b>${head} Nothing has been posted.</b>
      ${r.made > r.added ? `<div class="small">You will see ${r.made} in the list: some networks need different files, so those posts are split.</div>` : ''}
      ${r.added && r.changed ? `<div class="small">${plural(r.changed, 'post')} that you already had got the new accounts or dates.</div>` : ''}
      ${r.already && (r.added || r.changed) ? `<div class="small">${plural(r.already, 'post')} that you already had stayed as ${r.already === 1 ? 'it was' : 'they were'}.</div>` : ''}
      ${left.length ? `<div class="small">${esc(left.join(', '))} only got the videos, because pictures can't be posted there.</div>` : ''}
      ${r.failed.map((f) => `<div class="small" style="color:var(--bad)">Post ${f.post.no}, ${esc(f.post.title)}: ${esc(f.error)}</div>`).join('')}
      ${r.stopped ? '<div class="small">It stopped before the end. Add the same file again to carry on: nothing is added twice.</div>' : ''}</div></div>`;
    after();
  }

  dialog.addEventListener('close', () => { if (running) { stop = true; toast('Stopped. Add the same file again to carry on: nothing is added twice.'); } });
}
