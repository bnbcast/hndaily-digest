/**
 * Browser-direct live feeds — zero server, zero cost, zero keys.
 *
 * Only sources verified (Dec 2026, live probes) to be keyless AND
 * CORS-open from a browser belong here. Everything else (direct RSS,
 * YouTube RSS, Telegram previews, X timelines) has no CORS and must go
 * through the Cloudflare Worker in ../../cloudflare/worker.js or the
 * local Express poller. See FREE-STREAMING.md for the full matrix.
 *
 * These run while the tab is open; they complement (not replace) the
 * Worker's 24/7 cron poll.
 */

export interface LiveItem {
  source: string;
  externalId: string;
  title: string;
  summary?: string;
  link?: string;
  publishedAtIso?: string;
  /** Source-authoritative category hint (still validated + 1.2m-routed by caller). */
  category?: string;
  /** Source-authoritative region hint (e.g. USGS place-derived). */
  region?: string;
  /** Source-native score (HN points, HF likes, stars, reactions…). */
  points?: number;
  comments?: number;
  tags?: string[];
}

async function getText(url: string, timeoutMs = 15_000): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`GET ${url} -> HTTP ${res.status}`);
      }
      if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const status = /HTTP (\d+)/.exec(msg)?.[1];
      if (status && status !== '429' && Number(status) < 500) break;
      if (attempt < 2) {
        const base = status === '429' ? 2000 : 600;
        await new Promise((r) => setTimeout(r, base * 2 ** attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`GET ${url} failed`);
}

async function getJson<T>(url: string, timeoutMs = 15_000): Promise<T> {
  const text = await getText(url, timeoutMs);
  return JSON.parse(text) as T;
}

/** HN Algolia front page, newest first. No key, CORS `*`. */
export async function fetchHnFrontPage(limit = 10): Promise<LiveItem[]> {
  const data = await getJson<{ hits?: Array<Record<string, unknown>> }>(
    `https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=${limit}`
  );
  return (data.hits ?? []).map((h) => ({
    source: 'HN Algolia',
    externalId: String(h.objectID ?? ''),
    title: String(h.title ?? h.story_title ?? ''),
    summary: `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
    link: String(h.url ?? `https://news.ycombinator.com/item?id=${h.objectID ?? ''}`),
    publishedAtIso: String(h.created_at ?? ''),
  }));
}

/**
 * HN Firebase "ask" stream: poll maxitem; ids above your watermark are new.
 * No key, no rate limit stated, CORS `*`.
 */
export async function fetchHnNewStories(maxItems = 10): Promise<LiveItem[]> {
  const maxId = await getJson<number>(
    'https://hacker-news.firebaseio.com/v0/maxitem.json'
  );
  const ids = Array.from({ length: maxItems }, (_, i) => maxId - i);
  const items = await Promise.all(
    ids.map((id) =>
      getJson<Record<string, unknown> | null>(
        `https://hacker-news.firebaseio.com/v0/item/${id}.json`
      ).catch(() => null)
    )
  );
  return items
    .filter((it): it is Record<string, unknown> => Boolean(it) && it?.type === 'story')
    .map((it) => ({
      source: 'HN Firebase',
      externalId: String(it.id ?? ''),
      title: String(it.title ?? ''),
      summary: String(it.text ?? '').slice(0, 280) || undefined,
      link: String(it.url ?? `https://news.ycombinator.com/item?id=${it.id ?? ''}`),
      publishedAtIso: it.time ? new Date(Number(it.time) * 1000).toISOString() : undefined,
    }));
}

/** USGS earthquakes — the classic zero-key CORS-* GeoJSON. Poll 1-5 min. */
export async function fetchUsgsEarthquakes(minMagnitude = '2.5'): Promise<LiveItem[]> {
  const data = await getJson<{
    features?: Array<Record<string, unknown>>;
  }>(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${minMagnitude}_day.geojson`);
  return (data.features ?? []).map((f) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const mag = typeof p.mag === 'number' ? p.mag : 0;
    return {
      source: 'USGS',
      externalId: String(f.id ?? ''),
      title: String(p.title ?? `M${mag.toFixed(1)} seismic event`),
      summary: `Magnitude ${mag.toFixed(1)} near ${String(p.place ?? 'unknown')}`,
      link: String(p.url ?? ''),
      publishedAtIso: p.time ? new Date(Number(p.time)).toISOString() : undefined,
    };
  });
}

/**
 * YouTube via Data API v3 uploads-playlist trick — the ONLY cheap way:
 * channels.list (1 unit, cache forever) gives the UU… uploads playlist,
 * then playlistItems.list = 1 unit per poll. 10,000 units/day free means
 * 20 channels × every 30 min = 960 units/day. Never poll search.list
 * (100/day bucket). Key stays in the page on a personal dashboard —
 * restrict it by HTTP referrer in Google Cloud Console.
 * Channel id must start with "UC"; uploads playlist is "UU" + id.slice(2).
 */
export async function fetchYouTubeUploads(
  channelId: string,
  apiKey: string,
  maxResults = 10
): Promise<LiveItem[]> {
  if (!channelId.startsWith('UC')) throw new Error('channelId must start with UC');
  const uploads = `UU${channelId.slice(2)}`;
  const url =
    `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet` +
    `&playlistId=${uploads}&maxResults=${maxResults}&key=${apiKey}`;
  const data = await getJson<{ items?: Array<Record<string, unknown>> }>(url);
  return (data.items ?? []).map((it) => {
    const sn = (it.snippet ?? {}) as Record<string, unknown>;
    const videoId = String(sn.resourceId && typeof sn.resourceId === 'object'
      ? ((sn.resourceId as Record<string, unknown>).videoId ?? '')
      : '');
    return {
      source: 'YouTube',
      externalId: videoId,
      title: String(sn.title ?? ''),
      summary: String(sn.channelTitle ?? ''),
      link: videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined,
      publishedAtIso: String(sn.publishedAt ?? ''),
    };
  });
}

/**
 * X single-post oEmbed — free, no auth, CORS echoes Origin. Display/enrich
 * a post whose URL you already know; it cannot DISCOVER posts. X API
 * ingestion itself is paid ($0.005/post read, Dec 2026) — see FREE-STREAMING.md.
 */
export async function fetchXPostOembed(postUrl: string): Promise<{
  authorName: string;
  authorUrl: string;
  text: string;
  html: string;
}> {
  const data = await getJson<Record<string, unknown>>(
    `https://publish.x.com/oembed?url=${encodeURIComponent(postUrl)}`
  );
  const html = String(data.html ?? '');
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    authorName: String(data.author_name ?? ''),
    authorUrl: String(data.author_url ?? ''),
    text,
    html,
  };
}

