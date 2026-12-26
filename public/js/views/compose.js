import { $, $$, api, state, esc, icon, avatar, netLabel, netColor, countFor, richText, toast, toastError, busy, modal, menu, fmt, go, debounce, statusBadge, accountById, refresh, uploadFile, toLocalInput, fromLocalInput, NEEDS_BLOB } from '../core.js';
import { publishToast } from './postcard.js';

const DRAFT_KEY = 'composer-draft';

const store = {
  get() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } },
  set(v) { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  clear() { try { localStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ } },
};

export async function render(root, params) {
  const s = { id: null, post: null, text: '', media: [], accountIds: new Set(), overrides: {}, customize: false, mode: 'queue', when: '', recycle: false, recycleDays: 7, recycleLeft: '', notes: '', uploads: 0, parts: [], allowRisky: false, aiLabel: false, promo: '' };

  if (params.get('id')) {
    const p = await api(`/posts/${params.get('id')}`);
    Object.assign(s, { id: p.id, post: p, text: p.text, media: p.mediaItems.filter((m) => !m.missing), accountIds: new Set(p.deliveries.map((d) => d.account_id)), overrides: { ...p.overrides }, customize: Object.keys(p.overrides).length > 0, parts: p.parts.map((x) => ({ text: x.text, media: x.mediaItems.filter((m) => !m.missing) })), notes: p.notes || '', allowRisky: !!p.allow_risky, aiLabel: !!p.ai_label, promo: p.promo || '', recycle: !!p.recycle_days, recycleDays: p.recycle_days || 7, recycleLeft: p.recycle_left ?? '' });
    if (p.scheduled_at) { s.mode = 'schedule'; s.when = toLocalInput(p.scheduled_at); }
  } else {
    const saved = store.get();
    if (saved && !params.toString()) {
      Object.assign(s, { text: saved.text || '', overrides: saved.overrides || {}, customize: !!saved.customize, mode: ['now', 'schedule', 'slot'].includes(saved.mode) ? saved.mode : 'queue', when: saved.when || '', notes: saved.notes || '', aiLabel: !!saved.aiLabel, promo: saved.promo || '' });
      s.accountIds = new Set((saved.accountIds || []).filter((id) => accountById(id)));
      if (saved.media?.length) { const lib = await api('/media'); s.media = lib.filter((m) => saved.media.includes(m.id)); }
    } else {
      const last = store.get()?.accountIds || [];
      s.accountIds = new Set(last.filter((id) => accountById(id)));
    }
    // Arriving from a free slot on the calendar: start scheduled for exactly that time.
    if (params.get('at')) { s.mode = 'schedule'; s.when = params.get('at'); }
    if (params.get('text')) s.text = params.get('text');
    if (params.get('media')) { const ids = params.get('media').split(',').map(Number); const lib = await api('/media'); s.media = lib.filter((m) => ids.includes(m.id)); }
  }
  if (!state.accounts.length) s.mode = 'queue';
  const readOnly = s.post && ['published', 'publishing'].includes(s.post.status);

  root.innerHTML = `<div class="page">
    <div class="page-head">
      <div class="grow"><h1>${s.id ? `Edit post` : 'Create post'}</h1><p class="sub">${s.id ? `${statusBadge(s.post.status)} added ${fmt.dateTime(s.post.created_at)}` : 'Write once, publish everywhere — add it to your queue, then post when you’re ready.'}</p></div>
      ${s.id ? '' : `<button class="btn ghost sm" id="clear">${icon('x')} Clear</button>`}
    </div>
    ${readOnly ? `<div class="callout warn">${icon('info')}<div>This post is already published and can't be changed. <a href="#" id="dup">Duplicate it</a> to post it again.</div></div>` : ''}
    <div class="composer">
      <div class="col gap-lg">
        <section class="card card-pad col">
          <div class="row"><h3>Post to</h3><span class="muted small" id="selCount"></span><a class="small right" href="#/accounts">${icon('plus', '')} Connect accounts</a></div>
          <div class="row" id="groups"></div>
          <div class="row" id="accs"></div>
        </section>

        ${s.id ? '' : `<section class="card card-pad col" id="startBox">
          <div class="row"><h3>Start from</h3><span class="muted small grow">Where is this post coming from?</span></div>
          <div class="row" id="sources">
            <button type="button" class="chip plain" data-src="drive" data-tip="Pick a video from a Drive folder — its description comes along">${icon('download')} Google Drive</button>
            <button type="button" class="chip plain" data-src="clip" data-tip="Trim a long video into a short vertical clip">${icon('scissors')} Video clip</button>
            <button type="button" class="chip plain" data-src="image" data-tip="Add a picture, and crop it to a network's shape">${icon('image')} Picture</button>
            <button type="button" class="chip plain" data-src="manual" data-tip="Just type">${icon('compose')} Write it myself</button>
          </div>
        </section>`}

        <section class="col">
          <div class="editor" id="editor">
            <textarea id="text" rows="7" placeholder="What would you like to share?" aria-label="Post text"></textarea>
            <div class="thumbs" id="thumbs"></div>
            <div class="tools">
              <button class="btn ghost sm" id="addMedia" data-tip="Add photos or videos (or drag & drop / paste)">${icon('image')} Media</button>
              <button class="btn ghost sm" id="snip" data-tip="Insert a saved hashtag set or snippet">${icon('hash')} Snippets</button>
              <button class="btn ghost sm" id="ai" data-tip="AI writing help">${icon('sparkle')} AI assist</button>
              <button class="btn ghost sm" id="proof" data-tip="Check spelling and grammar — you approve each fix">${icon('check')} Grammar</button>
              <label class="check small" style="margin-left:6px" data-tip="Write a different version for each account"><span class="switch"><input type="checkbox" id="customize"><span></span></span> Customize per network</label>
              <div class="counts" id="counts"></div>
            </div>
            <input type="file" id="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime" multiple hidden>
          </div>
          <div id="parts" class="col"></div>
          <button type="button" class="btn ghost sm" id="addPart" style="justify-self:start">${icon('plus')} Add to thread</button>
          <div id="overrides" class="col"></div>
        </section>

        <section class="card card-pad when-box">
          <div class="seg" id="mode">
            <button data-m="queue">${icon('queue')} Add to queue</button>
            <button data-m="schedule">${icon('clock')} Schedule</button>
            <button data-m="slot">${icon('calendar')} Next free time</button>
            <button data-m="now">${icon('send')} Post now</button>
          </div>
          <div id="whenDetail"></div>
          <div class="divider"></div>
          <label class="check"><span class="switch"><input type="checkbox" id="recycle"><span></span></span> ${icon('recycle')} Evergreen — repost this automatically</label>
          <div class="row" id="recycleBox">
            <span class="text-2 small">every</span><input type="number" id="rDays" min="1" max="365" style="width:80px"><span class="text-2 small">days,</span>
            <input type="number" id="rLeft" min="1" max="100" placeholder="∞" style="width:80px"><span class="text-2 small">more times (empty = forever)</span>
          </div>
          <label class="check"><span class="switch"><input type="checkbox" id="aiMade"><span></span></span> ${icon('sparkle')} Made with AI — add the label</label>
          <p class="hint" id="aiNote"></p>
          <label class="field" style="max-width:320px">Does it sell something?
            <select id="promo"><option value="">No</option><option value="own">Yes, something of mine</option><option value="paid">Yes, and somebody paid me for it</option></select></label>
          <p class="hint" id="promoNote"></p>
          <details ${s.notes ? 'open' : ''}><summary class="small text-2" style="cursor:pointer">Private notes</summary><textarea id="notes" rows="2" placeholder="Only you see this" style="margin-top:8px"></textarea></details>
        </section>

        <div class="problems" id="problems"></div>
        <p class="hint" id="tiktokTerms" hidden></p>
        <div class="footer-bar">
          ${s.id ? `<a class="btn ghost" href="#/queue">Cancel</a>` : ''}
          <button class="btn primary" id="submit">Post now</button>
        </div>
      </div>
      <aside class="previews" id="previews" aria-label="Previews"></aside>
    </div>
  </div>`;

  const ta = $('#text', root);
  ta.value = s.text;
  $('#notes', root).value = s.notes;
  $('#customize', root).checked = s.customize;
  $('#recycle', root).checked = s.recycle;
  $('#aiMade', root).checked = s.aiLabel;
  $('#promo', root).value = s.promo;
  $('#rDays', root).value = s.recycleDays;
  $('#rLeft', root).value = s.recycleLeft;

  const selected = () => [...s.accountIds].map(accountById).filter(Boolean);
  const textFor = (acc) => (s.customize && s.overrides[acc.id] !== undefined ? s.overrides[acc.id] : s.text);
  const persist = debounce(() => {
    if (s.id) return;
    store.set({ text: s.text, media: s.media.map((m) => m.id), accountIds: [...s.accountIds], overrides: s.overrides, customize: s.customize, mode: s.mode, when: s.when, notes: s.notes, aiLabel: s.aiLabel, promo: s.promo, parts: s.parts.map((x) => ({ text: x.text, media: x.media.map((m) => m.id) })) });
  }, 400);

  // ---------- accounts
  /**
   * With a dozen accounts, picking four of them one by one is the slow part. Group chips
   * take the whole category in one click: on if every account in it is selected, half-lit
   * if only some are.
   */
  function renderGroups() {
    const box = $('#groups', root);
    const groups = state.groups || [];
    if (!groups.length) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const members = (g) => state.accounts.filter((a) => a.groups?.includes(g));
    box.innerHTML = `<span class="muted small" style="margin-right:2px">Groups</span>`
      + groups.map((g) => {
        const mine = members(g);
        const on = mine.length && mine.every((a) => s.accountIds.has(a.id));
        const some = !on && mine.some((a) => s.accountIds.has(a.id));
        const adult = isAdult(g);
        const tip = `${mine.length} account${mine.length === 1 ? '' : 's'}: ${mine.map((a) => a.name).join(', ')}`
          + (adult ? ' · adult — posts on its own, never alongside another group' : '');
        return `<button type="button" class="chip plain ${on ? 'on' : ''} ${some ? 'part' : ''} ${adult ? 'adult' : ''}" data-g="${esc(g)}"
          data-tip="${esc(tip)}">${adult ? '18+ ' : ''}${esc(g)}<span class="n">${mine.length}</span></button>`;
      }).join('');
  }
  const isAdult = (g) => (state.adultGroups || []).some((x) => x.toLowerCase() === String(g).toLowerCase());
  const adultAccount = (a) => (a.groups || []).some(isAdult);

  $('#groups', root).onclick = (e) => {
    const b = e.target.closest('[data-g]'); if (!b) return;
    const g = b.dataset.g;
    const mine = state.accounts.filter((a) => a.groups?.includes(g));
    const allOn = mine.every((a) => s.accountIds.has(a.id));
    // An adult group goes out on its own. Picking one clears everything else rather than
    // letting it ride along to a network that would close the account over it.
    if (!allOn && isAdult(g)) s.accountIds.clear();
    else if (!allOn && [...s.accountIds].map(accountById).filter(Boolean).some(adultAccount)) s.accountIds.clear();
    for (const a of mine) allOn ? s.accountIds.delete(a.id) : s.accountIds.add(a.id);
    renderGroups(); renderAccounts(); renderOverrides(); renderParts(); update();
  };

  function renderAccounts() {
    const accs = state.accounts;
    $('#accs', root).innerHTML = accs.length
      ? accs.map((a) => `<button type="button" class="chip ${s.accountIds.has(a.id) ? 'on' : ''} ${a.status !== 'ok' ? 'warn' : ''}" data-id="${a.id}" aria-pressed="${s.accountIds.has(a.id)}" data-tip="${esc(`${netLabel(a.type)} · ${a.handle || a.name}${a.status !== 'ok' ? ' · needs attention' : ''}`)}">${avatar(a, 'sm')}<span class="ellipsis" style="max-width:150px">${esc(a.name)}</span></button>`).join('')
        + (accs.length > 1 ? `<button type="button" class="btn ghost sm" id="all">${s.accountIds.size === accs.length ? 'None' : 'All'}</button>` : '')
      : `<div class="callout">${icon('info')}<div>No accounts yet. <a href="#/accounts">Connect your first account</a> — you can still add this to your queue and pick accounts later.</div></div>`;
    $('#selCount', root).textContent = s.accountIds.size ? `${s.accountIds.size} selected` : '';
  }
  $('#accs', root).onclick = (e) => {
    if (e.target.closest('#all')) { s.accountIds = s.accountIds.size === state.accounts.length ? new Set() : new Set(state.accounts.map((a) => a.id)); }
    else { const c = e.target.closest('.chip'); if (!c) return; const id = Number(c.dataset.id); s.accountIds.has(id) ? s.accountIds.delete(id) : s.accountIds.add(id); }
    renderGroups(); renderAccounts(); renderOverrides(); renderParts(); update();
  };

  // ---------- counters, previews, problems
  function renderCounts() {
    const types = [...new Set(selected().map((a) => a.type))];
    $('#counts', root).innerHTML = (s.customize ? [] : types).map((t) => {
      const n = countFor(t, s.text), lim = state.providers[t].limit;
      return `<span class="pill ${n > lim ? 'over' : ''}" data-tip="${esc(netLabel(t))}: ${n} of ${lim} characters"><span class="dot" style="background:${netColor(t)}"></span>${lim - n}</span>`;
    }).join('') || (s.customize ? '' : `<span class="muted small">${[...s.text].length} characters</span>`);
    const first = [...new Set(selected().map((a) => a.type))][0];
    $$('.part', root).forEach((el, i) => {
      const pill = el.querySelector('[data-count]');
      if (!pill || !first) return;
      const n = countFor(first, s.parts[i].text), lim = state.providers[first].limit;
      pill.className = `pill ${n > lim ? 'over' : ''}`;
      pill.textContent = `${n} / ${lim}`;
    });
    $$('.override', root).forEach((el) => {
      const a = accountById(el.dataset.id); if (!a) return;
      const n = countFor(a.type, textFor(a)), lim = state.providers[a.type].limit;
      el.querySelector('.pill').className = `pill ${n > lim ? 'over' : ''}`;
      el.querySelector('.pill').textContent = `${n} / ${lim}`;
    });
  }

  const mediaHtml = (items, ig) => (items.length ? `<div class="pv-media ${ig ? 'ig' : `n${Math.min(items.length, 4)}`}">${(ig ? items.slice(0, 1) : items.slice(0, 4)).map((m) => (m.mime.startsWith('video/') ? `<video src="${esc(m.url)}" muted preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="${esc(m.alt)}">`)).join('')}</div>${ig && items.length > 1 ? `<div class="center tiny muted">1 / ${items.length} · carousel</div>` : ''}` : '');
  function renderPreviews() {
    const accs = selected();
    if (!accs.length) { $('#previews', root).innerHTML = `<div class="card empty">${icon('eye')}<div>Pick accounts to see live previews.</div></div>`; return; }
    $('#previews', root).innerHTML = `<div class="row"><h3>Preview</h3><span class="muted small">how it will look</span></div>` + accs.slice(0, 8).map((a) => {
      const t = textFor(a), lim = state.providers[a.type].limit, ig = a.type === 'instagram';
      const body = `<div class="pv-text">${richText(t, lim)}</div>`
        + (s.parts.length ? s.parts.map((part, i) => `<div class="pv-part"><span class="muted tiny">${state.providers[a.type].thread === 'comment' ? 'comment' : `${i + 2}/${s.parts.length + 1}`}</span><div class="pv-text">${richText(part.text, lim)}</div>${mediaHtml(part.media, false)}</div>`).join('') : '');
      return `<article class="pv"><div class="pv-head">${avatar(a)}<div class="grow" style="min-width:0"><div class="pv-name ellipsis">${esc(a.name)}</div><div class="pv-handle ellipsis">${esc(a.handle || netLabel(a.type))} · now</div></div><span class="muted tiny">${esc(netLabel(a.type))}</span></div>
        ${ig ? mediaHtml(s.media, true) + body : body + mediaHtml(s.media, false)}
        ${ig && !s.media.length ? `<div class="problem">${icon('alert')}Instagram needs an image or video</div>` : ''}
        <div class="pv-foot"><span class="metric">${icon('reply')}</span><span class="metric">${icon('repost')}</span><span class="metric">${icon('heart')}</span></div></article>`;
    }).join('') + (accs.length > 8 ? `<p class="muted small center">+ ${accs.length - 8} more</p>` : '');
  }

  const checkProblems = debounce(async () => {
    const box = $('#problems', root);
    if (!box) return;
    if (!s.accountIds.size || (!s.text.trim() && !s.media.length)) { box.innerHTML = ''; return; }
    try {
      const { problems, risks } = await api('/posts/check', { method: 'POST', body: payload() });
      // A platform rule you are allowed to overrule is shown apart from a real error, with
      // the switch that overrules it, so accepting one is always something you did on purpose.
      const hard = problems.filter((p) => !risks.includes(p));
      box.innerHTML = hard.map((p) => `<div class="problem">${icon('alert')}<span>${esc(p)}</span></div>`).join('')
        + (risks.length ? `<div class="problem risk"><div>${icon('alert')}
            <b>Against the platform's rules</b>
            <ul>${risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
            <label class="check"><span class="switch"><input type="checkbox" id="risky" ${s.allowRisky ? 'checked' : ''}><span></span></span>
              Post it anyway and let the platform decide</label>
            ${s.allowRisky ? '<p class="hint">It will be sent. Whatever comes back is in the activity log.</p>' : ''}
          </div></div>` : '');
      $('#risky', box)?.addEventListener('change', (e) => { s.allowRisky = e.target.checked; update(); });
    } catch { /* offline — the server validates on submit anyway */ }
  }, 450);

  /** Which of the chosen networks will show the label, and what it changes for a Facebook video. */
  function renderAiNote() {
    const types = [...new Set(selected().map((a) => a.type))];
    const shows = new Intl.ListFormat('en').format(types.filter((t) => state.providers[t].aiLabel === 'auto').map(netLabel));
    $('#aiNote', root).textContent = !s.aiLabel ? 'Switch this on if a computer drew, filmed or voiced it. Instagram, Facebook, Threads, TikTok and X ask for it, and Instagram and Facebook stop recommending realistic AI posts that leave it off.'
      : !types.length ? 'The networks that have a label for this will get it.'
      : (shows ? `${shows} will get the label.` : 'None of the accounts you picked has a label for this.')
        + (types.includes('facebook') && s.media.some((m) => m.mime.startsWith('video/')) ? ' Facebook takes a labelled video as a reel, so it has to be upright and 3 to 90 seconds long.' : '');
  }
  $('#aiMade', root).onchange = (e) => { s.aiLabel = e.target.checked; update(); };

  /** Which networks will say that it sells something, and where you have to say it yourself. */
  function renderPromoNote() {
    const types = [...new Set(selected().map((a) => a.type))], names = (l) => new Intl.ListFormat('en').format(l.map(netLabel));
    const label = types.filter((t) => (state.providers[t].promo || []).includes(s.promo)), rest = types.filter((t) => !label.includes(t));
    $('#promoNote', root).textContent = !s.promo ? 'TikTok asks this about every post, even when what you sell is your own.'
      : s.promo === 'own' ? (label.length ? 'TikTok will show “Promotional content” on it.' : 'Only TikTok has a label for this.')
      : [label.length ? `${names(label)} will show that it’s a paid partnership.` : '', rest.length ? `${names(rest)}: say it in the caption, for example with #ad.` : ''].filter(Boolean).join(' ') || 'TikTok, YouTube, Instagram and X have a label for this.';
  }
  /** TikTok wants this sentence next to the button. */
  function renderTikTokTerms() {
    const legal = (page, name) => `<a href="https://www.tiktok.com/legal/page/global/${page}/en" target="_blank" rel="noopener">${name}</a>`, box = $('#tiktokTerms', root);
    box.hidden = !selected().some((a) => a.type === 'tiktok');
    box.innerHTML = `By posting, you agree to TikTok’s ${s.promo === 'paid' ? `${legal('bc-policy', 'Branded Content Policy')} and ` : ''}${legal('music-usage-confirmation', 'Music Usage Confirmation')}. It can take a few minutes before the post shows on your profile.`;
  }
  $('#promo', root).onchange = (e) => { s.promo = e.target.value; update(); };

  function update() { renderCounts(); renderPreviews(); renderAiNote(); renderPromoNote(); renderTikTokTerms(); checkProblems(); persist(); }
  ta.oninput = () => { s.text = ta.value; update(); };
  $('#notes', root).oninput = (e) => { s.notes = e.target.value; persist(); };

  // ---------- thread parts
  function renderParts() {
    const types = [...new Set(selected().map((a) => a.type))];
    const cannot = types.filter((t) => (state.providers[t].thread || 'none') === 'none');
    const comments = types.filter((t) => state.providers[t].thread === 'comment');
    $('#parts', root).innerHTML = s.parts.map((part, i) => `
      <div class="part" data-i="${i}">
        <div class="row"><span class="badge nodot">${i + 2}</span><span class="muted small">${comments.length ? 'posted as a comment on ' + comments.map((t) => netLabel(t)).join(', ') : 'reply in the thread'}</span>
          <span class="right row">
            <span class="pill" data-count></span>
            <button class="btn ghost sm icon" data-pact="media" data-tip="Add media">${icon('image')}</button>
            <button class="btn ghost sm icon" data-pact="up" data-tip="Move up" ${i === 0 ? 'disabled' : ''}>${icon('chevL', 'rot90')}</button>
            <button class="btn ghost sm icon danger" data-pact="rm" data-tip="Remove">${icon('trash')}</button>
          </span></div>
        <textarea rows="3" placeholder="Next part of the thread…">${esc(part.text)}</textarea>
        <div class="thumbs small-thumbs">${part.media.map((m, j) => `<div class="thumb" data-j="${j}">${m.mime.startsWith('video/') ? `<video src="${esc(m.url)}" muted preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="">`}<button class="x" data-pact="rmmedia" aria-label="Remove">✕</button></div>`).join('')}</div>
      </div>`).join('')
      + (s.parts.length && cannot.length ? `<div class="problem">${icon('alert')}<span>${esc(cannot.map((t) => netLabel(t)).join(', '))} can't do threads — remove those accounts or the extra parts.</span></div>` : '');
    $('#addPart', root).innerHTML = `${icon('plus')} ${s.parts.length ? 'Add another part' : 'Add to thread'}`;
    renderCounts();
  }
  $('#addPart', root).onclick = () => { s.parts.push({ text: '', media: [] }); renderParts(); update(); setTimeout(() => $$('#parts textarea', root).at(-1)?.focus()); };
  $('#parts', root).addEventListener('input', (e) => {
    const box = e.target.closest('.part'); if (!box) return;
    s.parts[Number(box.dataset.i)].text = e.target.value;
    update();
  });
  $('#parts', root).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pact]'); if (!b) return;
    const i = Number(b.closest('.part').dataset.i);
    if (b.dataset.pact === 'rm') s.parts.splice(i, 1);
    if (b.dataset.pact === 'up') [s.parts[i - 1], s.parts[i]] = [s.parts[i], s.parts[i - 1]];
    if (b.dataset.pact === 'rmmedia') s.parts[i].media.splice(Number(b.closest('.thumb').dataset.j), 1);
    if (b.dataset.pact === 'media') {
      if (state.storage === 'none') return toast(NEEDS_BLOB, 'bad');
      const picked = await pickMedia();
      if (picked) s.parts[i].media.push(...picked);
    }
    renderParts(); update();
  });

  // ---------- per-network overrides
  function renderOverrides() {
    const box = $('#overrides', root);
    if (!s.customize) { box.innerHTML = ''; return; }
    const accs = selected();
    box.innerHTML = accs.length ? accs.map((a) => `<div class="override" data-id="${a.id}">
      <div class="row">${avatar(a, 'sm')}<b class="grow ellipsis">${esc(a.name)}</b><span class="pill"></span>
        <button class="btn ghost sm" data-act="adapt" data-tip="Let AI adapt the main text for ${esc(netLabel(a.type))}">${icon('sparkle')}</button>
        <button class="btn ghost sm" data-act="reset" data-tip="Use the main text">${icon('retry')}</button></div>
      <textarea rows="3" placeholder="Same as main text">${esc(s.overrides[a.id] ?? '')}</textarea></div>`).join('')
      : '<p class="muted small">Select accounts above to customize each one.</p>';
    renderCounts();
  }
  $('#overrides', root).addEventListener('input', (e) => {
    const o = e.target.closest('.override'); if (!o) return;
    const v = e.target.value;
    if (v.trim()) s.overrides[o.dataset.id] = v; else delete s.overrides[o.dataset.id];
    update();
  });
  $('#overrides', root).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const o = b.closest('.override'); const a = accountById(o.dataset.id);
    if (b.dataset.act === 'reset') { delete s.overrides[a.id]; o.querySelector('textarea').value = ''; update(); }
    if (b.dataset.act === 'adapt') {
      busy(b, async () => {
        const pick = await aiOptions({ action: 'custom', instruction: `Adapt this post for ${netLabel(a.type)}: match the platform's style and conventions.`, text: s.text, networks: [a.type] });
        if (pick != null) { s.overrides[a.id] = pick; o.querySelector('textarea').value = pick; update(); }
      })();
    }
  });
  $('#customize', root).onchange = (e) => { s.customize = e.target.checked; renderOverrides(); update(); };

  // ---------- media
  function renderThumbs() {
    $('#thumbs', root).innerHTML = s.media.map((m, i) => `<div class="thumb" data-i="${i}">
      ${m.mime.startsWith('video/') ? `<video src="${esc(m.url)}" muted preload="metadata"></video><span class="vid">VIDEO</span>` : `<img src="${esc(m.url)}" alt="${esc(m.alt)}">`}
      <button class="x" data-act="rm" aria-label="Remove">✕</button>
      ${m.mime.startsWith('image/') ? `<button class="crop" data-act="crop" data-tip="Crop to a network's shape">${icon('image')}</button>` : ''}
      ${m.mime.startsWith('video/') ? `<button class="crop" data-act="clip" data-tip="Cut a short clip for TikTok, Reels or Shorts">${icon('scissors')}</button>` : ''}
      <button class="alt ${m.alt ? 'has' : ''}" data-act="alt" data-tip="${m.alt ? esc(m.alt) : 'Add a description for screen readers'}">ALT</button></div>`).join('')
      + Array.from({ length: s.uploads }, () => '<div class="thumb uploading"><span>Uploading…</span><span class="bar" style="width:0"></span></div>').join('');
  }
  async function addFiles(files) {
    for (const f of files) {
      s.uploads++; renderThumbs();
      try {
        const m = await uploadFile(f, (p) => { const bars = $$('.thumb.uploading .bar', root); if (bars[0]) bars[0].style.width = `${Math.round(p * 100)}%`; });
        s.media.push(m);
      } catch (e) { toastError(e); }
      s.uploads--; renderThumbs(); update();
    }
  }
  $('#addMedia', root).onclick = (e) => (state.storage === 'none' ? toast(NEEDS_BLOB, 'bad') : menu(e.currentTarget, [
    { label: 'Upload from device', icon: 'upload', onClick: () => $('#file', root).click() },
    { label: 'Choose from library', icon: 'image', onClick: pickFromLibrary },
    { label: 'Import from Google Drive', icon: 'download', onClick: () => fromDrive() },
  ]));
  $('#file', root).onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  const ed = $('#editor', root);
  ed.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); ed.classList.add('drag'); } });
  ed.addEventListener('dragleave', () => ed.classList.remove('drag'));
  ed.addEventListener('drop', (e) => { e.preventDefault(); ed.classList.remove('drag'); addFiles([...e.dataTransfer.files]); });
  ta.addEventListener('paste', (e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); addFiles(files); } });
  $('#thumbs', root).onclick = async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const i = Number(b.closest('.thumb').dataset.i), m = s.media[i];
    if (b.dataset.act === 'rm') { s.media.splice(i, 1); renderThumbs(); update(); }
    if (b.dataset.act === 'crop') {
      const { cropImage } = await import('../crop.js');
      const cropped = await cropImage(m);
      if (cropped) { s.media[i] = cropped; renderThumbs(); update(); }
    }
    if (b.dataset.act === 'clip') {
      const { makeClip } = await import('../clip.js');
      const clip = await makeClip(m);
      if (clip) { s.media[i] = clip; renderThumbs(); update(); }
    }
    if (b.dataset.act === 'alt') {
      modal({ title: 'Describe this image', body: `<p class="text-2 small">Alt text helps people using screen readers. It's sent to networks that support it.</p><textarea id="altText" rows="3" maxlength="1500">${esc(m.alt)}</textarea>`,
        actions: [{ label: 'Cancel' }, { label: 'Save', kind: 'primary', onClick: async (d) => { const r = await api(`/media/${m.id}`, { method: 'PATCH', body: { alt: $('#altText', d).value } }); m.alt = r.alt; renderThumbs(); renderPreviews(); } }],
        onOpen: (d) => $('#altText', d).focus() });
    }
  };
  /** Pick media from the library and return the chosen items. */
  function pickMedia() {
    return new Promise(async (resolve) => {
      const lib = await api('/media');
      if (!lib.length) { toast('Upload something in the Library first'); return resolve(null); }
      const chosen = new Set();
      let done = false;
      const m = modal({ title: 'Choose media', wide: true,
        body: `<div class="media-grid" id="pickp">${lib.map((x) => `<div class="media-card" data-id="${x.id}" role="button" tabindex="0"><div class="pic">${x.mime.startsWith('video/') ? `<video src="${esc(x.url)}" muted preload="metadata"></video>` : `<img src="${esc(x.url)}" alt="" loading="lazy">`}</div><div class="meta ellipsis">${esc(x.filename)}</div></div>`).join('')}</div>`,
        actions: [{ label: 'Cancel' }, { label: 'Add', kind: 'primary', onClick: () => { done = true; resolve(lib.filter((x) => chosen.has(x.id))); } }],
        onOpen: (d) => { $('#pickp', d).onclick = (e) => { const c = e.target.closest('.media-card'); if (!c) return; const id = Number(c.dataset.id); chosen.has(id) ? chosen.delete(id) : chosen.add(id); c.classList.toggle('sel'); }; } });
      m.el.addEventListener('close', () => !done && resolve(null));
    });
  }

  async function pickFromLibrary() {
    const lib = await api('/media');
    const chosen = new Set();
    modal({ title: 'Media library', wide: true,
      body: lib.length ? `<div class="media-grid" id="pick">${lib.map((m) => `<div class="media-card" data-id="${m.id}" role="button" tabindex="0"><div class="pic">${m.mime.startsWith('video/') ? `<video src="${esc(m.url)}" muted preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="" loading="lazy">`}</div><div class="meta ellipsis">${esc(m.filename)}</div></div>`).join('')}</div>` : '<div class="empty">Your library is empty — upload something first.</div>',
      actions: [{ label: 'Cancel' }, { label: 'Add selected', kind: 'primary', onClick: () => { for (const m of lib) if (chosen.has(m.id) && !s.media.some((x) => x.id === m.id)) s.media.push(m); renderThumbs(); update(); } }],
      onOpen: (d) => { $('#pick', d)?.addEventListener('click', (e) => { const c = e.target.closest('.media-card'); if (!c) return; const id = Number(c.dataset.id); chosen.has(id) ? chosen.delete(id) : chosen.add(id); c.classList.toggle('sel'); }); } });
  }

  // ---------- where a post starts: Drive, a clip, a picture, or just typing
  /**
   * Pull a clip and its description out of Google Drive. The description only replaces what
   * you have written if the box is still empty, so an import never eats your words.
   */
  async function fromDrive() {
    const { pickFromDrive } = await import('../drive.js');
    const got = await pickFromDrive();
    if (!got) return;
    s.media.push(got.media);
    if (got.description) {
      if (!s.text.trim()) { s.text = got.description; ta.value = s.text; }
      else insertAtCursor(got.description);
    }
    renderThumbs(); update();
    if (got.grammarError) toast(`Imported, but the grammar check failed: ${got.grammarError}`, 'bad');
    else if (got.grammar?.changed) await applyProof(got.grammar);
    else if (got.grammar) toast('Imported — the description already reads fine', 'ok');
    else if (!got.description) toast('Imported. No .txt beside it, so write the description yourself.');
  }

  async function fromClip() {
    const lib = (await api('/media')).filter((m) => m.mime.startsWith('video/'));
    if (!lib.length) return toast('Upload or import a video first, then clip it');
    const source = lib.length === 1 ? lib[0] : (await pickMedia())?.find((m) => m.mime.startsWith('video/'));
    if (!source) return;
    const { makeClip } = await import('../clip.js');
    const clip = await makeClip(source);
    if (clip) { s.media.push(clip); renderThumbs(); update(); }
  }

  async function fromImage() {
    menu($('[data-src=image]', root), [
      { label: 'Upload from device', icon: 'upload', onClick: () => $('#file', root).click() },
      { label: 'Choose from library', icon: 'image', onClick: pickFromLibrary },
    ]);
  }

  $('#sources', root)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-src]'); if (!b) return;
    $$('#sources .chip', root).forEach((c) => c.classList.toggle('on', c === b));
    if (b.dataset.src !== 'manual' && state.storage === 'none') return toast(NEEDS_BLOB, 'bad');
    if (b.dataset.src === 'drive') busy(b, fromDrive)();
    if (b.dataset.src === 'clip') busy(b, fromClip)();
    if (b.dataset.src === 'image') fromImage();
    if (b.dataset.src === 'manual') ta.focus();
  });

  // ---------- grammar
  /** Apply a proofread result to the editor, if it was accepted. */
  async function applyProof(res) {
    const { showProof } = await import('../proof.js');
    const fixed = await showProof(res);
    if (fixed == null) return;
    s.text = fixed; ta.value = fixed; update(); toast('Applied', 'ok');
  }
  $('#proof', root).onclick = busy($('#proof', root), async () => {
    const { checkGrammar } = await import('../proof.js');
    await applyProof(await checkGrammar(s.text));
  });

  // ---------- snippets
  function insertAtCursor(txt) {
    const { selectionStart: a, selectionEnd: b, value } = ta;
    const pre = value.slice(0, a), sep = pre && !/\s$/.test(pre) ? (txt.startsWith('#') ? ' ' : '\n\n') : '';
    ta.value = pre + sep + txt + value.slice(b);
    ta.selectionStart = ta.selectionEnd = (pre + sep + txt).length;
    ta.focus(); s.text = ta.value; update();
  }
  $('#snip', root).onclick = (e) => menu(e.currentTarget, [
    ...(state.snippets.length ? [{ heading: 'Insert' }, ...state.snippets.map((sn) => ({ label: sn.name, onClick: () => insertAtCursor(sn.body) })), 'sep'] : []),
    { label: 'Save selection as snippet…', icon: 'plus', onClick: saveSnippet },
    { label: 'Manage snippets', icon: 'settings', onClick: () => go('#/library?tab=snippets') },
  ]);
  function saveSnippet() {
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd) || ta.value;
    if (!sel.trim()) return toast('Write or select some text first');
    modal({ title: 'Save snippet', body: `<label class="field">Name<input id="snName" type="text" placeholder="e.g. Travel hashtags"></label><label class="field">Text<textarea id="snBody" rows="3">${esc(sel)}</textarea></label>`,
      actions: [{ label: 'Cancel' }, { label: 'Save', kind: 'primary', onClick: async (d) => { await api('/snippets', { method: 'POST', body: { name: $('#snName', d).value, body: $('#snBody', d).value } }); await refresh(); toast('Snippet saved', 'ok'); } }],
      onOpen: (d) => $('#snName', d).focus() });
  }

  // ---------- AI
  async function aiOptions(body) {
    let res;
    try { res = await api('/ai', { method: 'POST', body }); }
    catch (e) {
      if (/API key/.test(e.message)) {
        modal({ title: 'Set up the AI assistant', body: `<p class="text-2">Add an API key in Settings — Google Gemini has a free tier, or you can use Anthropic Claude. It is stored encrypted on your server.</p>`, actions: [{ label: 'Later' }, { label: 'Open settings', kind: 'primary', onClick: () => go('#/settings?s=ai') }] });
        return null;
      }
      throw e;
    }
    return new Promise((resolve) => {
      let picked = null;
      const m = modal({ title: `${icon('sparkle')} Suggestions`, wide: true,
        body: res.options.map((o, i) => `<div class="option"><p>${esc(o)}</p><div class="row"><span class="muted tiny">${[...o].length} characters</span><button class="btn sm primary right" data-pick="${i}">Use this</button></div></div>`).join(''),
        actions: [{ label: 'Close' }],
        onOpen: (d, close) => d.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { picked = res.options[b.dataset.pick]; close(); } }) });
      m.el.addEventListener('close', () => resolve(picked));
    });
  }
  const types = () => [...new Set(selected().map((a) => a.type))];
  const runAi = async (body) => {
    const btn = $('#ai', root);
    btn.classList.add('loading');
    try {
      const pick = await aiOptions({ ...body, networks: types() });
      if (pick != null) { ta.value = s.text = pick; update(); }
    } catch (e) { toastError(e); } finally { btn.classList.remove('loading'); }
  };
  const askThen = (title, placeholder, fn) => modal({ title, body: `<textarea id="aiIn" rows="3" placeholder="${esc(placeholder)}"></textarea>`,
    actions: [{ label: 'Cancel' }, { label: 'Generate', kind: 'primary', onClick: (d) => { const v = $('#aiIn', d).value.trim(); if (!v) return false; fn(v); } }],
    onOpen: (d) => $('#aiIn', d).focus() });
  $('#ai', root).onclick = (e) => menu(e.currentTarget, [
    { label: 'Write from an idea…', icon: 'compose', onClick: () => askThen('What should the post be about?', 'e.g. our new summer menu launches Friday, 20% off for the first week', (v) => runAi({ action: 'write', instruction: v, text: s.text })) },
    'sep',
    { label: 'Improve', icon: 'sparkle', onClick: () => runAi({ action: 'improve', text: s.text }) },
    { label: 'Shorten', onClick: () => runAi({ action: 'shorten', text: s.text }) },
    { label: 'Add hashtags', icon: 'hash', onClick: () => runAi({ action: 'hashtags', text: s.text }) },
    { label: 'Make it more engaging (hook)', onClick: () => runAi({ action: 'thread', text: s.text }) },
    { heading: 'Change tone' },
    ...['friendly', 'professional', 'funny', 'bold', 'inspirational'].map((tone) => ({ label: tone[0].toUpperCase() + tone.slice(1), onClick: () => runAi({ action: 'tone', tone, text: s.text }) })),
    'sep',
    { label: 'Custom instruction…', onClick: () => askThen('Tell the AI what to do', 'e.g. translate to Spanish, or add a call to action', (v) => runAi({ action: 'custom', instruction: v, text: s.text })) },
  ]);

  // ---------- when to post
  function renderWhen() {
    $$('#mode button', root).forEach((b) => b.classList.toggle('on', b.dataset.m === s.mode));
    const n = s.accountIds.size;
    const box = $('#whenDetail', root);
    if (s.mode === 'now') {
      box.innerHTML = `<p class="text-2 small">Publishes right away${n ? ` to ${n} account${n > 1 ? 's' : ''}` : ''} — you'll see the result in a few seconds.</p>`;
    } else if (s.mode === 'queue') {
      box.innerHTML = `<p class="text-2 small">Saved to your queue${state.counts.queued ? ` (${state.counts.queued} already waiting)` : ''}. Post it with one click whenever you're ready.</p>`;
    } else if (s.mode === 'slot') {
      box.innerHTML = state.slots.length
        ? `<p class="text-2 small">Goes out at your next free posting time: <b>${state.nextSlot ? fmt.dateTime(state.nextSlot) : '—'}</b>. <a href="#/settings?s=schedule">Edit times</a></p>`
        : `<div class="callout">${icon('info')}<div>Set your weekly posting times once, then just pick this. <a href="#/settings?s=schedule">Set up posting times</a></div></div>`;
    } else {
      if (!s.when) { const t = new Date(Date.now() + 3600e3); t.setMinutes(0, 0, 0); s.when = toLocalInput(t.toISOString()); }
      box.innerHTML = `<div class="row"><input type="datetime-local" id="when" value="${esc(s.when)}" style="max-width:240px"><span class="muted small">${esc(state.user.tz)}</span></div>
        <p class="hint" id="autoNote"></p>`;
      $('#when', box).onchange = (e) => { s.when = e.target.value; persist(); renderWhen(); };
      $('#autoNote', box).innerHTML = state.settings.autoPublish
        ? 'Published automatically at that time.'
        : `Automatic publishing is not switched on yet, so this will wait for you. <a href="#/settings?s=schedule">Turn it on</a> (free, takes a minute).`;
    }
    $('#submit', root).innerHTML = s.id
      ? (s.mode === 'now' ? `${icon('send')} Save & post now` : 'Save changes')
      : ({ now: `${icon('send')} Post now`, queue: `${icon('queue')} Add to queue`, schedule: `${icon('clock')} Schedule`, slot: `${icon('calendar')} Schedule` }[s.mode]);
    checkProblems();
  }
  $('#mode', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; s.mode = b.dataset.m; renderWhen(); persist(); };
  const syncRecycle = () => { $('#recycleBox', root).hidden = !$('#recycle', root).checked; };
  $('#recycle', root).onchange = syncRecycle; syncRecycle();

  // ---------- submit
  function payload() {
    return { text: s.text, media: s.media.map((m) => m.id), accountIds: [...s.accountIds], overrides: s.customize ? s.overrides : {}, parts: s.parts.map((x) => ({ text: x.text, media: x.media.map((m) => m.id) })), allowRisky: s.allowRisky, aiLabel: s.aiLabel, promo: s.promo };
  }
  $('#submit', root).onclick = busy($('#submit', root), async () => {
    if (s.uploads) return toast('Wait for uploads to finish');
    const body = {
      ...payload(), notes: s.notes,
      publishNow: s.mode === 'now',
      useSlot: s.mode === 'slot',
      recycleDays: $('#recycle', root).checked ? Number($('#rDays', root).value) || 7 : null,
      recycleLeft: $('#recycle', root).checked && $('#rLeft', root).value ? Number($('#rLeft', root).value) : null,
    };
    if (s.mode === 'schedule') {
      if (!s.when) throw new Error('Pick a date and time');
      body.scheduledAt = fromLocalInput(s.when);
      if (new Date(body.scheduledAt) < new Date(Date.now() - 60e3)) throw new Error('That time is in the past');
    } else if (s.mode !== 'now' && s.id) body.scheduledAt = null;
    try {
      const p = s.id ? await api(`/posts/${s.id}`, { method: 'PUT', body }) : await api('/posts', { method: 'POST', body });
      store.clear();
      if (!s.id) store.set({ accountIds: [...s.accountIds] }); // remember the account selection
      if (s.mode === 'now') {
        publishToast(p);
      } else if (p.status === 'scheduled') toast(`Scheduled for ${fmt.dateTime(p.scheduled_at)}`, 'ok');
      else toast(s.id ? 'Saved' : 'Added to your queue', 'ok');
      await refresh();
      go(s.mode === 'now' ? `#/queue?tab=${p.status === 'published' ? 'published' : 'failed'}` : p.status === 'scheduled' ? '#/queue?tab=scheduled' : '#/queue');
    } catch (e) {
      if (e.data?.problems) $('#problems', root).innerHTML = e.data.problems.map((p) => `<div class="problem">${icon('alert')}<span>${esc(p)}</span></div>`).join('');
      throw e;
    }
  });

  $('#clear', root)?.addEventListener('click', () => { store.clear(); go('#/compose?new=' + Date.now()); });
  $('#dup', root)?.addEventListener('click', async (e) => { e.preventDefault(); const d = await api(`/posts/${s.id}/duplicate`, { method: 'POST' }); go(`#/compose?id=${d.id}`); });
  if (readOnly) $$('textarea, input, .seg button, #submit, .tools .btn', root).forEach((el) => { el.disabled = true; });

  renderGroups(); renderAccounts(); renderThumbs(); renderParts(); renderOverrides(); renderWhen(); update();
  if (!readOnly) ta.focus();
}
