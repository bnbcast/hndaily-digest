# Hao Grid — latest information, streamed 24/7, $0/month (no VPS)

> Research synthesis, Dec 2026. Three parallel research agents checked primary
> vendor docs + live endpoint probes (websearch was unavailable to them, HTTP
> 402/429, so limits below come from official docs fetched directly; anything
> unverifiable is flagged). This file is the plan; the working code is in
> `cloudflare/` (true 24/7) and `src/lib/freeLiveFeeds.ts` (zero-server,
> while-tab-open).

## The answer in one paragraph

Nobody who does this for free runs a $5 VPS. The dominant pattern is
**composition**: a free *trigger* (Cloudflare Worker cron, every 1–5 min) →
a tiny stateless *poller* (same Worker) → rows in a free DB (Cloudflare D1) →
your static frontend on Cloudflare Pages polls that DB-read endpoint every
30–60s (or subscribes to Supabase Realtime if you pick that variant). The
frontend hosting itself is separate and free (Pages static assets:
unlimited; GitHub Pages: 100 GB/mo soft cap). Alert secrets (Discord/
Telegram/Resend) live as Worker env secrets, never in browser JS.

Your current app already has the right poller logic (per-node `pollMinutes`
cadence, SHA-256 `contentHash` dedupe, 10-item caps in
`server/feedParser.ts`). What does **not** survive serverless is the
*process*: `setInterval` loop, whole-state JSON file in `data/`, and
in-process SSE listeners. The Worker in `cloudflare/` replaces exactly
those three pieces.

## What other people actually use as sources

Popular open-source OSINT/news dashboards (koala73/worldmonitor,
simplifaisoul/osiris, marc-shade/world-intel-mcp — 119 RSS feeds + GDELT)
all converge on the same split:

### Browser-direct, keyless, CORS-open (zero server needed)

| Source | URL | Limit / notes |
|---|---|---|
| Hacker News Firebase | `hacker-news.firebaseio.com/v0/maxitem.json`, `/item/<id>.json` | No key, "no rate limit" per official README. Poll `maxitem` every 30–60s; new ID = new item. `ACAO:*` verified live |
| HN Algolia | `hn.algolia.com/api/v1/search_by_date` | No key, CORS verified. Numeric limit unverified |
| USGS earthquakes | `earthquake.usgs.gov/.../summary/2.5_day.geojson` | No key, CORS verified, poll 1–5 min |
| Open-Meteo | `api.open-meteo.com/v1/forecast` | No key (non-commercial), CORS verified, soft limits 10k/day |
| Wikipedia EventStreams | `stream.wikimedia.org/v2/stream/recentchange` | **True realtime SSE, browser-direct, no key.** 15-min server timeout → EventSource auto-reconnects with `Last-Event-ID`, no gap (7–31 day retention). Filter client-side, ignore `canary` domain. Needs descriptive User-Agent etiquette |
| Wikipedia API | `en.wikipedia.org/w/api.php?...&origin=*` | CORS only with `origin=*` |

### Needs free glue (a Worker / cron fetches server-side, re-serves JSON)

All of your current `server/sensorPack.ts` feeds live here — direct RSS
(BBC, Dive pubs, TechCrunch, BleepingComputer, Google News radars…) has
**no CORS headers**, so a browser cannot read it directly. That's the
entire reason for the Worker: it fetches server-side and adds CORS.

Also in this bucket: **GDELT** DOC 2.0 API (free, no key, but ≤1 req/5s
per the live 429 — poll sparingly; 15-min GKG CSV.zip files from
`data.gdeltproject.org` are the bulk path), **Telegram** public-channel
previews (`t.me/s/<channel>` HTML — scrape server-side politely, mind
Telegram ToS), **Reddit** (unauthenticated `.json` is dead: live tests
returned 403 "blocked"; you need your own OAuth app), **OpenSky**
(anonymous = 400 credits/day, global poll = 4 credits → ~100/day;
bbox ≤25° = 1 credit).