/**
 * Tokenless oEmbed HTML for live embed panels (display-only by licence).
 * X timeline widget: publish.x.com/oembed (no auth, returns widget html +
 * platform.x.com/widgets.js). Threads: graph.threads.com/v1.0/oembed
 * (profile or post URL). Instagram: graph.facebook.com instagram_oembed
 * (post URL only — profile URLs error by design).
 */
export async function fetchXTimelineOembed(handle: string, limit = 6): Promise<string> {
  const clean = handle.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?x\.com\//, '').split('/')[0];
  const data = await getJson<{ html?: string }>(
    `https://publish.x.com/oembed?url=${encodeURIComponent(`https://x.com/${clean}`)}&limit=${limit}&dnt=true`
  );
  if (!data.html) throw new Error('X oEmbed returned no html');
  return data.html;
}

export async function fetchThreadsOembed(url: string): Promise<string> {
  const data = await getJson<{ html?: string }>(
    `https://graph.threads.com/v1.0/oembed?url=${encodeURIComponent(url.trim())}`
  );
  if (!data.html) throw new Error('Threads oEmbed returned no html');
  return data.html;
}

export async function fetchInstagramOembed(url: string): Promise<string> {
  const data = await getJson<{ html?: string }>(
    `https://graph.facebook.com/v27.0/instagram_oembed?url=${encodeURIComponent(url.trim())}`
  );
  if (!data.html) throw new Error('Instagram oEmbed returned no html');
  return data.html;
}

