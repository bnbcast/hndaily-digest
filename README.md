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


## Hao Grid (merged app)

The full Hao Grid intelligence console now lives in [`hao-grid/`](hao-grid/):
live signal desk, X-style feed with freshness labeling, sensors/webhooks,
dossier vault, and alert dispatch — plus a free Cloudflare Worker poller
variant in `hao-grid/cloudflare/`.

Run it locally:

```
cd hao-grid
npm install
npm run dev        # http://127.0.0.1:3000
```

The daily workflow above also runs `hao-grid/scripts/daily-update.mjs`,
which refreshes `public/daily.json` (Hacker News + USGS + Bluesky,
no API keys) and commits it along with the HN digest. See
`hao-grid/FREE-STREAMING.md` for the $0 architecture (including the
RSSHub bridge for X/Instagram/Threads/Facebook) and
`hao-grid/FREE-ROADMAP.md` for what is planned next.
