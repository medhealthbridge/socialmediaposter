# Quality evidence

Scope: the whole app (API, queue, intake, feeds, auth, dashboard), assessed as **tier T2**: public internet, stored OAuth tokens and logins, real accounts posted to.
Candidate: working tree on top of `f49b094`, branch `claude/social-media-poster-igvp0r`.
Environment: Node 22.23, SQLite (node:sqlite) and PostgreSQL 16.15 on localhost. **Not** the live deployment, which the sandbox could not reach.

## Verdict

**CONCERNS.** No required check is failing and every defect found has been fixed with a regression test. A T2 release still lacks evidence in the areas listed under "Not verified". Release status: **not ready for a public multi-user launch**; acceptable as it is today (one owner, `ALLOW_SIGNUP` off).

## Checks run

| Check | Result | Log |
| --- | --- | --- |
| Baseline suite, SQLite | 72/72, 0 skipped | `2026-12-10-sqlite.log` |
| Baseline suite, Postgres | 72/72, 0 skipped | `2026-12-10-pg.log` |
| Final suite, SQLite | 86/86, 0 skipped | `2026-12-10-sqlite-final.log` |
| Final suite, Postgres (real, one DB per test) | 86/86, 0 skipped | `2026-12-10-pg-final.log` |
| `npm audit` | before: 6 (1 critical, 5 high). after: 0 | n/a |
| Secret scan, working tree | clean | n/a |
| Secret scan, git history | no credentials; matches are template strings in the minified vendored blob client | n/a |
| Runtime headers, cookies, errors, CORS (local server) | see Q-HDR, Q-ERR | n/a |

Every new regression test was run against the original code first and failed there (T-RATE-01/02/04, T-ENUM-01, T-SSRF-04/05, T-RACE-02, T-HDR-01). T-RATE-03 and T-RACE-01/03 are guards that pass on both.

## Findings and fixes

| ID | Severity | Finding | Fix | Test | State |
| --- | --- | --- | --- | --- | --- |
| Q-SSRF-01 | High | Intake fetched any caller-supplied URL (loopback, LAN, cloud metadata), following redirects. | `src/netguard.js`: connect only to public addresses, checked at connect time and on every redirect; IPv4-in-IPv6, NAT64, 6to4, Teredo covered; `ALLOW_PRIVATE_URLS=1` opt-out. | T-SSRF-01..04 | VERIFIED |
| Q-SSRF-02 | Medium | RSS feed URLs had the same hole (owner-entered, response read back). Also uncapped. | Same guard, 2 MB cap. | T-SSRF-05 | VERIFIED |
| Q-RATE-01 | High | Login limiter was an in-process `Map`: no effect across serverless instances, reset on cold start, bypassed by changing IP. | Counted in the database, atomically, before the password is judged. 5 per address, 20 per account, fixed 10-minute window. | T-RATE-01..04 | VERIFIED |
| Q-ENUM-01 | Low | Unknown emails skipped the password hash, so a miss answered faster than a wrong password. | Verify against a dummy hash. | T-ENUM-01 | VERIFIED |
| Q-RACE-01 | Medium | A timer run that lost the claim on a post marked it `failed` while the winner was still delivering, making it claimable again. | Lost claim (409) is skipped; cleanup only touches posts still `scheduled`. | T-RACE-02 | VERIFIED |
| Q-DEP-01 | Critical/High | `cross-spawn` (Windows-only advisories), `undici`, `zod` (memory exhaustion on oversized collections). | `npm audit fix` plus `overrides: { zod: ^4.6.6 }`. SDK and blob client still import; suites green. | audit + suites | VERIFIED |
| Q-HDR-01 | Low | No `Permissions-Policy`; no HSTS from the app itself. | Both added; HSTS only on requests that arrived over HTTPS, no `includeSubDomains`. | T-HDR-01 | VERIFIED locally |
| Q-DOC-01 | Low | No `.env.example`; README said the cron runs hourly (it is daily). | Added and corrected. | n/a | DONE |

Already correct, checked: intake and cron keys are encrypted at rest, 144-bit, prefixed, compared in constant time; session cookie is `HttpOnly; SameSite=Lax; Secure`; errors are generic JSON without stack traces; cross-site writes get 403; no CORS headers are sent; unauthenticated API calls get 401; CSP has `frame-ancestors 'none'` and no inline script; the publish claim is a single conditional `UPDATE` (T-RACE-01 and 03: one send for three overlapping runs, and for a timer run plus a manual click).

## Accepted trade-offs and remaining risks

- **Account lockout can be triggered by a stranger.** 20 wrong guesses at one email lock that email for the rest of a 10-minute window. A signed-in session keeps working. The window does not stretch, so it cannot be held forever by one attempt, but a determined attacker can repeat it. Mitigation if it matters: add a human check on the login form.
- **`clientIp` trusts the first `X-Forwarded-For` entry.** Correct on Vercel (it overwrites the header). If exposed directly or behind a proxy that appends, the per-address limit can be dodged; the per-account limit still holds. Also affects the IP shown in the activity log.
- **Other outbound URLs are owner-configured and not guarded:** generic webhook target, Mastodon instance, Discord webhook, Telegram. Only the logged-in owner can set them. Medium/Low; guard them the same way if the app ever has more than one trusting user.
- **Cron and intake keys travel in the query string** (`?key=`) as well as the `Authorization` header. A query-string key can appear in access logs. Prefer the header where the sender supports it.
- **`connect-src` allows `https://cdn.jsdelivr.net`** although ffmpeg is vendored. Likely unnecessary; remove if nothing loads from it.

## Not verified (this is what stands between CONCERNS and READY)

| Area | State | What is needed |
| --- | --- | --- |
| Live deployment: headers, HSTS, cookie, `CRON_SECRET` set | BLOCKED | The sandbox network policy refused `sms.databridgesol.space`. Run the header checks against the live host, or allow the host for the session. |
| Backup restore | NOT VERIFIED | Neon point-in-time restore into a branch, with recovered data point and duration recorded. Confirm the plan's restore window. RTO/RPO have not been agreed. |
| Load at peak and a burst | NOT VERIFIED | Not run. For one owner this is low risk; required before multi-user. |
| Alerts, owners, runbooks | NOT IMPLEMENTED | Nothing alerts when posts fail or the timer stops. The dashboard shows last-cron time but nothing watches it. |
| OAuth flows (state, PKCE, redirect URI matching) | NOT VERIFIED this pass | Covered by earlier passes in conversation, not re-run here. |
| Accessibility (keyboard, screen reader) | NOT VERIFIED | Not run. |
| Real platform posting | NOT VERIFIED | Tests use the dry-run account and local fixtures. Each real platform needs one live test post. |
| Cost caps | NOT VERIFIED | No spend alerts set on Vercel, Neon or the AI provider. |

## Next action

1. Run the live header checks (or allow the host), then smoke-test login and one dry-run post on the deployed site.
2. Do one Neon restore into a branch and record the result here.
3. Set an alert on "last timer run older than 1 hour".
