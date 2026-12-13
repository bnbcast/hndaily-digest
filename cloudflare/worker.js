/**
 * Hao Grid — free 24/7 poller on Cloudflare Workers (no VPS).
 *
 * Replaces the local Express process pieces that cannot exist serverless:
 *   setInterval poller  -> cron trigger (wrangler.toml: every 5 min)
 *   data/*.json state   -> D1 table `signals` (schema.sql), UNIQUE(content_hash)
 *   SSE push            -> GET /api/signals polled by the frontend (30-60s)
 *   SSRF-safe fetch     -> /proxy allowlist + server-side feed fetch
 *   webhook ingest      -> POST /api/ingest (Bearer INGEST_TOKEN secret)
 *
 * Free-tier limits this is designed around (verified Dec 2026):
 *   100k requests/day, 10 ms CPU/invocation (network wait is free,
 *   parsing is not -> regex parser, max 10 items/feed, like server/feedParser.ts)
 *   50 subrequests/invocation, 6 connections awaiting headers
 *   D1: 100k row-writes/day — cadence sharding keeps us ~35x under.
 *
 * Per-feed cadence is stateless: a feed is due when
 *   floor(now_minutes) % pollMinutes === 0
 * so 60-min feeds poll hourly without a trigger per feed. A hard cap of
 * 12 feeds/invocation (rotating) keeps day-0 bursts inside subrequest caps.
 *
 * FEEDS below is a representative subset — paste the full sensor pack from
 * ../server/sensorPack.ts (same fields: name, url, category, pollMinutes).
 */

