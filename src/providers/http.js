export class ProviderError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const b64 = (s) => Buffer.from(s).toString('base64');

// The connection was never made, so nothing can have arrived.
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
/** No answer to the call that makes a post public: it may be out, so it must not be repeated by itself. */
const unsure = (e) => Object.assign(e, { final: true, message: `${e.message} — it may have gone out anyway. Look there before you try again.` });

/**
 * Small fetch wrapper. Options: method, headers, json, form (object -> urlencoded, FormData -> multipart),
 * body (raw), query, timeout, and once: true for the call that makes a post public.
 * Throws ProviderError("<status> <message>") on non-2xx.
 */
export async function request(url, { method, headers = {}, json, form, body, query, timeout = 120_000, once = false } = {}) {
  if (query) url += (url.includes('?') ? '&' : '?') + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null));
  const h = { ...headers };
  let b = body;
  if (json !== undefined) { b = JSON.stringify(json); h['content-type'] = 'application/json'; }
  else if (form instanceof FormData) b = form;
  else if (form) b = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  let res;
  try {
    res = await fetch(url, { method: method || (b === undefined ? 'GET' : 'POST'), headers: h, body: b, signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    const err = new ProviderError(`network error: ${e.cause?.code || e.message}`, 0);
    throw once && !NEVER_SENT.has(e.cause?.code) ? unsure(err) : err;
  }
  const raw = await res.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  if (!res.ok) {
    const e = data.error;
    const msg = data.error_description || e?.error_user_msg || e?.message || (typeof e === 'string' ? e : null)
      || data.detail || data.message || data.description || data.title || data.errors?.[0]?.message || raw.slice(0, 300) || res.statusText;
    const err = Object.assign(new ProviderError(`${res.status} ${msg}`, res.status), { codes: [e?.code, e?.error_subcode] });
    throw once && [500, 502, 504].includes(res.status) ? unsure(err) : err;
  }
  return { data, headers: res.headers, status: res.status };
}

/** For a post a network has accepted but not finished with when the wait ran out. */
export const stillWorking = (network) => `sent, and ${network} is still working on it. Look there in a few minutes before you post it again.`;

/** Poll fn() until it returns truthy (or throws). `patient` keeps asking unless the network says no. */
export async function waitFor(fn, { tries = 60, every = 3000, what = 'media processing', patient = false } = {}) {
  for (let i = 0; i < tries; i++) {
    let r;
    try { r = await fn(); } catch (e) { if (!patient || e.status === 400) throw e; }
    if (r) return r;
    await sleep(every * waitFor.pace);
  }
  throw Object.assign(new ProviderError(`timed out waiting for ${what}`, 504), { final: true }); // minutes have gone by already
}
waitFor.pace = 1; // the tests hurry this along
