import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bookmark,
  CheckCircle2,
  ExternalLink,
  Heart,
  MessageCircle,
  Repeat2,
  Search,
} from 'lucide-react';
import type {
  IntelligenceNode,
  SignalCategory,
  SignalItem,
} from '../types';
import {
  formatAbsoluteUtc,
  freshnessBadgeClass,
  getFreshnessInfo,
} from '../lib/freshness';
import { SocialEmbeds } from './SocialEmbeds';

interface FeedViewProps {
  signals: SignalItem[];
  nodes: IntelligenceNode[];
  onJumpToSignal: (signalId: string) => void;
  onVerifySignal: (signalId: string) => void;
  onOpenLogModal?: () => void;
}

type FeedTab = 'foryou' | 'latest' | 'verified' | 'edge';

const TABS: { id: FeedTab; label: string }[] = [
  { id: 'foryou', label: 'For you' },
  { id: 'latest', label: 'Latest' },
  { id: 'verified', label: 'Verified' },
  { id: 'edge', label: 'Edge hits' },
];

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
  if (!iso) return '';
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

function forYouScore(s: SignalItem): number {
  const ageH = Math.max(
    0,
    (Date.now() - new Date(s.createdAtIso).getTime()) / 3_600_000
  );
  let score = 100 / (1 + ageH / 6);
  // Stale content must not masquerade as new: >7d is heavily demoted in For you
  if (ageH > 24 * 30) score *= 0.03;
  else if (ageH > 24 * 7) score *= 0.15;
  else if (ageH > 24 * 2) score *= 0.5;
  if (s.edgeMatch) score += 40;
  if (s.status === 'Verified') score += 25;
  if (s.priority === 'Critical') score += 30;
  else if (s.priority === 'High') score += 12;
  score += s.corroboratingNodeIds.length * 3;
  return score;
}

const PAGE_SIZE = 15;

export function FeedView({
  signals,
  nodes,
  onJumpToSignal,
  onVerifySignal,
  onOpenLogModal,
}: FeedViewProps) {
  const [tab, setTab] = useState<FeedTab>('foryou');
  const [category, setCategory] = useState<'All' | SignalCategory>('All');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [readIds, setReadIds] = useState<Set<string>>(() => loadIdSet(READ_STORAGE_KEY));
  const [starredIds, setStarredIds] = useState<Set<string>>(() =>
    loadIdSet(STARRED_STORAGE_KEY)
  );
  const [likedIds, setLikedIds] = useState<Set<string>>(() =>
    loadIdSet(LIKED_STORAGE_KEY)
  );
  const [freshOnly, setFreshOnly] = useState(false);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [tab, category, query, freshOnly]);

  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.id, n])),
    [nodes]
  );

  const categories = useMemo(() => {
    const counts = new Map<SignalCategory, number>();
    for (const s of signals) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [signals]);

  const feedSignals = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = signals.filter((s) => {
      if (tab === 'verified' && s.status !== 'Verified') return false;
      if (tab === 'edge' && !s.edgeMatch) return false;
      if (category !== 'All' && s.category !== category) return false;
      if (freshOnly && Date.now() - new Date(s.createdAtIso).getTime() > 24 * 60 * 60 * 1000)
        return false;
      if (
        q &&
        !`${s.title} ${s.summary} ${s.id} ${nodeMap.get(s.sourceNodeId)?.codename ?? ''}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
    if (tab === 'foryou') {
      list = [...list].sort((a, b) => forYouScore(b) - forYouScore(a));
    } else {
      list = [...list].sort(
        (a, b) =>
          new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime()
      );
    }
    return list;
  }, [signals, tab, category, query, nodeMap, freshOnly]);

  const visible = feedSignals.slice(0, visibleCount);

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

  const actionBtn =
    'flex h-9 w-9 items-center justify-center rounded-full transition-colors cursor-pointer';

  return (
    <div className="mx-auto w-full max-w-[640px] border-x border-separator bg-surface">
      {/* Sticky X-style header + tabs */}
      <div className="material-toolbar sticky top-[52px] z-20 border-b border-separator">
        <div className="flex items-center justify-between px-4 pt-3">
          <h1 className="text-[20px] font-bold leading-6 text-label">Home</h1>
          <span className="text-xs tabular-nums text-tertiary">
            {feedSignals.length} posts
          </span>
        </div>
        <div role="tablist" aria-label="Feed tabs" className="mt-1 flex">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`relative flex-1 whitespace-nowrap py-4 text-[15px] transition-colors cursor-pointer ${
                  active
                    ? 'font-bold text-label'
                    : 'font-medium text-tertiary hover:bg-fill/60 hover:text-label'
                }`}
              >
                {t.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-1/2 h-1 w-14 -translate-x-1/2 rounded-full bg-accent"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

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

      {/* Search + filters */}
      <div className="space-y-2.5 border-b border-separator px-4 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary" />
          <input
            type="text"
            aria-label="Search the feed"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search posts…"
            className="w-full rounded-full border border-transparent bg-fill2 py-2 pl-11 pr-3 text-[14px] text-label placeholder:text-tertiary focus:border-accent focus:bg-input focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" aria-label="Filter by category">
          <button
            type="button"
            aria-pressed={category === 'All'}
            onClick={() => setCategory('All')}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
              category === 'All'
                ? 'bg-accent text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            All · {signals.length}
          </button>
          {categories.map(([cat, count]) => (
            <button
              key={cat}
              type="button"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                category === cat
                  ? 'bg-accent text-white'
                  : 'bg-fill text-secondary hover:text-label'
              }`}
            >
              {cat} · {count}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={freshOnly}
            onClick={() => setFreshOnly((v) => !v)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
              freshOnly
                ? 'bg-sysgreen text-white'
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
      </div>

      {/* Live embeds (X / Threads / IG / FB) */}
      <div className="border-b border-separator px-4 py-3">
        <SocialEmbeds />
      </div>

      {/* Posts */}
      {visible.length === 0 ? (
        <div className="px-4 py-14 text-center">
          <p className="text-[17px] font-bold text-label">Nothing here yet</p>
          <p className="mx-auto mt-1.5 max-w-sm text-[14px] leading-relaxed text-secondary">
            {signals.length === 0
              ? 'Poll the sensors from the Signal Desk and fresh posts will stream in here.'
              : 'Try a different tab, category, or search term.'}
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
          return (
            <article
              key={sig.id}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button, a, input, textarea, select')) return;
                toggleExpanded(sig.id);
              }}
              className={`cursor-pointer border-b border-separator px-4 py-3 transition-colors hover:bg-fill/40 ${
                fresh.isStale ? 'opacity-75' : ''
              }`}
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
                  <div className="truncate text-[13px] text-tertiary">
                    {sig.category} · {sig.region} · {totalSources}{' '}
                    {totalSources === 1 ? 'source' : 'sources'}
                    {source && ` · Grade ${source.reliability}${sig.credibility}`}
                    {sig.edgeMatch && (
                      <span className="ml-1.5 font-medium text-sysorange">★ Edge hit</span>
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
            className="rounded-full border border-separator bg-surface px-5 py-2.5 text-[14px] font-bold text-accent transition-colors hover:bg-accent/10 cursor-pointer"
          >
            Show more · {feedSignals.length - visibleCount} remaining
          </button>
        </div>
      )}
    </div>
  );
}
