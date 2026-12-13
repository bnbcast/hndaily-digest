import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Layers,
  Newspaper,
  PanelLeft,
  Plus,
  Rss,
  Search,
  Radio,
  SlidersHorizontal,
} from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import { FeedView } from './components/FeedView';
import { DigestView } from './components/DigestView';
import { LogSignalModal } from './components/LogSignalModal';
import { useSheet } from './components/ui/useSheet';
import { SignalDeskView } from './components/SignalDeskView';
import { StackPlannerView } from './components/StackPlannerView';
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
  publishedAt?: string;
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

const STATIC_CATEGORIES = new Set(['Deal', 'Job', 'Security', 'AI', 'Industry', 'Money', 'Education']);

/**
 * GitHub Pages (static) mode: when no live server is reachable, synthesize
 * a workspace snapshot from public/daily.json (refreshed daily by cron).
 */
async function buildStaticSnapshot(data: DailyJson): Promise<WorkspaceSnapshot> {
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
    rawSignals.map(async (s, i) => {
      const node = nodeFor(s.source ?? 'Daily source', s.publishedAt ?? data.generatedAt ?? new Date().toISOString());
      node.itemsIngested += 1;
      const category = STATIC_CATEGORIES.has(s.category ?? '')
        ? (s.category as SignalItem['category'])
        : 'Industry';
      const points = typeof s.points === 'number' ? s.points : 0;
      return {
        id: `SIG-${i + 1}`,
        contentHash: await sha256Hex(`${s.url ?? ''}|${s.id}|${s.title}`),
        title: s.title,
        summary: s.summary ?? s.title,
        rawEvidence: `Static daily snapshot \u00b7 ${s.source ?? 'daily'} \u00b7 ${s.url ?? ''}`,
        sourceUrl: s.url,
        category,
        priority: points >= 150 ? 'High' : 'Routine',
        status: points >= 300 ? 'Corroborating' : 'Unverified',
        sourceNodeId: node.id,
        corroboratingNodeIds: [],
        reliability: 'B',
        credibility: 3,
        linkedDossierId: null,
        region: 'Global',
        createdAtIso: s.publishedAt ?? data.generatedAt ?? new Date().toISOString(),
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
    watchKeywords: ['student discount', 'free credits', 'bug bounty', 'scholarship', 'hiring bonus'],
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
            setSnapshot(parsed);
            setLoadError(null);
          }
        } catch {
          // Ignore malformed SSE frame
        }
      });
    };

    apiJson<WorkspaceSnapshot>('/api/state')
      .then((data) => {
        if (active) {
          setSnapshot(data);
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
          const snapshot = await buildStaticSnapshot(data);
          if (active) {
            setSnapshot(snapshot);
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

  const handlePollNow = async () => {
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
          region: 'Global',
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

        <main className="w-full min-w-0 max-w-[1240px] flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-10 mx-auto">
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
                  Static mode — live server unreachable; showing the daily snapshot
                  {snapshot.poller.lastCycleIso
                    ? ` generated ${new Date(snapshot.poller.lastCycleIso).toLocaleString()}`
                    : ''}
                  . Run the local server for live polling.
                </p>
              )}

              {activeView === 'feed' && (
                <FeedView
                  signals={snapshot.signals}
                  nodes={snapshot.nodes}
                  onJumpToSignal={handleJumpToSignal}
                  onVerifySignal={handleVerifySignal}
                  onOpenLogModal={() => setLogModalOpen(true)}
                />
              )}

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
      {snapshot && (
        <LogSignalModal
          open={logModalOpen}
          nodes={snapshot.nodes}
          dossiers={snapshot.dossiers}
          onClose={() => setLogModalOpen(false)}
          onSubmit={handleLogSignal}
        />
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