export interface SocialPost {
  platform: 'Bluesky' | 'Mastodon';
  externalId: string;
  author: string;
  text: string;
  link?: string;
  publishedAtIso?: string;
  likes: number;
}

/** Bluesky author feed — public.api.bsky.app, no key, CORS-open. */
export async function fetchBlueskyAuthorFeed(actor: string, limit = 10): Promise<SocialPost[]> {
  const data = await getJson<{ feed?: Array<Record<string, unknown>> }>(
    `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=${limit}`
  );
  return (data.feed ?? [])
    .map((entry) => (entry.post ?? {}) as Record<string, unknown>)
    .filter((p) => p.uri)
    .map((p) => {
      const author = (p.author ?? {}) as Record<string, unknown>;
      const record = (p.record ?? {}) as Record<string, unknown>;
      const handle = String(author.handle ?? '');
      const rkey = String(p.uri ?? '').split('/').pop() ?? '';
      return {
        platform: 'Bluesky' as const,
        externalId: String(p.uri ?? ''),
        author: handle,
        text: String(record.text ?? ''),
        link: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : undefined,
        publishedAtIso: String(record.createdAt ?? ''),
        likes: typeof p.likeCount === 'number' ? p.likeCount : 0,
      };
    })
    .filter((p) => p.text);
}

/** Bluesky keyword search — api.bsky.app host (public host 403s search), no key. */
export async function fetchBlueskySearch(query: string, limit = 10): Promise<SocialPost[]> {
  const data = await getJson<{ posts?: Array<Record<string, unknown>> }>(
    `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(query)}&limit=${limit}`
  );
  return (data.posts ?? [])
    .filter((p) => p.uri)
    .map((p) => {
      const author = (p.author ?? {}) as Record<string, unknown>;
      const record = (p.record ?? {}) as Record<string, unknown>;
      const handle = String(author.handle ?? '');
      const rkey = String(p.uri ?? '').split('/').pop() ?? '';
      return {
        platform: 'Bluesky' as const,
        externalId: String(p.uri ?? ''),
        author: handle,
        text: String(record.text ?? ''),
        link: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : undefined,
        publishedAtIso: String(record.createdAt ?? ''),
        likes: typeof p.likeCount === 'number' ? p.likeCount : 0,
      };
    })
    .filter((p) => p.text);
}

/** Mastodon hashtag timeline — no key on preview-enabled instances, CORS `*`. */
export async function fetchMastodonTag(
  tag: string,
  instance = 'mastodon.social',
  limit = 10
): Promise<SocialPost[]> {
  const data = await getJson<Array<Record<string, unknown>>>(
    `https://${instance}/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=${limit}`
  );
  return (data ?? [])
    .map((st) => {
      const account = (st.account ?? {}) as Record<string, unknown>;
      const text = String(st.content ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      return {
        platform: 'Mastodon' as const,
        externalId: String(st.id ?? st.url ?? ''),
        author: String(account.acct ?? ''),
        text,
        link: String(st.url ?? '') || undefined,
        publishedAtIso: String(st.created_at ?? ''),
        likes: typeof st.favourites_count === 'number' ? st.favourites_count : 0,
      };
    })
    .filter((p) => p.text);
}

export interface WikimediaChange {
  wiki: string;
  title: string;
  type: string;
  user: string;
  comment: string;
}

/**
 * Wikipedia recent-change stream — TRUE realtime push, browser-direct SSE,
 * no key. Server timeouts it at 15 min; EventSource auto-reconnects with
 * Last-Event-ID and nothing is lost (7-31 day retention). Filter client-side.
 * Returns an unsubscribe function. No-op if EventSource is unavailable.
 */
export function subscribeWikimediaRecentChanges(
  onChange: (change: WikimediaChange) => void,
  opts?: { wiki?: string }
): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  const source = new EventSource(
    'https://stream.wikimedia.org/v2/stream/recentchange'
  );
  const handler = (event: MessageEvent) => {
    try {
      const data = JSON.parse(String(event.data)) as Record<string, unknown>;
      const meta = (data.meta ?? {}) as Record<string, unknown>;
      if (meta.domain === 'canary') return;
      const wiki = String(data.wiki ?? '');
      if (opts?.wiki && wiki !== opts.wiki) return;
      onChange({
        wiki,
        title: String(data.title ?? ''),
        type: String(data.type ?? ''),
        user: String(data.user ?? ''),
        comment: String(data.comment ?? ''),
      });
    } catch {
      // Ignore keep-alive / malformed frames
    }
  };
  source.addEventListener('message', handler);
  return () => {
    source.removeEventListener('message', handler);
    source.close();
  };
}