### Dead / avoid for a live free dashboard (verified Dec 2026)

- **Reddit unauthenticated JSON** — 403s.
- **Nitter / X mirrors** — repo archived 2026-10-09 after X cease-and-desist.
- **Reuters/AP RSS** — Reuters host DNS-dead; no working public AP RSS found.
- **NewsAPI.org free** — 100 req/day, 24h-delayed, **localhost-only CORS**,
  dev-only terms. TheNewsAPI free = 25/day. Mediastack free = 100/mo.
  NewsData.io free = 200 credits/day, 12h delay. All useless for "latest".
- **Public CORS proxies as your only pipe** — AllOrigins returned 522 and
  Codetabs 521 in live probes; rss2json free refreshes ~daily despite
  30k req/day quota; corsproxy.io free = 10k req/mo, localhost origins
  only. Fine for experiments, not a 24/7 backbone. `r.jina.ai` (20 RPM
  no-key) reformats to Markdown and caches 5 min — wrong tool for RSS.

## Free trigger/poller options, compared (verified limits)

| Option | Min interval | Free quota that matters | Verdict for Hao Grid |
|---|---|---|---|
| **Cloudflare Workers cron + D1** | **1 min** (5 triggers/acct) | 100k req/day; **10 ms CPU/invocation**; 50 subrequests/invocation; 6 conn. awaiting headers; D1: 100k row-writes/day, 500 MB/DB | **Recommended.** Every-5-min cron = 288 invocations/day. Binding constraint is the 10 ms CPU for XML parsing — shard by cadence (see Worker), cap 10 items/feed |
| **Supabase pg_cron → Edge Fn** | ~30s–1 min | 500k Edge invocations; **2s CPU** (200× CF); Postgres 500 MB; project pauses after 1 week inactivity | Best DB-included alternative if CF CPU bites. Watch `cron.job_run_details` growth (43k rows/mo at 1-min) and pausing |
| GitHub Actions `schedule` | 5 min, delay/drop-prone | Public repo free; private = 2,000 min/mo → dead in ~1 week at 5-min cadence. Auto-disabled after 60 days idle | Poller-only, never realtime. Persistence = committing JSON back (noise/races) |
| Vercel Cron (Hobby) | **1/day**, ±59 min | 1M invocations/mo | Dead end alone; people pair it with cron-job.org pinging a function URL every 1–5 min |
| Netlify Scheduled Fn | Unverified floor | 300 credits/mo, 30s exec cap | Hourly-ish at best in practice |
| cron-job.org / UptimeRobot | 1 min / 5 min | Free, trigger-only | Glue: fires any HTTPS poll endpoint. UptimeRobot re-checks failures up to 3× → your contentHash dedupe makes duplicate polls harmless. Healthchecks.io is a *dead-man monitor* (your job pings it), not a trigger — use it to watch the Worker |

## Quota math for YOUR sensor pack (~57 feeds, 10–60 min cadences)

- Cron `*/5 * * * *` → **288 invocations/day** (0.3% of the 100k free req/day).
- Due-feed fetches/day ≈ Σ(1440 ÷ pollMinutes) ≈ **~2,700/day** at your
  current cadences — inside D1's 100k writes/day by 35×, and inside the
  50-subrequests/invocation cap because cadence-sharding means only a
  small subset is due each run (see `cloudflare/worker.js`).
- **Do not** store whole-state JSON in KV: 1,440 writes/day > the 1,000/day
  free KV write cap. D1 upserts keyed by `UNIQUE(content_hash)` replace it.
- Frontend polling `/api/signals` every 60s = 1,440 req/day. Fine.
- Headroom is ~30× everywhere. You hit the 10 ms CPU *per invocation*
  long before you hit any daily quota — keep parsing regex-light
  (the Worker reuses your `feedParser.ts` approach: first 10 items,
  tag regexes, no DOM parser).

## The streamlined $0 stack for Hao Grid