const FEEDS = [
  { name: 'HN-Frontpage', url: 'https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=6', category: 'Money', pollMinutes: 10 },
  { name: 'RemoteOK', url: 'https://remoteok.com/api', category: 'Job', pollMinutes: 15 },
  { name: 'WWR', url: 'https://weworkremotely.com/categories/remote-programming-jobs.rss', category: 'Job', pollMinutes: 10 },
  { name: 'Google-News: student discount', url: 'https://news.google.com/rss/search?q=%22student%20discount%22&hl=en-US&gl=US&ceid=US:en', category: 'Deal', pollMinutes: 15 },
  { name: 'Google-News: free credits AI', url: 'https://news.google.com/rss/search?q=%22free%20credits%22%20OR%20%22free%20tier%22%20AI&hl=en-US&gl=US&ceid=US:en', category: 'AI', pollMinutes: 15 },
  { name: 'TechCrunch', url: 'https://techcrunch.com/feed/', category: 'Money', pollMinutes: 15 },
  { name: 'TheHackerNews', url: 'https://feeds.feedburner.com/TheHackersNews', category: 'Security', pollMinutes: 15 },
  { name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', category: 'Security', pollMinutes: 15 },
  { name: 'ProductHunt', url: 'https://www.producthunt.com/feed', category: 'AI', pollMinutes: 15 },
  { name: 'GitHub-Blog', url: 'https://github.blog/feed/', category: 'AI', pollMinutes: 30 },
  { name: 'OpenAI-News', url: 'https://openai.com/news/rss.xml', category: 'AI', pollMinutes: 60 },
  { name: 'SaveTheStudent', url: 'https://www.savethestudent.org/feed/', category: 'Deal', pollMinutes: 30 },
  // Real social media, free paths (verified Dec 2026): Bluesky author/search
  // (no key), Mastodon hashtag timelines (no key), Reddit RSS (may 429 from
  // hosted IPs), Telegram public previews (t.me/s scrape). X/IG/Threads/FB
  // ingestion needs paid API (X $0.005/post) or Meta business verification —
  // embeds only there, see FREE-STREAMING.md.
  { name: 'Bluesky-NYT', url: 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=nytimes.com&limit=15', category: 'Industry', pollMinutes: 30 },
  { name: 'Bluesky-Verge', url: 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=theverge.com&limit=15', category: 'AI', pollMinutes: 30 },
  { name: 'Bluesky-Search-Discount', url: 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%22student%20discount%22&limit=15', category: 'Deal', pollMinutes: 30 },
  { name: 'Mastodon-AI', url: 'https://mastodon.social/api/v1/timelines/tag/AI?limit=15', category: 'AI', pollMinutes: 15 },
  { name: 'Mastodon-Security', url: 'https://mastodon.social/api/v1/timelines/tag/security?limit=15', category: 'Security', pollMinutes: 15 },
  { name: 'Reddit-Technology', url: 'https://rss.reddit.com/r/technology/.rss?limit=15', category: 'Industry', pollMinutes: 30 },
  { name: 'Telegram-APNews', url: 'https://t.me/s/APNews', category: 'Industry', pollMinutes: 15 },
  { name: 'Telegram-Guardian', url: 'https://t.me/s/guardian', category: 'Industry', pollMinutes: 30 },
  { name: 'YouTube-BBC', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC16niRr50-MSBwiO3YDb3RA', category: 'Industry', pollMinutes: 30 },
  { name: 'YouTube-Reuters', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UChqUTb7kYRX8-EiaN3XFrSQ', category: 'Money', pollMinutes: 30 },
  // YouTube official per-channel RSS: server-side only (no CORS), 15-min
  // cache floor, latest 15 items incl. Shorts. Replace UC... with a channel id.
  { name: 'YouTube-RSS-example', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCX6OQ3DkcsbYNE6H8uQQuVA', category: 'Industry', pollMinutes: 15 },
];

const MAX_FEEDS_PER_RUN = 12;
const MAX_ITEMS_PER_FEED = 10;
const USER_AGENT = 'HaoGrid/1.0 (personal 24/7 RSS poller; +https://developers.cloudflare.com/workers/)';

const ALLOWED_PROXY_HOSTS = new Set([
  ...FEEDS.map((f) => new URL(f.url).hostname),
  'hn.algolia.com',
  'hacker-news.firebaseio.com',
  'earthquake.usgs.gov',
  'api.open-meteo.com',
]);

function clean(s) {
  return String(s ?? '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1].trim() : '';
}

function isoOrNow(v) {
  if (v === undefined || v === null || v === '') return new Date().toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** Lightweight RSS/Atom/JSON parser — same contract as server/feedParser.ts. */
export function parseFeedItems(text, sourceUrl, maxItems = MAX_ITEMS_PER_FEED) {
  const trimmed = String(text).trim();
  const isJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  if (isJson) {
    try {
      const j = JSON.parse(trimmed);
      const bskyPosts = Array.isArray(j?.feed)
        ? j.feed.map((e) => e?.post).filter(Boolean)
        : Array.isArray(j?.posts) ? j.posts : null;
      if (bskyPosts && bskyPosts.length) { // Bluesky author feed / search
        return bskyPosts.slice(0, maxItems).map((post) => {
          const text = clean(post.record?.text ?? '');
          const handle = post.author?.handle ?? '';
          const rkey = String(post.uri ?? '').split('/').pop() ?? '';
          return {
            externalId: String(post.uri ?? text.slice(0, 80)),
            title: text.split('\n')[0]?.slice(0, 180) ?? '',
            summary: clean(`${text} \u00b7 ${post.likeCount ?? 0} likes \u00b7 ${post.repostCount ?? 0} reposts`).slice(0, 340),
            link: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : '',
            publishedAtIso: isoOrNow(post.record?.createdAt),
          };
        }).filter((i) => i.title);
      }
      if (Array.isArray(j) && j.length && j[0]?.account && j[0]?.created_at) { // Mastodon timeline
        return j.slice(0, maxItems).map((st) => {
          const content = clean(st.content ?? '');
          return {
            externalId: String(st.id ?? st.url ?? content.slice(0, 80)),
            title: content.split('\n')[0]?.slice(0, 180) ?? '',
            summary: clean(`${content} \u00b7 ${st.favourites_count ?? 0} favourites \u00b7 ${st.reblogs_count ?? 0} reblogs`).slice(0, 340),
            link: st.url ?? '',
            publishedAtIso: isoOrNow(st.created_at),
          };
        }).filter((i) => i.title);
      }
      if (Array.isArray(j?.hits)) { // HN Algolia
        return j.hits.slice(0, maxItems).map((h) => ({
          externalId: String(h.objectID ?? h.title ?? ''),
          title: clean(h.title ?? h.story_title ?? '').slice(0, 180),
          summary: `HN Algolia · ${h.points ?? 0} points, ${h.num_comments ?? 0} comments`,
          link: h.url || `https://news.ycombinator.com/item?id=${h.objectID ?? ''}`,
          publishedAtIso: isoOrNow(h.created_at),
        })).filter((i) => i.title);
      }
      if (Array.isArray(j)) { // RemoteOK-style job arrays
        const jobs = j.filter((e) => e && typeof e === 'object' && 'position' in e);
        if (jobs.length) {
          return jobs.slice(0, maxItems).map((job) => ({
            externalId: String(job.id ?? job.slug ?? job.position ?? ''),
            title: clean(job.position ?? '').slice(0, 180),
            summary: clean(`${job.company ?? 'Remote'} · ${job.location ?? 'Remote'}`).slice(0, 320),
            link: job.url ?? job.apply_url ?? '',
            publishedAtIso: isoOrNow(job.date),
          })).filter((i) => i.title);
        }
      }
      if (j?.type === 'FeatureCollection' && Array.isArray(j.features)) { // USGS
        return j.features.slice(0, maxItems).map((f) => ({
          externalId: String(f.id ?? ''),
          title: clean(f.properties?.title ?? 'Seismic event').slice(0, 180),
          summary: `M${(f.properties?.mag ?? 0).toFixed?.(1) ?? '?'} near ${clean(f.properties?.place ?? '')}`.slice(0, 320),
          link: f.properties?.url ?? '',
          publishedAtIso: isoOrNow(f.properties?.time),
        }));
      }
    } catch { /* fall through to XML */ }
  }
  if (trimmed.includes('tgme_widget_message') || trimmed.includes('tgme_page')) { // Telegram preview
    const blocks = trimmed.split('tgme_widget_message_wrap').slice(1);
    const out = [];
    for (const b of blocks.slice(0, maxItems * 2)) {
      const postId = b.match(/data-post=["']([^"']+)["']/)?.[1] ?? '';
      const text = clean(b.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '');
      const when = b.match(/<time[^>]*datetime=["']([^"']+)["']/i)?.[1] ?? '';
      if (!text && !postId) continue;
      out.push({
        externalId: postId || text.slice(0, 80),
        title: text.split('\n')[0]?.slice(0, 180) || 'Telegram post',
        summary: text.slice(0, 340),
        link: postId ? `https://t.me/${postId}` : '',
        publishedAtIso: isoOrNow(when),
      });
      if (out.length >= maxItems) break;
    }
    if (out.length) return out;
  }
  const stripPublisher = sourceUrl.includes('news.google.com');
  const blocks = trimmed.match(/<item\b[\s\S]*?<\/item>/gi) || trimmed.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  return blocks.slice(0, maxItems).map((b) => {
    let title = clean(tag(b, 'title'));
    if (stripPublisher) title = title.replace(/\s+-\s+[^-]{2,80}$/, '');
    const linkMatch = b.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    return {
      externalId: clean(tag(b, 'guid') || tag(b, 'id')).slice(0, 200),
      title: title.slice(0, 180),
      summary: clean(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content') || title).slice(0, 340),
      link: clean(tag(b, 'link') || (linkMatch ? linkMatch[1] : '')).slice(0, 500),
      publishedAtIso: isoOrNow(clean(tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published') || tag(b, 'dc:date')).slice(0, 80)),
    };
  }).filter((i) => i.title);
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function feedOffset(feed) {
  // Deterministic per-feed stagger so 10/15/30/60-min feeds spread across
  // their window instead of all becoming due at minute bucket 0 (starvation
  // under the per-run cap). Same result every run for a given feed.
  let h = 0;
  for (let i = 0; i < feed.name.length; i++) h = (h * 31 + feed.name.charCodeAt(i)) >>> 0;
  return h % feed.pollMinutes;
}

function dueFeeds(now = new Date()) {
  const minuteBucket = Math.floor(now.getTime() / 60000);
  let due = FEEDS.filter(
    (f) => (minuteBucket + feedOffset(f)) % f.pollMinutes === 0
  );
  if (due.length > MAX_FEEDS_PER_RUN) {
    const start = (Math.floor(now.getTime() / 3600000) * MAX_FEEDS_PER_RUN) % due.length;
    due = Array.from({ length: MAX_FEEDS_PER_RUN }, (_, i) => due[(start + i) % due.length]);
  }
  return due;
}

async function pollFeed(feed, env) {
  const res = await fetch(feed.url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const items = parseFeedItems(await res.text(), feed.url);
  // One DB.batch() per feed: batch counts as a SINGLE D1 query against the
  // 50-queries/invocation free cap. Per-item .run() would use up to 120.
  const stmts = [];
  for (const item of items) {
    const hash = await sha256Hex(`${feed.url}|${item.externalId || item.link || item.title}|${item.title}`);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO signals
         (content_hash, external_id, title, summary, link, source_url, category, priority, published_at, raw_evidence)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Routine', ?, ?)`
      ).bind(hash, item.externalId, item.title, item.summary, item.link, feed.url, feed.category,
             item.publishedAtIso, `Worker cron · ${feed.name} · ${item.link || feed.url}`)
    );
  }
  let added = 0;
  if (stmts.length > 0) {
    const results = await env.DB.batch(stmts);
    for (const r of results) if (r.meta?.changes) added += r.meta.changes;
  }
  return { feed: feed.name, fetched: items.length, added };
}

async function runPoll(env) {
  const results = [];
  for (const feed of dueFeeds()) {
    try { results.push(await pollFeed(feed, env)); }
    catch (e) { results.push({ feed: feed.name, error: String(e?.message ?? e) }); }
  }
  // Retention: keep newest ~20k rows (~24 MB, 5% of the 500 MB free DB cap)
  // instead of the local app's 1,000-signal slice. One batched delete.
  if (env.DB) {
    try {
      await env.DB.prepare(
        `DELETE FROM signals WHERE id IN (
           SELECT id FROM signals ORDER BY published_at DESC, id DESC LIMIT -1 OFFSET 20000
         )`
      ).run();
    } catch { /* prune is best-effort, never break the poll loop */ }
  }
  if (env.HEALTHCHECKS_PING_URL) {
    await fetch(env.HEALTHCHECKS_PING_URL).catch(() => {});
  }
  return results;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', ...CORS },
});

export default {
  // Exposed for local unit tests (cloudflare/worker.test.mjs); ignored by Workers runtime.
  parseFeedItems,
  dueFeeds,

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPoll(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    if (url.pathname === '/api/health') {
      return json({ ok: true, ts: new Date().toISOString(), feeds: FEEDS.length });
    }

    if (url.pathname === '/api/ingest' && req.method === 'POST') {
      if (!env.INGEST_TOKEN) return json({ error: 'INGEST_TOKEN secret not configured' }, 503);
      const auth = req.headers.get('Authorization') ?? '';
      if (auth !== `Bearer ${env.INGEST_TOKEN}`) return json({ error: 'Unauthorized' }, 401);
      const body = await req.json().catch(() => ({}));
      const title = String(body.title ?? '').trim();
      if (!title) return json({ error: 'Field "title" is required.' }, 400);
      if (!env.DB) return json({ error: 'D1 binding DB not configured' }, 503);
      const hash = await sha256Hex(`ingest|${title}|${body.summary ?? ''}`);
      const r = await env.DB.prepare(
        `INSERT OR IGNORE INTO signals
         (content_hash, external_id, title, summary, link, source_url, category, priority, published_at, raw_evidence)
         VALUES (?, '', ?, ?, ?, 'webhook-ingest', ?, ?, ?, ?)`
      ).bind(hash, title.slice(0, 180), String(body.summary ?? title).slice(0, 340),
             String(body.sourceUrl ?? '').slice(0, 500),
             ['Deal', 'Job', 'Security', 'AI', 'Industry', 'Money'].includes(body.category) ? body.category : 'Deal',
             ['Critical', 'High', 'Routine'].includes(body.priority) ? body.priority : 'High',
             new Date().toISOString(), 'External webhook ingest (Worker)').run();
      return json({ ok: true, created: Boolean(r.meta?.changes) }, r.meta?.changes ? 201 : 200);
    }

    if (url.pathname === '/api/signals' && req.method === 'GET') {
      if (!env.DB) return json({ error: 'D1 binding DB not configured (see wrangler.toml.example)', signals: [] }, 503);
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 200);
      const { results } = await env.DB.prepare(
        `SELECT id, content_hash, external_id, title, summary, link, source_url,
                category, priority, published_at, raw_evidence, created_at
         FROM signals ORDER BY published_at DESC, id DESC LIMIT ?`
      ).bind(limit).all();
      // Short-cache + ETag: frontend polls every 30-60s; unchanged polls cost
      // a 304 instead of a full payload + rows-read.
      const etag = `W/"${results.length}-${results[0]?.id ?? 0}-${results[0]?.created_at ?? ''}"`;
      const cacheHeaders = { ...CORS, ETag: etag, 'Cache-Control': 'public, max-age=30' };
      if (req.headers.get('If-None-Match') === etag) {
        return new Response(null, { status: 304, headers: cacheHeaders });
      }
      return new Response(JSON.stringify({ signals: results }), { headers: { 'Content-Type': 'application/json', ...cacheHeaders } });
    }

    if (url.pathname === '/proxy' && req.method === 'GET') {
      const target = url.searchParams.get('url');
      if (!target) return json({ error: 'Missing ?url=' }, 400);
      let host;
      try { host = new URL(target).hostname; } catch { return json({ error: 'Invalid url' }, 400); }
      if (!ALLOWED_PROXY_HOSTS.has(host)) return json({ error: `Host not allowlisted: ${host}` }, 403);
      const upstream = await fetch(target, {
        headers: { 'User-Agent': USER_AGENT },
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { ...CORS, 'Cache-Control': 'public, max-age=300', 'Content-Type': upstream.headers.get('Content-Type') ?? 'text/plain' },
      });
    }

    return json({
      error: 'Not found',
      routes: ['GET /api/health', 'GET /api/signals?limit=50', 'POST /api/ingest', 'GET /proxy?url=<allowlisted-feed-url>'],
    }, 404);
  },
};