/* ------------------------------------------------------------------ */
/* 1.2m Router browser pollers — verified CORS-open, no key (Dec 2026). */
/* Heavy ones (GitHub search 10/min unauth, OpenRouter payload) carry   */
/* their own caller-side cadence gates; keep polls staggered.           */
/* ------------------------------------------------------------------ */

function stripHtml(text: string): string {
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** HN Firebase top stories with scores/comments. CORS `*`. */
export async function fetchHnTopStories(limit = 15): Promise<LiveItem[]> {
  const ids = await getJson<number[]>(
    'https://hacker-news.firebaseio.com/v0/topstories.json'
  );
  const items = await Promise.all(
    ids.slice(0, limit).map((id) =>
      getJson<Record<string, unknown> | null>(
        `https://hacker-news.firebaseio.com/v0/item/${id}.json`
      ).catch(() => null)
    )
  );
  return items
    .filter((it): it is Record<string, unknown> =>
      Boolean(it) && it?.type === 'story' && typeof it?.title === 'string'
    )
    .map((it) => ({
      source: 'Hacker News',
      externalId: String(it.id ?? ''),
      title: String(it.title ?? ''),
      summary: stripHtml(String(it.text ?? '')).slice(0, 280) || undefined,
      link: String(it.url ?? `https://news.ycombinator.com/item?id=${it.id ?? ''}`),
      publishedAtIso: it.time
        ? new Date(Number(it.time) * 1000).toISOString()
        : undefined,
      points: typeof it.score === 'number' ? it.score : 0,
      comments: typeof it.descendants === 'number' ? it.descendants : undefined,
      category: 'Industry',
    }));
}

/**
 * GitHub Search "trending substitute": repos created in the last 7 days,
 * sorted by stars. Unauth search budget is 10/min — poll at most every
 * 15 min, one query per cycle. CORS `*`.
 */
export async function fetchGithubTrendingRepos(limit = 15): Promise<LiveItem[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>=${since} stars:>=30`);
  const data = await getJson<{ items?: Array<Record<string, unknown>> }>(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${limit}`
  );
  return (data.items ?? []).map((r) => ({
    source: 'GitHub Trending',
    externalId: String(r.full_name ?? ''),
    title: String(r.full_name ?? ''),
    summary: String(r.description ?? '').slice(0, 300) || undefined,
    link: String(r.html_url ?? ''),
    publishedAtIso: String(r.created_at ?? '') || undefined,
    points: typeof r.stargazers_count === 'number' ? r.stargazers_count : 0,
    tags: Array.isArray(r.topics) ? (r.topics as string[]).slice(0, 4) : undefined,
    category: 'Industry',
  }));
}

/**
 * Hugging Face trending surface (models/spaces/datasets/papers).
 * ACAO reflects Origin — credentialless fetch only (no auth headers).
 * NOTE: `sort=trending` 400s; correct value is `trendingScore`.
 */
