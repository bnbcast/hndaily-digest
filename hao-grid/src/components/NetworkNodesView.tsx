import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  IntelligenceNode,
  NodeKind,
  NodeStatus,
  ReliabilityGrade,
  SensorHealth,
  ShiftRegion,
  SignalCategory,
} from '../types';

interface NetworkNodesViewProps {
  nodes: IntelligenceNode[];
  ingestInfo: {
    tokenConfiguredViaEnv: boolean;
    activeToken: string;
    ingestPath: string;
  };
  onAddNode: (
    node: Omit<
      IntelligenceNode,
      'id' | 'lastReportIso' | 'health' | 'itemsIngested'
    >
  ) => Promise<void>;
  onPollNode: (nodeId: string) => Promise<void>;
  onUpdateNodeStatus: (nodeId: string, status: NodeStatus) => void;
  onUpdateNodeGrade: (nodeId: string, grade: ReliabilityGrade) => void;
  onDeleteNode: (nodeId: string) => void;
  onTestWebhookIngest: () => Promise<void>;
  /** 'embed' renders as a section inside the Planner page (no page header). */
  variant?: 'page' | 'embed';
}

const UTC_HOURS = Array.from({ length: 24 }, (_, i) => i);

const SHIFT_BANDS: {
  region: ShiftRegion;
  label: string;
  windowLabel: string;
  isCovered: (hour: number) => boolean;
}[] = [
  {
    region: 'Always-On Bot',
    label: 'Automated Sensors',
    windowLabel: '00:00 – 24:00 UTC',
    isCovered: () => true,
  },
  {
    region: 'APAC',
    label: 'APAC Field Desk',
    windowLabel: '22:00 – 06:00 UTC',
    isCovered: (h) => h >= 22 || h < 6,
  },
  {
    region: 'EMEA',
    label: 'EMEA Field Desk',
    windowLabel: '06:00 – 14:00 UTC',
    isCovered: (h) => h >= 6 && h < 14,
  },
  {
    region: 'Americas',
    label: 'Americas Field Desk',
    windowLabel: '14:00 – 22:00 UTC',
    isCovered: (h) => h >= 14 && h < 22,
  },
];

const QUICK_FEED_PRESETS = [
  {
    codename: 'Lifehacker-Deals',
    feedUrl: 'https://lifehacker.com/feed/rss',
    category: 'Deal' as SignalCategory,
    specialty: 'Consumer deals, money-saving guides and promo coverage',
    reliability: 'B' as ReliabilityGrade,
  },
  {
    codename: 'KrebsOnSecurity',
    feedUrl: 'https://www.krebsonsecurity.com/feed/',
    category: 'Security' as SignalCategory,
    specialty: 'Deep-dive breach investigations & cybercrime economy reporting',
    reliability: 'A' as ReliabilityGrade,
  },
];

function getNodeStatusColor(status: NodeStatus): string {
  if (status === 'Active') return 'text-sysgreen';
  if (status === 'Probation') return 'text-sysorange';
  return 'text-sysred';
}

