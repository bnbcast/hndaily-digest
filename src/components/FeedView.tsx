import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bookmark,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Flame,
  Globe,
  Hash,
  Heart,
  MessageCircle,
  Radio,
  Repeat2,
  Search,
  Star,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  IntelligenceNode,
  ReliabilityGrade,
  SignalCategory,
  SignalItem,
} from '../types';
import {
  formatAbsoluteUtc,
  freshnessBadgeClass,
  getFreshnessInfo,
} from '../lib/freshness';
import {
  advantageScore,
  classifyText,
  diversifyFeed,
  isImportantSignal,
  platformOf,
  REGIONS,
  routeRegion,
} from '../lib/classify';
import {
  FEED_STREAMS,
  isEdgeSignal,
  matchesStream,
  streamStyle,
  type FeedStream,
} from '../data/categories';
// Social oEmbed iframes are heavy — load them lazily, home feed only.
const SocialEmbeds = lazy(() =>
  import('./SocialEmbeds').then((m) => ({ default: m.SocialEmbeds }))
);

interface FeedViewProps {
  signals: SignalItem[];
  nodes: IntelligenceNode[];
  /** Controlled niche from the app shell (sidebar drives this). */
  category: 'All' | SignalCategory;
  onCategoryChange: (category: 'All' | SignalCategory) => void;
  onJumpToSignal: (signalId: string) => void;
  onVerifySignal: (signalId: string) => void;
  onOpenLogModal?: () => void;
  /** Reports total unread (unique signals) up to the shell badges. */
  onUnreadCountChange?: (count: number) => void;
  lastCycleIso?: string | null;
  isPolling?: boolean;
}

type SortTab = 'foryou' | 'latest';

// Same keys as SignalDeskView so read/starred state is shared across pages
const READ_STORAGE_KEY = 'hao-grid-read-signal-ids';
const STARRED_STORAGE_KEY = 'hao-grid-starred-signal-ids';
const LIKED_STORAGE_KEY = 'hao-grid-liked-signal-ids';

const AVATAR_STYLES = [
  'bg-accent/15 text-accent',
  'bg-sysgreen/15 text-sysgreen',
  'bg-sysorange/15 text-sysorange',
  'bg-sysred/15 text-sysred',
  'bg-sysyellow/20 text-sysorange',
];

function avatarStyle(codename: string): string {
  let h = 0;
  for (let i = 0; i < codename.length; i++) h = (h * 31 + codename.charCodeAt(i)) >>> 0;
  return AVATAR_STYLES[h % AVATAR_STYLES.length];
}

function initialsOf(codename: string): string {
  const parts = codename.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function handleOf(codename: string): string {
  return codename.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'source';
}

function formatRelative(iso: string | null): string {
  if (!iso) return 'never';
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

function isSafeLink(url?: string): boolean {
  if (!url) return false;
  try {
    const p = new URL(url);
    return p.protocol === 'https:' || p.protocol === 'http:';
  } catch {
    return false;
  }
}

function youtubeId(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/(?:watch\?v=|shorts\/)([\w-]{6,})/);
  return m ? m[1] : null;
}

function loadIdSet(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveIdSet(key: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(ids).slice(-600)));
  } catch {
    // in-memory only
  }
}

/**
 * 1.2m Router (display side): the catch-all Industry bucket is re-routed by
 * content classification so every signal surfaces in its true niche feed.
 */
function effectiveCategory(s: SignalItem): SignalCategory {
  return s.category !== 'Industry'
    ? s.category
    : classifyText(s.title, s.summary).category;
}

function forYouScore(s: SignalItem, reliability?: ReliabilityGrade): number {
  // 1.2m Advantage Score (edge/trust/heat/corroboration/freshness) is the
  // For You ranking — important, advantageous intel surfaces first.
  return advantageScore(s, reliability);
}

const PAGE_SIZE = 15;

