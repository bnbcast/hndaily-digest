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
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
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
