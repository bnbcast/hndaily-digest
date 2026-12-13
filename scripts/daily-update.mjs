#!/usr/bin/env node
/**
 * Hao Grid daily update — zero-dependency (Node >=18 global fetch).
 *
 * Fetches free, no-key sources and writes public/daily.json next to the
 * hao-grid app. Run daily by GitHub Actions (.github/workflows/daily.yml
 * in the merged hndaily-digest repo) or manually:
 *
 *   node scripts/daily-update.mjs
 *
 * Sources (all verified free/no-key, Dec 2026):
 * - Hacker News Firebase top stories (no key, no rate limit stated)
 * - Hacker News Algolia front page (no key)
 * - USGS earthquake GeoJSON (no key)
 * - Bluesky keyword search via api.bsky.app (no key)
 * Per-source failures are recorded in meta.errors; the script still
 * writes output from whichever sources succeeded.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const outFile = path.join(appRoot, 'public', 'daily.json');
const UA = 'HaoGrid-Daily/1.0 (+https://github.com/bnbcast/hndaily-digest)';

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

const signals = [];
const errors = [];

async function collect(name, fn) {
  try {
    const items = await fn();
    signals.push(...items);
    console.log(`[daily] ${name}: ${items.length} items`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push({ source: name, error: msg });
    console.warn(`[daily] ${name}: FAILED ${msg}`);
  }
}

const iso = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

await collect('hacker-news-top', async () => {
  const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json');
  const top = ids.slice(0, 15);
  const items = await Promise.all(
    top.map((id) => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`))
  );
  return items
    .filter((it) => it && it.title)
    .map((it) => ({
      id: `hn-${it.id}`,
      title: it.title,
      url: it.url || `https://news.ycombinator.com/item?id=${it.id}`,
      summary: `${it.score ?? 0} points · ${it.descendants ?? 0} comments on Hacker News`,
      source: 'Hacker News (Firebase)',
      category: 'Industry',
      points: it.score ?? 0,
      publishedAt: iso(it.time * 1000),
    }));
});

await collect('hacker-news-frontpage', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=10'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => ({
      id: `hn-algolia-${h.objectID}`,
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      summary: `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
      source: 'Hacker News (Algolia)',
      category: 'Industry',
      points: h.points ?? 0,
      publishedAt: iso(h.created_at),
    }));
});

await collect('usgs-earthquakes', async () => {
  const data = await fetchJson(
    'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson'
  );
  return (data.features ?? []).slice(0, 10).map((f) => ({
    id: `usgs-${f.id}`,
    title: f.properties?.title ?? 'Seismic event',
    url: f.properties?.url ?? 'https://earthquake.usgs.gov/',
    summary: `Magnitude ${(f.properties?.mag ?? 0).toFixed?.(1) ?? '?'} near ${f.properties?.place ?? 'unknown'}`,
    source: 'USGS Earthquakes',
    category: 'Industry',
    publishedAt: iso(f.properties?.time),
  }));
});

await collect('bluesky-discounts', async () => {
  const data = await fetchJson(
    'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%22student%20discount%22&limit=10'
  );
  return (data.posts ?? [])
    .filter((p) => p?.record?.text)
    .map((p) => {
      const handle = p.author?.handle ?? '';
      const rkey = String(p.uri ?? '').split('/').pop() ?? '';
      return {
        id: String(p.uri ?? handle),
        title: p.record.text.split('\n')[0].slice(0, 180),
        url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : 'https://bsky.app',
        summary: p.record.text.slice(0, 340),
        source: `Bluesky @${handle}`,
        category: 'Deal',
        points: p.likeCount ?? 0,
        publishedAt: iso(p.record.createdAt),
      };
    });
});

// Dedupe by url+title, newest first
const seen = new Set();
const deduped = signals
  .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
  .filter((s) => {
    const key = `${s.url}|${s.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

const payload = {
  generatedAt: new Date().toISOString(),
  count: deduped.length,
  signals: deduped,
  meta: { errors },
};

await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, JSON.stringify(payload, null, 2) + '\n');
console.log(`[daily] wrote ${deduped.length} signals -> ${outFile}`);
if (errors.length) console.log(`[daily] ${errors.length} source(s) failed (see meta.errors)`);