```
DIAGRAM
  sensorPack feeds (RSS/JSON, ~57)
        │  fetched server-side (no CORS problem)
        ▼
  Cloudflare Worker ── cron */5 ──► poll due feeds ──► D1 (signals, UNIQUE hash)
        ├─ GET  /api/health          (point Healthchecks/UptimeRobot here)
        ├─ GET  /api/signals?limit=  (frontend polls this, 30–60s)
        ├─ POST /api/ingest          (Bearer secret — same contract as today)
        └─ GET  /proxy?url=          (allowlisted hosts only; SSRF-safe)
        │
  Cloudflare Pages serves the React build (static, free/unlimited)
  Browser ALSO direct-subscribes (no Worker needed):
    • Wikimedia EventStreams SSE  • HN Firebase/Algolia  • USGS  • Open-Meteo
    └─ code: src/lib/freeLiveFeeds.ts
```

What this removes vs today: the PC staying awake, the `$5 VPS or Cloud Run`
steps in `src/data/haoBlueprintData.ts` (updated to this stack), and the
localhost-only bind. What stays identical: dedupe, cadence, ingest token,
10-item caps, Google News publisher-suffix stripping.

What it does **not** give you: true push SSE to the browser (Workers can't
hold SSE connections on free; poll `/api/signals` instead — invisible at
30–60s cadence), Private Telegram channels, X/Twitter, or Reddit without
your own OAuth app.

### Zero-server-lite variant (no Worker at all)

If you accept "only while the tab is open": host the build free (Pages/
GitHub Pages), persist seen-IDs/settings in IndexedDB (localStorage is
5 MiB and synchronous — IndexedDB shares up to ~60% of disk in Chromium),
poll the browser-direct sources above with `setInterval` +
`visibilitychange` catch-up. An installed PWA (manifest + HTTPS) keeps a
standalone window alive; Periodic Background Sync is Chrome-only,
engagement-gated, and **not** a minute-scale poller. This variant cannot
ingest webhooks or keep alert secrets — Discord/Telegram webhook URLs in
browser JS are extractable by anyone. → `src/lib/freeLiveFeeds.ts` is
this variant's feed layer; use it *in addition to* the Worker, not
instead of it, if you want tab-open freshness between cron runs.

## Deploy (one time, ~10 min)

```bash
# 1. DB
npx wrangler d1 create hao-grid
# paste the database_id into cloudflare/wrangler.toml.example → wrangler.toml
npx wrangler d1 execute hao-grid --file=cloudflare/schema.sql

# 2. Worker secrets (never in code, never in the browser build)
npx wrangler secret put INGEST_TOKEN        # same value as local INGEST_WEBHOOK_TOKEN
# optional: DISCORD_WEBHOOK_URL / TELEGRAM_BOT_TOKEN+CHAT_ID for dispatch

# 3. Deploy poller + proxy
npx wrangler deploy -c cloudflare/wrangler.toml

# 4. Frontend (unchanged build)
npm run build
# deploy dist/ to Cloudflare Pages; it polls WORKER_URL/api/signals
```

Full feed list: copy the `FEEDS` array from `server/sensorPack.ts` into
`cloudflare/worker.js` (only the hostnames + URLs matter; cadence is
already encoded). Local Express keeps working unchanged as the dev path.

## Social media — X, Instagram, Threads, YouTube, Facebook (Dec 2026 reality)

Researched by two agents from official docs + live probes. The honest
summary: **YouTube is free; X ingestion is paid; Meta (IG/Threads/FB)
gates other people's posts behind App Review + Business Verification.**
Scraping public pages is prohibited by all of them (robots.txt +
developer policies) — the scrape routes below exist but carry
account/IP-ban risk; use at your own risk, on your own accounts/IP.