function formatRelativeIso(iso?: string | null): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'never';
  const mins = Math.max(0, Math.floor((Date.now() - then) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function getHealthColor(health: SensorHealth): string {
  if (health === 'Healthy') return 'text-sysgreen';
  if (health === 'Degraded') return 'text-sysorange';
  if (health === 'Failing') return 'text-sysred';
  return 'text-secondary';
}

export function NetworkNodesView({
  nodes,
  ingestInfo,
  onAddNode,
  onPollNode,
  onUpdateNodeStatus,
  onUpdateNodeGrade,
  onDeleteNode,
  onTestWebhookIngest,
  variant = 'page',
}: NetworkNodesViewProps) {
  const embed = variant === 'embed';
  const SubHeading = embed ? 'h3' : 'h2';
  const [highlightedSensorId, setHighlightedSensorId] = useState<string | null>(null);

  // Deep-link focus: ?sensor=<nodeId> (command palette sensor results)
  useEffect(() => {
    const focusFromUrl = () => {
      try {
        const id = new URLSearchParams(window.location.search).get('sensor');
        if (id && nodes.some((n) => n.id === id)) {
          setHighlightedSensorId(id);
          requestAnimationFrame(() => {
            const row = document.getElementById(`sensor-row-${id}`);
            row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            row?.focus({ preventScroll: true });
          });
        }
      } catch {
        // ignore malformed URL
      }
    };
    focusFromUrl();
    window.addEventListener('hao:sensor-focus', focusFromUrl);
    return () => window.removeEventListener('hao:sensor-focus', focusFromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [codename, setCodename] = useState('');
  const [kind, setKind] = useState<NodeKind>('Automated Sensor');
  const [region, setRegion] = useState<ShiftRegion>('Always-On Bot');
  const [feedUrl, setFeedUrl] = useState('');
  const [defaultCategory, setDefaultCategory] =
    useState<SignalCategory>('Deal');
  const [channel, setChannel] = useState('Live RSS / JSON Feed');
  const [specialty, setSpecialty] = useState('');
  const [reliability, setReliability] = useState<ReliabilityGrade>('B');
  const [submitting, setSubmitting] = useState(false);
  const [pollingNodeId, setPollingNodeId] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);

  const currentUtcHour = new Date().getUTCHours();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const fullIngestUrl = `${origin}${ingestInfo.ingestPath}`;

  const curlSnippet = `curl -X POST "${fullIngestUrl}" \\
  -H "Authorization: Bearer ${ingestInfo.activeToken}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"50% student discount spotted on software X","summary":"Verified student pricing page live, expires soon","codename":"Field-Desk","category":"Deal","priority":"High","region":"Global"}'`;

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      window.setTimeout(() => setCopiedCurl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!codename.trim() || !specialty.trim()) return;
    setSubmitting(true);
    try {
      const shiftHours =
        region === 'Always-On Bot'
          ? [0, 24]
          : region === 'APAC'
          ? [22, 6]
          : region === 'EMEA'
          ? [6, 14]
          : [14, 22];

      await onAddNode({
        codename: codename.trim(),
        kind,
        region,
        channel:
          channel.trim() ||
          (feedUrl.trim() ? 'Live RSS / JSON Feed' : 'Webhook / Field Drop'),
        feedUrl: feedUrl.trim() || undefined,
        defaultCategory,
        reliability,
        verifiedCount: 0,
        falseCount: 0,
        status: 'Active',
        shiftStartUtc: shiftHours[0],
        shiftEndUtc: shiftHours[1],
        specialty: specialty.trim(),
      });

      setCodename('');
      setFeedUrl('');
      setSpecialty('');
      setShowAddForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePollClick = async (id: string) => {
    setPollingNodeId(id);
    try {
      await onPollNode(id);
    } finally {
      setPollingNodeId(null);
    }
  };

  const handleWebhookTest = async () => {
    setTestingWebhook(true);
    try {
      await onTestWebhookIngest();
    } finally {
      setTestingWebhook(false);
    }
  };

  const healthStats = useMemo(() => {
    const now = Date.now();
    let healthy = 0;
    let degraded = 0;
    let failing = 0;
    const issues: {
      id: string;
      codename: string;
      health: SensorHealth;
      reason: string;
      ageMs: number;
    }[] = [];
    for (const node of nodes) {
      if (!node.feedUrl) continue;
      if (node.health === 'Healthy') healthy += 1;
      else if (node.health === 'Degraded') degraded += 1;
      else if (node.health === 'Failing') failing += 1;
      const cadenceMs = (node.pollMinutes ?? 30) * 60_000;
      const lastMs = node.lastPolledIso
        ? new Date(node.lastPolledIso).getTime()
        : Number.NaN;
      if (Number.isNaN(lastMs)) {
        issues.push({
          id: node.id,
          codename: node.codename,
          health: node.health,
          reason: 'Never polled',
          ageMs: Number.POSITIVE_INFINITY,
        });
      } else if (now - lastMs > 2 * cadenceMs) {
        issues.push({
          id: node.id,
          codename: node.codename,
          health: node.health,
          reason: `Overdue \u00b7 last poll ${formatRelativeIso(node.lastPolledIso)} (cadence ${node.pollMinutes ?? 30}m)`,
          ageMs: now - lastMs,
        });
      } else if (node.health === 'Failing' || node.health === 'Degraded') {
        issues.push({
          id: node.id,
          codename: node.codename,
          health: node.health,
          reason: node.lastError ?? node.health,
          ageMs: now - lastMs,
        });
      }
    }
    issues.sort((a, b) => b.ageMs - a.ageMs);
    return { healthy, degraded, failing, overdue: issues.length, worst: issues.slice(0, 5) };
  }, [nodes]);

  const addSensorButton = (
    <button
      type="button"
      onClick={() => setShowAddForm((v) => !v)}
      className="inline-flex items-center gap-2 rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
    >
      {showAddForm ? (
        <X className="h-4 w-4" strokeWidth={2.2} />
      ) : (
        <Plus className="h-4 w-4" strokeWidth={2.2} />
      )}
      {showAddForm ? 'Close Form' : 'Add Live Sensor / Node'}
    </button>
  );

  return (
    <div
      id="sensors"
      className={
        embed ? 'space-y-5 scroll-mt-[68px]' : 'space-y-8 pb-12 scroll-mt-[68px]'
      }
    >
      {embed ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] text-secondary">
            {nodes.length} sensors ·{' '}
            {nodes.filter((n) => n.status === 'Active').length} active ·{' '}
            {nodes.filter((n) => n.feedUrl).length} live feeds
          </p>
          {addSensorButton}
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-[26px] leading-8 font-bold text-label">
              Live Sensors, Field Nodes &amp; 24/7 Shifts
            </h1>
            <p className="text-sm text-secondary max-w-2xl">
              Connect any public RSS, Atom, or JSON feed for 24/7 automated
              polling, monitor dead-man sensor health, and receive real field
              tips over your authenticated webhook endpoint.
            </p>
          </div>
          {addSensorButton}
        </div>
      )}

      {/* Inline Add Live Sensor / Node Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="border border-separator rounded-[10px] bg-surface p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-label">
              Add Live RSS / JSON Sensor or Field Contributor
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-tertiary">Quick presets:</span>
              {QUICK_FEED_PRESETS.map((preset) => (
                <button
                  key={preset.codename}
                  type="button"
                  onClick={() => {
                    setCodename(preset.codename);
                    setFeedUrl(preset.feedUrl);
                    setDefaultCategory(preset.category);
                    setSpecialty(preset.specialty);
                    setReliability(preset.reliability);
                    setKind('Automated Sensor');
                    setRegion('Always-On Bot');
                    setChannel('Live RSS / JSON Feed');
                  }}
                  className="px-2 py-1 text-secondary bg-surface hover:bg-fill border border-separator rounded-md cursor-pointer"
                >
                  {preset.codename}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="node-codename" className="block text-secondary">
                Blind Codename
              </label>
              <input
                id="node-codename"
                type="text"
                required
                value={codename}
                onChange={(e) => setCodename(e.target.value)}
                placeholder="e.g., Reuters-Markets-Feed"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="node-feedurl" className="block text-secondary">
                Live RSS / Atom / JSON Feed URL (optional for human informants)
              </label>
              <input
                id="node-feedurl"
                type="url"
                value={feedUrl}
                onChange={(e) => setFeedUrl(e.target.value)}
                placeholder="https://example.com/rss.xml or https://.../incidents.json"
                className="w-full px-3 py-2 font-mono bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="node-kind" className="block text-secondary">
                Node Type
              </label>
              <select
                id="node-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as NodeKind)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Automated Sensor">Automated Sensor</option>
                <option value="Open Registry">Open Registry</option>
                <option value="Webhook Relay">Webhook Relay</option>
                <option value="Field Informant">Field Informant</option>
              </select>
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="node-region" className="block text-secondary">
                Shift Coverage Band
              </label>
              <select
                id="node-region"
                value={region}
                onChange={(e) => setRegion(e.target.value as ShiftRegion)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Always-On Bot">Always-On Bot (00–24 UTC)</option>
                <option value="APAC">APAC (22–06 UTC)</option>
                <option value="EMEA">EMEA (06–14 UTC)</option>
                <option value="Americas">Americas (14–22 UTC)</option>
              </select>
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="node-cat" className="block text-secondary">
                Default Signal Category
              </label>
              <select
                id="node-cat"
                value={defaultCategory}
                onChange={(e) =>
                  setDefaultCategory(e.target.value as SignalCategory)
                }
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Deal">Deal / Promo</option>
                <option value="Job">Job / Career</option>
                <option value="Security">Security / Bounty</option>
                <option value="AI">AI / Tools</option>
                <option value="Industry">Industry Pulse</option>
                <option value="Money">Money / Markets</option>
                <option value="Education">Education / Grants</option>
              </select>
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="node-grade" className="block text-secondary">
                Initial Reliability Grade
              </label>
              <select
                id="node-grade"
                value={reliability}
                onChange={(e) =>
                  setReliability(e.target.value as ReliabilityGrade)
                }
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="A">Grade A — Official / Completely reliable</option>
                <option value="B">Grade B — Usually reliable</option>
                <option value="C">Grade C — Fairly reliable</option>
                <option value="D">Grade D — Unproven / noisy source</option>
              </select>
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="node-specialty" className="block text-secondary">
                Observation Beat / Specialty
              </label>
              <input
                id="node-specialty"
                type="text"
                required
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="What signals does this source track?"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-2 text-xs text-secondary hover:text-label cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {submitting ? 'Validating & Saving...' : 'Save & Poll Node'}
            </button>
          </div>
        </form>
      )}

      {/* Live Inbound Field Tip Webhook API */}
      <section className="border border-separator rounded-[10px] bg-surface p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <SubHeading className="text-base font-semibold text-label">
              Live Field Tip Webhook Endpoint
            </SubHeading>
            <p className="text-xs text-secondary mt-0.5">
              Point a Telegram bot, n8n workflow, or field script to this real
              server endpoint to push tips straight into the 24/7 relay queue.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyCurl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-secondary bg-surface hover:bg-fill border border-separator rounded-md cursor-pointer whitespace-nowrap"
            >
              {copiedCurl ? (
                <Check className="w-3.5 h-3.5 text-sysgreen" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedCurl ? 'Copied cURL' : 'Copy cURL'}
            </button>
            <button
              type="button"
              disabled={testingWebhook}
              onClick={handleWebhookTest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-accent hover:bg-accent-hover disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {testingWebhook ? 'Sending...' : 'Send Live Test Tip'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <div className="min-w-0 lg:col-span-5 space-y-2">
            <div className="p-3 rounded-md bg-input border border-separator space-y-1">
              <div className="text-tertiary">Endpoint</div>
              <div className="font-mono text-label break-all">
                POST {fullIngestUrl}
              </div>
            </div>
            <div className="p-3 rounded-md bg-input border border-separator space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-tertiary">
                  Bearer Token{' '}
                  {ingestInfo.tokenConfiguredViaEnv
                    ? '(from INGEST_WEBHOOK_TOKEN secret)'
                    : '(ephemeral runtime token)'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="text-secondary hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  {showToken ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  {showToken ? 'Hide' : 'Reveal'}
                </button>
              </div>
              <div className="font-mono text-secondary break-all">
                {showToken
                  ? ingestInfo.activeToken
                  : '••••••••••••••••••••••••••••••••'}
              </div>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-7">
            <pre className="h-full p-3 rounded-md bg-input border border-separator font-mono text-[11px] text-secondary overflow-x-auto leading-relaxed whitespace-pre-wrap break-all">
              {showToken
                ? curlSnippet
                : curlSnippet.replace(
                    ingestInfo.activeToken,
                    '<YOUR_INGEST_TOKEN>'
                  )}
            </pre>
          </div>
        </div>
      </section>

      {/* 24-Hour Follow-the-Sun Matrix */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
          <div>
            <SubHeading className="text-base font-semibold text-label">
              Follow-the-Sun 24-Hour UTC Watch Schedule
            </SubHeading>
            <p className="text-xs text-secondary mt-0.5">
              Active coverage by UTC hour. Highlighted column marks current UTC
              hour ({String(currentUtcHour).padStart(2, '0')}:00 UTC).
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-secondary">
            3 × 8h Regional Shifts + 24h Automated Sensors
          </span>
        </div>

        <div className="border border-separator rounded-[10px] bg-surface p-4 overflow-x-auto">
          <div className="min-w-[740px] space-y-2.5">
            <div className="grid grid-cols-[200px_1fr] gap-4 items-center">
              <div className="text-[11px] font-medium text-tertiary">
                Watch Band
              </div>
              <div className="grid grid-cols-24 gap-1">
                {UTC_HOURS.map((h) => (
                  <div
                    key={h}
                    className={`text-center font-mono text-[10px] tabular-nums ${
                      h === currentUtcHour
                        ? 'text-accent font-semibold'
                        : 'text-tertiary'
                    }`}
                  >
                    {String(h).padStart(2, '0')}
                  </div>
                ))}
              </div>
            </div>

            <div className="divide-y divide-separator">
              {SHIFT_BANDS.map((band) => {
                const activeInBand = nodes.filter(
                  (n) => n.region === band.region && n.status === 'Active'
                ).length;

                return (
                  <div
                    key={band.region}
                    className="grid grid-cols-[200px_1fr] gap-4 items-center py-2.5"
                  >
                    <div>
                      <div className="text-xs font-medium text-label">
                        {band.label}
                      </div>
                      <div className="text-[11px] font-mono text-tertiary tabular-nums">
                        {activeInBand} active · {band.windowLabel}
                      </div>
                    </div>
                    <div className="grid grid-cols-24 gap-1">
                      {UTC_HOURS.map((h) => {
                        const covered = band.isCovered(h) && activeInBand > 0;
                        const isNow = h === currentUtcHour;
                        return (
                          <div
                            key={h}
                            title={`${band.label} · ${String(h).padStart(
                              2,
                              '0'
                            )}:00 UTC (${
                              covered ? `${activeInBand} active` : 'Off-shift'
                            })`}
                            className={`h-6 rounded-xs transition-colors ${
                              covered
                                ? band.region === 'Always-On Bot'
                                  ? 'bg-surface border-accent ring-1 ring-accent/50 shadow-sm'
                                  : 'bg-accent/75 border border-accent/60'
                                : 'bg-inset border border-separator'
                            } ${isNow ? 'ring-1 ring-label' : ''}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Collection health: worst-first freshness ranking from existing fields */}
      <section className="space-y-3 rounded-[10px] border border-separator bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SubHeading className="text-[15px] font-semibold text-label">
            Collection health
          </SubHeading>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
            <span className="rounded-full bg-sysgreen/15 px-2 py-0.5 tabular-nums text-sysgreen">
              {healthStats.healthy} healthy
            </span>
            <span className="rounded-full bg-sysorange/15 px-2 py-0.5 tabular-nums text-sysorange">
              {healthStats.degraded} degraded
            </span>
            <span className="rounded-full bg-sysred/15 px-2 py-0.5 tabular-nums text-sysred">
              {healthStats.failing} failing
            </span>
            <span className="rounded-full bg-fill px-2 py-0.5 tabular-nums text-secondary">
              {healthStats.overdue} need attention
            </span>
          </div>
        </div>
        {healthStats.worst.length === 0 ? (
          <p className="text-[13px] text-secondary">
            All reporting sensors have polled within twice their cadence.
          </p>
        ) : (
          <ul className="divide-y divide-separator">
            {healthStats.worst.map((issue) => (
              <li
                key={issue.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]"
              >
                <span className="font-mono font-medium text-label">
                  {issue.codename}
                </span>
                <span className={`font-medium ${getHealthColor(issue.health)}`}>
                  {issue.health}
                </span>
                <span className="min-w-0 flex-1 truncate text-secondary">
                  {issue.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-tertiary">
          Overdue = last poll older than 2× the sensor cadence. Quarantined
          sensors are excluded from polling but still listed below.
        </p>
      </section>

      {/* Source Directory & Dead-Man Switch Health */}
      <section className="space-y-3">
        <div>
          <SubHeading className="text-base font-semibold text-label">
            Registered Sensors, Dead-Man Health & Trust Ledger
          </SubHeading>
          <p className="text-xs text-secondary mt-0.5">
            Live poll health, ingested counts, and reliability grades. Poll any
            feed sensor on demand or quarantine compromised sources.
          </p>
        </div>

        <div className="border border-separator rounded-[10px] bg-surface overflow-x-auto">
          <table className="w-full min-w-[640px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-separator bg-inset text-[11px] font-medium text-secondary">
                <th className="py-2.5 px-4">Codename & Feed</th>
                <th className="py-2.5 px-4 w-28">Health</th>
                <th className="py-2.5 px-4 w-28">Grade</th>
                <th className="py-2.5 px-4 text-right w-32">Ingested / Trust</th>
                <th className="py-2.5 px-4 w-24">Status</th>
                <th className="py-2.5 px-4 text-right w-44">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {nodes.map((node) => {
                const total = node.verifiedCount + node.falseCount;
                const accuracyPct =
                  total > 0
                    ? Math.round((node.verifiedCount / total) * 100)
                    : null;

                return (
                  <tr
                    key={node.id}
                    id={`sensor-row-${node.id}`}
                    tabIndex={-1}
                    className={`transition-colors focus:outline-none ${
                      highlightedSensorId === node.id
                        ? 'bg-selected'
                        : 'hover:bg-fill'
                    }`}
                  >
                    <td className="py-3 px-4 align-top">
                      <div className="font-mono font-medium text-label">
                        {node.codename}
                      </div>
                      <div className="text-[11px] text-tertiary mt-0.5">
                        {node.kind} · {node.specialty}
                      </div>
                      {node.feedUrl && (
                        <div className="text-[11px] font-mono text-tertiary mt-0.5 truncate max-w-md">
                          {node.feedUrl}
                        </div>
                      )}
                      {node.feedUrl && (
                        <div className="text-[11px] text-tertiary mt-0.5">
                          Last poll: {formatRelativeIso(node.lastPolledIso)} ·
                          every {node.pollMinutes ?? 30}m
                        </div>
                      )}
                      {node.lastError && (
                        <div className="text-[11px] text-sysred mt-1">
                          Last error: {node.lastError}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top whitespace-nowrap">
                      <div
                        className={`font-medium ${getHealthColor(node.health)}`}
                      >
                        {node.health}
                      </div>
                      <div className="text-[11px] font-mono text-tertiary mt-0.5">
                        {node.region}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <select
                        aria-label={`Reliability grade for ${node.codename}`}
                        value={node.reliability}
                        onChange={(e) =>
                          onUpdateNodeGrade(
                            node.id,
                            e.target.value as ReliabilityGrade
                          )
                        }
                        className="px-2 py-1 font-mono text-xs bg-inset border border-separator rounded-md text-label focus:border-accent focus:outline-none"
                      >
                        {(
                          ['A', 'B', 'C', 'D', 'E', 'F'] as ReliabilityGrade[]
                        ).map((g) => (
                          <option key={g} value={g}>
                            Grade {g}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums align-top">
                      <div className="text-label">
                        {node.itemsIngested} live
                      </div>
                      <div className="text-[11px] text-tertiary">
                        {accuracyPct !== null ? `${accuracyPct}%` : 'New'} ({node.verifiedCount}/{total})
                      </div>
                    </td>
                    <td
                      className={`py-3 px-4 font-medium align-top whitespace-nowrap ${getNodeStatusColor(
                        node.status
                      )}`}
                    >
                      {node.status}
                    </td>
                    <td className="py-3 px-4 text-right align-top whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {node.feedUrl && node.status !== 'Quarantined' && (
                          <button
                            type="button"
                            disabled={pollingNodeId === node.id}
                            onClick={() => handlePollClick(node.id)}
                            aria-label={`Poll ${node.codename} now`}
                            title="Poll this feed now"
                            className="p-1.5 text-secondary bg-surface hover:bg-fill border border-separator rounded-md transition-colors cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                pollingNodeId === node.id ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                        )}
                        {node.status === 'Quarantined' ? (
                          <button
                            type="button"
                            onClick={() => onUpdateNodeStatus(node.id, 'Active')}
                            className="px-2.5 py-1 text-xs font-medium text-sysgreen bg-sysgreen/15 hover:bg-sysgreen/15 border border-sysgreen/40 rounded-md transition-colors cursor-pointer"
                          >
                            Restore
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateNodeStatus(node.id, 'Quarantined')
                            }
                            className="px-2.5 py-1 text-xs font-medium text-sysred bg-sysred/10 hover:bg-sysred/15 border border-sysred/40 rounded-md transition-colors cursor-pointer"
                          >
                            Quarantine
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteNode(node.id)}
                          aria-label={`Remove ${node.codename}`}
                          className="p-1.5 text-tertiary hover:text-sysred rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