export async function fetchHuggingFaceTrending(
  kind: 'models' | 'spaces' | 'datasets' | 'papers' | 'daily_papers',
  limit = 12
): Promise<LiveItem[]> {
  const base: Record<string, string> = {
    models: 'https://huggingface.co/api/models?sort=trendingScore&direction=-1',
    spaces: 'https://huggingface.co/api/spaces?sort=trendingScore&direction=-1',
    datasets: 'https://huggingface.co/api/datasets?sort=trendingScore&direction=-1',
    papers: 'https://huggingface.co/api/papers?sort=publishedAt&direction=-1',
    daily_papers: 'https://huggingface.co/api/daily_papers',
  };
  const label: Record<string, string> = {
    models: 'HF Models',
    spaces: 'HF Spaces',
    datasets: 'HF Datasets',
    papers: 'HF Papers',
    daily_papers: 'HF Daily Papers',
  };
  const linkBase: Record<string, string> = {
    models: 'https://huggingface.co/',
    spaces: 'https://huggingface.co/spaces/',
    datasets: 'https://huggingface.co/datasets/',
    papers: 'https://huggingface.co/papers/',
    daily_papers: 'https://huggingface.co/papers/',
  };
  const data = await getJson<Array<Record<string, unknown>>>(
    `${base[kind]}&limit=${limit}`
  );
  return (data ?? []).map((it) => {
    const id = String(it.id ?? it._id ?? '');
    const downloads = typeof it.downloads === 'number' ? it.downloads : undefined;
    const likes = typeof it.likes === 'number' ? it.likes : undefined;
    const upvotes = typeof it.upvotes === 'number' ? it.upvotes : undefined;
    const pipeline = typeof it.pipeline_tag === 'string' ? it.pipeline_tag : undefined;
    const summary =
      kind === 'papers' || kind === 'daily_papers'
        ? stripHtml(String(it.summary ?? '')).slice(0, 280) || undefined
        : [
            pipeline,
            downloads !== undefined ? `${downloads.toLocaleString()} downloads` : undefined,
            likes !== undefined ? `${likes.toLocaleString()} likes` : undefined,
          ]
            .filter(Boolean)
            .join(' · ') || undefined;
    const published =
      (typeof it.publishedAt === 'string' && it.publishedAt) ||
      (typeof it.createdAt === 'string' && it.createdAt) ||
      (typeof it.lastModified === 'string' && it.lastModified) ||
      undefined;
    return {
      source: label[kind],
      externalId: id,
      title: kind === 'papers' || kind === 'daily_papers' ? String(it.title ?? id) : id,
      summary,
      link: id ? `${linkBase[kind]}${id}` : undefined,
      publishedAtIso: published,
      points: upvotes ?? likes ?? downloads ?? 0,
      tags: pipeline ? [pipeline] : undefined,
      category: 'AI',
    };
  });
}

/** DEV.to latest articles. CORS `*`. */
export async function fetchDevToLatest(limit = 15): Promise<LiveItem[]> {
  const data = await getJson<Array<Record<string, unknown>>>(
    `https://dev.to/api/articles/latest?per_page=${limit}`
  );
  return (data ?? []).map((a) => ({
    source: 'DEV.to',
    externalId: String(a.id ?? ''),
    title: String(a.title ?? ''),
    summary: String(a.description ?? '').slice(0, 280) || undefined,
    link: String(a.url ?? ''),
    publishedAtIso: String(a.published_at ?? '') || undefined,
    points: typeof a.positive_reactions_count === 'number' ? a.positive_reactions_count : 0,
    comments: typeof a.comments_count === 'number' ? a.comments_count : undefined,
    tags: Array.isArray(a.tag_list) ? (a.tag_list as string[]).slice(0, 4) : undefined,
    category: 'Industry',
  }));
}

/**
 * npm registry keyword search, filtered client-side to packages published
 * in the last 21 days (search has no newest sort). CORS `*`.
 */