| Platform | Free way to get LATEST posts of others | Verdict |
|---|---|---|
| **YouTube** | Official per-channel RSS `youtube.com/feeds/videos.xml?channel_id=UC…` (server-side via Worker; 15-min cache floor, latest 15, Shorts included, no community posts) — or Data API uploads-playlist trick: 1 unit/poll/channel, 10k units/day free → 20 ch × 30 min = 960/day. **Never** `search.list` (100/day bucket) | ✅ **FREE-VIABLE** |
| **X** | Official API is pay-per-use: **$0.005/post read** (24h dedup), no $0 tier for new apps. 20 tracked accounts ≈ $15/mo. Free exceptions are display-only: `publish.x.com/oembed` (single post, known URL) and timeline embeds | ❌ ingestion **PAID-ONLY**; embeds FREE |
| **Instagram** | Business Discovery: your own Professional (Business/Creator) account can read public fields of other **Business/Creator** accounts only (no personal/private). Hashtag search needs review+BV. Basic Display API deprecated Dec 2024 | ⚠️ **Narrowly free** (pro-to-pro only) |
| **Threads** | Profile/keyword discovery needs Advanced Access = App Review + Business Verification + business use-case (consumer apps explicitly prohibited). Standard access = your own / Meta-official accounts only | ❌ **DEAD at $0** (embeds only) |
| **Facebook** | Other Pages need Page Public Content Access (review + BV). Your own Page is free. No profile-post route | ❌ **DEAD at $0** (embeds only) |

Embeds: Meta oEmbed went tokenless in Jun 2026 (1,000/hr) for IG/Threads/FB
post URLs — but returns only embed HTML (no text/author/date fields since
Nov 2025) and the licence is front-end display only, not harvesting.
Single-post X enrichment via `cdn.syndication.twimg.com/tweet-result?id=`
works server-side (known ID only); the syndication *timeline* endpoint is
empty/dead in Dec 2026 probes.

Dead bridges (verified): **Nitter** (repo archived 9 Oct 2026 after X
cease-and-desist; nitter.net/rss = 410), xcancel (451), Piped public APIs
(410/525), rsshub.app public instance (Cloudflare challenge — self-host
only). One alive CORS bridge: Invidious `yt.chocolatemoo53.com` (JSON API,
community posts too) — fragile volunteer infra, backup only.

Self-hosted RSSHub routes (run on your home IP, then those feeds poll
like any RSS): `/twitter/user/<name>` (logged-out: ~5 latest originals,
no RTs/replies), `/instagram/user/<name>` (cookie for stories/tags),
`/threads/<user>`, `/facebook/page/<id>` (Pages only, cookie on
rate-limit), `/youtube/channel/<id>`, `/youtube/live/<handle>`.
Telegram `t.me/s/<channel>` HTML remains the most reliable scrape of all.

### How this lands in Hao Grid (streamlined, $0)

