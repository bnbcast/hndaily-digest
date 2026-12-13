import { FormEvent, useState } from 'react';
import {
  Braces,
  FolderKanban,
  Hash,
  Mail,
  MessageCircle,
  Newspaper,
  Plus,
  Radar,
  Send,
  Trash2,
} from 'lucide-react';
import {
  AlertChannel,
  AlertFormat,
  AlertRule,
  DispatchLog,
  DossierEntity,
  IntelligenceNode,
  NodeStatus,
  ReliabilityGrade,
  SignalItem,
} from '../types';
import { DossierVaultView } from './DossierVaultView';
import { NetworkNodesView } from './NetworkNodesView';
import { Switch } from './ui/Switch';

export interface DigestPreviewData {
  text: string;
  itemCount: number;
  hourLocal: number;
  channels: number;
}

interface StackPlannerViewProps {
  digestHourLocal: number;
  alertChannels: AlertChannel[];
  dispatchLogs: DispatchLog[];
  onChangeDigestHour: (hour: number) => void;
  onLoadDigestPreview: () => Promise<DigestPreviewData>;
  onSendDigestNow: () => Promise<number>;
  onAddAlertChannel: (payload: {
    name: string;
    format: AlertFormat;
    webhookUrl: string;
    rule: AlertRule;
  }) => Promise<void>;
  onToggleAlertChannel: (id: string) => void;
  onTestAlertChannel: (id: string) => Promise<void>;
  onDeleteAlertChannel: (id: string) => void;
  dossiers: DossierEntity[];
  signals: SignalItem[];
  onCreateDossier: (
    dossier: Omit<DossierEntity, 'id' | 'updatedAtIso' | 'relatedEntityIds'>
  ) => void;
  onJumpToSignals: () => void;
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
}


const RULE_LABELS: Record<AlertRule, string> = {
  critical_only: 'Critical signals only',
  verified_high: 'Verified High & Critical signals',
  dossier_match: 'Signals linked to a dossier',
  all_ingested: 'Every new signal',
  daily_digest: 'Daily digest (once a day)',
  edge_matches: 'Edge / watch-keyword hits',
};

const FORMAT_LABELS: Record<AlertFormat, string> = {
  discord: 'Discord',
  slack: 'Slack',
  telegram: 'Telegram',
  email: 'Email',
  generic: 'Webhook',
};

interface ChannelPreset {
  format: AlertFormat;
  label: string;
  icon: typeof Send;
  nameHint: string;
  destinationLabel: string;
  placeholder: string;
  steps: string;
}

const PRESETS: ChannelPreset[] = [
  {
    format: 'discord',
    label: 'Discord',
    icon: MessageCircle,
    nameHint: 'Ops Discord',
    destinationLabel: 'Discord webhook URL',
    placeholder: 'https://discord.com/api/webhooks/…',
    steps:
      'In Discord: Server Settings → Integrations → Webhooks → New Webhook → pick the channel → Copy Webhook URL → paste it below.',
  },
  {
    format: 'telegram',
    label: 'Telegram',
    icon: Send,
    nameHint: 'Telegram alerts',
    destinationLabel: 'Telegram sendMessage URL',
    placeholder:
      'https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<CHAT_ID>',
    steps:
      '1) Message @BotFather → /newbot → copy the token. 2) Send your bot any message. 3) Open https://api.telegram.org/bot<TOKEN>/getUpdates and copy chat.id. Paste the full sendMessage URL below.',
  },
  {
    format: 'slack',
    label: 'Slack',
    icon: Hash,
    nameHint: 'Ops Slack',
    destinationLabel: 'Slack webhook URL',
    placeholder: 'https://hooks.slack.com/services/…',
    steps:
      'In Slack: open api.slack.com/apps → Create New App → Incoming Webhooks → Add New Webhook to Workspace → copy the URL.',
  },
  {
    format: 'email',
    label: 'Email',
    icon: Mail,
    nameHint: 'Email digest',
    destinationLabel: 'Email address',
    placeholder: 'you@example.com',
    steps:
      'Email uses Resend (free at resend.com) — the server needs RESEND_API_KEY in .env. Best paired with the Daily digest rule below.',
  },
  {
    format: 'generic',
    label: 'Webhook',
    icon: Braces,
    nameHint: 'My webhook',
    destinationLabel: 'HTTPS endpoint URL',
    placeholder: 'https://your-endpoint.example/hook',
    steps:
      'Any HTTPS endpoint that accepts a JSON POST. You receive the signal object plus a ready-made composedText field.',
  },
];