export async function fetchNpmRecentPackages(limit = 12): Promise<LiveItem[]> {
  const queries = ['keywords:agent', 'keywords:ai'];
  const cutoff = Date.now() - 21 * 86_400_000;
  type SearchHit = {
    package?: Record<string, unknown>;
    score?: { detail?: { popularity?: number } };
  };
  const all: SearchHit[] = [];
  for (const q of queries) {
    const data = await getJson<{ objects?: SearchHit[] }>(
      `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=20`
    );
    all.push(...(data.objects ?? []));
  }
  const seen = new Set<string>();
  return all
    .map((hit) => ({ hit, pkg: hit.package ?? {} }))
    .filter(({ pkg }) => {
      const date = String(pkg.date ?? '');
      const name = String(pkg.name ?? '');
      if (!name || seen.has(name)) return false;
      const at = new Date(date).getTime();
      if (Number.isNaN(at) || at < cutoff) return false;
      seen.add(name);
      return true;
    })
    .sort(
      (a, b) =>
        new Date(String(b.pkg.date ?? 0)).getTime() -
        new Date(String(a.pkg.date ?? 0)).getTime()
    )
    .slice(0, limit)
    .map(({ hit, pkg }) => ({
      source: 'npm registry',
      externalId: String(pkg.name ?? ''),
      title: String(pkg.name ?? ''),
      summary: String(pkg.description ?? '').slice(0, 280) || undefined,
      link: `https://www.npmjs.com/package/${String(pkg.name ?? '')}`,
      publishedAtIso: String(pkg.date ?? '') || undefined,
      points: Math.round((hit.score?.detail?.popularity ?? 0) * 10_000),
      tags: Array.isArray(pkg.keywords)
        ? (pkg.keywords as string[]).slice(0, 3)
        : undefined,
      category: 'Industry',
    }));
}

function parseRssItems(xml: string): Array<{
  title: string;
  link: string;
  pubDate: string;
  description: string;
}> {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return Array.from(doc.querySelectorAll('item'))
    .map((it) => ({
      title: it.querySelector('title')?.textContent?.trim() ?? '',
      link: it.querySelector('link')?.textContent?.trim() ?? '',
      pubDate: it.querySelector('pubDate')?.textContent?.trim() ?? '',
      description: stripHtml(it.querySelector('description')?.textContent ?? ''),
    }))
    .filter((i) => i.title);
}