1. **YouTube → Worker cron.** Add per-channel RSS feeds to `FEEDS`
   (`pollMinutes: 15` to honour Google's cache). Optional: Data API key
   in Worker secrets for live/upcoming (`liveBroadcasts.list`, 1 unit).
2. **X → embeds now, paid API only if you choose.** UI can render
   oEmbed for known post URLs (`fetchXPostOembed` in
   `src/lib/freeLiveFeeds.ts`). Discovery/alerting on X costs
   $0.005/post — budget it explicitly or skip it.
3. **IG (pro accounts) → Business Discovery** via your own Professional
   account + a Meta app (free, Standard Access — test first; numeric
   cap unverified). Poll from the Worker with the token in secrets.
4. **Threads/Facebook → display embeds only** at $0. Ingestion needs
   Meta Business Verification — out of scope for a personal $0 stack.
5. **Optional home-IP RSSHub** for X/IG/Threads previews while your PC
   is on, POSTing into `/api/ingest` — convenience bridge, brittle,
   account-ban risk on cookie routes. Not part of the 24/7 Worker path.

Secrets rule (unchanged): X/Meta/YouTube/Google tokens live ONLY as
Worker secrets — never in the browser build.

### RSSHub bridge + embed panels (shipped)

- **Bridge (ingestion)**: run RSSHub yourself (`docker run -d -p 1200:1200
  diygod/rsshub`), set `RSSHUB_BASE_URL` + `SOCIAL_X_USERS` /
  `SOCIAL_INSTAGRAM_USERS` / `SOCIAL_THREADS_USERS` /
  `SOCIAL_FACEBOOK_PAGES` / `SOCIAL_REDDIT_SUBS` in `.env` (see
  `.env.example`). Hao Grid auto-creates `Bridge-*` sensor nodes and polls
  `/twitter/user`, `/instagram/user`, `/threads`, `/facebook/page`,
  `/reddit/subreddit` routes via `POST /api/social/bridge/poll`
  (status at `GET /api/social/bridge/status`). IG/FB cookies, if needed,
  go in RSSHub's own env — never in Hao Grid code. Verified end-to-end
  against a local RSSHub-format stub: all five routes ingested fresh posts.
- **Embed panels (display)**: the Feed's “Live embeds” section renders
  tokenless live widgets — X timeline (`publish.x.com/oembed`), Threads
  profile/post (`graph.threads.com/v1.0/oembed`), Instagram post
  (`instagram_oembed`, post URL required), Facebook Page Plugin iframe.
  Display-only by platform licence; ingestion is the bridge above.
- **Reddit direct RSS remains 429-hostile** from most IPs; bridge route
  or an approved free Data API app (100 QPM) are the working paths.

### Shipped update (Dec 2026, this build)

- **Bluesky ✅ live**: author feeds (NYT, Guardian, WaPo, TechCrunch, Verge)
  via `public.api.bsky.app`, keyword search via `api.bsky.app`
  (student discount / free credits / bug bounty radars). No key.
- **Mastodon ✅ live**: hashtag timelines (#AI, #security, #opensource) +
  fosstodon.org public firehose. No key (preview-enabled instances).
- **Telegram ✅ live (server-side)**: `t.me/s/APNews|durov|guardian|Bloomberg`
  preview parsing. Vet channel officialness — impersonators exist;
  `@APNews` itself is stale (last post 2023) and correctly labeled old.
- **YouTube ✅ live**: official per-channel RSS with verified IDs
  (BBC `UC16niRr50-MSBwiO3YDb3RA`, Reuters `UChqUTb7kYRX8-EiaN3XFrSQ`,
  DW, Al Jazeera, YC). 15-min poll floor.
- **Reddit ⚠️ fragile**: RSS sensors added (`rss.reddit.com/r/.../.rss`),
  but unauthenticated RSS is 429-blocked from most IPs in Dec 2026;
  official path = Data API approval (free, 100 QPM). Expect 429s.
- **X / IG / Threads / FB**: unchanged verdict — X ingestion paid
  ($0.005/post), Meta gated by App Review + Business Verification.
  Tokenless embeds remain the $0 display path; a self-hosted RSSHub on
  your home IP is the grey-area bridge (own cookies, ban risk).
- **Freshness labeling**: every post/signal carries an age tier
  (Fresh <1h · Today <24h · Xd old · week+ stale · mo old) in the Feed
  and Signal Desk; ≥7d content is badge-labeled, dimmed, and demoted
  in "For you" ranking.

## Watch-outs

- **10 ms CPU** is the #1 trap (parsing, not waiting, counts). If a feed
  grows huge, move that one feed to Supabase Edge (2s CPU) — don't raise
  the whole stack.
- **Cron + cold day-0**: first run polls everything due at minute ≡ 0;
  the Worker caps per-run feeds and rotates, so day-0 backlog drains
  over a few cycles instead of bursting past 50 subrequests.
- **Healthchecks**: have the cron handler ping your `hc-ping.com/<uuid>`
  on success; a silently dead poller is worse than a paused one.
- **GDELT**: ≤1 req/5s. One query per cron run max, or use the 15-min files.
- **Secrets**: INGEST_TOKEN and alert webhooks live only as Worker
  secrets. The whole reason the local server validates feed URLs with
  SSRF checks applies equally to `/proxy` — it is allowlist-only.