function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StackPlannerView({
  digestHourLocal,
  alertChannels,
  dispatchLogs,
  onChangeDigestHour,
  onLoadDigestPreview,
  onSendDigestNow,
  onAddAlertChannel,
  onToggleAlertChannel,
  onTestAlertChannel,
  onDeleteAlertChannel,
  dossiers,
  signals,
  onCreateDossier,
  onJumpToSignals,
  nodes,
  ingestInfo,
  onAddNode,
  onPollNode,
  onUpdateNodeStatus,
  onUpdateNodeGrade,
  onDeleteNode,
  onTestWebhookIngest,
}: StackPlannerViewProps) {
  const [chName, setChName] = useState('');
  const [chFormat, setChFormat] = useState<AlertFormat>('discord');
  const [chWebhookUrl, setChWebhookUrl] = useState('');
  const [chRule, setChRule] = useState<AlertRule>('verified_high');
  const [savingChannel, setSavingChannel] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<DigestPreviewData | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [digestNote, setDigestNote] = useState<string | null>(null);

  const preset = PRESETS.find((p) => p.format === chFormat) ?? PRESETS[0];
  const digestChannels = alertChannels.filter(
    (c) => c.enabled && c.rule === 'daily_digest'
  ).length;

  const pickPreset = (next: ChannelPreset) => {
    setChFormat(next.format);
    if (!chName.trim()) setChName(next.nameHint);
    if (next.format !== 'email' && chRule === 'daily_digest')
      setChRule('verified_high');
  };


  const handleAddChannel = async (e: FormEvent) => {
    e.preventDefault();
    if (!chName.trim() || !chWebhookUrl.trim()) return;
    setSavingChannel(true);
    try {
      await onAddAlertChannel({
        name: chName.trim(),
        format: chFormat,
        webhookUrl: chWebhookUrl.trim(),
        rule: chRule,
      });
      setChName('');
      setChWebhookUrl('');
    } catch {
      // App-level toast explains validation failures
    } finally {
      setSavingChannel(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      await onTestAlertChannel(id);
    } finally {
      setTestingId(null);
    }
  };

  const handlePreview = async () => {
    setPreviewBusy(true);
    setDigestNote(null);
    try {
      setPreview(await onLoadDigestPreview());
    } catch {
      setDigestNote('Could not load the digest preview.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleSendNow = async () => {
    setSendingDigest(true);
    setDigestNote(null);
    try {
      const sent = await onSendDigestNow();
      setDigestNote(
        sent > 0
          ? `Digest sent to ${sent} channel${sent === 1 ? '' : 's'}.`
          : 'No enabled daily-digest channels — add one above with the “Daily digest” rule.'
      );
    } catch {
      setDigestNote('Send failed — check the delivery log below.');
    } finally {
      setSendingDigest(false);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="space-y-1.5">
        <h1 className="text-[26px] leading-8 font-bold text-label">
          Alerts, plug &amp; play
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-secondary">
          Connect Discord, Telegram, Slack, or email in about a minute.
          Matching signals post automatically — Disputed signals are never
          sent, no matter the rule.
        </p>
      </div>

      {/* Step 1 — pick a service and paste its address */}
      <section className="space-y-3">
        <h2 className="text-[17px] font-semibold text-label">
          1 · Connect a channel
        </h2>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a service">
          {PRESETS.map((p) => {
            const Icon = p.icon;
            const active = chFormat === p.format;
            return (
              <button
                key={p.format}
                type="button"
                aria-pressed={active}
                onClick={() => pickPreset(p)}
                className={`inline-flex items-center gap-2 rounded-[10px] px-3.5 py-2.5 text-[13px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent text-white shadow-sm'
                    : 'bg-surface text-secondary border border-separator hover:text-label'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {p.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleAddChannel}
          className="space-y-4 rounded-[10px] border border-separator bg-surface p-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="alt-name" className="block text-[13px] font-medium text-label">
                Name it anything
              </label>
              <input
                id="alt-name"
                type="text"
                required
                value={chName}
                onChange={(e) => setChName(e.target.value)}
                placeholder={preset.nameHint}
                className="w-full rounded-[10px] border border-separator bg-input px-3 py-2 text-[13px] text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="alt-rule" className="block text-[13px] font-medium text-label">
                Send when…
              </label>
              <select
                id="alt-rule"
                value={chRule}
                onChange={(e) => setChRule(e.target.value as AlertRule)}
                className="w-full cursor-pointer rounded-[10px] border border-separator bg-input px-3 py-2 text-[13px] text-label focus:border-accent focus:outline-none"
              >
                <option value="verified_high">Verified, High or Critical (recommended)</option>
                <option value="critical_only">Critical only</option>
                <option value="edge_matches">Edge / watch-keyword hits</option>
                <option value="dossier_match">Signal linked to a dossier</option>
                <option value="all_ingested">Every new signal</option>
                <option value="daily_digest">Once a day, as a digest</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="alt-url" className="block text-[13px] font-medium text-label">
              {preset.destinationLabel}
            </label>
            <input
              id="alt-url"
              type={chFormat === 'email' ? 'email' : 'text'}
              required
              value={chWebhookUrl}
              onChange={(e) => setChWebhookUrl(e.target.value)}
              placeholder={preset.placeholder}
              className="w-full rounded-[10px] border border-separator bg-input px-3 py-2 font-mono text-[13px] text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
            />
            <p className="text-xs leading-relaxed text-tertiary">{preset.steps}</p>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={savingChannel}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} />
              {savingChannel ? 'Connecting…' : `Connect ${preset.label}`}
            </button>
          </div>
        </form>
      </section>

      {/* Step 2 — your channels */}
      <section className="space-y-3">
        <h2 className="text-[17px] font-semibold text-label">2 · Your channels</h2>
        {alertChannels.length === 0 ? (
          <div className="rounded-[10px] border border-separator bg-surface p-5 text-[13px] leading-relaxed text-secondary">
            Nothing connected yet. Pick a service above (Discord is the
            fastest), paste its webhook URL, and hit Connect — then use
            “Send test” to verify it works.
          </div>
        ) : (
          <div className="divide-y divide-separator rounded-[10px] border border-separator bg-surface">
            {alertChannels.map((ch) => (
              <div
                key={ch.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-label">
                      {ch.name}
                    </span>
                    <span className="rounded-full bg-fill px-2 py-0.5 text-[11px] font-medium text-secondary">
                      {FORMAT_LABELS[ch.format] ?? ch.format}
                    </span>
                    <span className="text-xs text-tertiary">
                      {RULE_LABELS[ch.rule]}
                    </span>
                  </div>
                  <div className="max-w-xl truncate font-mono text-[11px] text-tertiary">
                    {ch.webhookUrl}
                    {ch.lastStatus ? ` · ${ch.lastStatus}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    disabled={testingId === ch.id}
                    aria-label={`Send test to ${ch.name}`}
                    onClick={() => handleTest(ch.id)}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-fill px-2.5 py-1.5 text-xs font-medium text-label transition-colors hover:bg-fill2 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="h-3 w-3" />
                    {testingId === ch.id ? 'Testing…' : 'Send test'}
                  </button>
                  <span className="flex items-center gap-2">
                    <Switch
                      checked={ch.enabled}
                      onChange={() => onToggleAlertChannel(ch.id)}
                      label={`Toggle ${ch.name}`}
                    />
                    <span
                      className={`w-12 text-xs font-medium ${
                        ch.enabled ? 'text-sysgreen' : 'text-secondary'
                      }`}
                    >
                      {ch.enabled ? 'On' : 'Paused'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteAlertChannel(ch.id)}
                    aria-label={`Disconnect ${ch.name}`}
                    className="cursor-pointer p-1.5 text-tertiary transition-colors hover:text-sysred"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Daily digest */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-[17px] font-semibold text-label">
          <Newspaper className="h-5 w-5 text-accent" />
          Daily digest
        </h2>
        <div className="space-y-4 rounded-[10px] border border-separator bg-surface p-5">
          <p className="text-[13px] leading-relaxed text-secondary">
            One briefing a day with the last 24 hours of signals (edge hits
            first). It goes to channels above whose rule is “Once a day, as a
            digest”
            {digestChannels > 0
              ? ` — ${digestChannels} ready.`
              : ' — none yet.'}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="digest-hour" className="text-[13px] font-medium text-label">
              Send at
            </label>
            <select
              id="digest-hour"
              value={digestHourLocal}
              onChange={(e) => onChangeDigestHour(Number(e.target.value))}
              className="cursor-pointer rounded-[10px] border border-separator bg-input px-2.5 py-1.5 text-[13px] tabular-nums text-label focus:border-accent focus:outline-none"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
            <span className="text-xs text-tertiary">server local time</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePreview}
              disabled={previewBusy}
              className="rounded-[10px] bg-fill px-3.5 py-2 text-[13px] font-medium text-label transition-colors hover:bg-fill2 disabled:opacity-50 cursor-pointer"
            >
              {previewBusy ? 'Loading…' : 'Preview today’s digest'}
            </button>
            <button
              type="button"
              onClick={handleSendNow}
              disabled={sendingDigest}
              className="rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              {sendingDigest ? 'Sending…' : 'Send now'}
            </button>
            {digestNote && (
              <span role="status" className="text-[13px] text-secondary">
                {digestNote}
              </span>
            )}
          </div>
          {preview && (
            <div className="space-y-2">
              <p className="text-xs tabular-nums text-tertiary">
                {preview.itemCount} signals · {preview.channels} digest
                channel{preview.channels === 1 ? '' : 's'} · scheduled{' '}
                {String(preview.hourLocal).padStart(2, '0')}:00
              </p>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-[10px] border border-separator bg-inset p-4 font-mono text-[12px] leading-relaxed text-secondary">
                {preview.text}
              </pre>
            </div>
          )}
        </div>
      </section>

      {/* Recent deliveries */}
      {dispatchLogs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-[17px] font-semibold text-label">Recent deliveries</h2>
          <div className="divide-y divide-separator rounded-[10px] border border-separator bg-inset px-4">
            {dispatchLogs.slice(0, 5).map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between gap-3 py-2 text-xs"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-secondary">
                  <span className="text-tertiary">
                    {formatLogTime(log.timestampIso)}{' '}
                  </span>
                  {log.channelName} ← {log.signalId}: {log.signalTitle}
                </span>
                <span
                  className={`shrink-0 font-medium ${
                    log.ok ? 'text-sysgreen' : 'text-sysred'
                  }`}
                >
                  {log.detail}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Dossier vault (merged in from its old standalone page) */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-[17px] font-semibold text-label">
          <FolderKanban className="h-5 w-5 text-accent" />
          Dossier vault
        </h2>
        <p className="max-w-2xl text-[13px] leading-relaxed text-secondary">
          Persistent entities behind your signals — aliases, relationships,
          and the evidence linked to each. Signals auto-link by keyword
          match; rules like “dossier match” and “edge hits” above use these.
        </p>
        <DossierVaultView
          variant="embed"
          dossiers={dossiers}
          signals={signals}
          onCreateDossier={onCreateDossier}
          onJumpToSignals={onJumpToSignals}
        />
      </section>

      {/* Sensors & webhooks (merged in from its old standalone page) */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-[17px] font-semibold text-label">
          <Radar className="h-5 w-5 text-accent" />
          Sensors &amp; webhooks
        </h2>
        <p className="max-w-2xl text-[13px] leading-relaxed text-secondary">
          The feeds and field tipsters that bring signals in. Add any public
          RSS/JSON feed, watch sensor health, or copy the webhook snippet to
          let bots and teammates drop tips straight into the Signal Desk.
        </p>
        <NetworkNodesView
          variant="embed"
          nodes={nodes}
          ingestInfo={ingestInfo}
          onAddNode={onAddNode}
          onPollNode={onPollNode}
          onUpdateNodeStatus={onUpdateNodeStatus}
          onUpdateNodeGrade={onUpdateNodeGrade}
          onDeleteNode={onDeleteNode}
          onTestWebhookIngest={onTestWebhookIngest}
        />
      </section>

    </div>
  );
}