export function FeedView({
  signals,
  nodes,
  category,
  onCategoryChange,
  onJumpToSignal,
  onVerifySignal,
  onOpenLogModal,
  onUnreadCountChange,
  lastCycleIso,
  isPolling,
}: FeedViewProps) {
  // Local stream includes the virtual Edge feed; shell-driven category
  // (All | niche) syncs in from the sidebar, Edge stays view-local.
  const [stream, setStream] = useState<FeedStream>(category);
  useEffect(() => {
    setStream(category);
  }, [category]);

  const [sortTab, setSortTab] = useState<SortTab>('foryou');
  const [query, setQuery] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [edgeOnly, setEdgeOnly] = useState(false);
  const [freshOnly, setFreshOnly] = useState(false);
  const [importantOnly, setImportantOnly] = useState(false);
  const [regionFilter, setRegionFilter] = useState<string>('All regions');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [readIds, setReadIds] = useState<Set<string>>(() => loadIdSet(READ_STORAGE_KEY));
  const [starredIds, setStarredIds] = useState<Set<string>>(() =>
    loadIdSet(STARRED_STORAGE_KEY)
  );
  const [likedIds, setLikedIds] = useState<Set<string>>(() =>
    loadIdSet(LIKED_STORAGE_KEY)
  );
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const seenIdsRef = useRef<Set<string> | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const selectStream = (next: FeedStream) => {
    setStream(next);
    if (next !== 'Edge') onCategoryChange(next);
  };

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [stream, sortTab, query, verifiedOnly, edgeOnly, freshOnly, regionFilter, importantOnly]);

  // Jump back to top when switching niche feeds
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [stream]);

  // Shareable ?tab= deep link for the active niche feed
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (stream === 'All') params.delete('tab');
      else params.set('tab', stream);
      const qs = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
      );
    } catch {
      // non-http contexts skip URL sync
    }
  }, [stream]);

  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.id, n])),
    [nodes]
  );

  // Routed category per signal (1.2m Router), computed once per snapshot
  const effMap = useMemo(() => {
    const map = new Map<string, SignalCategory>();
    for (const s of signals) map.set(s.id, effectiveCategory(s));
    return map;
  }, [signals]);

  // Routed region per signal (1.2m) — Indonesia/SEA/Asia/…/Worldwide
  const regionMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of signals) {
      map.set(s.id, routeRegion(`${s.title} ${s.summary}`, s.region, s.sourceUrl));
    }
    return map;
  }, [signals]);

  const regionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of signals) {
      const r = regionMap.get(s.id) ?? 'Worldwide';
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    return counts;
  }, [signals, regionMap]);

  // Per-stream totals + unread (Edge overlaps niches; totals are per-stream)
  const streamStats = useMemo(() => {
    const counts = new Map<FeedStream, number>();
    const unread = new Map<FeedStream, number>();
    const bump = (key: FeedStream, isUnread: boolean) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (isUnread) unread.set(key, (unread.get(key) ?? 0) + 1);
    };
    for (const s of signals) {
      const isUnread = !readIds.has(s.id);
      bump('All', isUnread);
      bump(effMap.get(s.id) ?? effectiveCategory(s), isUnread);
      if (isEdgeSignal(s)) bump('Edge', isUnread);
    }
    return { counts, unread };
  }, [signals, effMap, readIds]);

  useEffect(() => {
    onUnreadCountChange?.(
      signals.filter((s) => !readIds.has(s.id)).length
    );
  }, [signals, readIds, onUnreadCountChange]);

  // "N new posts" pill: track ids arriving after first render, filtered to
  // the active stream. Never auto-scrolls or auto-marks-read.
  useEffect(() => {
    const ids = new Set(signals.map((s) => s.id));
    const prev = seenIdsRef.current;
    seenIdsRef.current = ids;
    if (!prev) return;
    const added = signals.filter((s) => !prev.has(s.id));
    if (added.length === 0) return;
    const relevant = added.filter((s) =>
      matchesStream(s, stream, effMap.get(s.id) ?? effectiveCategory(s))
    );
    if (relevant.length > 0) {
      setNewIds((p) => {
        const next = new Set(p);
        for (const s of relevant) next.add(s.id);
        return next;
      });
    }
  }, [signals, effMap, stream]);

  const feedSignals = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = signals.filter((s) => {
      const eff = effMap.get(s.id) ?? effectiveCategory(s);
      if (!matchesStream(s, stream, eff)) return false;
      if (
        regionFilter !== 'All regions' &&
        (regionMap.get(s.id) ?? 'Worldwide') !== regionFilter
      )
        return false;
      if (verifiedOnly && s.status !== 'Verified') return false;
      if (importantOnly && !isImportantSignal(s)) return false;
      if (edgeOnly && !isEdgeSignal(s)) return false;
      if (freshOnly && Date.now() - new Date(s.createdAtIso).getTime() > 24 * 60 * 60 * 1000)
        return false;
      if (
        q &&
        !`${s.title} ${s.summary} ${s.id} ${(s.tags ?? []).join(' ')} ${nodeMap.get(s.sourceNodeId)?.codename ?? ''}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
    // Diversity re-rank: interleave platforms so one source can't flood
    // the tab, and float important items up where they're seen easily.
    const platformOfSig = (s: SignalItem) =>
      platformOf(nodeMap.get(s.sourceNodeId)?.codename ?? 'Unknown source');
    if (sortTab === 'foryou') {
      return diversifyFeed(
        list,
        (s) => forYouScore(s, nodeMap.get(s.sourceNodeId)?.reliability),
        platformOfSig,
        isImportantSignal,
        (s) => forYouScore(s, nodeMap.get(s.sourceNodeId)?.reliability) >= 100
      );
    }
    const recencyScore = (s: SignalItem) =>
      1 /
      (1 +
        Math.max(
          0,
          (Date.now() - new Date(s.createdAtIso).getTime()) / 3_600_000
        ));
    return diversifyFeed(
      list,
      recencyScore,
      platformOfSig,
      isImportantSignal,
      (s) => forYouScore(s, nodeMap.get(s.sourceNodeId)?.reliability) >= 100
    );
  }, [signals, stream, sortTab, query, nodeMap, freshOnly, verifiedOnly, edgeOnly, effMap, regionFilter, regionMap, importantOnly]);

  const visible = feedSignals.slice(0, visibleCount);

  const heroStyle = streamStyle(stream);
  const HeroIcon = heroStyle.icon;
  const heroStats = useMemo(() => {
    const inStream = signals.filter((s) =>
      matchesStream(s, stream, effMap.get(s.id) ?? effectiveCategory(s))
    );
    const fresh24 = inStream.filter(
      (s) => Date.now() - new Date(s.createdAtIso).getTime() <= 24 * 60 * 60 * 1000
    ).length;
    const sources = new Set(inStream.map((s) => s.sourceNodeId)).size;
    const newest = inStream.reduce<string | null>(
      (acc, s) => (acc && acc > s.createdAtIso ? acc : s.createdAtIso),
      null
    );
    return { total: inStream.length, fresh24, sources, newest };
  }, [signals, stream, effMap]);

  // Right-rail insight widgets (fill the wide-screen side space)
  const freshNow = useMemo(() => {
    const hourAgo = Date.now() - 3_600_000;
    const fresh = signals.filter(
      (s) => new Date(s.createdAtIso).getTime() >= hourAgo
    );
    const pool =
      fresh.length >= 3
        ? fresh
        : [...signals].sort(
            (a, b) =>
              new Date(b.createdAtIso).getTime() -
              new Date(a.createdAtIso).getTime()
          );
    return pool.slice(0, 5);
  }, [signals]);

  const topSources = useMemo(() => {
    const counts = new Map<string, number>();
    const dayAgo = Date.now() - 24 * 3_600_000;
    for (const s of signals) {
      if (new Date(s.createdAtIso).getTime() >= dayAgo) {
        counts.set(s.sourceNodeId, (counts.get(s.sourceNodeId) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id, count]) => ({ node: nodeMap.get(id), count }));
  }, [signals, nodeMap]);

  const trendingTags = useMemo(() => {
    const counts = new Map<string, number>();
    const weekAgo = Date.now() - 7 * 86_400_000;
    for (const s of signals) {
      if (new Date(s.createdAtIso).getTime() < weekAgo) continue;
      for (const t of s.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [signals]);

  const importantNow = useMemo(
    () =>
      signals
        .filter((s) => isImportantSignal(s))
        .sort(
          (a, b) =>
            forYouScore(b, nodeMap.get(b.sourceNodeId)?.reliability) -
            forYouScore(a, nodeMap.get(a.sourceNodeId)?.reliability)
        )
        .slice(0, 3),
    [signals, nodeMap]
  );

  const routedToday = useMemo(
    () =>
      signals.filter(
        (s) =>
          effMap.get(s.id) !== s.category &&
          Date.now() - new Date(s.createdAtIso).getTime() <= 86_400_000
      ).length,
    [signals, effMap]
  );

  // Seamless scroll: load the next page as the sentinel enters the viewport
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) =>
            c < feedSignals.length ? c + PAGE_SIZE : c
          );
        }
      },
      { rootMargin: '600px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [feedSignals.length]);

  const markRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      saveIdSet(READ_STORAGE_KEY, next);
      return next;
    });
  };

  const toggleStar = (id: string) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveIdSet(STARRED_STORAGE_KEY, next);
      return next;
    });
  };

  const toggleLike = (id: string) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveIdSet(LIKED_STORAGE_KEY, next);
      return next;
    });
  };

  const toggleExpanded = (id: string) => {
    markRead(id);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const shareSignal = async (id: string) => {
    try {
      const url = `${window.location.origin}${window.location.pathname}?signal=${encodeURIComponent(id)}`;
      await navigator.clipboard.writeText(url);
      setSharedId(id);
      window.setTimeout(() => setSharedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      // Clipboard unavailable: no-op
    }
  };

  const jumpToNewest = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setNewIds(new Set());
  };

  const actionBtn =
    'flex h-9 w-9 items-center justify-center rounded-full transition-colors cursor-pointer';

  const chipToggle =
    'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer';

  return (
    <div className="mx-auto w-full max-w-[1400px] items-start xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-6 2xl:grid-cols-[220px_minmax(0,1fr)_320px]">
      {/* Left rail — niche index (fills the left void on wide screens) */}
      <aside
        className="scrollbar-none sticky top-[68px] hidden max-h-[calc(100dvh-84px)] space-y-4 overflow-y-auto overscroll-contain pb-2 pr-1 2xl:block"
        aria-label="Niche index"
      >
        <nav
          className="rounded-[16px] border border-separator bg-surface p-2"
          aria-label="Niche feeds"
        >
          <div className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-tertiary">
            Niches
          </div>
          <div className="space-y-0.5">
            {FEED_STREAMS.map((id) => {
              const style = streamStyle(id);
              const Icon = style.icon;
              const active = stream === id;
              const unread = streamStats.unread.get(id) ?? 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectStream(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] transition-colors ${
                    active
                      ? 'bg-selected font-semibold text-label'
                      : 'text-secondary hover:bg-fill hover:text-label'
                  }`}
                >
                  <Icon
                    className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-accent' : ''}`}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <span className="truncate">{style.short}</span>
                  <span className="ml-auto text-[11px] tabular-nums text-tertiary">
                    {streamStats.counts.get(id) ?? 0}
                  </span>
                  {unread > 0 && (
                    <span
                      aria-label={`${unread} unread`}
                      className="rounded-full bg-sysred px-1.5 py-px text-[10px] font-bold tabular-nums leading-4 text-white"
                    >
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
        <div className="rounded-[16px] border border-separator bg-surface p-4">
          <div className="flex items-center gap-1.5 text-[13px] font-bold text-label">
            <Zap className="h-4 w-4 text-sysorange" aria-hidden="true" />
            1.2m Router
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-secondary">
            Every signal is auto-filed into its niche by content — nothing
            is sorted manually.
          </p>
          <p className="mt-2 text-[12px] tabular-nums text-tertiary">
            {routedToday} re-routed in the last 24h · {signals.length} total
            signals
          </p>
        </div>
        <div className="rounded-[16px] border border-separator bg-surface p-4">
          <div className="flex items-center gap-1.5 text-[13px] font-bold text-label">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${isPolling ? 'bg-sysorange animate-pulse' : 'bg-sysgreen'}`}
            />
            Live polling
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-secondary">
            {isPolling
              ? 'Polling live feeds now…'
              : lastCycleIso
                ? `Last check ${formatRelative(lastCycleIso)} ago`
                : 'Waiting for first check…'}
          </p>
          <p className="mt-1 text-[12px] tabular-nums text-tertiary">
            {nodes.length} sources · browser-direct + 30m cron
          </p>
        </div>
      </aside>

      {/* Center feed column */}
      <div className="mx-auto min-w-0 w-full max-w-[720px] border-x border-separator bg-surface xl:mx-0 xl:justify-self-center 2xl:max-w-none">
      {/* Sticky niche tabs — each tab is its own feed */}
      <div className="material-toolbar sticky top-[52px] z-20 border-b border-separator">
        <div
          role="tablist"
          aria-label="Niche feeds (1.2m Router)"
          className="scrollbar-none flex overflow-x-auto px-2"
        >
          {FEED_STREAMS.map((id) => {
            const style = streamStyle(id);
            const Icon = style.icon;
            const active = stream === id;
            const unread = streamStats.unread.get(id) ?? 0;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectStream(id)}
                className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-3.5 text-[14px] transition-colors cursor-pointer ${
                  active
                    ? 'font-bold text-label'
                    : 'font-medium text-tertiary hover:bg-fill/60 hover:text-label'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                {style.short}
                <span className="text-[11px] tabular-nums text-tertiary">
                  {streamStats.counts.get(id) ?? 0}
                </span>
                {unread > 0 && (
                  <span
                    aria-label={`${unread} unread`}
                    className="rounded-full bg-sysred px-1.5 py-px text-[10px] font-bold tabular-nums leading-4 text-white"
                  >
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-1/2 h-1 w-12 -translate-x-1/2 rounded-full bg-accent"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* New posts pill (appears when the 1.2m Router drops fresh intel here) */}
      {newIds.size > 0 && (
        <div className="flex justify-center border-b border-separator px-4 py-2 animate-rise">
          <button
            type="button"
            onClick={jumpToNewest}
            className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover cursor-pointer"
          >
            ↑ {newIds.size} new in {heroStyle.short} — jump to newest
          </button>
        </div>
      )}

      {/* Composer (X-style) */}
      {onOpenLogModal && (
        <div className="flex gap-3 border-b border-separator px-4 py-3">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-bold text-white"
          >
            YO
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={onOpenLogModal}
              className="block w-full pt-2 text-left text-[17px] text-tertiary cursor-pointer"
            >
              Post a field tip…
            </button>
            <div className="mt-2 flex items-center justify-between border-t border-separator pt-2.5">
              <span className="text-[12px] text-tertiary">
                Tips land in the Signal Desk for triage
              </span>
              <button
                type="button"
                onClick={onOpenLogModal}
                className="rounded-full bg-accent px-4 py-1.5 text-[14px] font-bold text-white transition-colors hover:bg-accent-hover cursor-pointer"
              >
                Post
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Niche hero — subreddit header for the active feed */}
      <div className="flex gap-3.5 border-b border-separator px-4 py-4">
        <span
          aria-hidden="true"
          className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-[16px] ${heroStyle.chipClass}`}
        >
          <HeroIcon className="h-7 w-7" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[20px] font-bold leading-6 text-label">
              {heroStyle.label}
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full bg-sysorange/15 px-2 py-0.5 text-[11px] font-semibold text-sysorange"
              title="Every signal is auto-sorted into its niche — nothing is filed manually"
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              1.2m Router
            </span>
          </div>
          <p className="mt-1 text-[14px] leading-relaxed text-secondary">
            {heroStyle.blurb}
          </p>
          <p className="mt-1.5 text-[12px] tabular-nums text-tertiary">
            {heroStats.total} posts · {heroStats.fresh24} fresh 24h ·{' '}
            {heroStats.sources} sources
            {heroStats.newest ? ` · updated ${formatRelative(heroStats.newest)} ago` : ''}
            {isPolling
              ? ' · polling live…'
              : lastCycleIso
                ? ` · checked ${formatRelative(lastCycleIso)} ago`
                : ''}
          </p>
        </div>
      </div>

      {/* Search + sort + filter chips */}
      <div className="space-y-2.5 border-b border-separator px-4 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary" />
          <input
            type="text"
            aria-label={`Search ${heroStyle.short} feed`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${heroStyle.short} posts…`}
            className="w-full rounded-full border border-transparent bg-fill2 py-2 pl-11 pr-3 text-[14px] text-label placeholder:text-tertiary focus:border-accent focus:bg-input focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <div
            role="tablist"
            aria-label="Feed sort"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-fill2 p-0.5"
          >
            {(
              [
                ['foryou', 'For you'],
                ['latest', 'Latest'],
              ] as [SortTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={sortTab === id}
                onClick={() => setSortTab(id)}
                className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  sortTab === id
                    ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                    : 'text-secondary hover:text-label'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={verifiedOnly}
            onClick={() => setVerifiedOnly((v) => !v)}
            className={`${chipToggle} ${
              verifiedOnly
                ? 'bg-sysgreen text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Verified
          </button>
          <button
            type="button"
            aria-pressed={importantOnly}
            onClick={() => setImportantOnly((v) => !v)}
            className={`${chipToggle} ${
              importantOnly
                ? 'bg-label text-app'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            <Star className="h-3.5 w-3.5" aria-hidden="true" />
            Important
          </button>
          {signals.some((s) => !readIds.has(s.id)) && (
            <button
              type="button"
              onClick={() => {
                const all = new Set(signals.map((s) => s.id));
                setReadIds(all);
                saveIdSet(READ_STORAGE_KEY, all);
              }}
              title="Clear all unread badges everywhere"
              className={`${chipToggle} bg-sysred/15 text-sysred hover:bg-sysred/25`}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark all read ·{' '}
              {signals.filter((s) => !readIds.has(s.id)).length}
            </button>
          )}
          <button
            type="button"
            aria-pressed={edgeOnly}
            onClick={() => setEdgeOnly((v) => !v)}
            className={`${chipToggle} ${
              edgeOnly
                ? 'bg-sysorange text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Edge hits
          </button>
          <button
            type="button"
            aria-pressed={freshOnly}
            onClick={() => setFreshOnly((v) => !v)}
            className={`${chipToggle} ${
              freshOnly
                ? 'bg-accent text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${freshOnly ? 'bg-white' : 'bg-sysgreen'}`}
            />
            Fresh only · 24h
          </button>
        </div>
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
          aria-label="Filter by region"
        >
          <Globe className="h-3.5 w-3.5 shrink-0 text-tertiary" aria-hidden="true" />
          {(['All regions', ...REGIONS] as string[]).map((r) => {
            const count =
              r === 'All regions' ? signals.length : (regionCounts.get(r) ?? 0);
            if (r !== 'All regions' && count === 0) return null;
            const active = regionFilter === r;
            return (
              <button
                key={r}
                type="button"
                aria-pressed={active}
                onClick={() => setRegionFilter(r)}
                className={`${chipToggle} ${
                  active
                    ? 'bg-accent text-white'
                    : 'bg-fill text-secondary hover:text-label'
                }`}
              >
                {r} · {count}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live embeds (X / Threads / IG / FB) — home feed only */}
      {stream === 'All' && (
        <div className="border-b border-separator px-4 py-3">
          <Suspense fallback={null}>
            <SocialEmbeds />
          </Suspense>
        </div>
      )}

      {/* Posts */}
      {visible.length === 0 ? (
        <div className="px-4 py-14 text-center">
          <p className="text-[17px] font-bold text-label">
            Nothing in {heroStyle.short} yet
          </p>
          <p className="mx-auto mt-1.5 max-w-sm text-[14px] leading-relaxed text-secondary">
            {signals.length === 0
              ? 'Live feeds are polling — the first signals will stream in here automatically.'
              : 'The 1.2m Router files new intel here the moment it matches this niche. Try another tab or clear filters.'}
          </p>
        </div>
      ) : (
        visible.map((sig) => {
          const source = nodeMap.get(sig.sourceNodeId);
          const codename = source?.codename ?? 'Unknown source';
          const totalSources = 1 + sig.corroboratingNodeIds.length;
          const expanded = expandedIds.has(sig.id);
          const starred = starredIds.has(sig.id);
          const liked = likedIds.has(sig.id);
          const fresh = getFreshnessInfo(sig.createdAtIso);
          const ytId = youtubeId(sig.sourceUrl);
          const showThreadLine = expanded && sig.corroboratingNodeIds.length > 0;
          const eff = effMap.get(sig.id) ?? effectiveCategory(sig);
          const effStyle = streamStyle(eff);
          const adv = advantageScore(sig, source?.reliability);
          const isNew = newIds.has(sig.id);
          const allTags = Array.from(
            new Set([...(sig.tags ?? []), ...(sig.autoMatchedKeywords ?? [])])
          ).slice(0, 5);
          return (
            <article
              key={sig.id}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button, a, input, textarea, select')) return;
                toggleExpanded(sig.id);
              }}
              className={`post-card cursor-pointer border-b border-separator px-4 py-3 transition-colors hover:bg-fill/40 ${
                fresh.isStale ? 'opacity-75' : ''
              } ${isNew ? 'animate-rise bg-accent/5' : ''}`}
            >
              <div className="flex gap-3">
                {/* Avatar rail (Threads-style connector line) */}
                <div className="flex w-10 shrink-0 flex-col items-center">
                  <button
                    type="button"
                    aria-label={`Open ${sig.id} in Signal Desk`}
                    onClick={() => {
                      markRead(sig.id);
                      onJumpToSignal(sig.id);
                    }}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold cursor-pointer ${avatarStyle(codename)}`}
                  >
                    {initialsOf(codename)}
                  </button>
                  {showThreadLine && (
                    <span aria-hidden="true" className="my-1 w-px flex-1 bg-separator" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  {/* X header line: Name ✓ @handle · time · badges */}
                  <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
                    <span className="max-w-[180px] truncate text-[15px] font-bold text-label">
                      {codename}
                    </span>
                    {sig.status === 'Verified' && (
                      <BadgeCheck
                        aria-label="Verified signal"
                        className="h-[18px] w-[18px] shrink-0 text-accent"
                        fill="currentColor"
                        strokeWidth={0}
                        color="var(--surface)"
                      />
                    )}
                    <span className="max-w-[170px] truncate text-[15px] text-tertiary">
                      @{handleOf(codename)}
                    </span>
                    <span
                      className="shrink-0 text-[15px] text-tertiary"
                      title={formatAbsoluteUtc(sig.createdAtIso)}
                    >
                      · {formatRelative(sig.createdAtIso)}
                    </span>
                    {!readIds.has(sig.id) && (
                      <span aria-label="Unread" className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                    )}
                    {isNew && (
                      <span className="shrink-0 rounded-full bg-accent px-1.5 py-px text-[10px] font-bold text-white">
                        NEW
                      </span>
                    )}
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ${freshnessBadgeClass(fresh.tier)}`}
                      title={`Published ${formatAbsoluteUtc(sig.createdAtIso)}`}
                    >
                      {fresh.label}
                    </span>
                    {sig.priority === 'Critical' && (
                      <span className="shrink-0 rounded-full bg-sysred/15 px-1.5 py-px text-[10px] font-semibold text-sysred">
                        Critical
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 truncate text-[13px] text-tertiary">
                    <span
                      title={`1.2m Router → ${effStyle.short}${sig.routeConfidence ? ` · ${Math.round(sig.routeConfidence * 100)}% confidence` : ''}`}
                      className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ${effStyle.chipClass}`}
                    >
                      {effStyle.short}
                    </span>
                    <span>
                      {regionMap.get(sig.id) ?? sig.region} · {totalSources}{' '}
                      {totalSources === 1 ? 'source' : 'sources'}
                    </span>
                    {source && <span>· Grade {source.reliability}{sig.credibility}</span>}
                    {typeof sig.points === 'number' && sig.points > 0 && (
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        · <TrendingUp className="h-3 w-3" aria-hidden="true" />
                        {sig.points.toLocaleString()}
                      </span>
                    )}
                    {typeof sig.comments === 'number' && sig.comments > 0 && (
                      <span className="tabular-nums">· {sig.comments.toLocaleString()} comments</span>
                    )}
                    {eff !== sig.category && (
                      <span className="font-medium text-sysorange" title="Auto-routed out of the Industry catch-all by content">
                        1.2m routed
                      </span>
                    )}
                    {isEdgeSignal(sig) && (
                      <span className="font-medium text-sysorange">★ Edge hit</span>
                    )}
                    {adv >= 70 && (
                      <span
                        className="inline-flex items-center gap-0.5 font-semibold text-sysorange"
                        title="1.2m advantage score — edge, trust, heat, corroboration and freshness combined"
                      >
                        <Zap className="h-3 w-3" aria-hidden="true" />
                        Adv {adv}
                      </span>
                    )}
                    {sig.autoNote && (
                      <span className="font-medium text-sysgreen" title={sig.autoNote}>
                        1.2m auto-verified
                      </span>
                    )}
                    {sig.status === 'Disputed' && sig.disputeNote?.startsWith('1.2m') && (
                      <span className="font-medium text-sysred" title={sig.disputeNote}>
                        1.2m flagged
                      </span>
                    )}
                  </div>

                  {/* Post text */}
                  <p className="mt-1 text-[15px] leading-normal text-label">{sig.title}</p>
                  {sig.summary && sig.summary !== sig.title && (
                    <p
                      className={`mt-0.5 text-[15px] leading-normal text-secondary ${
                        expanded ? '' : 'line-clamp-3'
                      }`}
                    >
                      {sig.summary}
                    </p>
                  )}

                  {allTags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {allTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setQuery(tag)}
                          className="rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium text-secondary transition-colors hover:text-accent cursor-pointer"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Media: YouTube thumbnail */}
                  {ytId && (
                    <a
                      href={sig.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Watch on YouTube"
                      className="mt-3 block overflow-hidden rounded-2xl border border-separator"
                    >
                      <img
                        src={`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`}
                        decoding="async"
                        alt=""
                        loading="lazy"
                        className="aspect-video w-full object-cover"
                      />
                    </a>
                  )}

                  {expanded && sig.rawEvidence && (
                    <div className="mt-3 rounded-2xl border border-separator bg-inset p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-tertiary">
                        Evidence
                      </div>
                      <p className="mt-1 break-all font-mono text-[12px] leading-relaxed text-secondary">
                        {sig.rawEvidence}
                      </p>
                    </div>
                  )}

                  {expanded && sig.corroboratingNodeIds.length > 0 && (
                    <div className="mt-3">
                      <div className="text-[13px] font-medium text-secondary">
                        Thread · {totalSources} sources reporting this
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <span className="rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium text-label">
                          {codename} (origin)
                        </span>
                        {sig.corroboratingNodeIds.map((nid) => (
                          <span
                            key={nid}
                            className="rounded-full bg-fill px-2 py-0.5 text-[11px] text-secondary"
                          >
                            {nodeMap.get(nid)?.codename ?? nid}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {!expanded && sig.summary && sig.summary.length > 140 && (
                    <button
                      type="button"
                      onClick={() => toggleExpanded(sig.id)}
                      className="mt-1 text-[14px] text-accent cursor-pointer"
                    >
                      Show more
                    </button>
                  )}
                  {expanded && (
                    <button
                      type="button"
                      onClick={() => toggleExpanded(sig.id)}
                      className="mt-2 text-[14px] text-accent cursor-pointer"
                    >
                      Show less
                    </button>
                  )}

                  {/* X-style action bar */}
                  <footer className="mt-2 flex max-w-[430px] items-center justify-between -ml-2">
                    <button
                      type="button"
                      aria-label="Discuss in Signal Desk"
                      title="Discuss"
                      onClick={() => {
                        markRead(sig.id);
                        onJumpToSignal(sig.id);
                      }}
                      className={`${actionBtn} text-tertiary hover:bg-accent/10 hover:text-accent`}
                    >
                      <MessageCircle className="h-[18px] w-[18px]" />
                    </button>

                    <button
                      type="button"
                      aria-label="Repost (copy share link)"
                      title="Repost"
                      aria-pressed={sharedId === sig.id}
                      onClick={() => shareSignal(sig.id)}
                      className={`${actionBtn} ${
                        sharedId === sig.id
                          ? 'bg-sysgreen/10 text-sysgreen'
                          : 'text-tertiary hover:bg-sysgreen/10 hover:text-sysgreen'
                      }`}
                    >
                      <Repeat2 className="h-[18px] w-[18px]" />
                    </button>

                    <button
                      type="button"
                      aria-label={liked ? 'Unlike' : 'Like'}
                      aria-pressed={liked}
                      onClick={() => toggleLike(sig.id)}
                      className={`${actionBtn} flex items-center gap-1 ${
                        liked
                          ? 'text-sysred'
                          : 'text-tertiary hover:bg-sysred/10 hover:text-sysred'
                      }`}
                    >
                      <Heart className="h-[18px] w-[18px]" fill={liked ? 'currentColor' : 'none'} />
                      {liked && <span className="text-[12px] font-medium">Liked</span>}
                    </button>

                    <button
                      type="button"
                      aria-label={starred ? 'Remove bookmark' : 'Bookmark'}
                      aria-pressed={starred}
                      title={starred ? 'Remove bookmark' : 'Bookmark'}
                      onClick={() => toggleStar(sig.id)}
                      className={`${actionBtn} ${
                        starred
                          ? 'text-accent'
                          : 'text-tertiary hover:bg-accent/10 hover:text-accent'
                      }`}
                    >
                      <Bookmark className="h-[18px] w-[18px]" fill={starred ? 'currentColor' : 'none'} />
                    </button>

                    {sig.status !== 'Verified' ? (
                      <button
                        type="button"
                        aria-label="Verify this signal"
                        title="Verify"
                        onClick={() => onVerifySignal(sig.id)}
                        className={`${actionBtn} text-tertiary hover:bg-sysgreen/10 hover:text-sysgreen`}
                      >
                        <CheckCircle2 className="h-[18px] w-[18px]" />
                      </button>
                    ) : (
                      <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center text-transparent">
                        <CheckCircle2 className="h-[18px] w-[18px]" />
                      </span>
                    )}

                    {isSafeLink(sig.sourceUrl) && (
                      <a
                        href={sig.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open original source"
                        title="Source"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-tertiary transition-colors hover:bg-accent/10 hover:text-accent"
                      >
                        <ExternalLink className="h-[18px] w-[18px]" />
                      </a>
                    )}
                  </footer>
                </div>
              </div>
            </article>
          );
        })
      )}

      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {visibleCount < feedSignals.length && (
        <div className="flex justify-center px-4 py-5">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            className="rounded-full border border-separator bg-surface px-5 py-2.5 text-[14px] font-bold text-accent transition-colors hover:bg-accent-hover cursor-pointer"
          >
            Show more · {feedSignals.length - visibleCount} remaining
          </button>
        </div>
      )}
      </div>

      {/* Right rail — live insights (fills the right void on wide screens) */}
      <aside
        className="scrollbar-none sticky top-[68px] hidden max-h-[calc(100dvh-84px)] space-y-4 overflow-y-auto overscroll-contain pb-2 pr-1 xl:block"
        aria-label="Feed insights"
      >
        <section className="rounded-[16px] border border-separator bg-surface p-4">
          <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-label">
            <Flame className="h-4 w-4 text-sysorange" aria-hidden="true" />
            Fresh right now
          </h2>
          <div className="mt-2 space-y-1">
            {freshNow.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onJumpToSignal(s.id)}
                className="block w-full cursor-pointer rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-fill"
              >
                <span className="block truncate text-[13px] font-medium text-label">
                  {s.title}
                </span>
                <span className="block truncate text-[11px] text-tertiary">
                  {nodeMap.get(s.sourceNodeId)?.codename ?? 'Source'} ·{' '}
                  {formatRelative(s.createdAtIso)} ·{' '}
                  {streamStyle(effMap.get(s.id) ?? effectiveCategory(s)).short}
                </span>
              </button>
            ))}
            {freshNow.length === 0 && (
              <p className="text-[12px] text-tertiary">
                Polling for fresh signals…
              </p>
            )}
          </div>
        </section>

        {topSources.length > 0 && (
          <section className="rounded-[16px] border border-separator bg-surface p-4">
            <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-label">
              <Radio className="h-4 w-4 text-accent" aria-hidden="true" />
              Top sources · 24h
            </h2>
            <div className="mt-2 space-y-0.5">
              {topSources.map(({ node, count }) =>
                node ? (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => setQuery(node.codename)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-fill"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${avatarStyle(node.codename)}`}
                    >
                      {initialsOf(node.codename)}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium text-label">
                      {node.codename}
                    </span>
                    <span className="text-[11px] tabular-nums text-tertiary">
                      Grade {node.reliability}
                    </span>
                    <span className="rounded-full bg-fill px-2 py-px text-[11px] font-semibold tabular-nums text-secondary">
                      {count}
                    </span>
                  </button>
                ) : null
              )}
            </div>
          </section>
        )}

        {trendingTags.length > 0 && (
          <section className="rounded-[16px] border border-separator bg-surface p-4">
            <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-label">
              <Hash className="h-4 w-4 text-accent" aria-hidden="true" />
              Trending tags
            </h2>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {trendingTags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setQuery(tag)}
                  className="cursor-pointer rounded-full bg-fill px-2.5 py-1 text-[12px] font-medium text-secondary transition-colors hover:text-accent"
                >
                  #{tag}{' '}
                  <span className="tabular-nums text-tertiary">{count}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {importantNow.length > 0 && (
          <section className="rounded-[16px] border border-separator bg-surface p-4">
            <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-label">
              <Zap className="h-4 w-4 text-sysorange" aria-hidden="true" />
              Important &amp; edge hits
            </h2>
            <div className="mt-2 space-y-1">
              {importantNow.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onJumpToSignal(s.id)}
                  className="block w-full cursor-pointer rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-fill"
                >
                  <span className="block truncate text-[13px] font-medium text-label">
                    {s.title}
                  </span>
                  <span className="block truncate text-[11px] font-medium text-sysorange">
                    {s.priority} ·{' '}
                    {typeof s.points === 'number' && s.points > 0
                      ? `${s.points.toLocaleString()} pts · `
                      : ''}
                    {formatRelative(s.createdAtIso)}
                    {isEdgeSignal(s) ? ' · ★ edge' : ''}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}
