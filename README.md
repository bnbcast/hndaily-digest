# Daily Digest

A daily Hacker News digest generator and newspaper web app.

## Newspaper app

The React and Vite site is deployed at
https://bnbcast.github.io/hndaily-digest/.

To run it locally:

```powershell
npm ci
npm run dev
npm run build
```

The `deploy-pages.yml` workflow builds the app and deploys it to GitHub Pages.
Digest data is fetched from the `digest/` directory in this repository.

## Daily digest generator

`bot.py` fetches the five top Hacker News stories and writes a dated Markdown
file under `digest/YYYY/MM/`. The `daily.yml` workflow runs each day at 03:00
UTC and commits any new digest.



## Hao Grid + Daily Digest (merged single-page app)

This repository now ships ONE Pages site: the Hao Grid app at the root
index page, with the newspaper preserved inside it as the **Daily Digest**
view (sidebar: *Daily Digest* — same `digest/YYYY/MM/*.md` files, same
GitHub-API fetching). The digest bot is unchanged: `bot.py` runs daily at
03:00 UTC via `daily.yml`, and that same workflow now also refreshes
`public/daily.json` (Hacker News + USGS + Bluesky signals, no API keys).

On GitHub Pages the app runs in static mode from `public/daily.json`;
locally, `npm run dev` serves the full live server (signal desk, sensors,
alerts, RSSHub social bridge). See `FREE-STREAMING.md` for the free
architecture and `FREE-ROADMAP.md` for what is planned next.

## Niche feeds + 1.2m Router + dark mode

Every signal is auto-routed into its own niche feed tab — Home (All),
Deals, Jobs, AI, Tools, Hardware, Security, Money, Education, Industry, plus the virtual
Edge stream of watch-keyword hits. Every signal also carries a
region — Indonesia, Southeast Asia, Asia, Middle East, Europe, Africa,
Oceania, Americas, or Worldwide — auto-detected by the same router
(weighted country/city/language signals, incl. Bahasa Indonesia) and
filterable in both the feed and the Signal Desk. The **1.2m Router** classifier
(`src/lib/classify.ts`, mirrored in `scripts/daily-update.mjs`) decides
each item's niche from its content; a source-declared category wins
unless it's the Industry catch-all. Nothing is filed manually — new
intel lands in its tab with an unread badge and a "new posts" pill.
The Signal Desk shares the same niche tabs. A header toggle switches
system / light / **dark** themes (persisted, applied pre-paint).

## 24/7 polling (three layers)

1. **Cron (closed tabs):** `.github/workflows/poll.yml` runs
   `scripts/daily-update.mjs` every 30 min (`7,37 * * * *`), polling ~30
   free no-key sources (HN, CISA KEV, GitHub Advisories/trending, HF
   models+papers, USGS, Bluesky watch keywords, DEV.to, Lobsters, npm,
   PyPI, jobs boards, TLDR, Binance movers, SEC filings best-effort).
   The script fingerprints signals and skips writing when unchanged, so
   commits happen only on genuinely new intel; `poll.yml` then
   dispatches the Pages deploy (GITHUB_TOKEN pushes don't trigger
   workflows on their own). `daily.yml` still runs the digest bot daily.
2. **Browser-direct (open tabs, Pages):** the app polls CORS-open feeds
   itself every ~90s (heavy sources ≥15 min, OpenRouter ≥45 min),
   visibility-aware with backoff, merging into the snapshot with stable
   content-hash ids. Disable by closing the tab.
3. **Local server:** `npm run dev` runs the full Express poller + SSE +
   triage actions (see `FREE-STREAMING.md`).
