# Social Poster

Your own social media poster, like Hootsuite but simpler: write posts once, keep them in a **queue**, and publish with one click to X, Instagram, Facebook Pages, TikTok, YouTube, LinkedIn, Pinterest, Threads, Bluesky, Mastodon, Telegram and Discord, plus anything else through webhooks (Zapier, Make, n8n).

Nothing is posted on a timer: posts wait until you click **Post** (or **Post next**). So the app doesn't need an always-on server and runs fine on **Vercel**. **Everything is configured in the web UI. You never edit code or config files.**

## Deploy to Vercel (free tier works)

1. Import this GitHub repo at [vercel.com/new](https://vercel.com/new). Framework preset: *Other*; leave the build settings empty.
2. In the project, open **Storage** and add:
   - a **Neon Postgres** database. It sets `DATABASE_URL` for you.
   - a **Blob** store. It sets `BLOB_READ_WRITE_TOKEN`, used for your photos and videos. (Optional — without it, text-only posting still works and the app says so.)
3. Under **Settings → Environment Variables**, add `SECRET_KEY`: any long random string (e.g. from `openssl rand -hex 32`). It encrypts your saved logins, so keep it safe and never change it.
4. Redeploy, open your `https://<project>.vercel.app` address and create your account. The first account is the admin.
5. Go to **Accounts** and connect your networks.

Vercel functions can run for up to 5 minutes. Very large videos to Instagram/Threads can take longer for the network to process; if that happens the post shows as failed and you can retry it.

## Or run it yourself

```sh
npm install
npm start            # → http://localhost:3000   (SQLite + files in ./data)
```

To run it on a server with HTTPS, edit the domain in `docker-compose.yml` and run `docker compose up -d`.

Optional environment variables: `PORT`, `HOST`, `DATABASE_URL` (use Postgres instead of SQLite), `BLOB_READ_WRITE_TOKEN`, `SECRET_KEY`, `ALLOW_SIGNUP=1`, `COOKIE_SECURE=1`. `ALLOW_PRIVATE_URLS=1` lets intake and RSS feeds fetch addresses on your own network (a video tool on the same LAN); it is off by default so a leaked intake key cannot be used to reach internal services. See `.env.example`.

## Connecting networks

| Network | What you do |
|---|---|
| Mastodon | Type your server name and log in. No developer setup needed. |
| Bluesky | Handle + an app password |
| Telegram | Bot token from @BotFather + your channel/group |
| Discord | A channel webhook URL |
| X, LinkedIn, Facebook/Instagram, TikTok, YouTube, Pinterest, Threads | One-time: register a free developer app (the app shows step-by-step instructions and the exact callback URL to paste), then click **Connect** and log in. |
| Anything else | Generic webhook → Zapier / Make / n8n |

Notes per network:

- **Instagram** needs a Business/Creator account linked to a Facebook Page. You don't need App Review for Pages and Instagram accounts you manage yourself, but do take the app live before your first real post (**Publish → Go live**): while it's in Development mode, [only people with a role on the app can see what it posts](https://developers.facebook.com/documentation/development/build-and-test/app-modes).
- **TikTok** only lets an app it hasn't audited post from an account that's set to private, and only you see those posts ([their rule](https://developers.tiktok.com/doc/content-sharing-guidelines)). Until your app is audited, post there by hand. You choose who can see posts in **Accounts → ⋯ → Post settings**; TikTok requires that choice to be yours, with no default. Videos upload directly. TikTok only fetches photos from an address you have proved is yours, so before your first photo post open your app in TikTok's developer portal, go to **URL properties**, and verify your domain (one DNS record). The app then serves the pictures from its own address.
- **YouTube** uploads can be public right away: Google [dropped its private-only rule for small apps](https://developers.google.com/youtube/v3/revision_history) in November 2026. On the OAuth consent screen choose the user type Personal, or External and then **Publish app**. While it says Testing, [Google signs the app out after 7 days](https://developers.google.com/identity/protocols/oauth2). The first line of your post becomes the video title (100 characters max), the rest the description. One video per post.
- **X** has no free plan for new developers. It [charges for each post](https://docs.x.com/x-api/getting-started/pricing): $0.015, or $0.20 if there's a link in it. You buy credits first and can set a limit.
- **Pinterest** shows pins made with Trial access [only to you](https://developers.pinterest.com/docs/key-concepts/access-tiers/), so ask for Standard access before you rely on it. It adds one account per board, so you choose the board by choosing the account. A pin needs one image; the first line becomes the title and the first link in the text becomes the pin's link.

## Features

- **Dashboard:** one page for everything that has gone out — running totals for likes, comments, shares and views across every account, a strip of accounts and groups to narrow by, and every post newest first with its figures and a button that opens the real post on the network it went to.
- **Calendar:** the month at a glance — what has gone out in green, what is waiting in blue, and your weekly posting times that nothing is using yet shown as openings you can click to write for. Click any post to open it.
- **Queue:** add posts whenever inspiration strikes, reorder them, then publish with **Post next** or each item's **Post** button. A "posts waiting" count shows in the sidebar.
- **Scheduling:** pick a date and time, or "next free time" from your weekly posting slots, and posts go out on their own. Evergreen posts repost themselves every N days. See *Automatic publishing* below.
- **Composer:** pick several accounts; live previews per network; character counters that use each network's rules; checks before you post (limits, media rules, JPEG for Instagram, Bluesky's 1 MB images…); **Post now** or **Add to queue**.
- **Many accounts, grouped:** connect as many accounts per network as you like — three YouTube channels, three Facebook Pages, three TikToks — and tag them into groups like *Animals*, *Kids*, *Adults*. One click on a group chip in the composer picks every account in it, across every network. One developer app per network covers all of that network's accounts.
- **Adult groups kept apart:** mark a group 18+ and it is kept off the networks that close accounts over explicit content — Instagram, Facebook, Threads, YouTube, TikTok, Pinterest and LinkedIn — and it never goes out in the same post as another group. It is a platform's rule rather than a technical one, so you can overrule it per post with one switch: the post then goes out and whatever the platform does with it lands in the activity log. X, Bluesky and Mastodon allow it when labelled; Telegram, Discord and webhooks are your own channels. The composer clears the other selection for you, and the server refuses the mix too, so nothing gets through by accident.
- **Customize per network:** different text per account, with one-click AI adaptation.
- **Threads:** add extra parts and they post the right way for each network — a reply chain on X, Bluesky, Mastodon, Threads and Telegram; comments under the post on Instagram, Facebook and LinkedIn (handy for hashtags in the first comment); separate messages on Discord and webhooks. Networks that can't do threads say so before you post.
- **Crop pictures:** one click on any photo gives you square, 4:5, 9:16, 16:9 and 2:3 crops for each network, with drag to position and zoom. Cropping happens in your browser and saves a new copy, leaving the original alone.
- **Clip videos:** one click on any video opens a trimmer — mark a start and an end, pick vertical 9:16, square or 4:5, optionally drop the sound, and a clip is made ready for TikTok, Reels and Shorts. The clipping runs in your browser (ffmpeg compiled to WebAssembly), so your server never touches the video and this still works on a free host. The first clip downloads the video engine, about 32 MB, which the browser then caches. Run `npm run vendor:ffmpeg` if you would rather serve that engine from your own machine instead of the jsDelivr CDN.
- **Media:** drag & drop, paste or a reusable library; alt text; images and video (carousels on Instagram and Threads, media groups on Telegram). On Vercel, uploads go straight from your browser to Blob storage.
- **Intake address:** a private URL anything can POST a finished file to — Higgsfield, Eromify, Make, Zapier, n8n, your own script. Send `text` and a `url`, optionally a `group` to send it to, `proofread` to run the grammar check first, and `publish` to post it straight away rather than queueing. The file is copied into your own library, so it survives the sender's link expiring. Find it under Settings → Automatic publishing.
- **Google Drive:** keep your clips in a Drive folder with a text file of the same name beside each one — `launch-day.mp4` + `launch-day.txt` — then paste the folder link and import. The video goes to your library and the text file becomes the description, ready to post to every account you've linked. Needs a free Google API key and a folder shared as "anyone with the link"; the app shows the steps.
- **Grammar check:** one click proofreads a post — spelling, grammar and typos only, never a rewrite of your voice. Every fix is shown before anything changes, and you can edit the correction before accepting it. Optionally runs by itself on descriptions imported from Drive.
- **Start from:** the composer asks where a post is coming from — Google Drive, a video clip, a picture, or just typing.
- **Forgotten your password?** Passwords are stored as a one-way hash, so nobody can look one up — not you, not anyone holding the database. Run `npm run reset-password` where the app runs to list the accounts, then `npm run reset-password you@example.com` to set a new one. It signs that account out everywhere at the same time. On Vercel, pass the Neon connection string: `DATABASE_URL='postgres://…' npm run reset-password you@example.com`.
- **AI assistant:** write from an idea, improve, shorten, add hashtags, change tone, custom instructions. Pick your provider in Settings — **Google Gemini** (free tier, no card; key from [AI Studio](https://aistudio.google.com/apikey)) or **Anthropic Claude** (paid). Gemini's model list is fetched from Google, so it stays current; the Flash models are the free ones.
- **Content packs:** add a .zip of finished posts in one go (**Queue → Import / export**). Each network gets the files and the text length it can take: the video where video works, a picture where it doesn't, a long carousel carried on in replies on X and Bluesky. Posts wait in the queue, or go out one a day from a date you choose. A pack made for particular days can go out on those. Adding a pack never publishes anything, adding it twice makes no copies, and it can be stopped and carried on. The tools that make packs are in [`studio/`](studio/README.md).
- **“Made with AI” label:** one switch in the composer tells Instagram, Facebook, Threads, TikTok, X and YouTube that a post is AI-made, each in its own way. Posts from a pack with a computer voice or AI photos have it on already. Leave it on: since December 2, 2026 Instagram and Facebook [stop recommending](https://about.fb.com/news/2024/04/metas-approach-to-labeling-ai-generated-content-and-manipulated-media/) realistic AI posts that aren't labeled. Facebook only takes the label on a video that goes up as a reel (upright, 3 to 90 seconds). Send `"aiLabel": true` to the intake address, or `made_with_ai` from an assistant, to do the same.
- **Posts that sell something:** the composer asks “Does it sell something?”, because TikTok asks that about every post, even when what you sell is your own. *Something of mine* shows “Promotional content” on TikTok. *Somebody paid me for it* marks a paid partnership on TikTok, YouTube, Instagram and X; everywhere else, say it in the caption. Posts in a pack that offer something of yours are marked for you. Send `"promo": "own"` or `"paid"` to the intake address, or `promo` from an assistant, to do the same.
- **RSS autopilot:** new blog, YouTube or podcast items are added to your queue (or posted instantly) when you open the app.
- **Analytics:** likes, reposts, replies and views pulled from the networks; per-day and per-network charts; top posts; and a heatmap of *your* best times to click Post.
- **Reliability:** a quick automatic retry for temporary network errors; partial failures retry only the networks that failed. What is already out is never sent again: if a reply in a thread fails, the post stays published with a note, and if a connection drops at the very moment of posting, the app doesn't guess, it tells you to look there first. Accounts are flagged when they need reconnecting, and failure alerts can go to Telegram or Discord.
- **Snippets:** saved hashtag sets and signatures. **UTM link tagging** per network. **CSV import** (up to 500 posts into the queue). **CSV/JSON export.**
- **Security:** credentials and settings are encrypted at rest (AES-256-GCM); scrypt passwords; HttpOnly cookies + CSRF origin check; rate-limited login; strict CSP; uploads are checked by their actual file content.
- Installable as an app (PWA), dark mode, works on phones. Optional extra users (Settings → Users), each fully separated.

## Automatic publishing

The app has no clock of its own (that is what lets it run on Vercel's free plan), so a timer calls it:

- **Vercel's own timer** is already set up, but only once a day: Vercel's free Hobby plan allows one cron run per day, and a deployment asking for more is rejected outright. That daily run is a safety net, not the main mechanism. (On a Pro plan you can change `crons` in `vercel.json` to `0 * * * *` for hourly.)
- **Easiest:** open **Settings → Scheduling**, copy your private timer address, and paste it into a free account at [cron-job.org](https://cron-job.org) set to every 15 minutes. The page then shows "Working — last automatic run 2 minutes ago".
- **On Vercel:** add an environment variable `CRON_SECRET` (any long random text) and redeploy. `vercel.json` already asks Vercel to call `/api/cron` once a day (all the free plan allows); Vercel sends that secret for you. The free plan allows one cron run per day, so use the option above as well if you want finer timing.

Without a timer nothing is lost — scheduled posts simply wait in the app until you publish them.

## The built-in agent

Open **Agent** in the sidebar and type what you want: *"write three posts about the weekend sale and queue them"*, *"what's in my queue?"*, *"did anything fail recently, and why?"*. It uses the app's own tools and shows you which ones it used.

It runs on the same API key as the AI assistant (Gemini's free tier is fine). **Publishing is switched off until you allow it** — the toggle is at the top of the Agent page. With it off the agent can write, queue, schedule, edit and read results, but cannot send anything out.

## Activity log

**Activity** in the sidebar records everything: posts published or failed (with the error), accounts connected, settings changed, timer runs, RSS items and every tool the agent or a connected assistant used. Each entry says who did it — you, the agent, the assistant, the timer or RSS — so nothing that happens while you are away is a mystery. Filter by kind, or switch on *Only problems*.

## Let an assistant post for you (MCP)

Social Poster speaks **MCP**, so Claude can use it: *“draft three posts about the new menu and queue them”*, *“what did best last month?”*, *“publish the next one”*.

1. In the app go to **Settings → Assistant access**, create a key and copy it.
2. In Claude: **Settings → Connectors → Add custom connector**, and paste the connector URL shown on that page (`https://your-app/mcp`). If it asks for a key, paste the key; if it only accepts a URL, use the full URL with `?key=…` that the app shows you.

The assistant gets these tools: `list_accounts`, `add_to_queue`, `publish_post`, `list_posts`, `update_post`, `delete_post`, `check_post`, `get_activity_log` and `get_analytics`. New posts go to the **queue** by default — nothing is published unless you ask for it. Remove a key any time to cut access off.

## Development

```sh
npm test          # every test, on SQLite
npm run test:pg   # the same tests on Postgres (expects one at 127.0.0.1:5433)
npm run vendor    # rebuild public/vendor/blob-upload.js (browser upload helper)
```

Each network's API flow is tested against a fake server, so the tests need no real accounts.
