import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronRight,
  Layers,
  Monitor,
  Moon,
  Newspaper,
  PanelLeft,
  Plus,
  Rss,
  Search,
  Radio,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { classifyText, matchedKeywords, routeRegion } from './lib/classify';
import { autoTriageSnapshot } from './lib/autoTriage';
import {
  fetchArbeitnowJobs,
  fetchBlueskySearch,
  fetchCryptoMovers,
  fetchDevToLatest,
  fetchGithubAdvisories,
  fetchGithubTrendingRepos,
  fetchHnFrontPage,
  fetchHnTopStories,
  fetchHuggingFaceTrending,
  fetchMastodonTag,
  fetchNpmRecentPackages,
  fetchOpenAlexRecent,
  fetchOpenRouterNewModels,
  fetchPypiRecentReleases,
  fetchRemoteOkJobs,
  fetchRemotiveJobs,
  fetchUsgsEarthquakes,
  type LiveItem,
} from './lib/freeLiveFeeds';
import {
  ALL_FEED_STYLE,
  CATEGORY_ORDER,
  CATEGORY_STYLE,
} from './data/categories';
import { CommandPalette } from './components/CommandPalette';
import { FeedView } from './components/FeedView';
const LogSignalModal = lazy(() =>
  import('./components/LogSignalModal').then((m) => ({
    default: m.LogSignalModal,
  }))
);
import { useSheet } from './components/ui/useSheet';

// Heavy secondary views load on demand — the default Feed paint stays lean.
const DigestView = lazy(() =>
  import('./components/DigestView').then((m) => ({ default: m.DigestView }))
);
const SignalDeskView = lazy(() =>
  import('./components/SignalDeskView').then((m) => ({
    default: m.SignalDeskView,
  }))
);
const StackPlannerView = lazy(() =>
  import('./components/StackPlannerView').then((m) => ({
    default: m.StackPlannerView,
  }))
);
import { buildBlueprintMarkdown } from './data/haoBlueprintData';
import {
  AlertFormat,
  AlertRule,
  DomainFocus,
  DossierEntity,
  IntelligenceNode,
  NodeStatus,
  ReliabilityGrade,
  ScaleTier,
  SignalCategory,
  SignalItem,
  ViewId,
  WorkspaceSnapshot,
} from './types';

const NAV_ITEMS: {
  id: ViewId;
  label: string;
  section: string;
  tabLabel?: string;
  icon: typeof Layers;
}[] = [
  {
    id: 'feed',
    label: 'Feed',
    tabLabel: 'Feed',
    section: '24/7 Operations',
    icon: Rss,
  },
  {
    id: 'signals',
    label: 'Live Signal Desk',
    tabLabel: 'Signals',
    section: '24/7 Operations',
    icon: Radio,
  },
  {
    id: 'digest',
    label: 'Daily Digest',
    tabLabel: 'Digest',
    section: '24/7 Operations',
    icon: Newspaper,
  },
  {
    id: 'planner',
    label: 'Alert Dispatch & Stack',
    tabLabel: 'Alerts',
    section: 'Deployment',
    icon: SlidersHorizontal,
  },
];

interface DailyJsonSignal {
  id: string;
  title: string;
  url?: string;
  summary?: string;
  source?: string;
  category?: string;
  points?: number;
  comments?: number;
  tags?: string[];
  region?: string;
  confidence?: number;
  publishedAt?: string;
}

const DEFAULT_WATCH_KEYWORDS = [
  'student discount',
  'free credits',
  'bug bounty',
  'scholarship',
  'hiring bonus',
  'beasiswa',
  'lowongan',
  'zero-day',
  'IHSG',
  'gempa',
  'layoff',
  'funding round',
];

function loadStoredKeywords(): string[] {
  try {
    const raw = window.localStorage.getItem('hao-grid-watch-keywords');
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) {
        return parsed;
      }
    }
  } catch {
    // fall through to defaults
  }
  return [...DEFAULT_WATCH_KEYWORDS];
}

