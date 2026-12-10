/**
 * Fetching an address someone else chose.
 *
 * Intake and feeds take a URL from outside and fetch it from inside the server, which can reach
 * things the sender cannot: the machine's own services, a home network, a cloud's metadata address.
 * `safeFetch` only connects to public addresses. The check runs where the connection is made (not
 * on a name looked up earlier), and again on every redirect, so a name that changes its answer or
 * a redirect to somewhere private does not get around it.
 *
 * Someone who really does want a LAN address (a video tool on the same network) can set
 * ALLOW_PRIVATE_URLS=1. It is off unless asked for.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net, { BlockList } from 'node:net';
import { Readable } from 'node:stream';
import { httpError } from './errors.js';

const list = new BlockList();
for (const [a, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) list.addSubnet(a, bits, 'ipv4');
for (const [a, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['100::', 64],
  ['64:ff9b::', 96],  // NAT64: an IPv4 address in disguise
  ['2002::', 16],     // 6to4: the same
  ['2001::', 32],     // Teredo: the same
]) list.addSubnet(a, bits, 'ipv6');

/** True for any address that is not an ordinary public one. IPv4-mapped IPv6 is judged as the IPv4 inside it. */
export function isBlockedAddress(address) {
  const v = net.isIP(address);
  if (!v) return true; // not an address at all: refuse rather than guess
  return list.check(address, v === 6 ? 'ipv6' : 'ipv4');
}

const refused = () => httpError(400, 'that address is not allowed: only public web addresses can be fetched');

/** Used as the socket's `lookup`, so the answer that is checked is the answer that is connected to. */
function guardedLookup(blocked) {
  return (hostname, options, cb) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!addrs.length || addrs.some((a) => blocked(a.address))) return cb(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }));
      if (options.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

function once(url, { blocked, timeout, headers }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, { headers, lookup: guardedLookup(blocked), signal: AbortSignal.timeout(timeout) }, resolve);
    req.on('error', (e) => reject(e.code === 'EBLOCKED' ? refused() : e));
    req.end();
  });
}

const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * fetch(), for addresses from outside. Returns a standard Response.
 * `blocked` replaces the address check (the tests use it); `allowPrivate` turns it off.
 */
export async function safeFetch(input, {
  timeout = 300_000,
  maxRedirects = 5,
  headers = {},
  allowPrivate = process.env.ALLOW_PRIVATE_URLS === '1',
  blocked = allowPrivate ? () => false : isBlockedAddress,
} = {}) {
  let url = new URL(input);
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw httpError(400, 'media URLs must be http or https');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // An address written out in the URL is never looked up, so it has to be judged here.
    if (net.isIP(host) && blocked(host)) throw refused();

    const res = await once(url, { blocked, timeout, headers });
    const next = res.headers.location;
    if (res.statusCode >= 300 && res.statusCode < 400 && next) {
      res.resume();
      if (hop >= maxRedirects) throw httpError(502, 'too many redirects');
      url = new URL(next, url);
      continue;
    }
    const h = new Headers();
    for (let i = 0; i < res.rawHeaders.length; i += 2) h.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
    return new Response(NO_BODY.has(res.statusCode) ? null : Readable.toWeb(res), { status: res.statusCode, headers: h });
  }
}