function rssDateIso(rfc822: string): string | undefined {
  if (!rfc822) return undefined;
  const d = new Date(rfc822);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * PyPI recent releases RSS — stable versions only, one per package.
 * CORS `*`. Noisy firehose; dedupe + stable filter keeps it usable.
 */
export async function fetchPypiRecentReleases(limit = 10): Promise<LiveItem[]> {
  const xml = await getText('https://pypi.org/rss/updates.xml');
  const seen = new Set<string>();
  const out: LiveItem[] = [];
  for (const item of parseRssItems(xml)) {
    const m = /^(.+?) (\d+\.\d+\.\d+)$/.exec(item.title);
    if (!m) continue;
    const name = m[1].trim();
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({
      source: 'PyPI RSS',
      externalId: name,
      title: `${name} ${m[2]}`,
      summary: 'Stable PyPI release',
      link: item.link || undefined,
      publishedAtIso: rssDateIso(item.pubDate),
      category: 'Industry',
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * TLDR newsletter RSS (human-curated). Browser fetch is CORS-blocked
 * (verified Dec 2026) — cron-only via scripts/daily-update.mjs. Kept here
 * for the local-server path; do not add to the browser poller.
 */
export async function fetchTldrFeed(
  feed: 'tech' | 'ai',
  limit = 8
): Promise<LiveItem[]> {
  const xml = await getText(`https://tldr.tech/rss/${feed}`);
  return parseRssItems(xml)
    .slice(0, limit)
    .map((item, i) => ({
      source: feed === 'ai' ? 'TLDR AI' : 'TLDR Tech',
      externalId: item.link || `${feed}-${i}`,
      title: item.title,
      summary: item.description.slice(0, 300) || undefined,
      link: item.link || undefined,
      publishedAtIso: rssDateIso(item.pubDate),
      category: feed === 'ai' ? 'AI' : 'Industry',
    }));
}

/** RemoteOK jobs API. CORS `*`. First element is a legal notice — filtered. */
export async function fetchRemoteOkJobs(limit = 12): Promise<LiveItem[]> {
  const data = await getJson<Array<Record<string, unknown>>>(
    'https://remoteok.com/api'
  );
  return (data ?? [])
    .filter((j) => typeof j.position === 'string' && j.position)
    .slice(0, limit)
    .map((j) => ({
      source: 'RemoteOK',
      externalId: String(j.id ?? j.url ?? ''),
      title: `${String(j.position ?? '')} @ ${String(j.company ?? '')}`.trim(),
      summary: [
        String(j.location ?? '') || 'Remote',
        ...(Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 3) : []),
      ]
        .filter(Boolean)
        .join(' · '),
      link: String(j.url ?? j.apply_url ?? ''),
      publishedAtIso: String(j.date ?? '') || undefined,
      tags: Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 4) : undefined,
      category: 'Job',
    }));
}

/**
 * Binance Vision 24h movers — momentum signals for the Money niche.
 * Only >=3% movers surface (top-2 fallback when the market is quiet).
 * CORS `*` on the Vision host (api.binance.com is geo-blocked in places).
 */
export async function fetchCryptoMovers(): Promise<LiveItem[]> {
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'];
  const data = await getJson<Array<Record<string, unknown>>>(
    `https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols))}`
  );
  const rows = (Array.isArray(data) ? data : [])
    .map((r) => ({
      sym: String(r.symbol ?? ''),
      pct: parseFloat(String(r.priceChangePercent ?? '0')),
      last: parseFloat(String(r.lastPrice ?? '0')),
    }))
    .filter((r) => r.sym && !Number.isNaN(r.pct));
  const movers = rows.filter((r) => Math.abs(r.pct) >= 3);
  const chosen = movers.length
    ? movers
    : [...rows].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 2);
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  return chosen.map((r) => ({
    source: 'Binance',
    externalId: `${r.sym}-${dayStart.slice(0, 10)}`,
    title: `${r.sym.replace('USDT', '/USDT')} ${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(1)}% in 24h ($${r.last.toLocaleString(undefined, { maximumFractionDigits: r.last < 10 ? 4 : 2 })})`,
    summary: `Binance Vision 24h ticker · ${r.sym} momentum ${r.pct >= 0 ? 'up' : 'down'} ${Math.abs(r.pct).toFixed(1)}%`,
    link: `https://www.binance.com/en/trade/${r.sym}`,
    publishedAtIso: dayStart,
    points: Math.round(Math.abs(r.pct) * 10),
    tags: ['crypto', r.sym],
    category: 'Money',
  }));
}

/**
 * GitHub Advisory Database — newest reviewed advisories (often before NVD
 * analysis). CORS `*`, unauth 60 req/hr/IP: poll on the heavy cadence only.
 */
export async function fetchGithubAdvisories(limit = 12): Promise<LiveItem[]> {
  const data = await getJson<Array<Record<string, unknown>>>(
    `https://api.github.com/advisories?sort=published&direction=desc&per_page=${limit}`
  );
  const severityPoints: Record<string, number> = {
    critical: 300,
    high: 200,
    moderate: 80,
  };
  return (data ?? []).map((a) => {
    const severity = String(a.severity ?? '');
    const cve = typeof a.cve_id === 'string' ? a.cve_id : '';
    const ghsa = String(a.ghsa_id ?? '');
    return {
      source: 'GitHub Advisories',
      externalId: ghsa || cve,
      title: `${ghsa || cve} — ${String(a.summary ?? 'Advisory')}`.slice(0, 180),
      summary: String(a.description ?? a.summary ?? '').slice(0, 340) || undefined,
      link: String(a.html_url ?? ''),
      publishedAtIso: String(a.published_at ?? '') || undefined,
      points: severityPoints[severity] ?? 40,
      tags: [ghsa, cve, severity].filter((v): v is string => Boolean(v)).slice(0, 4),
      category: 'Security',
    };
  });
}

/** Arbeitnow EU remote jobs. CORS `*`. */
export async function fetchArbeitnowJobs(limit = 12): Promise<LiveItem[]> {
  const data = await getJson<{ data?: Array<Record<string, unknown>> }>(
    'https://www.arbeitnow.com/api/job-board-api?page=1'
  );
  return (data.data ?? [])
    .slice(0, limit)
    .map((j) => ({
      source: 'Arbeitnow',
      externalId: String(j.slug ?? j.url ?? ''),
      title: `${String(j.title ?? '')} @ ${String(j.company_name ?? '')}`.trim(),
      summary: [
        String(j.location ?? '') || 'Remote',
        ...(Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 3) : []),
      ]
        .filter(Boolean)
        .join(' · '),
      link: String(j.url ?? ''),
      publishedAtIso: String(j.created_at ?? '') || undefined,
      tags: Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 4) : undefined,
      category: 'Job',
    }));
}