interface DailyJson {
  generatedAt?: string;
  count?: number;
  signals?: DailyJsonSignal[];
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const STATIC_CATEGORIES = new Set(['Deal', 'Job', 'Security', 'AI', 'Tools', 'Hardware', 'Industry', 'Money', 'Education']);

/**
 * GitHub Pages (static) mode: when no live server is reachable, synthesize
 * a workspace snapshot from public/daily.json (refreshed daily by cron).
 */
async function buildStaticSnapshot(
  data: DailyJson,
  watchKeywords: string[] = [...DEFAULT_WATCH_KEYWORDS]
): Promise<WorkspaceSnapshot> {
  const nodeBySource = new Map<string, IntelligenceNode>();
  const nodeFor = (sourceName: string, publishedAt: string): IntelligenceNode => {
    const key = sourceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'source';
    const existing = nodeBySource.get(key);
    if (existing) return existing;
    const node: IntelligenceNode = {
      id: `node-static-${key}`,
      codename: sourceName.slice(0, 64),
      kind: 'Open Registry',
      region: 'Always-On Bot',
      channel: 'Daily static snapshot (daily.json)',
      defaultCategory: 'Industry',
      reliability: 'B',
      verifiedCount: 0,
      falseCount: 0,
      status: 'Active',
      health: 'Manual',
      shiftStartUtc: 0,
      shiftEndUtc: 24,
      specialty: 'Static daily.json source (Pages mode)',
      lastReportIso: publishedAt,
      itemsIngested: 0,
      pollMinutes: 1440,
    };
    nodeBySource.set(key, node);
    return node;
  };

  const rawSignals = [...(data.signals ?? [])].sort(
    (a, b) => new Date(b.publishedAt ?? 0).getTime() - new Date(a.publishedAt ?? 0).getTime()
  );
  const signals: SignalItem[] = await Promise.all(
    rawSignals.map(async (s) => {
      const node = nodeFor(s.source ?? 'Daily source', s.publishedAt ?? data.generatedAt ?? new Date().toISOString());
      node.itemsIngested += 1;
      // Stable identity from content hash — never positional SIG-n, so read/
      // starred state and deep links survive snapshot refreshes.
      const hash = await sha256Hex(`${s.url ?? ''}|${s.id}|${s.title}`);
      const text = `${s.title} ${s.summary ?? ''}`;
      const cls = classifyText(s.title, s.summary ?? '');
      const region = routeRegion(text, s.region, s.url);
      const declared = STATIC_CATEGORIES.has(s.category ?? '')
        ? (s.category as SignalItem['category'])
        : undefined;
      // 1.2m Router: source-declared niche wins unless it's the catch-all,
      // in which case the classifier auto-routes by content.
      const category =
        declared && declared !== 'Industry' ? declared : cls.category;
      const autoMatched = matchedKeywords(text, watchKeywords);
      const tags = Array.from(
        new Set([...(s.tags ?? []), ...cls.tags])
      ).slice(0, 5);
      const points = typeof s.points === 'number' ? s.points : 0;
      const isKev = tags.includes('KEV');
      return {
        id: `SIG-${hash.slice(0, 10)}`,
        contentHash: hash,
        title: s.title,
        summary: s.summary ?? s.title,
        rawEvidence: `Static daily snapshot \u00b7 ${s.source ?? 'daily'} \u00b7 ${s.url ?? ''}`,
        sourceUrl: s.url,
        category,
        priority: points >= 150 || isKev ? 'High' : 'Routine',
        status: points >= 300 || isKev ? 'Corroborating' : 'Unverified',
        sourceNodeId: node.id,
        corroboratingNodeIds: [],
        reliability: 'B',
        credibility: 3,
        linkedDossierId: null,
        region,
        createdAtIso: s.publishedAt ?? data.generatedAt ?? new Date().toISOString(),
        autoMatchedKeywords: autoMatched.length ? autoMatched : undefined,
        edgeMatch: autoMatched[0],
        routeConfidence: cls.confidence > 0 ? cls.confidence : undefined,
        tags,
        points: points || undefined,
        comments: s.comments,
      } satisfies SignalItem;
    })
  );

  return {
    completedStepIds: [],
    nodes: Array.from(nodeBySource.values()),
    signals,
    dossiers: [],
    alertChannels: [],
    dispatchLogs: [],
    watchKeywords,
    scaleTier: 'solo',
    domainFocus: 'market',
    digestHourLocal: 7,
    poller: {
      running: false,
      intervalSeconds: 300,
      lastCycleIso: data.generatedAt ?? null,
      nextCycleIso: null,
      totalCycles: 0,
      isPollingNow: false,
    },
    ingestEndpointInfo: { tokenConfiguredViaEnv: false, activeToken: '', ingestPath: '/api/ingest' },
  };
}

function isActionableBluesky(title: string, fullText: string): boolean {
  if (
    /(i am \d+|i got given|everything should|my first (computer|job|car)|when i was \d+)/i.test(
      fullText
    )
  ) {
    return false;
  }
  const strong =
    /(\d+\s*%|coupon|promo code|free credits|student discount|code\s*:|bug bounty|zero-day|vulnerabilit|cve-\d{4})/i;
  return strong.test(title) || /(\d+\s*%|coupon|promo code)/i.test(fullText);
}

/**
 * Merge browser-polled live items into a snapshot (static/Pages mode).
 * The 1.2m Router auto-assigns each item's niche: a source-declared
 * category wins unless it's the Industry catch-all, in which case the
 * content classifier decides. Users never sort anything manually.
 */
async function mergeLiveItems(
  base: WorkspaceSnapshot,
  items: LiveItem[],
  watchKeywords: string[]
): Promise<{ state: WorkspaceSnapshot; added: number }> {
  const nodeById = new Map(base.nodes.map((n) => [n.id, n]));
  const ensureNode = (
    sourceName: string,
    publishedAtIso: string
  ): IntelligenceNode => {
    const key =
      sourceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) ||
      'source';
    const id = `node-live-${key}`;
    const existing = nodeById.get(id);
    if (existing) return existing;
    const node: IntelligenceNode = {
      id,
      codename: sourceName.slice(0, 64),
      kind: 'Open Registry',
      region: 'Always-On Bot',
      channel: 'Browser live poll (1.2m Router)',
      defaultCategory: 'Industry',
      reliability: 'B',
      verifiedCount: 0,
      falseCount: 0,
      status: 'Active',
      health: 'Manual',
      shiftStartUtc: 0,
      shiftEndUtc: 24,
      specialty: 'Browser-direct live source (static mode)',
      lastReportIso: publishedAtIso,
      itemsIngested: 0,
      pollMinutes: 5,
    };
    nodeById.set(id, node);
    return node;
  };

  const seenKey = (url: string | undefined, title: string) =>
    `${url ?? ''}|${title.toLowerCase()}`;
  const batchKeys = new Set<string>();
  for (const s of base.signals) {
    batchKeys.add(seenKey(s.sourceUrl, s.title));
    batchKeys.add(`title|${s.title.toLowerCase()}`);
  }

  const fresh: SignalItem[] = [];
  for (const item of items) {
    const title = item.title.trim();
    if (!title) continue;
    const text = `${title} ${item.summary ?? ''}`;
    if (item.source.startsWith('Bluesky') && !isActionableBluesky(title, text)) continue;
    const url = item.link;
    const dedupeKeys = [
      seenKey(url, title),
      `title|${title.toLowerCase()}`,
    ];
    if (/hacker news|hn algolia/i.test(item.source) && item.externalId) {
      dedupeKeys.push(`hn-${item.externalId}`);
    }
    if (dedupeKeys.some((k) => batchKeys.has(k))) continue;
    dedupeKeys.forEach((k) => batchKeys.add(k));

    const cls = classifyText(title, item.summary ?? '');
    const region = routeRegion(text, item.region, url);
    const declared =
      item.category && STATIC_CATEGORIES.has(item.category)
        ? (item.category as SignalItem['category'])
        : undefined;
    const category =
      declared && declared !== 'Industry' ? declared : cls.category;
    const autoMatched = matchedKeywords(text, watchKeywords);
    const tags = Array.from(
      new Set([...(item.tags ?? []), ...cls.tags])
    ).slice(0, 5);
    const points = item.points ?? 0;
    const isKev = tags.includes('KEV');
    const hash = await sha256Hex(`${url ?? ''}|${item.externalId}|${title}`);
    const publishedAt = item.publishedAtIso ?? new Date().toISOString();
    const node = ensureNode(item.source, publishedAt);
    node.itemsIngested += 1;
    if (publishedAt > node.lastReportIso) node.lastReportIso = publishedAt;

    fresh.push({
      id: `SIG-${hash.slice(0, 10)}`,
      contentHash: hash,
      title,
      summary: item.summary ?? title,
      rawEvidence: `Browser live poll \u00b7 ${item.source} \u00b7 ${url ?? ''}`,
      sourceUrl: url,
      category,
      priority: points >= 150 || isKev ? 'High' : 'Routine',
      status: points >= 300 || isKev ? 'Corroborating' : 'Unverified',
      sourceNodeId: node.id,
      corroboratingNodeIds: [],
      reliability: 'B',
      credibility: 3,
      linkedDossierId: null,
      region,
      createdAtIso: publishedAt,
      autoMatchedKeywords: autoMatched.length ? autoMatched : undefined,
      edgeMatch: autoMatched[0],
        routeConfidence: cls.confidence > 0 ? cls.confidence : undefined,
      tags,
      points: points || undefined,
      comments: item.comments,
    });
  }

  const signals = [...fresh, ...base.signals]
    .sort(
      (a, b) =>
        new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime()
    )
    .slice(0, 500);
  return {
    state: { ...base, signals, nodes: Array.from(nodeById.values()) },
    added: fresh.length,
  };
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error || `Request failed (HTTP ${res.status})`);
  }
  return body as T;
}

