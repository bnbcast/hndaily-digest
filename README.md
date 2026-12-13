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