/**
 * OpenRouter model catalog, newest first — new hosted models are an
 * instant edge signal. Large payload: poll hourly at most (caller-gated).
 * CORS `*`.
 */
export async function fetchOpenRouterNewModels(limit = 10): Promise<LiveItem[]> {
  const data = await getJson<{ data?: Array<Record<string, unknown>> }>(
    'https://openrouter.ai/api/v1/models'
  );
  const models = (data.data ?? [])
    .filter((m) => typeof m.created === 'number')
    .sort((a, b) => Number(b.created) - Number(a.created))
    .slice(0, limit);
  return models.map((m) => {
    const pricing = (m.pricing ?? {}) as Record<string, unknown>;
    const promptPer1M =
      typeof pricing.prompt === 'string'
        ? (parseFloat(pricing.prompt) * 1_000_000).toFixed(2)
        : undefined;
    const context =
      typeof m.context_length === 'number'
        ? m.context_length.toLocaleString()
        : undefined;
    return {
      source: 'OpenRouter',
      externalId: String(m.id ?? ''),
      title: String(m.name ?? m.id ?? ''),
      summary: [
        context ? `${context} context` : undefined,
        promptPer1M ? `$${promptPer1M}/1M input tokens` : undefined,
      ]
        .filter(Boolean)
        .join(' · ') || undefined,
      link: 'https://openrouter.ai/models',
      publishedAtIso: new Date(Number(m.created) * 1000).toISOString(),
      category: 'AI',
    };
  });
}

/**
 * OpenAlex recent works — newest research papers, CORS `*`, no key.
 * Filtered to the last 7 days, newest first.
 */
export async function fetchOpenAlexRecent(limit = 10): Promise<LiveItem[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const data = await getJson<{ results?: Array<Record<string, unknown>> }>(
    `https://api.openalex.org/works?filter=from_publication_date:${since},type:article&sort=publication_date:desc&per-page=${limit}`
  );
  return (data.results ?? [])
    .map((w) => {
      const doi = typeof w.doi === 'string' ? w.doi : '';
      return {
        source: 'OpenAlex',
        externalId: String(w.id ?? ''),
        title: String(w.title ?? w.display_name ?? ''),
        summary: undefined,
        link: doi
          ? doi.startsWith('http')
            ? doi
            : `https://doi.org/${doi}`
          : String(w.id ?? '') || undefined,
        publishedAtIso: String(w.publication_date ?? '') || undefined,
        points: typeof w.cited_by_count === 'number' ? w.cited_by_count : 0,
        tags: Array.isArray(w.concepts)
          ? (w.concepts as Array<Record<string, unknown>>)
              .slice(0, 3)
              .map((c) => String(c.display_name ?? ''))
              .filter(Boolean)
          : undefined,
        category: 'Industry',
      };
    })
    .filter((i) => i.title);
}

/** Remotive remote jobs. CORS `*`, no key. */
export async function fetchRemotiveJobs(limit = 15): Promise<LiveItem[]> {
  const data = await getJson<{ jobs?: Array<Record<string, unknown>> }>(
    `https://remotive.com/api/remote-jobs?limit=${limit}`
  );
  return (data.jobs ?? []).map((j) => ({
    source: 'Remotive',
    externalId: String(j.id ?? j.url ?? ''),
    title: `${String(j.title ?? '')} @ ${String(j.company_name ?? '')}`.trim(),
    summary: [
      String(j.category ?? ''),
      String(j.candidate_required_location ?? ''),
      String(j.job_type ?? ''),
    ]
      .filter(Boolean)
      .join(' · '),
    link: String(j.url ?? ''),
    publishedAtIso: String(j.publication_date ?? '') || undefined,
    tags: Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 4) : undefined,
    category: 'Job',
  }));
}
