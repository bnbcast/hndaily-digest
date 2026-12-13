import type { SignalCategory } from '../src/types';

/**
 * Self-hosted RSSHub bridge for platforms with no free structured API
 * (X, Instagram, Threads, Facebook, Reddit).
 *
 * You run RSSHub yourself (e.g. `docker run -d -p 1200:1200 diygod/rsshub`
 * on this PC, or any instance you trust), then configure Hao Grid:
 *
 *   RSSHUB_BASE_URL=http://127.0.0.1:1200
 *   SOCIAL_X_USERS=BBCBreaking,NASA
 *   SOCIAL_INSTAGRAM_USERS=bbcnews
 *   SOCIAL_THREADS_USERS=zuck
 *   SOCIAL_FACEBOOK_PAGES=BBCNews
 *   SOCIAL_REDDIT_SUBS=technology,worldnews
 *
 * Routes (RSSHub): /twitter/user/:id, /instagram/user/:key,
 * /threads/:user, /facebook/page/:id, /reddit/subreddit/:sub
 *
 * Honesty notes:
 * - X logged-out route returns ~5 latest originals (no RTs/replies).
 * - Threads route scrapes embedded page JSON — fragile, may return 0.
 * - IG/FB routes may need your own cookies configured IN RSSHUB
 *   (INSTAGRAM_COOKIE / FACEBOOK_COOKIE env on the RSSHub side).
 * - Scraping routes carry ToS/account risk; poll cadence ≥15 min.
 * - Bridge fetches bypass the SSRF guard ONLY for the env-configured
 *   base URL (your own machine/instance — trusted by definition).
 */

export type BridgePlatform = 'X' | 'Instagram' | 'Threads' | 'Facebook' | 'Reddit';

export interface BridgeRoute {
  platform: BridgePlatform;
  slug: string;
  codename: string;
  path: string;
  category: SignalCategory;
  pollMinutes: number;
}

export interface BridgeConfig {
  baseUrl: string | null;
  routes: BridgeRoute[];
}

function slugify(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function parseList(envName: string): string[] {
  return (process.env[envName] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/^@/, ''))
    .slice(0, 10);
}

function buildRoutes(
  platform: BridgePlatform,
  envName: string,
  pathPrefix: string,
  category: SignalCategory,
  pollMinutes: number
): BridgeRoute[] {
  return parseList(envName)
    .map((raw) => {
      const slug = slugify(raw);
      if (!slug) return null;
      return {
        platform,
        slug,
        codename: `Bridge-${platform}-${slug}`,
        path: `/${pathPrefix}/${encodeURIComponent(raw.replace(/^@/, ''))}`,
        category,
        pollMinutes,
      } satisfies BridgeRoute;
    })
    .filter((r): r is BridgeRoute => r !== null);
}

export function getBridgeConfig(): BridgeConfig {
  const rawBase = process.env.RSSHUB_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
  let baseUrl: string | null = null;
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        baseUrl = parsed.toString().replace(/\/+$/, '');
      }
    } catch {
      baseUrl = null;
    }
  }
  if (!baseUrl) return { baseUrl: null, routes: [] };

  const routes: BridgeRoute[] = [
    ...buildRoutes('X', 'SOCIAL_X_USERS', 'twitter/user', 'Industry', 15),
    ...buildRoutes('Instagram', 'SOCIAL_INSTAGRAM_USERS', 'instagram/user', 'Industry', 30),
    ...buildRoutes('Threads', 'SOCIAL_THREADS_USERS', 'threads', 'Industry', 15),
    ...buildRoutes('Facebook', 'SOCIAL_FACEBOOK_PAGES', 'facebook/page', 'Industry', 30),
    ...buildRoutes('Reddit', 'SOCIAL_REDDIT_SUBS', 'reddit/subreddit', 'Industry', 15),
  ];
  // Dedupe by codename
  const seen = new Set<string>();
  return {
    baseUrl,
    routes: routes.filter((r) => {
      if (seen.has(r.codename)) return false;
      seen.add(r.codename);
      return true;
    }),
  };
}

/**
 * Fetch a bridge URL. This intentionally does NOT use safeFetchExternal:
 * the base URL comes from the operator's own env (self-hosted RSSHub on
 * localhost/private network is the normal deployment). Path segments are
 * built/encoded above, never taken from request input.
 */
export async function bridgeFetchText(url: string): Promise<{ text: string; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'HaoGrid/1.0 (personal RSSHub bridge poller)',
        Accept: 'application/rss+xml, application/atom+xml, application/json, text/xml, */*',
      },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`);
    return { text, contentType: res.headers.get('content-type') ?? '' };
  } finally {
    clearTimeout(timer);
  }
}
