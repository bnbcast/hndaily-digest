import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createRateLimiter, validateSafeExternalUrl } from './server/security';
import { HaoGridStore } from './server/store';
import type {
  AlertFormat,
  AlertRule,
  CredibilityScore,
  DomainFocus,
  EntityType,
  NodeKind,
  NodeStatus,
  ReliabilityGrade,
  ScaleTier,
  ShiftRegion,
  SignalCategory,
  SignalPriority,
} from './src/types';

const PORT = Number(process.env.PORT) || 3000;
const VALID_GRADES = new Set<ReliabilityGrade>(['A', 'B', 'C', 'D', 'E', 'F']);
const VALID_STATUSES = new Set<NodeStatus>(['Active', 'Probation', 'Quarantined']);
const VALID_CATEGORIES = new Set<SignalCategory>([
  'Deal',
  'Job',
  'Security',
  'AI',
  'Industry',
  'Money',
]);
const VALID_PRIORITIES = new Set<SignalPriority>(['Critical', 'High', 'Routine']);
const VALID_ALERT_FORMATS = new Set<AlertFormat>([
  'discord',
  'slack',
  'telegram',
  'email',
  'generic',
]);
const VALID_ALERT_RULES = new Set<AlertRule>([
  'critical_only',
  'verified_high',
  'dossier_match',
  'all_ingested',
  'daily_digest',
]);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const store = new HaoGridStore();
  await store.init();

  const ingestLimiter = createRateLimiter(30, 60_000);
  const pollLimiter = createRateLimiter(12, 60_000);

  // Health probe
  app.get('/api/health', (_req, res) => {
    const snap = store.getSnapshot();
    res.json({
      ok: true,
      pollerRunning: snap.poller.running,
      totalSignals: snap.signals.length,
      activeNodes: snap.nodes.filter((n) => n.status === 'Active').length,
      lastCycleIso: snap.poller.lastCycleIso,
    });
  });

  // Full workspace snapshot
  app.get('/api/state', (_req, res) => {
    res.json(store.getSnapshot());
  });

  // Live Server-Sent Events stream for real-time 24/7 UI updates
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = () => {
      res.write(`event: state\ndata: ${JSON.stringify(store.getSnapshot())}\n\n`);
    };

    sendSnapshot();
    const unsubscribe = store.subscribe(sendSnapshot);
    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // Trigger immediate live poll of all active RSS/JSON sensors
  app.post('/api/poll', async (req, res) => {
    const key = req.ip ?? 'local';
    if (!pollLimiter(key)) {
      res.status(429).json({ error: 'Poll rate limit exceeded. Wait a moment before retrying.' });
      return;
    }
    const result = await store.pollAllSensors();
    res.json({ ...result, state: store.getSnapshot() });
  });

  // Poll a single specific sensor node
  app.post('/api/nodes/:id/poll', async (req, res) => {
    const key = req.ip ?? 'local';
    if (!pollLimiter(key)) {
      res.status(429).json({ error: 'Poll rate limit exceeded.' });
      return;
    }
    const result = await store.pollSingleNode(req.params.id);
    res.status(result.ok ? 200 : 400).json({ ...result, state: store.getSnapshot() });
  });

  // Update 24/7 background poller config
  app.patch('/api/poller', async (req, res) => {
    const running = Boolean(req.body?.running);
    const intervalSeconds =
      typeof req.body?.intervalSeconds === 'number'
        ? req.body.intervalSeconds
        : undefined;
    await store.setPollerConfig(running, intervalSeconds);
    res.json(store.getSnapshot());
  });

  // Self-hosted RSSHub bridge (X/IG/Threads/FB/Reddit) — env-configured
  app.get('/api/social/bridge/status', (_req, res) => {
    res.json(store.getBridgeStatus());
  });

  app.post('/api/social/bridge/poll', async (_req, res) => {
    const results = await store.pollSocialBridge();
    res.json({ results, state: store.getSnapshot() });
  });

  // External Webhook / Bot Field Tip Ingestion Endpoint (token-protected)
  app.post('/api/ingest', async (req, res) => {
    const key = req.ip ?? 'ingest';
    if (!ingestLimiter(key)) {
      res.status(429).json({ error: 'Ingest rate limit exceeded.' });
      return;
    }

    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const headerToken =
      typeof req.headers['x-ingest-token'] === 'string'
        ? req.headers['x-ingest-token']
        : undefined;

    if (!store.verifyIngestToken(bearerToken ?? headerToken)) {
      res.status(401).json({
        error: 'Unauthorized. Provide a valid Authorization: Bearer <token> or X-Ingest-Token header.',
      });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Field "title" is required.' });
      return;
    }

    const snap = store.getSnapshot();
    const requestedNodeId =
      typeof req.body?.sourceNodeId === 'string' ? req.body.sourceNodeId : '';
    const requestedCodename =
      typeof req.body?.codename === 'string' ? req.body.codename : '';
    const matchedNode =
      snap.nodes.find((n) => n.id === requestedNodeId) ??
      snap.nodes.find(
        (n) => n.codename.toLowerCase() === requestedCodename.toLowerCase()
      ) ??
      snap.nodes.find((n) => n.kind === 'Field Informant') ??
      snap.nodes[0];

    const category = VALID_CATEGORIES.has(req.body?.category)
      ? (req.body.category as SignalCategory)
      : undefined;
    const priority = VALID_PRIORITIES.has(req.body?.priority)
      ? (req.body.priority as SignalPriority)
      : undefined;

    const result = await store.ingestSignal({
      title,
      summary:
        typeof req.body?.summary === 'string' && req.body.summary.trim()
          ? req.body.summary
          : title,
      rawEvidence:
        typeof req.body?.rawEvidence === 'string' && req.body.rawEvidence.trim()
          ? req.body.rawEvidence
          : `External webhook ingest via ${matchedNode.codename}`,
      sourceUrl:
        typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl : undefined,
      sourceNodeId: matchedNode.id,
      category,
      priority,
      region: typeof req.body?.region === 'string' ? req.body.region : undefined,
      persistImmediately: true,
    });

    res.status(result.created ? 201 : 200).json({
      ok: true,
      created: result.created,
      corroborated: result.corroborated,
      signal: result.signal,
    });
  });

  // Operator desk: log signal directly from UI
  app.post('/api/signals', async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!title || !summary) {
      res.status(400).json({ error: 'Title and summary are required.' });
      return;
    }

    const cred = Number(req.body?.credibility);
    const credibility: CredibilityScore =
      cred >= 1 && cred <= 6 ? (cred as CredibilityScore) : 3;

    const result = await store.ingestSignal({
      title,
      summary,
      rawEvidence:
        typeof req.body?.rawEvidence === 'string'
          ? req.body.rawEvidence
          : 'Operator desk entry',
      sourceUrl:
        typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl : undefined,
      sourceNodeId: String(req.body?.sourceNodeId ?? ''),
      category: VALID_CATEGORIES.has(req.body?.category)
        ? (req.body.category as SignalCategory)
        : 'Deal',
      priority: VALID_PRIORITIES.has(req.body?.priority)
        ? (req.body.priority as SignalPriority)
        : 'High',
      credibility,
      linkedDossierId:
        typeof req.body?.linkedDossierId === 'string' && req.body.linkedDossierId
          ? req.body.linkedDossierId
          : null,
      region: typeof req.body?.region === 'string' ? req.body.region : 'Global',
      persistImmediately: true,
    });

    res.status(201).json({ ...result, state: store.getSnapshot() });
  });

  app.post('/api/signals/:id/corroborate', async (req, res) => {
    const nodeId = typeof req.body?.nodeId === 'string' ? req.body.nodeId : '';
    if (!nodeId) {
      res.status(400).json({ error: 'nodeId is required.' });
      return;
    }
    const updated = await store.corroborateSignal(req.params.id, nodeId);
    if (!updated) {
      res.status(404).json({ error: 'Signal not found.' });
      return;
    }
    res.json({ signal: updated, state: store.getSnapshot() });
  });

  app.post('/api/signals/:id/verify', async (req, res) => {
    const updated = await store.verifySignal(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Signal not found.' });
      return;
    }
    res.json({ signal: updated, state: store.getSnapshot() });
  });

  app.post('/api/signals/:id/dispute', async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const updated = await store.disputeSignal(req.params.id, note);
    if (!updated) {
      res.status(404).json({ error: 'Signal not found.' });
      return;
    }
    res.json({ signal: updated, state: store.getSnapshot() });
  });

  app.patch('/api/signals/:id/dossier', async (req, res) => {
    const dossierId =
      typeof req.body?.dossierId === 'string' && req.body.dossierId
        ? req.body.dossierId
        : null;
    const updated = await store.linkSignalDossier(req.params.id, dossierId);
    if (!updated) {
      res.status(404).json({ error: 'Signal not found.' });
      return;
    }
    res.json({ signal: updated, state: store.getSnapshot() });
  });

  // Nodes CRUD (validates feedUrl against SSRF before saving)
  app.post('/api/nodes', async (req, res) => {
    const codename =
      typeof req.body?.codename === 'string' ? req.body.codename.trim() : '';
    const specialty =
      typeof req.body?.specialty === 'string' ? req.body.specialty.trim() : '';
    if (!codename || !specialty) {
      res.status(400).json({ error: 'Codename and specialty are required.' });
      return;
    }

    const feedUrlRaw =
      typeof req.body?.feedUrl === 'string' ? req.body.feedUrl.trim() : '';
    if (feedUrlRaw) {
      try {
        await validateSafeExternalUrl(feedUrlRaw);
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Feed URL failed safety validation.',
        });
        return;
      }
    }

    const reliability: ReliabilityGrade = VALID_GRADES.has(req.body?.reliability)
      ? req.body.reliability
      : 'C';

    const node = await store.addNode({
      codename,
      kind: (req.body?.kind as NodeKind) || 'Automated Sensor',
      region: (req.body?.region as ShiftRegion) || 'Always-On Bot',
      channel:
        typeof req.body?.channel === 'string' && req.body.channel.trim()
          ? req.body.channel.trim()
          : feedUrlRaw
          ? 'Custom Live Feed'
          : 'Webhook / Field Drop',
      feedUrl: feedUrlRaw || undefined,
      defaultCategory: VALID_CATEGORIES.has(req.body?.defaultCategory)
        ? (req.body.defaultCategory as SignalCategory)
        : 'Deal',
      reliability,
      verifiedCount: 0,
      falseCount: 0,
      status: 'Active',
      shiftStartUtc: Number(req.body?.shiftStartUtc ?? 0),
      shiftEndUtc: Number(req.body?.shiftEndUtc ?? 24),
      specialty,
    });

    res.status(201).json({ node, state: store.getSnapshot() });
  });

  app.patch('/api/nodes/:id', async (req, res) => {
    const status = VALID_STATUSES.has(req.body?.status)
      ? (req.body.status as NodeStatus)
      : undefined;
    const reliability = VALID_GRADES.has(req.body?.reliability)
      ? (req.body.reliability as ReliabilityGrade)
      : undefined;
    const updated = await store.updateNode(req.params.id, { status, reliability });
    if (!updated) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }
    res.json({ node: updated, state: store.getSnapshot() });
  });

  app.delete('/api/nodes/:id', async (req, res) => {
    const ok = await store.deleteNode(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }
    res.json({ ok: true, state: store.getSnapshot() });
  });

  // Dossiers
  app.post('/api/dossiers', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const summary =
      typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!name || !summary) {
      res.status(400).json({ error: 'Name and summary are required.' });
      return;
    }
    const aliases = Array.isArray(req.body?.aliases)
      ? req.body.aliases.map(String)
      : [];
    const dossier = await store.createDossier({
      name,
      type: (req.body?.type as EntityType) || 'Organization',
      region: typeof req.body?.region === 'string' ? req.body.region : 'Global',
      summary,
      aliases,
      riskLevel:
        req.body?.riskLevel === 'Priority' || req.body?.riskLevel === 'Elevated'
          ? req.body.riskLevel
          : 'Watch',
    });
    res.status(201).json({ dossier, state: store.getSnapshot() });
  });

  // Watch Keywords
  app.put('/api/keywords', async (req, res) => {
    const keywords = Array.isArray(req.body?.keywords)
      ? req.body.keywords.map(String)
      : [];
    await store.updateWatchKeywords(keywords);
    res.json(store.getSnapshot());
  });

  // Alert Channels (validates outbound webhook URL against SSRF; email needs no URL)
  app.post('/api/alerts', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const webhookUrl =
      typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
    if (!name || !webhookUrl) {
      res.status(400).json({ error: 'Channel name and webhook URL are required.' });
      return;
    }

    const format: AlertFormat = VALID_ALERT_FORMATS.has(req.body?.format)
      ? req.body.format
      : 'generic';

    if (format === 'email') {
      if (!/^\S+@\S+\.\S+$/.test(webhookUrl)) {
        res.status(400).json({ error: 'Email channel needs a valid recipient address.' });
        return;
      }
    } else {
      try {
        await validateSafeExternalUrl(webhookUrl);
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Webhook URL failed safety validation.',
        });
        return;
      }
    }

    const rule: AlertRule = VALID_ALERT_RULES.has(req.body?.rule)
      ? req.body.rule
      : 'verified_high';

    const channel = await store.addAlertChannel({
      name,
      format,
      webhookUrl,
      rule,
    });
    res.status(201).json({ channel, state: store.getSnapshot() });
  });

  app.post('/api/alerts/:id/toggle', async (req, res) => {
    const ch = await store.toggleAlertChannel(req.params.id);
    if (!ch) {
      res.status(404).json({ error: 'Alert channel not found.' });
      return;
    }
    res.json({ channel: ch, state: store.getSnapshot() });
  });

  app.post('/api/alerts/:id/test', async (req, res) => {
    const log = await store.testAlertChannel(req.params.id);
    if (!log) {
      res.status(404).json({ error: 'Alert channel not found.' });
      return;
    }
    res.json({ log, state: store.getSnapshot() });
  });

  app.delete('/api/alerts/:id', async (req, res) => {
    const ok = await store.deleteAlertChannel(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Alert channel not found.' });
      return;
    }
    res.json({ ok: true, state: store.getSnapshot() });
  });

  // Daily digest: preview exactly what the poller will send, send-now, hour config
  app.get('/api/digest/preview', (_req, res) => {
    res.json(store.getDigestPreview());
  });

  app.post('/api/digest/send-now', async (_req, res) => {
    const sent = await store.sendDigestNow();
    res.json({ sent, state: store.getSnapshot() });
  });

  // Roadmap & Planner preferences
  app.post('/api/roadmap/toggle', async (req, res) => {
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId : '';
    if (stepId) await store.toggleRoadmapStep(stepId);
    res.json(store.getSnapshot());
  });

  app.post('/api/roadmap/reset', async (_req, res) => {
    await store.resetRoadmap();
    res.json(store.getSnapshot());
  });

  app.patch('/api/planner', async (req, res) => {
    await store.updatePlannerPrefs({
      scaleTier: req.body?.scaleTier as ScaleTier | undefined,
      domainFocus: req.body?.domainFocus as DomainFocus | undefined,
    });
    if (typeof req.body?.digestHourLocal === 'number') {
      await store.setDigestHour(req.body.digestHourLocal);
    }
    res.json(store.getSnapshot());
  });

  // Mount Vite dev middleware or serve static build
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '127.0.0.1', () => {
    console.log(`[HaoGrid] Live 24/7 edge & fortune server running on http://127.0.0.1:${PORT} (localhost only)`);
  });
}

startServer().catch((err) => {
  console.error('[HaoGrid] Fatal startup error:', err);
  process.exit(1);
});
