import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  Download,
  Link2,
  Star,
  TrendingUp,
  ChevronRight,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { Switch } from './ui/Switch';
import { freshnessBadgeClass, getFreshnessInfo } from '../lib/freshness';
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
  ALL_FEED_STYLE,
  CATEGORY_ORDER,
  CATEGORY_STYLE,
} from '../data/categories';
import {
  CREDIBILITY_LABELS,
  RELIABILITY_LABELS,
} from '../data/haoBlueprintData';
import {
  DossierEntity,
  IntelligenceNode,
  PollerState,
  SignalCategory,
  SignalItem,
  SignalPriority,
  SignalStatus,
} from '../types';

interface SignalDeskViewProps {
  signals: SignalItem[];
  nodes: IntelligenceNode[];
  dossiers: DossierEntity[];
  poller: PollerState;
  watchKeywords: string[];
  onPollNow: () => void;
  onTogglePoller: (running: boolean, intervalSeconds?: number) => void;
  onUpdateWatchKeywords: (keywords: string[]) => void;
  onOpenLogModal: () => void;
  onCorroborateSignal: (signalId: string, corroboratingNodeId: string) => void;
  onVerifySignal: (signalId: string) => void;
  onDisputeSignal: (signalId: string, note: string) => void;
  onLinkDossier: (signalId: string, dossierId: string | null) => void;
  /** Reports the unread count up to the app shell (sidebar/tab badges). */
  onUnreadCountChange?: (count: number) => void;
  /** Signals that arrived via SSE since the shell last saw them. */
  newSignalCount?: number;
  onConsumeNewSignals?: () => void;
}

const STATUS_FILTERS: ('All' | SignalStatus)[] = [
  'All',
  'Verified',
  'Corroborating',
  'Unverified',
  'Disputed',
];