export default function App() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staticMode, setStaticMode] = useState(false);
  const [activeView, setActiveView] = useState<ViewId>('feed');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [chordHint, setChordHint] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [newSignalCount, setNewSignalCount] = useState(0);
  const prevSignalIdsRef = useRef<Set<string> | null>(null);
  const chordAtRef = useRef(0);
  const helpSheetRef = useSheet<HTMLDivElement>(showShortcuts, () =>
    setShowShortcuts(false)
  );

  // Mirror latest snapshot for poll callbacks (avoids stale closures)
  const snapshotRef = useRef<WorkspaceSnapshot | null>(null);
  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  // 1.2m AutoTriage: auto-corroborate / auto-verify / auto-flag on every
  // snapshot batch. Memoized by a state key so identical batches skip work.
  // Manual desk actions (Verify/Dispute/Corroborate) remain the backup and
  // always win — auto rules never override human flags.
  const triageKeyRef = useRef('');
  const applyAutoTriage = (snap: WorkspaceSnapshot): WorkspaceSnapshot => {
    const keyOf = (s: WorkspaceSnapshot) =>
      s.signals
        .map(
          (x) =>
            `${x.id}:${x.status}:${x.priority}:${x.corroboratingNodeIds.length}`
        )
        .join('|');
    if (keyOf(snap) === triageKeyRef.current) return snap;
    const result = autoTriageSnapshot(snap);
    triageKeyRef.current = keyOf(result.snapshot);
    return result.snapshot;
  };
  const [staticPolling, setStaticPolling] = useState(false);
  const staticCycleRef = useRef(0);
  const staticInflightRef = useRef(false);
  const lastHeavyRef = useRef(0);
  const lastOrRef = useRef(0);
  // Per-source circuit breaker state for the browser poller: sources that
  // fail back off exponentially instead of hammering rate limits.
  const sourceCooldownRef = useRef(new Map<string, number>());
  const sourceFailStreakRef = useRef(new Map<string, number>());

  // Theme (system / light / dark), persisted; index.html boot script applies
  // the stored choice before first paint to avoid a flash.
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>(() => {
    try {
      const t = window.localStorage.getItem('hao-grid-theme');
      return t === 'light' || t === 'dark' ? t : 'system';
    } catch {
      return 'system';
    }
  });
  useEffect(() => {
    try {
      if (theme === 'system') {
        delete document.documentElement.dataset.theme;
        window.localStorage.removeItem('hao-grid-theme');
      } else {
        document.documentElement.dataset.theme = theme;
        window.localStorage.setItem('hao-grid-theme', theme);
      }
    } catch {
      // Storage unavailable: theme still applies for this session
    }
  }, [theme]);
  const cycleTheme = () =>
    setTheme((t) => (t === 'system' ? 'light' : t === 'light' ? 'dark' : 'system'));
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  // Active niche feed in the Feed view (lifted so the sidebar can drive it)
  const [feedCategory, setFeedCategory] = useState<'All' | SignalCategory>(
    () => {
      try {
        const c = new URLSearchParams(window.location.search).get('tab');
        return c === 'All' || (c && (CATEGORY_ORDER as string[]).includes(c))
          ? (c as 'All' | SignalCategory)
          : 'All';
      } catch {
        return 'All';
      }
    }
  );

  /**
   * Static-mode (GitHub Pages) live poll: refetch daily.json (kept fresh by
   * the 30-min cron) + browser-direct CORS feeds, merge with 1.2m routing.
   * Light sources every ~90s; heavy (GitHub/HF/npm/jobs) >= 15 min;
   * OpenRouter's large catalog >= 45 min (invite-friendly cadences).
   */
  const runStaticPoll = useCallback(async (): Promise<{
    added: number;
    failures: number;
    autoVerified: number;
    autoCorroborated: number;
    autoFlagged: number;
  }> => {
    if (staticInflightRef.current) return { added: 0, failures: 0, autoVerified: 0, autoCorroborated: 0, autoFlagged: 0 };
    staticInflightRef.current = true;
    setStaticPolling(true);
    try {
      const prev = snapshotRef.current;
      const keywords = prev?.watchKeywords?.length
        ? prev.watchKeywords
        : loadStoredKeywords();
      let base: WorkspaceSnapshot | null = null;
      try {
        const res = await fetch(
          `${import.meta.env.BASE_URL}daily.json?_=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (res.ok) {
          base = await buildStaticSnapshot(
            (await res.json()) as DailyJson,
            keywords
          );
        }
      } catch {
        // Keep previous snapshot as base
      }
      if (!base) {
        if (!prev) return { added: 0, failures: 1, autoVerified: 0, autoCorroborated: 0, autoFlagged: 0 };
        base = prev;
      } else if (prev && prev.signals.length > 0) {
        // Union with the previous snapshot: a source hiccup this cycle never
        // blanks items fetched successfully last cycle (near-zero-error goal).
        const byHash = new Map<string, SignalItem>();
        for (const s of [...base.signals, ...prev.signals]) {
          if (!byHash.has(s.contentHash)) byHash.set(s.contentHash, s);
        }
        const nodeById = new Map<string, IntelligenceNode>();
        for (const n of [...base.nodes, ...prev.nodes]) {
          if (!nodeById.has(n.id)) nodeById.set(n.id, n);
        }
        base = {
          ...base,
          signals: [...byHash.values()],
          nodes: [...nodeById.values()],
        };
      }
      const now = Date.now();
      const heavyDue = now - lastHeavyRef.current >= 15 * 60_000;
      if (heavyDue) lastHeavyRef.current = now;
      const orDue = now - lastOrRef.current >= 45 * 60_000;
      if (orDue) lastOrRef.current = now;

      const mastodonTag = (tag: string): Promise<LiveItem[]> =>
        fetchMastodonTag(tag, 'mastodon.social', 5).then(
          (posts): LiveItem[] =>
            posts.map((p) => ({
              source: `Mastodon @${p.author}`,
              externalId: p.externalId,
              title: p.text.split('\n')[0].slice(0, 180),
              summary: p.text.slice(0, 340),
              link: p.link,
              publishedAtIso: p.publishedAtIso,
              points: p.likes,
              category: 'Industry',
            }))
        );

      const bskySearch = (q: string, cat: string): Promise<LiveItem[]> =>
        fetchBlueskySearch(q, 5).then(
          (posts): LiveItem[] =>
            posts.map((p) => ({
              source: `Bluesky @${p.author}`,
              externalId: p.externalId,
              title: p.text.split('\n')[0].slice(0, 180),
              summary: p.text.slice(0, 340),
              link: p.link,
              publishedAtIso: p.publishedAtIso,
              points: p.likes,
              category: cat,
            }))
        );

      type PollTask = { name: string; run: () => Promise<LiveItem[]> };
      const tasks: PollTask[] = [
        { name: 'hn-front', run: () => fetchHnFrontPage(10) },
        { name: 'hn-top', run: () => fetchHnTopStories(15) },
        { name: 'usgs', run: () => fetchUsgsEarthquakes('2.5') },
        { name: 'devto', run: () => fetchDevToLatest(15) },
        ...keywords
          .slice(0, 5)
          .map((k) => ({ name: `bsky:${k}`, run: () => bskySearch(k, 'Deal') })),
        { name: 'bsky:beasiswa', run: () => bskySearch('beasiswa', 'Education') },
        { name: 'bsky:lowongan', run: () => bskySearch('lowongan kerja', 'Job') },
        { name: 'bsky:diskon', run: () => bskySearch('diskon', 'Deal') },
        { name: 'bsky:ihsg', run: () => bskySearch('IHSG', 'Money') },
        { name: 'bsky:gempa', run: () => bskySearch('gempa bumi', 'Industry') },
        { name: 'bsky:startup-id', run: () => bskySearch('startup indonesia', 'Industry') },
        { name: 'mastodon:indonesia', run: () => mastodonTag('indonesia') },
        { name: 'mastodon:opensource', run: () => mastodonTag('opensource') },
        { name: 'mastodon:security', run: () => mastodonTag('security') },
        { name: 'mastodon:ai', run: () => mastodonTag('ai') },
        { name: 'bsky:lpdp', run: () => bskySearch('LPDP', 'Education') },
        { name: 'bsky:fully-funded', run: () => bskySearch('fully funded scholarship', 'Education') },
        { name: 'bsky:llm-release', run: () => bskySearch('LLM release', 'AI') },
        { name: 'bsky:cve', run: () => bskySearch('CVE', 'Security') },
      ];
      if (heavyDue) {
        tasks.push(
          { name: 'github-repos', run: () => fetchGithubTrendingRepos(15) },
          { name: 'github-advisories', run: () => fetchGithubAdvisories(12) },
          { name: 'hf-models', run: () => fetchHuggingFaceTrending('models', 12) },
          { name: 'hf-papers', run: () => fetchHuggingFaceTrending('papers', 10) },
          { name: 'npm', run: () => fetchNpmRecentPackages(12) },
          { name: 'openalex', run: () => fetchOpenAlexRecent(10) },
          { name: 'pypi', run: () => fetchPypiRecentReleases(10) },
          { name: 'remoteok', run: () => fetchRemoteOkJobs(12) },
          { name: 'arbeitnow', run: () => fetchArbeitnowJobs(12) },
          { name: 'binance', run: () => fetchCryptoMovers() },
          { name: 'remotive', run: () => fetchRemotiveJobs(15) },
          { name: 'hf-spaces', run: () => fetchHuggingFaceTrending('spaces', 10) },
          { name: 'hf-datasets', run: () => fetchHuggingFaceTrending('datasets', 8) },
          { name: 'hf-daily', run: () => fetchHuggingFaceTrending('daily_papers', 10) }
        );
      }
      if (orDue) {
        tasks.push({ name: 'openrouter', run: () => fetchOpenRouterNewModels(10) });
      }

      // Circuit breaker: sources in cooldown are skipped; failures back off
      // exponentially (90s → 15m cap) so a dying source costs ~0 requests.
      const runnable = tasks.filter(
        (t) => (sourceCooldownRef.current.get(t.name) ?? 0) <= now
      );
      const settled = await Promise.allSettled(runnable.map((t) => t.run()));
      const live: LiveItem[] = [];
      let failures = 0;
      settled.forEach((r, i) => {
        const name = runnable[i].name;
        if (r.status === 'fulfilled') {
          live.push(...r.value);
          sourceCooldownRef.current.delete(name);
          sourceFailStreakRef.current.delete(name);
        } else {
          failures += 1;
          const streak = (sourceFailStreakRef.current.get(name) ?? 0) + 1;
          sourceFailStreakRef.current.set(name, streak);
          const cooldown = Math.min(90_000 * 2 ** (streak - 1), 15 * 60_000);
          sourceCooldownRef.current.set(name, now + cooldown);
        }
      });
      const merged = await mergeLiveItems(base, live, keywords);
      const triaged = autoTriageSnapshot(merged.state);
      const state = triaged.snapshot;
      const autoVerified = triaged.actions.filter((a) => a.type === 'verified').length;
      const autoCorroborated = triaged.actions.filter((a) => a.type === 'corroborated').length;
      const autoFlagged = triaged.actions.filter((a) => a.type === 'disputed').length;
      const added = merged.added;
      staticCycleRef.current = (prev?.poller.totalCycles ?? 0) + 1;
      setSnapshot({
        ...state,
        watchKeywords: keywords,
        poller: {
          running: true,
          intervalSeconds: 90,
          lastCycleIso: new Date().toISOString(),
          nextCycleIso: new Date(Date.now() + 90_000).toISOString(),
          totalCycles: staticCycleRef.current,
          isPollingNow: false,
        },
      });
      setStaticMode(true);
      return { added, failures, autoVerified, autoCorroborated, autoFlagged };
    } finally {
      staticInflightRef.current = false;
      setStaticPolling(false);
    }
  }, []);

  // 24/7-while-open loop for static mode: visibility-aware with backoff.
  useEffect(() => {
    if (!staticMode) return;
    let alive = true;
    let timer: number | undefined;
    let failStreak = 0;
    const schedule = () => {
      if (!alive) return;
      const delay = 90_000 * Math.min(2 ** failStreak, 4);
      timer = window.setTimeout(async () => {
        if (document.hidden) {
          schedule();
          return;
        }
        const r = await runStaticPoll();
        failStreak = r.failures >= 3 ? Math.min(failStreak + 1, 2) : 0;
        schedule();
      }, delay);
    };
    runStaticPoll().then((r) => {
      if (r.failures >= 3) failStreak = 1;
      schedule();
    });
    const onVis = () => {
      if (!document.hidden) void runStaticPoll();
    };
    document.addEventListener('visibilitychange', onVis);
    const onOnline = () => void runStaticPoll();
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
    };
  }, [staticMode, runStaticPoll]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3500);
  };

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;

    const openEvents = () => {
      source = new EventSource('/api/events');
      source.addEventListener('state', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as WorkspaceSnapshot;
          if (active) {
            setSnapshot(applyAutoTriage(parsed));
            setLoadError(null);
          }
        } catch {
          // Ignore malformed SSE frame
        }
      });
    };

    apiJson<WorkspaceSnapshot>('/api/state')
      .then((data) => {
        // SPA-fallback hosts (vite preview, some static hosts) answer
        // /api/state with 200 index.html — treat shapeless payloads as
        // "no live server" and fall through to the static snapshot.
        if (!data || !Array.isArray(data.signals) || !data.poller) {
          throw new Error('Invalid /api/state payload — static fallback');
        }
        if (active) {
          setSnapshot(applyAutoTriage(data));
          setLoadError(null);
          openEvents();
        }
      })
      .catch(async (err) => {
        // Static fallback (GitHub Pages): synthesize snapshot from daily.json
        try {
          const res = await fetch(`${import.meta.env.BASE_URL}daily.json`);
          if (!res.ok) throw new Error(`daily.json HTTP ${res.status}`);
          const data = (await res.json()) as DailyJson;
          const snapshot = await buildStaticSnapshot(data, loadStoredKeywords());
          if (active) {
            setSnapshot(applyAutoTriage(snapshot));
            setStaticMode(true);
            setLoadError(null);
          }
        } catch {
          if (active) {
            setLoadError(
              err instanceof Error ? err.message : 'Failed to connect to live server.'
            );
          }
        }
      });

    return () => {
      active = false;
      source?.close();
    };
  }, []);

  // Announce signals that arrive via SSE after the first load
  useEffect(() => {
    if (!snapshot) return;
    const ids = new Set(snapshot.signals.map((s) => s.id));
    const prev = prevSignalIdsRef.current;
    if (prev) {
      let added = 0;
      for (const id of ids) if (!prev.has(id)) added += 1;
      if (added > 0) setNewSignalCount((c) => c + added);
    }
    prevSignalIdsRef.current = ids;
  }, [snapshot]);

  const activeNav =
    NAV_ITEMS.find((item) => item.id === activeView) ?? NAV_ITEMS[0];

  const stats = useMemo(
    () => ({
      totalSignals: snapshot?.signals.length ?? 0,
    }),
    [snapshot]
  );

  // Per-niche counts using routed (1.2m) categories — Industry catch-all
  // items are re-routed by content classifier for display.
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of snapshot?.signals ?? []) {
      const eff =
        s.category !== 'Industry'
          ? s.category
          : classifyText(`${s.title} ${s.summary}`).category;
      counts[eff] = (counts[eff] ?? 0) + 1;
    }
    return counts;
  }, [snapshot]);

  const handlePollNow = async () => {
    if (staticMode) {
      const r = await runStaticPoll();
      const autoBits = [
        r.autoVerified ? `${r.autoVerified} auto-verified` : null,
        r.autoCorroborated ? `${r.autoCorroborated} corroborated` : null,
        r.autoFlagged ? `${r.autoFlagged} flagged` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      showToast(
        (r.added > 0
          ? `Live poll · ${r.added} new signal${r.added === 1 ? '' : 's'} routed by 1.2m.`
          : r.failures >= 8
            ? 'Live poll finished with source errors.'
            : 'Live feeds checked — no new signals.') +
          (autoBits ? ` 1.2m AutoTriage: ${autoBits}.` : '')
      );
      return;
    }
    try {
      const res = await apiJson<{
        polled: number;
        added: number;
        corroborated: number;
        errors: number;
        state: WorkspaceSnapshot;
      }>('/api/poll', { method: 'POST' });
      setSnapshot(res.state);
      showToast(
        `Polled ${res.polled} feeds · ${res.added} new, ${res.corroborated} corroborated${
          res.errors ? `, ${res.errors} failed` : ''
        }.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Poll failed.');
    }
  };

  const handlePollSingleNode = async (nodeId: string) => {
    try {
      const res = await apiJson<{
        ok: boolean;
        added: number;
        corroborated: number;
        error?: string;
        state: WorkspaceSnapshot;
      }>(`/api/nodes/${encodeURIComponent(nodeId)}/poll`, { method: 'POST' });
      setSnapshot(res.state);
      showToast(`Sensor polled · ${res.added} new, ${res.corroborated} corroborated.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sensor poll failed.');
    }
  };

  const handleTogglePoller = async (
    running: boolean,
    intervalSeconds?: number
  ) => {
    if (staticMode) {
      showToast(
        running
          ? 'Browser polling is automatic while this tab stays open (every ~90s).'
          : 'Static mode keeps polling while the tab is open — close the tab to pause.'
      );
      return;
    }
    try {
      const updated = await apiJson<WorkspaceSnapshot>('/api/poller', {
        method: 'PATCH',
        body: JSON.stringify({ running, intervalSeconds }),
      });
      setSnapshot(updated);
      showToast(
        running
          ? `24/7 poller active (${Math.round(
              updated.poller.intervalSeconds / 60
            )}m cadence).`
          : '24/7 background poller paused.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update poller.');
    }
  };

  const handleUpdateWatchKeywords = async (keywords: string[]) => {
    if (staticMode) {
      setSnapshot((s) => (s ? { ...s, watchKeywords: keywords } : s));
      try {
        window.localStorage.setItem(
          'hao-grid-watch-keywords',
          JSON.stringify(keywords)
        );
      } catch {
        // Session-only keywords
      }
      showToast(`Updated ${keywords.length} watch keywords (saved locally).`);
      return;
    }
    try {
      const updated = await apiJson<WorkspaceSnapshot>('/api/keywords', {
        method: 'PUT',
        body: JSON.stringify({ keywords }),
      });
      setSnapshot(updated);
      showToast(`Updated ${keywords.length} auto-escalation watch keywords.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update keywords.');
    }
  };

  const handleLogSignal = async (
    payload: Omit<
      SignalItem,
      | 'id'
      | 'contentHash'
      | 'createdAtIso'
      | 'corroboratingNodeIds'
      | 'status'
      | 'reliability'
    >
  ) => {
    if (staticMode) {
      showToast(
        'Static mode (GitHub Pages) cannot save field signals — run `npm run dev` locally for the full desk.'
      );
      return false;
    }
    try {
      const res = await apiJson<{
        created: boolean;
        corroborated: boolean;
        signal: SignalItem | null;
        state: WorkspaceSnapshot;
      }>('/api/signals', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSnapshot(res.state);
      setActiveView('signals');
      showToast(
        res.corroborated
          ? `Matched existing signal ${res.signal?.id} as independent corroboration.`
          : `Logged ${res.signal?.id ?? 'signal'} into live queue.`
      );
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to log signal.');
      return false;
    }
  };

  const handleCorroborateSignal = async (
    signalId: string,
    nodeId: string
  ) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/signals/${encodeURIComponent(signalId)}/corroborate`,
        {
          method: 'POST',
          body: JSON.stringify({ nodeId }),
        }
      );
      setSnapshot(res.state);
      showToast(`Corroborated ${signalId}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Corroboration failed.');
    }
  };

  const handleVerifySignal = async (signalId: string) => {
    if (staticMode) {
      setSnapshot((s) =>
        s
          ? {
              ...s,
              signals: s.signals.map((x) =>
                x.id === signalId ? { ...x, status: 'Verified' as const } : x
              ),
            }
          : s
      );
      showToast(`Verified ${signalId} locally (static mode).`);
      return;
    }
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/signals/${encodeURIComponent(signalId)}/verify`,
        { method: 'POST' }
      );
      setSnapshot(res.state);
      showToast(`Verified ${signalId}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handleDisputeSignal = async (signalId: string, note: string) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/signals/${encodeURIComponent(signalId)}/dispute`,
        {
          method: 'POST',
          body: JSON.stringify({ note }),
        }
      );
      setSnapshot(res.state);
      showToast(`Flagged ${signalId} as Disputed and updated node trust.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Dispute failed.');
    }
  };

  const handleLinkDossier = async (
    signalId: string,
    dossierId: string | null
  ) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/signals/${encodeURIComponent(signalId)}/dossier`,
        {
          method: 'PATCH',
          body: JSON.stringify({ dossierId }),
        }
      );
      setSnapshot(res.state);
      showToast(`Updated dossier link for ${signalId}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Link update failed.');
    }
  };

  const handleAddNode = async (
    node: Omit<
      IntelligenceNode,
      'id' | 'lastReportIso' | 'health' | 'itemsIngested'
    >
  ) => {
    try {
      const res = await apiJson<{
        node: IntelligenceNode;
        state: WorkspaceSnapshot;
      }>('/api/nodes', {
        method: 'POST',
        body: JSON.stringify(node),
      });
      setSnapshot(res.state);
      showToast(
        res.node.feedUrl
          ? `Registered ${res.node.codename} and started live poll.`
          : `Registered field node ${res.node.codename}.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add node.');
      throw err;
    }
  };

  const handleUpdateNodeStatus = async (nodeId: string, status: NodeStatus) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/nodes/${encodeURIComponent(nodeId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        }
      );
      setSnapshot(res.state);
      showToast(`Node status set to ${status}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleUpdateNodeGrade = async (
    nodeId: string,
    reliability: ReliabilityGrade
  ) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/nodes/${encodeURIComponent(nodeId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ reliability }),
        }
      );
      setSnapshot(res.state);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Grade update failed.');
    }
  };

  const handleDeleteNode = async (nodeId: string) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/nodes/${encodeURIComponent(nodeId)}`,
        { method: 'DELETE' }
      );
      setSnapshot(res.state);
      showToast('Removed node from active registry.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleTestWebhookIngest = async () => {
    if (!snapshot) return;
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${snapshot.ingestEndpointInfo.activeToken}`,
        },
        body: JSON.stringify({
          title: `Live Webhook Tip (${new Date().toISOString().slice(11, 19)} UTC): Flash student discount spotted on productivity suite`,
          summary:
            'Field contributor submitted an authenticated real-time tip via POST /api/ingest.',
          codename: 'Field-Desk',
          category: 'Deal',
          priority: 'High',
          region: 'Worldwide',
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'Webhook test failed');
      showToast(`Webhook ingested ${body.signal?.id ?? 'tip'} cleanly.`);
      setActiveView('signals');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Webhook test failed.');
    }
  };

  const handleCreateDossier = async (
    dossier: Omit<DossierEntity, 'id' | 'updatedAtIso' | 'relatedEntityIds'>
  ) => {
    try {
      const res = await apiJson<{
        dossier: DossierEntity;
        state: WorkspaceSnapshot;
      }>('/api/dossiers', {
        method: 'POST',
        body: JSON.stringify(dossier),
      });
      setSnapshot(res.state);
      showToast(`Created dossier for ${res.dossier.name} and auto-linked matching signals.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create dossier.');
    }
  };

  const handleAddAlertChannel = async (payload: {
    name: string;
    format: AlertFormat;
    webhookUrl: string;
    rule: AlertRule;
  }) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>('/api/alerts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSnapshot(res.state);
      showToast(`Added outbound alert channel "${payload.name}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid webhook URL.');
      throw err;
    }
  };

  const handleToggleAlertChannel = async (id: string) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/alerts/${encodeURIComponent(id)}/toggle`,
        { method: 'POST' }
      );
      setSnapshot(res.state);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Toggle failed.');
    }
  };

  const handleTestAlertChannel = async (id: string) => {
    try {
      const res = await apiJson<{
        log: { ok: boolean; detail: string };
        state: WorkspaceSnapshot;
      }>(`/api/alerts/${encodeURIComponent(id)}/test`, { method: 'POST' });
      setSnapshot(res.state);
      showToast(`Webhook test: ${res.log.detail}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Alert test failed.');
    }
  };

  const handleDeleteAlertChannel = async (id: string) => {
    try {
      const res = await apiJson<{ state: WorkspaceSnapshot }>(
        `/api/alerts/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      setSnapshot(res.state);
      showToast('Removed alert channel.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleUpdatePlanner = async (patch: {
    scaleTier?: ScaleTier;
    domainFocus?: DomainFocus;
    digestHourLocal?: number;
  }) => {
    try {
      const updated = await apiJson<WorkspaceSnapshot>('/api/planner', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSnapshot(updated);
    } catch {
      // Ignore
    }
  };

  const handleLoadDigestPreview = async () => {
    return apiJson<{ text: string; itemCount: number; hourLocal: number; channels: number }>(
      '/api/digest/preview'
    );
  };

  const handleSendDigestNow = async (): Promise<number> => {
    const res = await apiJson<{ sent: number; state: WorkspaceSnapshot }>(
      '/api/digest/send-now',
      { method: 'POST' }
    );
    setSnapshot(res.state);
    return res.sent;
  };

  const getMarkdownBlueprint = () => {
    if (!snapshot) return '';
    return buildBlueprintMarkdown(
      snapshot.scaleTier,
      snapshot.domainFocus,
      snapshot.completedStepIds,
      snapshot.nodes.length,
      snapshot.dossiers.length
    );
  };

  const handleExportBlueprint = () => {
    if (!snapshot) return;
    const markdown = getMarkdownBlueprint();
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hao-grid-blueprint-${snapshot.scaleTier}-${snapshot.domainFocus}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Downloaded Markdown architecture blueprint.');
  };

  const handleNavigate = (view: ViewId) => {
    setActiveView(view);
  };

  const handleJumpToSignal = (id: string) => {
    handleNavigate('signals');
    try {
      const params = new URLSearchParams(window.location.search);
      params.set('signal', id);
      const sig = snapshot?.signals.find((s) => s.id === id);
      if (sig) {
        const eff =
          sig.category !== 'Industry'
            ? sig.category
            : classifyText(`${sig.title} ${sig.summary}`).category;
        if (eff !== 'Industry') params.set('category', eff);
        setFeedCategory(eff);
      }
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}?${params.toString()}${window.location.hash}`
      );
    } catch {
      // ignore non-http contexts
    }
    window.dispatchEvent(new Event('hao:signal-focus'));
  };

  // SignalDesk dossier chips -> Planner dossier section, focused on that entity
  useEffect(() => {
    const onOpenDossier = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id !== 'string' || !id) return;
      try {
        const params = new URLSearchParams(window.location.search);
        params.set('dossier', id);
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}?${params.toString()}${window.location.hash}`
        );
      } catch {
        // ignore non-http contexts
      }
      setActiveView('planner');
      window.setTimeout(() => {
        window.dispatchEvent(new Event('hao:dossier-focus'));
        document
          .getElementById('dossier-vault')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    };
    window.addEventListener('hao:dossier-open', onOpenDossier);
    return () => window.removeEventListener('hao:dossier-open', onOpenDossier);
  }, []);

  // Global shortcuts: ⌘K palette, ? help, g+<key> view jumps (ignored while typing)
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el?.isContentEditable === true
      );
    };
    const GOTO: Record<string, ViewId> = {
      f: 'feed',
      s: 'signals',
      d: 'digest',
      a: 'planner',
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
        return;
      }
      const chordAge = Date.now() - chordAtRef.current;
      if (chordAtRef.current > 0 && chordAge < 800) {
        const dest = GOTO[e.key.toLowerCase()];
        chordAtRef.current = 0;
        setChordHint(false);
        if (dest) {
          e.preventDefault();
          setActiveView(dest);
          return;
        }
      }
      if (e.key.toLowerCase() === 'g') {
        chordAtRef.current = Date.now();
        setChordHint(true);
        window.setTimeout(() => {
          setChordHint(false);
          chordAtRef.current = 0;
        }, 850);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="min-h-screen flex overflow-x-clip text-label">
      {/* macOS sidebar — vibrancy material, source list (HIG Sidebar) */}
      <aside
        className={`${
          sidebarCollapsed ? 'lg:hidden' : 'lg:flex'
        } hidden fixed inset-y-0 left-0 z-40 w-[260px] flex-col border-r border-separator material-sidebar`}
      >
        <div className="px-5 pt-5 pb-4">
          {/* traffic-light window controls (decorative; the browser owns the
              real window chrome on web) */}
          <div className="flex items-center gap-2 pb-4" aria-hidden="true">
            <span className="h-3 w-3 rounded-full bg-[#FF5F57] shadow-[inset_0_0_2px_rgba(0,0,0,0.25)]" />
            <span className="h-3 w-3 rounded-full bg-[#FEBC2E] shadow-[inset_0_0_2px_rgba(0,0,0,0.25)]" />
            <span className="h-3 w-3 rounded-full bg-[#28C840] shadow-[inset_0_0_2px_rgba(0,0,0,0.25)]" />
          </div>
          <button
            type="button"
            onClick={() => handleNavigate('feed')}
            className="block text-left cursor-pointer"
          >
            <span className="block text-[15px] font-semibold leading-5">
              Hao Grid
            </span>
            <span className="block text-xs text-secondary leading-4">
              24/7 Intelligence Network
            </span>
          </button>
        </div>

        <nav
          className="flex-1 px-3 pb-4 space-y-5 overflow-y-auto"
          aria-label="Workspace"
        >
          {['24/7 Operations', 'Deployment'].map((section) => (
            <div key={section}>
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-tertiary">
                {section}
              </div>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter((item) => item.section === section).map(
                  (item) => {
                    const Icon = item.icon;
                    const active = activeView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => handleNavigate(item.id)}
                        onMouseEnter={() => {
                          // Preload heavy view chunks on intent (perceived perf)
                          if (item.id === 'signals') void import('./components/SignalDeskView');
                          else if (item.id === 'digest') void import('./components/DigestView');
                          else if (item.id === 'planner') void import('./components/StackPlannerView');
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-md px-2.5 py-[5px] text-[13px] leading-5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-selected font-medium text-label'
                            : 'text-secondary hover:bg-fill hover:text-label'
                        }`}
                      >
                        <Icon
                          className={`h-[18px] w-[18px] shrink-0 ${
                            active ? 'text-accent' : ''
                          }`}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                        {item.id === 'signals' && (
                          <span className="ml-auto flex items-center gap-1.5">
                            <span className="text-xs tabular-nums text-tertiary">
                              {stats.totalSignals}
                            </span>
                            {unreadCount > 0 && (
                              <span
                                aria-label={`${unreadCount} unread signals`}
                                className="rounded-full bg-sysred px-1.5 py-px text-[10px] font-bold tabular-nums leading-4 text-white"
                              >
                                {unreadCount > 99 ? '99+' : unreadCount}
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          ))}

          {/* Niche feeds — each is its own stream, auto-filled by the 1.2m Router */}
          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-tertiary">
              Niche feeds · 1.2m Router
            </div>
            <div className="space-y-0.5">
              {(['All', ...CATEGORY_ORDER] as const).map((cat) => {
                const style =
                  cat === 'All' ? ALL_FEED_STYLE : CATEGORY_STYLE[cat];
                const Icon = style.icon;
                const active = activeView === 'feed' && feedCategory === cat;
                const count =
                  cat === 'All'
                    ? stats.totalSignals
                    : (categoryCounts[cat] ?? 0);
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setFeedCategory(cat);
                      handleNavigate('feed');
                    }}
                    className={`w-full flex items-center gap-2.5 rounded-md px-2.5 py-[5px] text-[13px] leading-5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-selected font-medium text-label'
                        : 'text-secondary hover:bg-fill hover:text-label'
                    }`}
                  >
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-accent' : ''}`}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span className="truncate">{style.short}</span>
                    <span className="ml-auto text-xs tabular-nums text-tertiary">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="border-t border-separator px-4 py-3">
          <div className="flex items-start gap-2.5 rounded-[10px] bg-surface/60 p-3">
            <span
              aria-hidden="true"
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                snapshot?.poller.running ? 'bg-sysgreen' : 'bg-sysorange'
              }`}
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold leading-4">
                Live Server Engine
              </div>
              <p className="text-xs leading-4 text-secondary">
                {snapshot?.poller.running
                  ? `24/7 ingestion active (${Math.round(
                      snapshot.poller.intervalSeconds / 60
                    )}m loop) with persistent vault.`
                  : 'Poller paused. Resume anytime from Signal Desk.'}
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Content column: unified toolbar + detail (HIG macOS window) */}
      <div
        className={`flex min-w-0 flex-1 flex-col bg-app/70 ${
          sidebarCollapsed ? 'lg:pl-0' : 'lg:pl-[260px]'
        }`}
      >
        <header className="material-toolbar sticky top-0 z-30 flex h-[52px] items-center justify-between gap-3 border-b border-separator px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              aria-expanded={!sidebarCollapsed}
              aria-label="Toggle sidebar"
              className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-secondary transition-colors hover:bg-fill hover:text-label lg:inline-flex cursor-pointer"
            >
              <PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.8} />
            </button>
            <div className="flex min-w-0 items-center gap-1 text-[13px]">
              <span className="hidden text-tertiary sm:inline">Hao Grid</span>
              <ChevronRight
                className="hidden h-3.5 w-3.5 text-tertiary sm:inline"
                aria-hidden="true"
              />
              <span className="truncate text-[15px] font-semibold sm:text-[13px]">
                {activeNav.label}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {(staticMode || snapshot?.poller.running) && (
              <span
                className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-fill px-2.5 py-1 text-[11px] font-semibold text-secondary"
                title={
                  snapshot?.poller.lastCycleIso
                    ? `Last poll ${new Date(snapshot.poller.lastCycleIso).toLocaleString()}`
                    : 'Live polling active'
                }
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    staticPolling
                      ? 'bg-sysorange animate-pulse'
                      : 'bg-sysgreen'
                  }`}
                />
                {staticPolling ? 'Polling live…' : 'Live 24/7'}
              </span>
            )}
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${theme}. Activate to switch theme.`}
              title={`Theme: ${theme} (system / light / dark)`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-secondary transition-colors hover:bg-fill hover:text-label cursor-pointer"
            >
              <ThemeIcon className="h-[18px] w-[18px]" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              className="inline-flex items-center gap-2 rounded-md bg-fill px-3 py-[5px] text-[13px] text-tertiary transition-colors hover:bg-fill2 hover:text-secondary cursor-pointer"
            >
              <Search className="h-4 w-4" strokeWidth={1.8} />
              <span className="hidden sm:inline">Search or jump to…</span>
              <kbd className="hidden rounded bg-surface px-1 font-mono text-[10px] text-tertiary lg:inline">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => setLogModalOpen(true)}
              disabled={!snapshot}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-[5px] text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} />
              Log Signal
            </button>
          </div>
        </header>

        <main className="w-full min-w-0 max-w-[1440px] flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-10 mx-auto">
          {loadError ? (
            <div className="rounded-[10px] border border-sysred/40 bg-sysred/10 p-4 text-[13px] leading-5">
              <div className="font-semibold text-sysred">
                Server Connection Issue
              </div>
              <p className="mt-1 text-secondary">{loadError}</p>
            </div>
          ) : !snapshot ? (
            <div className="space-y-4" aria-label="Loading">
              <div className="h-8 w-64 animate-pulse rounded-md bg-fill" />
              <div className="h-24 w-full animate-pulse rounded-[10px] bg-fill" />
              <div className="h-80 w-full animate-pulse rounded-[10px] bg-fill" />
            </div>
          ) : (
            <>
              {staticMode && (
                <p
                  role="status"
                  className="mb-4 rounded-full border border-separator bg-surface px-3.5 py-2 text-[12px] font-medium text-secondary"
                >
                  Static mode (GitHub Pages) — this tab polls live feeds every
                  ~90s and the 1.2m Router auto-sorts everything into its
                  niche. Last check:{' '}
                  {snapshot.poller.lastCycleIso
                    ? new Date(snapshot.poller.lastCycleIso).toLocaleTimeString()
                    : 'pending…'}
                  . Run the local server for full triage powers.
                </p>
              )}

              {activeView === 'feed' && (
                <FeedView
                  signals={snapshot.signals}
                  nodes={snapshot.nodes}
                  category={feedCategory}
                  onCategoryChange={setFeedCategory}
                  onJumpToSignal={handleJumpToSignal}
                  onVerifySignal={handleVerifySignal}
                  onOpenLogModal={() => setLogModalOpen(true)}
                  onUnreadCountChange={setUnreadCount}
                  lastCycleIso={snapshot.poller.lastCycleIso}
                  isPolling={staticPolling || snapshot.poller.isPollingNow}
                />
              )}

              <Suspense
                fallback={
                  <div className="space-y-4" aria-label="Loading view">
                    <div className="h-8 w-64 animate-pulse rounded-md bg-fill" />
                    <div className="h-80 w-full animate-pulse rounded-[10px] bg-fill" />
                  </div>
                }
              >
              {activeView === 'signals' && (
                <SignalDeskView
                  signals={snapshot.signals}
                  nodes={snapshot.nodes}
                  dossiers={snapshot.dossiers}
                  poller={snapshot.poller}
                  watchKeywords={snapshot.watchKeywords}
                  onPollNow={handlePollNow}
                  onTogglePoller={handleTogglePoller}
                  onUpdateWatchKeywords={handleUpdateWatchKeywords}
                  onOpenLogModal={() => setLogModalOpen(true)}
                  onCorroborateSignal={handleCorroborateSignal}
                  onVerifySignal={handleVerifySignal}
                  onDisputeSignal={handleDisputeSignal}
                  onLinkDossier={handleLinkDossier}
                  onUnreadCountChange={setUnreadCount}
                  newSignalCount={newSignalCount}
                  onConsumeNewSignals={() => setNewSignalCount(0)}
                />
              )}

              {activeView === 'digest' && <DigestView />}

              {activeView === 'planner' && (
                <StackPlannerView
                  digestHourLocal={snapshot.digestHourLocal ?? 7}
                  alertChannels={snapshot.alertChannels}
                  dispatchLogs={snapshot.dispatchLogs}
                  onChangeDigestHour={(digestHourLocal) =>
                    handleUpdatePlanner({ digestHourLocal })
                  }
                  onLoadDigestPreview={handleLoadDigestPreview}
                  onSendDigestNow={handleSendDigestNow}
                  onAddAlertChannel={handleAddAlertChannel}
                  onToggleAlertChannel={handleToggleAlertChannel}
                  onTestAlertChannel={handleTestAlertChannel}
                  onDeleteAlertChannel={handleDeleteAlertChannel}
                  dossiers={snapshot.dossiers}
                  signals={snapshot.signals}
                  onCreateDossier={handleCreateDossier}
                  onJumpToSignals={() => handleNavigate('signals')}
                  nodes={snapshot.nodes}
                  ingestInfo={snapshot.ingestEndpointInfo}
                  onAddNode={handleAddNode}
                  onPollNode={handlePollSingleNode}
                  onUpdateNodeStatus={handleUpdateNodeStatus}
                  onUpdateNodeGrade={handleUpdateNodeGrade}
                  onDeleteNode={handleDeleteNode}
                  onTestWebhookIngest={handleTestWebhookIngest}
                />
              )}
              </Suspense>

            </>
          )}
        </main>
      </div>

      {/* iOS tab bar — compact widths (HIG Tab Bar) */}
      <nav
        aria-label="Primary"
        className="material-tabbar fixed inset-x-0 bottom-0 z-40 border-t border-separator pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNavigate(item.id)}
                className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium leading-3 transition-colors cursor-pointer ${
                  active ? 'text-accent' : 'text-tertiary'
                }`}
              >
                <span className="relative">
                  <Icon className="h-[22px] w-[22px]" strokeWidth={1.8} />
                  {item.id === 'signals' && unreadCount > 0 && (
                    <span
                      aria-label={`${unreadCount} unread signals`}
                      className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-sysred px-1 text-center text-[9px] font-bold tabular-nums leading-4 text-white"
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate px-0.5">
                  {item.tabLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        pollerRunning={snapshot?.poller.running ?? false}
        views={NAV_ITEMS}
        signals={snapshot?.signals ?? []}
        dossiers={snapshot?.dossiers ?? []}
        nodes={snapshot?.nodes ?? []}
        onNavigate={handleNavigate}
        onOpenLogSignal={() => setLogModalOpen(true)}
        onPollNow={handlePollNow}
        onTogglePoller={() =>
          handleTogglePoller(!(snapshot?.poller.running ?? false))
        }
        onExportSpec={handleExportBlueprint}
        onJumpToSignal={handleJumpToSignal}
      />

      {showShortcuts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[3px] animate-fade-in p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowShortcuts(false);
          }}
        >
          <div
            ref={helpSheetRef}
            tabIndex={-1}
            className="material-sheet animate-sheet-in w-full max-w-md rounded-[16px] border border-separator p-5 shadow-[0_24px_70px_rgba(0,0,0,0.35)] focus:outline-none"
          >
            <h2 id="shortcuts-title" className="text-[17px] font-semibold">
              Keyboard shortcuts
            </h2>
            <dl className="mt-4 space-y-2.5 text-[13px]">
              {[
                ['⌘K / Ctrl+K', 'Command palette'],
                ['j / k or ↑ / ↓', 'Next / previous signal (Signal Desk)'],
                ['/', 'Focus signal search'],
                ['1–6', 'Time range: All, 24h, 7d, 30d, 90d, 1y'],
                ['u', 'Unread only'],
                ['g then f / s / d / a', 'Go to Feed / Signals / Digest / Alerts'],
                ['Esc', 'Close sheet or palette'],
              ].map(([key, desc]) => (
                <div key={key} className="flex items-center justify-between gap-4">
                  <dt>
                    <kbd className="rounded-md bg-fill px-2 py-1 font-mono text-[11px] text-label">
                      {key}
                    </kbd>
                  </dt>
                  <dd className="text-right text-secondary">{desc}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                data-autofocus
                onClick={() => setShowShortcuts(false)}
                className="rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {chordHint && (
        <div
          aria-hidden="true"
          className="material-sheet fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border border-separator px-3 py-1.5 font-mono text-xs text-label shadow-lg lg:bottom-6"
        >
          g …
        </div>
      )}

      <div aria-live="polite" className="sr-only">
        {newSignalCount > 0
          ? `${newSignalCount} new signal${newSignalCount === 1 ? '' : 's'} arrived`
          : ''}
      </div>

      {/* Global Quick Signal Capture Sheet */}
      {snapshot && logModalOpen && (
        <Suspense fallback={null}>
          <LogSignalModal
            open={logModalOpen}
            nodes={snapshot.nodes}
            dossiers={snapshot.dossiers}
            onClose={() => setLogModalOpen(false)}
            onSubmit={handleLogSignal}
          />
        </Suspense>
      )}

      {/* macOS-style notification banner */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="material-sheet animate-banner-in fixed right-4 top-4 z-50 flex max-w-sm items-start gap-2.5 rounded-[14px] border border-separator px-4 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.28)]"
        >
          <span
            aria-hidden="true"
            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-sysgreen"
          />
          <p className="text-[13px] font-medium leading-5">{toast}</p>
        </div>
      )}
    </div>
  );
}