function formatUtcShort(iso: string | null): string {
  if (!iso) return 'Pending';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Pending';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

export const TIME_RANGES: {
  id: string;
  label: string;
  ms: number;
}[] = [
  { id: 'all', label: 'All time', ms: Number.POSITIVE_INFINITY },
  { id: '24h', label: '24h', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '30d', label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: '90d', label: '90d', ms: 90 * 24 * 60 * 60 * 1000 },
  { id: '1y', label: '1y', ms: 365 * 24 * 60 * 60 * 1000 },
];

const CATEGORY_FILTERS: ('All' | SignalCategory)[] = [
  'All',
  'Deal',
  'Job',
  'Security',
  'AI',
  'Tools',
  'Hardware',
  'Industry',
  'Money',
  'Education',
];

const READ_STORAGE_KEY = 'hao-grid-read-signal-ids';
const FILTERS_STORAGE_KEY = 'hao-grid-signal-filters';

interface StoredSignalFilters {
  status?: string;
  timeRange?: string;
  category?: string;
  priority?: string;
  sort?: 'newest' | 'oldest';
  density?: 'comfortable' | 'compact';
}

const STARRED_STORAGE_KEY = 'hao-grid-starred-signal-ids';
const LAST_VISIT_KEY = 'hao-grid-last-visit';

function loadSignalFilters(): StoredSignalFilters {
  let stored: StoredSignalFilters = {};
  try {
    const raw = window.localStorage.getItem(FILTERS_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as StoredSignalFilters;
  } catch {
    stored = {};
  }
  // Shareable URL state wins over stored filters
  try {
    const q = new URLSearchParams(window.location.search);
    const fromUrl: StoredSignalFilters = {
      status: q.get('status') ?? undefined,
      timeRange: q.get('time') ?? undefined,
      category: q.get('category') ?? undefined,
      priority: q.get('priority') ?? undefined,
      sort: (q.get('sort') as 'newest' | 'oldest' | null) ?? undefined,
      density: (q.get('density') as 'comfortable' | 'compact' | null) ?? undefined,
    };
    return { ...stored, ...Object.fromEntries(Object.entries(fromUrl).filter(([, v]) => v !== undefined)) };
  } catch {
    return stored;
  }
}

/** "just now", "12m ago", "3h ago", "4d ago", "2mo ago" — reading-friendly relative time. */
function formatRelative(iso: string | null): string {
  if (!iso) return 'Pending';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'Pending';
  const diffMs = Math.max(0, Date.now() - then);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function statusPillClass(status: SignalStatus): string {
  switch (status) {
    case 'Verified':
      return 'bg-sysgreen/15 text-sysgreen';
    case 'Corroborating':
      return 'bg-sysorange/15 text-sysorange';
    case 'Disputed':
      return 'bg-sysred/15 text-sysred';
    default:
      return 'bg-fill text-secondary';
  }
}

function priorityPillClass(priority: SignalPriority): string {
  if (priority === 'Critical') return 'bg-sysred/15 text-sysred';
  if (priority === 'High') return 'bg-sysorange/15 text-sysorange';
  return 'bg-fill text-tertiary';
}

function getStatusColor(status: SignalStatus): string {
  switch (status) {
    case 'Verified':
      return 'text-sysgreen';
    case 'Corroborating':
      return 'text-sysorange';
    case 'Disputed':
      return 'text-sysred';
    case 'Unverified':
    default:
      return 'text-secondary';
  }
}

function isSafeExternalLink(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** 1.2m Router (display side): re-route the Industry catch-all by content. */
function effectiveCategory(sig: SignalItem): SignalCategory {
  return sig.category !== 'Industry'
    ? sig.category
    : classifyText(sig.title, sig.summary).category;
}

export function SignalDeskView({
  signals,
  nodes,
  dossiers,
  poller,
  watchKeywords,
  onPollNow,
  onTogglePoller,
  onUpdateWatchKeywords,
  onOpenLogModal,
  onCorroborateSignal,
  onVerifySignal,
  onDisputeSignal,
  onLinkDossier,
  onUnreadCountChange,
  newSignalCount = 0,
  onConsumeNewSignals,
}: SignalDeskViewProps) {
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') ?? '';
    } catch {
      return '';
    }
  });
  const [statusFilter, setStatusFilter] = useState<'All' | SignalStatus>(
    () =>
      (['All', 'Verified', 'Corroborating', 'Unverified', 'Disputed'].includes(
        loadSignalFilters().status ?? ''
      )
        ? loadSignalFilters().status
        : 'All') as 'All' | SignalStatus
  );
  const [timeRangeId, setTimeRangeId] = useState(() => {
    const saved = loadSignalFilters().timeRange;
    return saved && TIME_RANGES.some((r) => r.id === saved) ? saved : 'all';
  });
  const [categoryFilter, setCategoryFilter] = useState<'All' | SignalCategory>(
    () =>
      (CATEGORY_FILTERS.includes(
        (loadSignalFilters().category ?? 'All') as 'All' | SignalCategory
      )
        ? loadSignalFilters().category
        : 'All') as 'All' | SignalCategory
  );
  const [priorityFilter, setPriorityFilter] = useState<'All' | SignalPriority>(
    () =>
      (['All', 'Critical', 'High', 'Routine'].includes(
        loadSignalFilters().priority ?? ''
      )
        ? loadSignalFilters().priority
        : 'All') as 'All' | SignalPriority
  );
  const [sortDir, setSortDir] = useState<'newest' | 'oldest'>(
    () => loadSignalFilters().sort ?? 'newest'
  );
  const [density, setDensity] = useState<'comfortable' | 'compact'>(
    () => loadSignalFilters().density ?? 'comfortable'
  );
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [starredOnly, setStarredOnly] = useState(false);
  const [orphanOnly, setOrphanOnly] = useState(false);
  const [regionFilter, setRegionFilter] = useState<string>('All regions');
  const [mobileReading, setMobileReading] = useState(false);
  const [starredIds, setStarredIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(STARRED_STORAGE_KEY);
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [linkCopied, setLinkCopied] = useState(false);
  const [lastVisitMs] = useState<number>(() => {
    try {
      return Number(window.localStorage.getItem(LAST_VISIT_KEY)) || 0;
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    } catch {
      // ignore
    }
  }, []);

  const toggleStar = (signalId: string) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(signalId)) next.delete(signalId);
      else next.add(signalId);
      try {
        window.localStorage.setItem(
          STARRED_STORAGE_KEY,
          JSON.stringify(Array.from(next).slice(-600))
        );
      } catch {
        // in-memory only
      }
      return next;
    });
  };
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(READ_STORAGE_KEY);
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(
    signals[0]?.id ?? null
  );
  const [corrobNodeId, setCorrobNodeId] = useState<string>('');
  const [disputeInput, setDisputeInput] = useState<string>('');
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [editingKeywords, setEditingKeywords] = useState(false);
  const [keywordsDraft, setKeywordsDraft] = useState(watchKeywords.join(', '));

  // Reading a signal marks it read (persisted locally); unread dots clear.
  useEffect(() => {
    if (!selectedSignalId || readIds.has(selectedSignalId)) return;
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(selectedSignalId);
      const trimmed = Array.from(next).slice(-600);
      try {
        window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {
        // Storage full/blocked: keep in-memory only
      }
      return new Set(trimmed);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSignalId]);

  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get('unread') === '1') setUnreadOnly(true);
      if (q.get('starred') === '1') setStarredOnly(true);
      if (q.get('orphan') === '1') setOrphanOnly(true);
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist filter choices across reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(
        FILTERS_STORAGE_KEY,
        JSON.stringify({
          status: statusFilter,
          timeRange: timeRangeId,
          category: categoryFilter,
          priority: priorityFilter,
          sort: sortDir,
          density,
        })
      );
    } catch {
      // Storage unavailable: filters simply won't persist
    }
    // Mirror filters into the URL so views are shareable (copy-link button)
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (timeRangeId !== 'all') params.set('time', timeRangeId);
      if (categoryFilter !== 'All') params.set('category', categoryFilter);
      if (priorityFilter !== 'All') params.set('priority', priorityFilter);
      if (sortDir !== 'newest') params.set('sort', sortDir);
      if (density !== 'comfortable') params.set('density', density);
      if (unreadOnly) params.set('unread', '1');
      if (starredOnly) params.set('starred', '1');
      if (orphanOnly) params.set('orphan', '1');
      const qs = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
      );
    } catch {
      // Non-http contexts simply skip URL sync
    }
  }, [
    statusFilter,
    timeRangeId,
    categoryFilter,
    priorityFilter,
    sortDir,
    density,
    searchQuery,
    unreadOnly,
    starredOnly,
    orphanOnly,
  ]);


  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.id, n])),
    [nodes]
  );
  const dossierMap = useMemo(
    () => new Map(dossiers.map((d) => [d.id, d])),
    [dossiers]
  );

  const timeRange = TIME_RANGES.find((r) => r.id === timeRangeId) ?? TIME_RANGES[0];

  const rangeCounts = useMemo(() => {
    const now = Date.now();
    const counts: Record<string, number> = {};
    for (const r of TIME_RANGES) {
      counts[r.id] =
        r.ms === Number.POSITIVE_INFINITY
          ? signals.length
          : signals.filter(
              (s) => now - new Date(s.createdAtIso).getTime() <= r.ms
            ).length;
    }
    return counts;
  }, [signals]);

  // Memoized 1.2m routing maps — classified once per snapshot, reused by
  // counts + every filter predicate (no per-keystroke re-classification).
  const effCatMap = useMemo(() => {
    const map = new Map<string, SignalCategory>();
    for (const s of signals) map.set(s.id, effectiveCategory(s));
    return map;
  }, [signals]);

  const effRegionMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of signals) {
      map.set(s.id, routeRegion(`${s.title} ${s.summary}`, s.region, s.sourceUrl));
    }
    return map;
  }, [signals]);

  const catCounts = useMemo(() => {
    const counts: Record<string, number> = { All: signals.length };
    for (const s of signals) {
      const eff = effCatMap.get(s.id) ?? effectiveCategory(s);
      counts[eff] = (counts[eff] ?? 0) + 1;
    }
    return counts;
  }, [signals, effCatMap]);

  const regionCounts = useMemo(() => {
    const counts: Record<string, number> = { 'All regions': signals.length };
    for (const s of signals) {
      const r = effRegionMap.get(s.id) ?? 'Worldwide';
      counts[r] = (counts[r] ?? 0) + 1;
    }
    return counts;
  }, [signals, effRegionMap]);

  const unreadCount = useMemo(
    () => signals.filter((s) => !readIds.has(s.id)).length,
    [signals, readIds]
  );

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [unreadCount, onUnreadCountChange]);

  const orphanCount = useMemo(
    () => signals.filter((s) => !s.linkedDossierId).length,
    [signals]
  );

  const starredCount = useMemo(
    () => signals.filter((s) => starredIds.has(s.id)).length,
    [signals, starredIds]
  );

  const newSinceVisit = useMemo(
    () =>
      lastVisitMs > 0
        ? signals.filter(
            (s) => new Date(s.createdAtIso).getTime() > lastVisitMs
          ).length
        : 0,
    [signals, lastVisitMs]
  );

  const trendingKeywords = useMemo(() => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const counts = new Map<string, { cur: number; prev: number }>();
    const bump = (kw: string, bucket: 'cur' | 'prev') => {
      const row = counts.get(kw) ?? { cur: 0, prev: 0 };
      row[bucket] += 1;
      counts.set(kw, row);
    };
    for (const s of signals) {
      const at = new Date(s.createdAtIso).getTime();
      const bucket = now - at <= DAY ? 'cur' : now - at <= 2 * DAY ? 'prev' : null;
      if (!bucket) continue;
      for (const kw of s.autoMatchedKeywords ?? []) bump(kw, bucket);
      if (s.edgeMatch && !s.edgeMatch.startsWith('radar:'))
        bump(s.edgeMatch, bucket);
    }
    return Array.from(counts.entries())
      .map(([keyword, v]) => ({ keyword, ...v, delta: v.cur - v.prev }))
      .filter((r) => r.cur > 0)
      .sort((a, b) => b.cur - a.cur || b.delta - a.delta)
      .slice(0, 5);
  }, [signals]);

  const exportFiltered = (format: 'csv' | 'json' | 'md') => {
    const rows = filteredSignals;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    let content = '';
    let type = 'text/plain';
    let ext = 'md';
    if (format === 'json') {
      content = JSON.stringify(rows, null, 2);
      type = 'application/json';
      ext = 'json';
    } else if (format === 'csv') {
      const esc = (v: unknown) =>
        `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header =
        'id,title,summary,category,priority,status,source,dossier,region,createdAtIso,url';
      content = [
        header,
        ...rows.map((s) =>
          [
            s.id,
            s.title,
            s.summary,
            s.category,
            s.priority,
            s.status,
            nodeMap.get(s.sourceNodeId)?.codename ?? '',
            s.linkedDossierId
              ? (dossierMap.get(s.linkedDossierId)?.name ?? s.linkedDossierId)
              : '',
            s.region,
            s.createdAtIso,
            s.sourceUrl ?? '',
          ]
            .map(esc)
            .join(',')
        ),
      ].join('\n');
      type = 'text/csv';
      ext = 'csv';
    } else {
      content = [
        `# Hao Grid signals (${rows.length}) - exported ${new Date().toISOString()}`,
        '',
        ...rows.map(
          (s) =>
            `- **${s.title}** (${s.id} \u00b7 ${s.category} \u00b7 ${s.priority} \u00b7 ${s.status} \u00b7 ${formatRelative(s.createdAtIso)})${s.linkedDossierId ? ` \u00b7 dossier: ${dossierMap.get(s.linkedDossierId)?.name ?? s.linkedDossierId}` : ''}${s.sourceUrl ? ` \u2014 ${s.sourceUrl}` : ''}`
        ),
      ].join('\n');
    }
    const blob = new Blob([content], { type: `${type};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hao-grid-signals-${stamp}.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Clipboard unavailable: URL bar already reflects the filters
    }
  };

  const filteredSignals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const cutoff =
      timeRange.ms === Number.POSITIVE_INFINITY
        ? null
        : Date.now() - timeRange.ms;
    const list = signals.filter((sig) => {
      if (cutoff !== null && new Date(sig.createdAtIso).getTime() < cutoff)
        return false;
      if (statusFilter !== 'All' && sig.status !== statusFilter) return false;
      if (
        categoryFilter !== 'All' &&
        (effCatMap.get(sig.id) ?? effectiveCategory(sig)) !== categoryFilter
      )
        return false;
      if (priorityFilter !== 'All' && sig.priority !== priorityFilter)
        return false;
      if (
        regionFilter !== 'All regions' &&
        (effRegionMap.get(sig.id) ?? 'Worldwide') !== regionFilter
      )
        return false;
      if (unreadOnly && readIds.has(sig.id)) return false;
      if (starredOnly && !starredIds.has(sig.id)) return false;
      if (orphanOnly && sig.linkedDossierId) return false;
      if (!q) return true;
      const sourceName =
        nodeMap.get(sig.sourceNodeId)?.codename.toLowerCase() ?? '';
      const dossierName = sig.linkedDossierId
        ? dossierMap.get(sig.linkedDossierId)?.name.toLowerCase() ?? ''
        : '';
      return (
        sig.id.toLowerCase().includes(q) ||
        sig.title.toLowerCase().includes(q) ||
        sig.summary.toLowerCase().includes(q) ||
        sig.region.toLowerCase().includes(q) ||
        sourceName.includes(q) ||
        dossierName.includes(q)
      );
    });
    if (sortDir === 'oldest') return [...list].reverse();
    // Newest-first with diversity: one platform can't flood the desk,
    // important items float up where they're seen first.
    return diversifyFeed(
      list,
      (sig) =>
        advantageScore(sig, nodeMap.get(sig.sourceNodeId)?.reliability) +
        40 /
          (1 +
            Math.max(
              0,
              (Date.now() - new Date(sig.createdAtIso).getTime()) / 3_600_000
            )),
      (sig) =>
        platformOf(nodeMap.get(sig.sourceNodeId)?.codename ?? 'Unknown source'),
      isImportantSignal,
      (sig) =>
        advantageScore(sig, nodeMap.get(sig.sourceNodeId)?.reliability) >= 100
    );
  }, [
    signals,
    statusFilter,
    searchQuery,
    nodeMap,
    dossierMap,
    timeRange,
    categoryFilter,
    priorityFilter,
    sortDir,
    unreadOnly,
    readIds,
    starredOnly,
    starredIds,
    regionFilter,
    effCatMap,
    effRegionMap,
    orphanOnly,
  ]);

  const selectedSignal =
    signals.find((s) => s.id === selectedSignalId) ?? filteredSignals[0] ?? null;

  const selectedIndex = selectedSignal
    ? filteredSignals.findIndex((s) => s.id === selectedSignal.id)
    : -1;

  const selectSignal = (signalId: string) => {
    setSelectedSignalId(signalId);
    setShowDisputeForm(false);
    // Below xl the reading pane replaces the list (master-detail)
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setMobileReading(true);
    }
  };

  const closeMobileReading = () => {
    setMobileReading(false);
    if (selectedSignalId) {
      requestAnimationFrame(() => {
        const row = document.getElementById(`signal-row-${selectedSignalId}`);
        row?.scrollIntoView({ block: 'nearest' });
        row?.focus({ preventScroll: true });
      });
    }
  };

  // Focus the reading pane heading when entering mobile reading mode
  useEffect(() => {
    if (!mobileReading) return;
    document
      .getElementById('signal-inspector-title')
      ?.focus({ preventScroll: true });
    document
      .getElementById('signal-inspector')
      ?.scrollIntoView({ block: 'start' });
  }, [mobileReading, selectedSignalId]);

  // Deep-link focus: ?signal=SIG-42 (command palette) — on mount and on demand
  useEffect(() => {
    const focusFromUrl = () => {
      try {
        const id = new URLSearchParams(window.location.search).get('signal');
        if (id && signals.some((s) => s.id === id)) {
          setSelectedSignalId(id);
          setShowDisputeForm(false);
          if (window.innerWidth < 1280) setMobileReading(true);
        }
      } catch {
        // ignore malformed URL
      }
    };
    focusFromUrl();
    window.addEventListener('hao:signal-focus', focusFromUrl);
    return () => window.removeEventListener('hao:signal-focus', focusFromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signals]);

  const selectByOffset = (delta: number) => {
    if (selectedIndex < 0) return;
    const next = filteredSignals[selectedIndex + delta];
    if (!next) return;
    selectSignal(next.id);
    // Focus follows selection on desktop (list visible); harmless on mobile
    requestAnimationFrame(() => {
      const row = document.getElementById(`signal-row-${next.id}`);
      row?.scrollIntoView({ block: 'nearest' });
      if (window.innerWidth >= 1280) row?.focus({ preventScroll: true });
    });
  };

  const resetAllFilters = () => {
    setSearchQuery('');
    setStatusFilter('All');
    setTimeRangeId('all');
    setCategoryFilter('All');
    setPriorityFilter('All');
    setUnreadOnly(false);
    setStarredOnly(false);
    setOrphanOnly(false);
  };

  const applyPreset = (name: 'triage' | 'critical' | 'verified' | 'orphans') => {
    resetAllFilters();
    if (name === 'triage') {
      setUnreadOnly(true);
      setTimeRangeId('24h');
    } else if (name === 'critical') {
      setPriorityFilter('Critical');
      setTimeRangeId('24h');
    } else if (name === 'verified') {
      setStatusFilter('Verified');
      setTimeRangeId('24h');
    } else {
      setOrphanOnly(true);
    }
  };
  // Keyboard-first reading: j/k navigate, / search, 1-6 time range, u unread-only.
  // Ignored while typing in any field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el?.isContentEditable
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Never navigate behind an open sheet/dialog (palette, log signal, help)
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        selectByOffset(1);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        selectByOffset(-1);
      } else if (e.key === '/') {
        e.preventDefault();
        document.getElementById('signal-search')?.focus();
      } else if (e.key === 'u') {
        setUnreadOnly((v) => !v);
      } else if (e.key >= '1' && e.key <= '6') {
        const r = TIME_RANGES[Number(e.key) - 1];
        if (r) setTimeRangeId(r.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // selectByOffset reads selectedIndex/filteredSignals from closure
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, filteredSignals]);


  const eligibleCorroborationNodes = useMemo(() => {
    if (!selectedSignal) return [];
    return nodes.filter(
      (n) =>
        n.status !== 'Quarantined' &&
        n.id !== selectedSignal.sourceNodeId &&
        !selectedSignal.corroboratingNodeIds.includes(n.id)
    );
  }, [nodes, selectedSignal]);

  const counts = useMemo(() => {
    return {
      total: signals.length,
      verified: signals.filter((s) => s.status === 'Verified').length,
      pending: signals.filter(
        (s) => s.status === 'Unverified' || s.status === 'Corroborating'
      ).length,
      disputed: signals.filter((s) => s.status === 'Disputed').length,
    };
  }, [signals]);

  const handleAddCorroboration = () => {
    if (!selectedSignal) return;
    const chosenId = corrobNodeId || eligibleCorroborationNodes[0]?.id;
    if (!chosenId) return;
    onCorroborateSignal(selectedSignal.id, chosenId);
    setCorrobNodeId('');
  };

  const handleConfirmDispute = () => {
    if (!selectedSignal) return;
    const reason =
      disputeInput.trim() ||
      'Contradicted during independent analyst cross-check.';
    onDisputeSignal(selectedSignal.id, reason);
    setDisputeInput('');
    setShowDisputeForm(false);
  };

  const handleSaveKeywords = (e: FormEvent) => {
    e.preventDefault();
    const list = keywordsDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateWatchKeywords(list);
    setEditingKeywords(false);
  };

  const renderFilterChip = (label: string, onClear: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClear}
      aria-label={`Clear filter ${label}`}
      className="inline-flex items-center gap-1 rounded-full bg-fill px-2.5 py-1 text-[12px] font-medium text-secondary transition-colors hover:text-label cursor-pointer"
    >
      {label}
      <X className="h-3 w-3" />
    </button>
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'All' ||
    timeRangeId !== 'all' ||
    categoryFilter !== 'All' ||
    priorityFilter !== 'All' ||
    unreadOnly ||
    starredOnly ||
    orphanOnly;

  const presetButtonClass = (active: boolean) =>
    `rounded-full px-3 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
      active
        ? 'bg-accent text-white'
        : 'bg-fill text-secondary hover:text-label'
    }`;

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Live 24/7 Engine Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
        <div className="space-y-1.5">
          <h1 className="text-[26px] leading-8 font-bold text-label">
            Live Signal & Triangulation Desk
          </h1>
          <p className="text-sm text-secondary max-w-2xl">
            Real-time 24/7 feed ingestion from active RSS, GeoJSON, and JSON
            sensors plus external webhook tips—with SHA-256 deduplication,
            automatic dossier matching, and NATO Admiralty grading. The 1.2m Router
            auto-sorts every signal into its niche feed — no manual filing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={poller.isPollingNow}
            onClick={onPollNow}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-label bg-surface hover:bg-fill disabled:opacity-60 border border-separator rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-accent ${
                poller.isPollingNow ? 'animate-spin' : ''
              }`}
            />
            {poller.isPollingNow ? 'Polling Live Feeds...' : 'Poll Live Feeds Now'}
          </button>

          <div className="flex items-center gap-2.5 px-1">
            <Switch
              checked={poller.running}
              onChange={(next) => onTogglePoller(next)}
              label="Toggle 24/7 poller loop"
            />
            <span className="text-xs font-medium text-secondary whitespace-nowrap">
              24/7 Loop
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenLogModal}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Field Signal
          </button>
        </div>
      </div>

      {/* Real Poller Schedule + Watch Keywords Strip */}
      <div className="border border-separator rounded-[10px] bg-surface divide-y divide-separator">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-secondary">
            <span
              className={`font-medium ${
                poller.running ? 'text-sysgreen' : 'text-sysorange'
              }`}
            >
              {poller.running ? '24/7 Poller Running' : '24/7 Poller Paused'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Interval: {Math.round(poller.intervalSeconds / 60)}m
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Last cycle: {formatUtcShort(poller.lastCycleIso)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Cycles: {poller.totalCycles}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="poll-interval" className="text-tertiary">
              Cadence
            </label>
            <select
              id="poll-interval"
              value={poller.intervalSeconds}
              onChange={(e) =>
                onTogglePoller(poller.running, Number(e.target.value))
              }
              className="px-2 py-1 font-mono text-xs bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
            >
              <option value={60}>Every 1m</option>
              <option value={300}>Every 5m</option>
              <option value={900}>Every 15m</option>
              <option value={1800}>Every 30m</option>
            </select>
          </div>
        </div>

        {/* Watch Keywords Escalation Bar */}
        <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          {editingKeywords ? (
            <form
              onSubmit={handleSaveKeywords}
              className="flex-1 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={keywordsDraft}
                onChange={(e) => setKeywordsDraft(e.target.value)}
                placeholder="zero-day, outage, earthquake, tariff..."
                className="flex-1 min-w-[220px] px-2.5 py-1.5 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
              >
                Save Keywords
              </button>
              <button
                type="button"
                onClick={() => setEditingKeywords(false)}
                className="px-2.5 py-1.5 text-xs text-secondary hover:text-label cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <>
              <div className="text-secondary truncate">
                Auto-escalate keywords:{' '}
                <span className="font-mono text-secondary">
                  {watchKeywords.length > 0
                    ? watchKeywords.join(' · ')
                    : 'None configured'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setKeywordsDraft(watchKeywords.join(', '));
                  setEditingKeywords(true);
                }}
                className="text-xs text-accent hover:text-accent whitespace-nowrap shrink-0 cursor-pointer"
              >
                Edit Watchlist
              </button>
            </>
          )}
        </div>
        <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
          <div className="text-secondary">
            <span className="font-semibold text-label">1.2m AutoTriage · ON</span>{' '}
            auto-verifies corroborated &amp; registry signals, auto-flags
            stale/low-trust — manual Verify / Dispute / Corroborate always wins.
          </div>
          <div className="tabular-nums text-tertiary">
            Auto:{' '}
            {signals.filter((s) => s.autoNote?.includes('auto-verified')).length}{' '}
            verified ·{' '}
            {
              signals.filter((s) =>
                s.disputeNote?.startsWith('1.2m AutoTriage')
              ).length
            }{' '}
            flagged
          </div>
        </div>
      </div>

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border border-separator rounded-[10px] bg-surface divide-y sm:divide-y-0 divide-x divide-separator">
        <div className="p-4">
          <div className="text-xs text-secondary">Ingested Signals</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-label mt-1">
            {counts.total}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-secondary">Verified</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-sysgreen mt-1">
            {counts.verified}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-secondary">Pending Triage</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-sysorange mt-1">
            {counts.pending}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-secondary">Disputed</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-sysred mt-1">
            {counts.disputed}
          </div>
        </div>
      </div>

      {/* Trending watch keywords + since-last-visit delta */}
      <div className="rounded-[10px] border border-separator bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-label">
            <TrendingUp className="h-4 w-4 text-accent" />
            Trending watch keywords
            <span className="text-[11px] font-normal text-tertiary">
              last 24h vs prior 24h
            </span>
          </div>
          <span className="text-xs tabular-nums text-tertiary">
            {newSinceVisit > 0
              ? `${newSinceVisit} new since your last visit`
              : 'No new signals since your last visit'}
          </span>
        </div>
        {trendingKeywords.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {trendingKeywords.map((row) => {
              const max = trendingKeywords[0]?.cur ?? 1;
              return (
                <div key={row.keyword} className="flex items-center gap-3 text-[12px]">
                  <span className="w-36 shrink-0 truncate font-mono text-secondary">
                    {row.keyword}
                  </span>
                  <div
                    className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-fill"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${Math.max(6, Math.round((row.cur / max) * 100))}%` }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right tabular-nums text-secondary">
                    {row.cur} hits{' '}
                    <span
                      className={
                        row.delta > 0
                          ? 'font-semibold text-sysgreen'
                          : 'text-tertiary'
                      }
                    >
                      {row.delta > 0 ? `+${row.delta}` : row.delta}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs text-tertiary">
            No watch-keyword hits in the last 24 hours.
          </p>
        )}
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* iOS/macOS segmented control */}
        <div
          role="tablist"
          aria-label="Filter signals by status"
          className="inline-flex items-center gap-0.5 p-0.5 bg-fill rounded-[10px] overflow-x-auto"
        >
          {STATUS_FILTERS.map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 text-[13px] font-medium rounded-[8px] transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                    : 'text-secondary hover:text-label'
                }`}
              >
                {status}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-tertiary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="signal-search"
            type="text"
            aria-label="Search live signals"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search live claims, feeds, dossiers..."
            className="w-full pl-9 pr-8 py-2 text-[13px] bg-fill2 border border-transparent rounded-[10px] text-label placeholder-tertiary focus:border-accent focus:bg-input focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-fill text-secondary transition-colors hover:text-label cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Time range + secondary filters */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter signals by time range"
          className="inline-flex items-center gap-0.5 p-0.5 bg-fill rounded-[10px] overflow-x-auto self-start"
        >
          {TIME_RANGES.map((r) => {
            const active = timeRangeId === r.id;
            return (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTimeRangeId(r.id)}
                className={`px-3 py-1.5 text-[13px] font-medium rounded-[8px] transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                    : 'text-secondary hover:text-label'
                }`}
              >
                {r.label}
                <span className="ml-1.5 text-[11px] tabular-nums text-tertiary">
                  {rangeCounts[r.id] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Niche feeds (1.2m Router)"
            className="scrollbar-none inline-flex max-w-full items-center gap-0.5 overflow-x-auto p-0.5 bg-fill rounded-[10px]"
          >
            {(['All', ...CATEGORY_ORDER] as const).map((cat) => {
              const active = categoryFilter === cat;
              const style =
                cat === 'All' ? ALL_FEED_STYLE : CATEGORY_STYLE[cat];
              const Icon = style.icon;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategoryFilter(cat)}
                  className={`inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium rounded-[8px] transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                      : 'text-secondary hover:text-label'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {style.short}
                  <span className="text-[11px] tabular-nums text-tertiary">
                    {catCounts[cat] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as 'All' | SignalPriority)
            }
            className="px-2.5 py-1.5 text-[13px] bg-input border border-separator rounded-[10px] text-label focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="All">All priorities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Routine">Routine</option>
          </select>

          <select
            aria-label="Sort order"
            value={sortDir}
            onChange={(e) => setSortDir(e.target.value as 'newest' | 'oldest')}
            className="px-2.5 py-1.5 text-[13px] bg-input border border-separator rounded-[10px] text-label focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>

          <select
            aria-label="Filter by region (1.2m Router)"
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            className="px-2.5 py-1.5 text-[13px] bg-input border border-separator rounded-[10px] text-label focus:border-accent focus:outline-none cursor-pointer"
          >
            {(['All regions', ...REGIONS] as string[]).map((r) => (
              <option key={r} value={r}>
                {r === 'All regions'
                  ? `All regions · ${signals.length}`
                  : `${r} · ${regionCounts[r] ?? 0}`}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[10px] transition-colors cursor-pointer ${
              unreadOnly
                ? 'bg-accent text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            Unread
            <span
              className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                unreadOnly ? 'bg-white/25 text-white' : 'bg-surface text-secondary'
              }`}
            >
              {unreadCount}
            </span>
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const trimmed = Array.from(
                  new Set(signals.map((s) => s.id))
                ).slice(-600);
                setReadIds(new Set(trimmed));
                try {
                  window.localStorage.setItem(
                    READ_STORAGE_KEY,
                    JSON.stringify(trimmed)
                  );
                } catch {
                  // in-memory only
                }
              }}
              title="Clear all unread badges everywhere"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[10px] bg-sysred/15 text-sysred transition-colors hover:bg-sysred/25 cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark all read
            </button>
          )}

          <button
            type="button"
            aria-pressed={starredOnly}
            onClick={() => setStarredOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[10px] transition-colors cursor-pointer ${
              starredOnly
                ? 'bg-sysorange text-white'
                : 'bg-fill text-secondary hover:text-label'
            }`}
          >
            <Star
              className="h-3.5 w-3.5"
              fill={starredOnly ? 'currentColor' : 'none'}
            />
            Starred
            <span
              className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                starredOnly ? 'bg-white/25 text-white' : 'bg-surface text-secondary'
              }`}
            >
              {starredCount}
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Reading density"
            className="inline-flex items-center gap-0.5 p-0.5 bg-fill rounded-[10px]"
          >
            {(['comfortable', 'compact'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={density === d}
                onClick={() => setDensity(d)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded-[8px] transition-all capitalize cursor-pointer ${
                  density === d
                    ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                    : 'text-secondary hover:text-label'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-tertiary tabular-nums" aria-live="polite">
          Showing {filteredSignals.length} of {signals.length} signals
          {timeRangeId !== 'all'
            ? ` · last ${TIME_RANGES.find((r) => r.id === timeRangeId)?.label}`
            : ''}
          {unreadOnly ? ' · unread only' : ''}
          {starredOnly ? ' · starred only' : ''}
        </p>
        <div className="flex items-center gap-1.5">
          <span className="hidden text-[11px] text-tertiary sm:inline">
            Export
          </span>
          {(['csv', 'json', 'md'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => exportFiltered(f)}
              disabled={filteredSignals.length === 0}
              className="inline-flex items-center gap-1 rounded-[8px] bg-fill px-2.5 py-1.5 text-[12px] font-medium uppercase text-secondary transition-colors hover:bg-fill2 hover:text-label disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {f === 'md' ? 'Markdown' : f}
            </button>
          ))}
          <button
            type="button"
            onClick={copyShareLink}
            className="inline-flex items-center gap-1 rounded-[8px] bg-fill px-2.5 py-1.5 text-[12px] font-medium text-secondary transition-colors hover:bg-fill2 hover:text-label cursor-pointer"
          >
            <Link2 className="h-3.5 w-3.5" />
            {linkCopied ? 'Copied!' : 'Copy link'}
          </button>
        </div>
      </div>
      {/* Active filter chips + one-tap views */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-tertiary">
          Views
        </span>
        <button
          type="button"
          onClick={() => applyPreset('triage')}
          className={presetButtonClass(
            unreadOnly && timeRangeId === '24h' && !starredOnly && !orphanOnly
          )}
        >
          Triage (unread · 24h)
        </button>
        <button
          type="button"
          onClick={() => applyPreset('critical')}
          className={presetButtonClass(
            priorityFilter === 'Critical' && timeRangeId === '24h'
          )}
        >
          Critical now
        </button>
        <button
          type="button"
          onClick={() => applyPreset('verified')}
          className={presetButtonClass(
            statusFilter === 'Verified' && timeRangeId === '24h'
          )}
        >
          Verified today
        </button>
        <button
          type="button"
          onClick={() => applyPreset('orphans')}
          className={presetButtonClass(orphanOnly)}
        >
          Orphans (no dossier) · {orphanCount}
        </button>
        {hasActiveFilters && (
          <>
            <span className="mx-1 h-4 w-px bg-separator" aria-hidden="true" />
            {searchQuery.trim() !== '' &&
              renderFilterChip(`“${searchQuery.trim()}”`, () => setSearchQuery(''))}
            {statusFilter !== 'All' &&
              renderFilterChip(statusFilter, () => setStatusFilter('All'))}
            {timeRangeId !== 'all' &&
              renderFilterChip(
                TIME_RANGES.find((r) => r.id === timeRangeId)?.label ?? timeRangeId,
                () => setTimeRangeId('all')
              )}
            {categoryFilter !== 'All' &&
              renderFilterChip(categoryFilter, () => setCategoryFilter('All'))}
            {priorityFilter !== 'All' &&
              renderFilterChip(priorityFilter, () => setPriorityFilter('All'))}
            {unreadOnly &&
              renderFilterChip('Unread', () => setUnreadOnly(false))}
            {starredOnly &&
              renderFilterChip('Starred', () => setStarredOnly(false))}
            {orphanOnly &&
              renderFilterChip('Orphans', () => setOrphanOnly(false))}
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[12px] font-medium text-accent cursor-pointer"
            >
              Reset all
            </button>
          </>
        )}
      </div>

      <p className="hidden text-[11px] text-tertiary md:block">
        Shortcuts:
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">j</kbd>/
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">k</kbd>
        navigate ·
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">/</kbd>
        search ·
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">1</kbd>–
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">6</kbd>
        time range ·
        <kbd className="mx-1 rounded bg-fill px-1 py-px font-mono text-[10px]">u</kbd>
        unread only
      </p>

      {newSignalCount > 0 && (
        <button
          type="button"
          onClick={() => {
            document
              .getElementById('signal-list-scroll')
              ?.scrollTo({ top: 0, behavior: 'smooth' });
            onConsumeNewSignals?.();
          }}
          className="inline-flex items-center gap-1.5 self-start rounded-full bg-accent px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover cursor-pointer"
        >
          ↓ {newSignalCount} new signal{newSignalCount === 1 ? '' : 's'} — jump to newest
        </button>
      )}

      {/* Main Split Workspace: Table + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div
          className={`min-w-0 xl:col-span-7 border border-separator rounded-[10px] bg-surface overflow-hidden ${
            mobileReading ? 'hidden xl:block' : ''
          }`}
        >
          {filteredSignals.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-label">
                {poller.isPollingNow
                  ? 'Polling live intelligence feeds...'
                  : 'No signals match the current filter'}
              </p>
              <p className="text-xs text-secondary">
                {signals.length === 0
                  ? 'Click "Poll Live Feeds Now" to pull real-time updates from CISA, USGS, BBC World, Hacker News, and GitHub Status.'
                  : 'Clear your search filter or poll sensors for fresh items.'}
              </p>
              <div className="flex justify-center gap-2">
                {signals.length > 0 && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="px-3.5 py-2 text-xs font-medium text-label bg-surface border border-separator rounded-md cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={onPollNow}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
                >
                  Poll Live Feeds Now
                </button>
              </div>
            </div>
          ) : (
            <div
              id="signal-list-scroll"
              className="overflow-x-auto max-h-[680px] overflow-y-auto"
            >
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-separator bg-inset text-[11px] font-medium text-secondary">
                    <th className="py-2.5 px-3.5 w-24">ID</th>
                    <th className="py-2.5 px-3.5">Live Signal & Source</th>
                    <th className="hidden py-2.5 px-3.5 w-16 text-right md:table-cell">Grade</th>
                    <th className="hidden py-2.5 px-3.5 w-28 md:table-cell">Status</th>
                    <th className="hidden py-2.5 px-3.5 w-24 text-right md:table-cell">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator text-xs">
                  {filteredSignals.map((sig) => {
                    const isSelected = selectedSignal?.id === sig.id;
                    const sourceNode = nodeMap.get(sig.sourceNodeId);
                    const totalSources = 1 + sig.corroboratingNodeIds.length;
                    return (
                      <tr
                        key={sig.id}
                        id={`signal-row-${sig.id}`}
                        tabIndex={0}
                        aria-label={`Inspect signal ${sig.id}: ${sig.title}`}
                        onClick={() => selectSignal(sig.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            selectSignal(sig.id);
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-fill' : 'hover:bg-fill'
                        }`}
                      >
                        <td className="py-3 px-3.5 font-mono tabular-nums text-secondary align-top whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {!readIds.has(sig.id) && (
                              <span
                                aria-label="Unread"
                                title="Unread"
                                className="h-2 w-2 shrink-0 rounded-full bg-accent"
                              />
                            )}
                            {sig.id}
                            <button
                              type="button"
                              aria-label={
                                starredIds.has(sig.id)
                                  ? `Unstar signal ${sig.id}`
                                  : `Star signal ${sig.id}`
                              }
                              aria-pressed={starredIds.has(sig.id)}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleStar(sig.id);
                              }}
                              className="shrink-0 cursor-pointer"
                            >
                              <Star
                                className={`h-3.5 w-3.5 ${
                                  starredIds.has(sig.id)
                                    ? 'text-sysorange'
                                    : 'text-tertiary hover:text-secondary'
                                }`}
                                fill={
                                  starredIds.has(sig.id) ? 'currentColor' : 'none'
                                }
                              />
                            </button>
                          </span>
                        </td>
                        <td
                          className={`px-3.5 align-top ${
                            density === 'comfortable' ? 'py-4' : 'py-2.5'
                          }`}
                        >
                          <div
                            className={`font-medium text-label ${
                              density === 'comfortable'
                                ? 'text-[15px] leading-snug line-clamp-2'
                                : 'text-[13px] leading-tight line-clamp-1'
                            }`}
                          >
                            {sig.title}
                          </div>
                          {density === 'comfortable' &&
                            sig.summary &&
                            sig.summary !== sig.title && (
                              <p className="text-[13px] leading-relaxed text-secondary line-clamp-2 mt-1">
                                {sig.summary}
                              </p>
                            )}
                          <div className="text-[11px] text-tertiary mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span>{sig.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{sourceNode?.codename ?? 'Unknown'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {totalSources}{' '}
                              {totalSources === 1 ? 'source' : 'sources'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatRelative(sig.createdAtIso)}</span>
                            {getFreshnessInfo(sig.createdAtIso).isStale && (
                              <span
                                className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${freshnessBadgeClass(getFreshnessInfo(sig.createdAtIso).tier)}`}
                              >
                                {getFreshnessInfo(sig.createdAtIso).label}
                              </span>
                            )}
                            <span className="md:hidden">
                              · {sig.status} · Grade {sig.reliability}
                              {sig.credibility}
                            </span>
                            {sig.linkedDossierId &&
                              dossierMap.get(sig.linkedDossierId) && (
                                <button
                                  type="button"
                                  aria-label={`Open dossier ${dossierMap.get(sig.linkedDossierId)?.name ?? ''}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    window.dispatchEvent(
                                      new CustomEvent('hao:dossier-open', {
                                        detail: sig.linkedDossierId,
                                      })
                                    );
                                  }}
                                  className="rounded-full bg-fill px-1.5 py-px text-[10px] font-medium text-accent transition-colors hover:bg-fill2 cursor-pointer"
                                >
                                  {dossierMap.get(sig.linkedDossierId)?.name}
                                </button>
                              )}
                            {sig.priority !== 'Routine' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${priorityPillClass(
                                    sig.priority
                                  )}`}
                                >
                                  {sig.priority}
                                </span>
                              </>
                            )}
                          </div>
                        </td>
                        <td
                          className={`hidden px-3.5 text-right font-mono tabular-nums text-label align-top whitespace-nowrap md:table-cell ${
                            density === 'comfortable' ? 'py-4' : 'py-2.5'
                          }`}
                        >
                          {sig.reliability}
                          {sig.credibility}
                        </td>
                        <td
                          className={`hidden px-3.5 align-top whitespace-nowrap md:table-cell ${
                            density === 'comfortable' ? 'py-4' : 'py-2.5'
                          }`}
                        >
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusPillClass(
                              sig.status
                            )}`}
                          >
                            {sig.status}
                          </span>
                        </td>
                        <td
                          className={`hidden px-3.5 text-right align-top whitespace-nowrap md:table-cell ${
                            density === 'comfortable' ? 'py-4' : 'py-2.5'
                          }`}
                        >
                          <span className="block text-[13px] font-medium text-secondary">
                            {formatRelative(sig.createdAtIso)}
                          </span>
                          <span className="block font-mono text-[11px] tabular-nums text-tertiary mt-0.5">
                            {formatUtcShort(sig.createdAtIso)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right-Hand Triangulation Inspector */}
        <div
          id="signal-inspector"
          className={`min-w-0 xl:col-span-5 border border-separator rounded-[10px] bg-surface p-5 space-y-5 scroll-mt-[68px] xl:sticky xl:top-[68px] ${
            mobileReading
              ? 'max-h-[calc(100dvh-52px-60px)] overflow-y-auto xl:max-h-none xl:overflow-visible'
              : ''
          }`}
        >
          {selectedSignal ? (
            <>
              {mobileReading && (
                <button
                  type="button"
                  onClick={closeMobileReading}
                  className="inline-flex items-center gap-1 text-[15px] font-medium text-accent xl:hidden cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                  Signals
                </button>
              )}
              {/* Reading header: prev/next + position + status */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => selectByOffset(-1)}
                    disabled={selectedIndex <= 0}
                    aria-label="Previous signal"
                    className="flex h-11 w-11 items-center justify-center rounded-md bg-fill xl:h-7 xl:w-7 text-secondary transition-colors hover:text-label disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => selectByOffset(1)}
                    disabled={
                      selectedIndex < 0 ||
                      selectedIndex >= filteredSignals.length - 1
                    }
                    aria-label="Next signal"
                    className="flex h-11 w-11 items-center justify-center rounded-md bg-fill xl:h-7 xl:w-7 text-secondary transition-colors hover:text-label disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <span className="text-xs tabular-nums text-tertiary" aria-live="polite">
                  {selectedIndex >= 0
                    ? `${selectedIndex + 1} of ${filteredSignals.length}`
                    : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleStar(selectedSignal.id)}
                    aria-label={
                      starredIds.has(selectedSignal.id)
                        ? 'Unstar this signal'
                        : 'Star this signal'
                    }
                    aria-pressed={starredIds.has(selectedSignal.id)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-fill transition-colors hover:bg-fill2 cursor-pointer"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        starredIds.has(selectedSignal.id)
                          ? 'text-sysorange'
                          : 'text-tertiary'
                      }`}
                      fill={
                        starredIds.has(selectedSignal.id)
                          ? 'currentColor'
                          : 'none'
                      }
                    />
                  </button>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusPillClass(
                      selectedSignal.status
                    )}`}
                  >
                    {selectedSignal.status}
                  </span>
                </div>
              </div>

              <div className="space-y-3 pb-1">
                <h2
                  id="signal-inspector-title"
                  tabIndex={-1}
                  className={`font-bold text-label focus:outline-none ${
                    density === 'comfortable'
                      ? 'text-[22px] leading-7'
                      : 'text-[18px] leading-6'
                  }`}
                >
                  {selectedSignal.title}
                </h2>
                <p
                  className={`text-label ${
                    density === 'comfortable'
                      ? 'text-[15px] leading-6'
                      : 'text-[13px] leading-5'
                  }`}
                >
                  {selectedSignal.summary}
                </p>
                {isSafeExternalLink(selectedSignal.sourceUrl) && (
                  <a
                    href={selectedSignal.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-[10px] bg-fill px-3 py-1.5 text-[13px] font-medium text-accent transition-colors hover:bg-fill2"
                  >
                    Open Original Source
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {/* Metadata — grouped list (iOS inset-grouped style) */}
              <dl className="divide-y divide-separator rounded-[10px] border border-separator bg-inset px-3.5 text-[13px]">
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Source</dt>
                  <dd className="font-medium text-label text-right">
                    {nodeMap.get(selectedSignal.sourceNodeId)?.codename ??
                      'Unknown'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Category</dt>
                  <dd className="font-medium text-label">
                    {selectedSignal.category}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Dossier</dt>
                  <dd className="font-medium text-label text-right">
                    {selectedSignal.linkedDossierId &&
                    dossierMap.get(selectedSignal.linkedDossierId) ? (
                      <button
                        type="button"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('hao:dossier-open', {
                              detail: selectedSignal.linkedDossierId,
                            })
                          )
                        }
                        className="text-accent transition-colors hover:text-accent-hover cursor-pointer"
                      >
                        {dossierMap.get(selectedSignal.linkedDossierId)?.name}
                      </button>
                    ) : (
                      <span className="text-tertiary">Unassigned</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Priority</dt>
                  <dd>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityPillClass(
                        selectedSignal.priority
                      )}`}
                    >
                      {selectedSignal.priority}
                    </span>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Region</dt>
                  <dd className="font-medium text-label">
                    {selectedSignal.region}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Published</dt>
                  <dd className="font-medium text-label text-right">
                    {formatRelative(selectedSignal.createdAtIso)}
                    <span
                      className={`ml-1.5 rounded-full px-1.5 py-px text-[10px] font-semibold ${freshnessBadgeClass(getFreshnessInfo(selectedSignal.createdAtIso).tier)}`}
                    >
                      {getFreshnessInfo(selectedSignal.createdAtIso).label}
                    </span>
                    <span className="block font-mono text-[11px] font-normal tabular-nums text-tertiary">
                      {formatUtcShort(selectedSignal.createdAtIso)}
                    </span>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-tertiary">Signal ID</dt>
                  <dd className="font-mono text-[12px] tabular-nums text-secondary">
                    {selectedSignal.id}
                  </dd>
                </div>
              </dl>

              {/* Admiralty Grading Breakdown */}
              <div className="grid grid-cols-2 gap-4 text-xs border-b border-separator pb-4">
                <div>
                  <div className="text-tertiary">Source Reliability</div>
                  <div className="font-mono text-sm font-semibold text-label mt-0.5">
                    Grade {selectedSignal.reliability}
                  </div>
                  <div className="text-secondary mt-0.5">
                    {RELIABILITY_LABELS[selectedSignal.reliability]}
                  </div>
                </div>
                <div>
                  <div className="text-tertiary">Information Credibility</div>
                  <div className="font-mono text-sm font-semibold text-label mt-0.5">
                    Score {selectedSignal.credibility}
                  </div>
                  <div className="text-secondary mt-0.5">
                    {CREDIBILITY_LABELS[selectedSignal.credibility]}
                  </div>
                </div>
              </div>

              {/* Raw Evidence Provenance & SHA-256 Dedupe Hash */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-secondary">
                    Intake Evidence & Dedupe Hash
                  </span>
                  <span className="font-mono text-[11px] text-tertiary">
                    sha256:{selectedSignal.contentHash}
                  </span>
                </div>
                <div className="p-3 rounded-md bg-inset border border-separator font-mono text-xs text-secondary leading-relaxed break-all">
                  {selectedSignal.rawEvidence}
                </div>
                {selectedSignal.autoMatchedKeywords &&
                  selectedSignal.autoMatchedKeywords.length > 0 && (
                    <div className="text-[11px] text-secondary pt-0.5">
                      Auto-matched terms:{' '}
                      <span className="font-mono text-secondary">
                        {selectedSignal.autoMatchedKeywords.join(' · ')}
                      </span>
                    </div>
                  )}
              </div>

              {selectedSignal.disputeNote && (
                <div className="p-3 rounded-md bg-sysred/10 border border-sysred/40 text-xs text-sysred space-y-1">
                  <div className="font-medium text-sysred">Dispute Log</div>
                  <p>{selectedSignal.disputeNote}</p>
                </div>
              )}
              {selectedSignal.autoNote && (
                <div className="p-3 rounded-md bg-sysgreen/10 border border-sysgreen/40 text-xs text-sysgreen space-y-1">
                  <div className="font-medium">1.2m AutoTriage</div>
                  <p>{selectedSignal.autoNote}</p>
                </div>
              )}

              {/* Source Lineage */}
              <div className="space-y-2 text-xs">
                <div className="font-medium text-secondary">
                  Independent Source Lineage (
                  {1 + selectedSignal.corroboratingNodeIds.length})
                </div>
                <div className="divide-y divide-separator border border-separator rounded-md bg-inset">
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-label font-medium">
                      {nodeMap.get(selectedSignal.sourceNodeId)?.codename ??
                        selectedSignal.sourceNodeId}
                    </span>
                    <span className="text-tertiary font-mono">Origin</span>
                  </div>
                  {selectedSignal.corroboratingNodeIds.map((nid) => (
                    <div
                      key={nid}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="text-secondary">
                        {nodeMap.get(nid)?.codename ?? nid}
                      </span>
                      <span className="text-sysgreen font-mono">
                        Corroborated
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Linked Dossier Selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="signal-dossier-link"
                  className="block text-xs font-medium text-secondary"
                >
                  Linked Vault Dossier
                </label>
                <select
                  id="signal-dossier-link"
                  value={selectedSignal.linkedDossierId ?? ''}
                  onChange={(e) =>
                    onLinkDossier(
                      selectedSignal.id,
                      e.target.value ? e.target.value : null
                    )
                  }
                  className="w-full px-3 py-2 text-xs bg-inset border border-separator rounded-md text-label focus:border-accent focus:outline-none"
                >
                  <option value="">Unassigned (orphan signal)</option>
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.type})
                    </option>
                  ))}
                </select>
              </div>

              {/* Triangulation Controls */}
              <div className="space-y-3 pt-2 border-t border-separator">
                <div className="text-xs font-medium text-secondary">
                  Triangulation Actions
                </div>

                {eligibleCorroborationNodes.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Select corroborating node"
                      value={corrobNodeId || eligibleCorroborationNodes[0].id}
                      onChange={(e) => setCorrobNodeId(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-2 text-xs bg-inset border border-separator rounded-md text-label focus:border-accent focus:outline-none"
                    >
                      {eligibleCorroborationNodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.codename} (Grade {n.reliability})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddCorroboration}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-label bg-surface hover:bg-fill border border-separator rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Corroborate
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedSignal.status === 'Verified'}
                    onClick={() => onVerifySignal(selectedSignal.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sysgreen hover:bg-sysgreen/85 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Mark Verified
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDisputeForm((v) => !v)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-sysred bg-sysred/10 hover:bg-sysred/15 border border-sysred/40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Flag Dispute
                  </button>
                </div>

                {showDisputeForm && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="dispute-reason"
                        className="text-xs text-secondary"
                      >
                        Contradiction note (auto-penalizes source node)
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowDisputeForm(false)}
                        className="text-tertiary hover:text-label cursor-pointer"
                        aria-label="Close dispute form"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      id="dispute-reason"
                      type="text"
                      value={disputeInput}
                      onChange={(e) => setDisputeInput(e.target.value)}
                      placeholder="e.g., Official filing contradicts claim"
                      className="w-full px-3 py-2 text-xs bg-inset border border-sysred/40 rounded-md text-label placeholder-tertiary focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmDispute}
                      className="w-full py-2 text-xs font-medium text-white bg-sysred hover:bg-sysred/85 rounded-md transition-colors cursor-pointer"
                    >
                      Confirm Dispute & Log Penalty
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-secondary">
              Select a signal from the table to inspect provenance and run
              triangulation.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
