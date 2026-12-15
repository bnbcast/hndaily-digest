import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AlertChannel,
  AlertFormat,
  AlertRule,
  CredibilityScore,
  DispatchLog,
  DomainFocus,
  DossierEntity,
  IntelligenceNode,
  NodeStatus,
  PollerState,
  ReliabilityGrade,
  ScaleTier,
  SignalCategory,
  SignalItem,
  SignalPriority,
  WorkspaceSnapshot,
} from '../src/types';
import {
  buildDigestPayload,
  composeDigestEmailHtml,
  composeDigestText,
  composePostText,
  selectDigestSignals,
  splitIntoChunks,
} from './composer';
import type { DigestPayload } from './composer';
import { sweepAutoTriage } from './autoTriage';
import { parseFeedPayload } from './feedParser';
import {
  DEFAULT_WATCH_KEYWORDS,
  PACK_VERSION,
  buildDefaultNodes,
  isRadarFeedUrl,
} from './sensorPack';
import {
  safeFetchExternal,
  sanitizeHttpUrl,
  sanitizePlainText,
} from './security';
import {
  bridgeFetchText,
  getBridgeConfig,
  type BridgeRoute,
} from './socialBridge';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.resolve(DATA_DIR, 'hao-grid-state.json');
const MAX_SIGNALS = 1000;
const MAX_DISPATCH_LOGS = 60;
/** Local hour (24h clock) at which the daily briefing goes out. */
const DIGEST_HOUR_LOCAL = Number(process.env.DIGEST_HOUR_LOCAL) || 7;
/** Per-message character budget for Discord; Slack and Telegram allow more. */
const MAX_MESSAGE_CHARS = 1800;
const MAX_DIGEST_CHUNKS = 3;
/** Most sensors polled at once, so a cycle is not one burst of ~60 requests. */
const POLL_CONCURRENCY = 6;
/** Watch list shipped with sensor pack 1, kept only to recognise it on upgrade. */
const PACK_V1_WATCH_KEYWORDS = [
  'student discount', 'free credits', 'free tier', 'coupon', 'cashback',
  'promo code', 'hiring', 'layoff', 'salary', 'bug bounty', 'CVE',
  'zero-day', 'grant', 'airdrop', 'startup credits', 'AI model',
  'open source', 'tariff', 'supply chain', 'earnings',
];

interface StoredData {
  completedStepIds: string[];
  nodes: IntelligenceNode[];
  signals: SignalItem[];
  dossiers: DossierEntity[];
  alertChannels: AlertChannel[];
  dispatchLogs: DispatchLog[];
  watchKeywords: string[];
  scaleTier: ScaleTier;
  domainFocus: DomainFocus;
  signalCounter: number;
  pollerRunning: boolean;
  pollIntervalSeconds: number;
  sensorPackVersion: number;
  lastDigestLocalDate: string | null;
  digestHourLocal: number;
  lastDigestAttempt: { date: string; count: number } | null;
}

const DEFAULT_NODES: IntelligenceNode[] = [
  // --- Jobs & Career ---
  {
    id: 'node-jobs-wwr',
    codename: 'Jobs-WWR-Remote',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'WeWorkRemotely Programming RSS',
    feedUrl: 'https://weworkremotely.com/categories/remote-programming-jobs.rss',
    defaultCategory: 'Job',
    reliability: 'A',
    verifiedCount: 14,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Fresh remote programming & tech job openings',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-jobs-remoteok',
    codename: 'Jobs-RemoteOK-Stream',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'RemoteOK Live JSON API',
    feedUrl: 'https://remoteok.com/api',
    defaultCategory: 'Job',
    reliability: 'A',
    verifiedCount: 21,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Global remote jobs with salary ranges, updated hourly',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-jobs-hnrss',
    codename: 'Jobs-HN-Feed',
    kind: 'Automated Sensor',
    region: 'Always-On Bot',
    channel: 'HN Jobs RSS',
    feedUrl: 'https://hnrss.org/jobs',
    defaultCategory: 'Job',
    reliability: 'B',
    verifiedCount: 9,
    falseCount: 1,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Startup & tech job posts surfacing on Hacker News',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  // --- AI & Tools ---
  {
    id: 'node-ai-producthunt',
    codename: 'AI-ProductHunt-Launches',
    kind: 'Automated Sensor',
    region: 'Always-On Bot',
    channel: 'Product Hunt RSS',
    feedUrl: 'https://www.producthunt.com/feed',
    defaultCategory: 'AI',
    reliability: 'B',
    verifiedCount: 17,
    falseCount: 2,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'New tool & AI product launches — early free-tier and credit signals',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-ai-verge',
    codename: 'AI-Verge-Desk',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'The Verge AI RSS',
    feedUrl: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    defaultCategory: 'AI',
    reliability: 'B',
    verifiedCount: 12,
    falseCount: 1,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'AI model releases, policy shifts and industry moves',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  // --- Money & Markets ---
  {
    id: 'node-money-tc',
    codename: 'Market-TechCrunch-Wire',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'TechCrunch RSS',
    feedUrl: 'https://techcrunch.com/feed/',
    defaultCategory: 'Money',
    reliability: 'B',
    verifiedCount: 15,
    falseCount: 2,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Funding rounds, acquisitions and startup economy shifts',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-money-cnbc',
    codename: 'Money-CNBC-TopNews',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'CNBC Top News RSS',
    feedUrl:
      'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
    defaultCategory: 'Money',
    reliability: 'A',
    verifiedCount: 19,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Macro market moves, earnings and economic policy',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-money-hn',
    codename: 'HN-Frontpage-Pulse',
    kind: 'Automated Sensor',
    region: 'Always-On Bot',
    channel: 'Hacker News Live JSON API',
    feedUrl:
      'https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=6',
    defaultCategory: 'Money',
    reliability: 'B',
    verifiedCount: 15,
    falseCount: 2,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Front-page tech & business signals trending right now',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  // --- Security & Bounty ---
  {
    id: 'node-sec-thn',
    codename: 'Sec-HackerNews-Wire',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'The Hacker News RSS',
    feedUrl: 'https://feeds.feedburner.com/TheHackersNews',
    defaultCategory: 'Security',
    reliability: 'A',
    verifiedCount: 13,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'CVEs, breaches, bug bounty programs & security research economy',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-sec-bc',
    codename: 'Sec-BleepingComputer',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'BleepingComputer RSS',
    feedUrl: 'https://www.bleepingcomputer.com/feed/',
    defaultCategory: 'Security',
    reliability: 'A',
    verifiedCount: 11,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Live breach reporting, patches and disclosure timelines',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  // --- Industry Pulse ---
  {
    id: 'node-ind-food',
    codename: 'Ind-FoodDive',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'Food Dive RSS',
    feedUrl: 'https://www.fooddive.com/feeds/news/',
    defaultCategory: 'Industry',
    reliability: 'A',
    verifiedCount: 8,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'F&B sector: restaurant chains, food manufacturing, retail menus',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-ind-mfg',
    codename: 'Ind-ManufacturingDive',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'Manufacturing Dive RSS',
    feedUrl: 'https://www.manufacturingdive.com/feeds/news/',
    defaultCategory: 'Industry',
    reliability: 'A',
    verifiedCount: 7,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Manufacturing trends, factory economics and industrial policy',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-ind-retail',
    codename: 'Ind-RetailDive',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'Retail Dive RSS',
    feedUrl: 'https://www.retaildive.com/feeds/news/',
    defaultCategory: 'Industry',
    reliability: 'A',
    verifiedCount: 7,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Retail sector strategy, pricing wars and consumer shifts',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  {
    id: 'node-ind-supply',
    codename: 'Ind-SupplyChainDive',
    kind: 'Open Registry',
    region: 'Always-On Bot',
    channel: 'Supply Chain Dive RSS',
    feedUrl: 'https://www.supplychaindive.com/feeds/news/',
    defaultCategory: 'Industry',
    reliability: 'A',
    verifiedCount: 6,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Logistics, freight and supply-chain disruption economics',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
  // --- Human & Bot Tip Desk ---
  {
    id: 'node-field-desk',
    codename: 'Field-Desk',
    kind: 'Field Informant',
    region: 'Always-On Bot',
    channel: 'POST /api/ingest Webhook',
    defaultCategory: 'Deal',
    reliability: 'B',
    verifiedCount: 9,
    falseCount: 1,
    status: 'Active',
    health: 'Manual',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: 'Manual & bot-submitted tips: deals, promos, student discounts, edges',
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
  },
];

const DEFAULT_DOSSIERS: DossierEntity[] = [
  {
    id: 'dos-deals-credits',
    name: 'Deals, Discounts & Free Credits',
    type: 'Topic',
    region: 'Global',
    summary:
      'Tracks flash deals, student discounts, promo codes, cashback offers and startup free-credit programs across every sector.',
    aliases: [
      'discount', 'coupon', 'promo', 'cashback', 'free tier', 'free credits',
      'student', 'sale', 'voucher', 'deal', 'giveaway',
    ],
    relatedEntityIds: ['dos-ai-tools'],
    riskLevel: 'Priority',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-jobs-career',
    name: 'Jobs & Career Moves',
    type: 'Topic',
    region: 'Global',
    summary:
      'Auto-tracks remote job openings, high-salary listings, hiring surges, layoffs and career-edge programs.',
    aliases: ['hiring', 'remote job', 'internship', 'salary', 'layoff', 'job opening', 'recruiter', 'resume'],
    relatedEntityIds: ['dos-money-markets'],
    riskLevel: 'Priority',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-ai-tools',
    name: 'AI Models, Tools & Free Tiers',
    type: 'Organization',
    region: 'Global Tech',
    summary:
      'Tracks AI model releases, new developer tools, API price drops and free-tier openings that give an early-adopter edge.',
    aliases: ['AI', 'LLM', 'OpenAI', 'Google', 'Anthropic', 'Gemini', 'Claude', 'NVIDIA', 'model', 'API', 'credits'],
    relatedEntityIds: ['dos-security-bounties'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-security-bounties',
    name: 'Security, CVEs & Bug Bounties',
    type: 'Topic',
    region: 'Global',
    summary:
      'Monitors CVE disclosures, breach reporting and bug-bounty program news — the legitimate security economy.',
    aliases: ['CVE', 'vulnerability', 'zero-day', 'bounty', 'breach', 'ransomware', 'patch', 'disclosure'],
    relatedEntityIds: ['dos-ai-tools'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-money-markets',
    name: 'Money & Market Moves',
    type: 'Topic',
    region: 'Global',
    summary:
      'Macro economics, funding rounds, acquisitions and market shifts that change where wealth is flowing.',
    aliases: ['funding', 'acquisition', 'IPO', 'earnings', 'market', 'stocks', 'tariff', 'inflation'],
    relatedEntityIds: ['dos-jobs-career'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-fnb-retail',
    name: 'F&B & Retail Industry',
    type: 'Facility',
    region: 'Global',
    summary:
      'Food & beverage and retail sector pulse: chains, franchises, pricing moves and consumer trends that signal deal ecosystems.',
    aliases: ['restaurant', 'food', 'QSR', 'retail', 'franchise', 'grocery', 'menu', 'coffee'],
    relatedEntityIds: ['dos-mfg-supply'],
    riskLevel: 'Watch',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-mfg-supply',
    name: 'Manufacturing & Supply Chain',
    type: 'Topic',
    region: 'Global',
    summary:
      'Factory economics, industrial policy, logistics and supply-chain disruption news across manufacturing sectors.',
    aliases: ['factory', 'manufacturing', 'semiconductor', 'logistics', 'shipping', 'supply chain', 'warehouse'],
    relatedEntityIds: ['dos-money-markets'],
    riskLevel: 'Watch',
    updatedAtIso: new Date().toISOString(),
  },
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'have', 'been', 'will',
  'into', 'over', 'after', 'about', 'under', 'near', 'more', 'than', 'were',
  'what', 'when', 'where', 'which', 'while', 'your', 'their', 'there', 'they',
  'news', 'report', 'reports', 'update', 'alert', 'live', 'today', '2026', '2025',
]);

function extractKeywords(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return new Set(tokens);
}

function computeContentHash(title: string, externalId?: string): string {
  const normalized = `${title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}::${(externalId ?? '').trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/** Whole-word match with an optional plural, so "grant" never fires on "immigrant". */
function keywordRegex(term: string): RegExp {
  if (!term.trim()) return /$^/;
  const escaped = term.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}(?:s|es)?\\b`, 'i');
}

/** Run async work over items with at most `limit` in flight at once. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await fn(items[index]);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

export class HaoGridStore {
  private data: StoredData;
  private pollerTimer: NodeJS.Timeout | null = null;
  private isPollingNow = false;
  private lastCycleIso: string | null = null;
  private nextCycleIso: string | null = null;
  private totalCycles = 0;
  private listeners = new Set<() => void>();
  private writeChain: Promise<void> = Promise.resolve();
  private readonly activeIngestToken: string;
  private readonly tokenConfiguredViaEnv: boolean;

  constructor() {
    const envToken = process.env.INGEST_WEBHOOK_TOKEN?.trim();
    this.tokenConfiguredViaEnv = Boolean(envToken);
    this.activeIngestToken =
      envToken || crypto.randomBytes(20).toString('hex');

    this.data = {
      completedStepIds: ['phase-1-scope', 'phase-1-intake'],
      nodes: buildDefaultNodes(),
      signals: [],
      dossiers: structuredClone(DEFAULT_DOSSIERS),
      alertChannels: [],
      dispatchLogs: [],
      watchKeywords: [...DEFAULT_WATCH_KEYWORDS],
      scaleTier: 'guild',
      domainFocus: 'market',
      signalCounter: 1000,
      pollerRunning: true,
      pollIntervalSeconds: 300, // 5 minutes
      sensorPackVersion: PACK_VERSION,
      lastDigestLocalDate: null,
      digestHourLocal: DIGEST_HOUR_LOCAL,
      lastDigestAttempt: null,
    };
  }

  async init(): Promise<void> {
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      const raw = await fs.readFile(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredData>;
      if (parsed && Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        this.data = {
          ...this.data,
          ...parsed,
          nodes: parsed.nodes,
          signals: Array.isArray(parsed.signals) ? parsed.signals : [],
          dossiers:
            Array.isArray(parsed.dossiers) && parsed.dossiers.length > 0
              ? parsed.dossiers
              : structuredClone(DEFAULT_DOSSIERS),
          alertChannels: Array.isArray(parsed.alertChannels)
            ? parsed.alertChannels
            : [],
          dispatchLogs: Array.isArray(parsed.dispatchLogs)
            ? parsed.dispatchLogs
            : [],
          watchKeywords: Array.isArray(parsed.watchKeywords)
            ? parsed.watchKeywords
            : this.data.watchKeywords,
          completedStepIds: Array.isArray(parsed.completedStepIds)
            ? parsed.completedStepIds
            : [],
          sensorPackVersion:
            typeof parsed.sensorPackVersion === 'number' ? parsed.sensorPackVersion : 1,
          digestHourLocal:
            typeof parsed.digestHourLocal === 'number' &&
            parsed.digestHourLocal >= 0 &&
            parsed.digestHourLocal <= 23
              ? parsed.digestHourLocal
              : DIGEST_HOUR_LOCAL,
        };

        this.applyPackMigration();
      }
    } catch {
      await this.persist();
    }

    // Self-hosted RSSHub bridge nodes (X/IG/Threads/FB/Reddit) from env config
    await this.ensureBridgeNodes();

    if (this.data.pollerRunning) {
      this.startScheduler();
    }

    // Run an immediate live poll on boot if empty or stale
    void this.pollAllSensors();
  }

  /**
   * Bring a saved state file up to the current sensor pack: add defaults it
   * does not have yet and refresh cadence flags on the ones it does. Sensors
   * that already exist keep their history.
   */
  private applyPackMigration(): void {
    const savedVersion = this.data.sensorPackVersion;
    if (savedVersion >= PACK_VERSION) return;

    if (savedVersion < 2) {
      // Pack 1 shipped invented track records; every count starts from zero.
      for (const node of this.data.nodes) {
        node.verifiedCount = 0;
        node.falseCount = 0;
      }
      const sameList =
        this.data.watchKeywords.length === PACK_V1_WATCH_KEYWORDS.length &&
        this.data.watchKeywords.every((kw, i) => kw === PACK_V1_WATCH_KEYWORDS[i]);
      if (sameList) this.data.watchKeywords = [...DEFAULT_WATCH_KEYWORDS];
    }

    const knownDefaults = buildDefaultNodes();
    const existingIds = new Set(this.data.nodes.map((n) => n.id));
    this.data.nodes = [
      ...this.data.nodes,
      ...knownDefaults.filter((n) => !existingIds.has(n.id)),
    ];
    for (const defaults of knownDefaults) {
      const node = this.data.nodes.find((n) => n.id === defaults.id);
      if (node) {
        node.pollMinutes = defaults.pollMinutes;
        node.edgeRadar = defaults.edgeRadar;
        if (defaults.feedUrl) node.feedUrl = defaults.feedUrl;
        node.channel = defaults.channel;
      }
    }

    const dossierIds = new Set(this.data.dossiers.map((d) => d.id));
    for (const dossier of DEFAULT_DOSSIERS) {
      if (!dossierIds.has(dossier.id)) this.data.dossiers.push(dossier);
    }

    this.data.sensorPackVersion = PACK_VERSION;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore broken SSE listener
      }
    }
  }

  private persist(): Promise<void> {
    this.writeChain = this.writeChain
      .then(async () => {
        const tmpPath = `${DATA_FILE}.tmp`;
        await fs.writeFile(tmpPath, JSON.stringify(this.data, null, 2), 'utf8');
        await fs.rename(tmpPath, DATA_FILE);
      })
      .catch((err) => {
        console.error('[HaoGrid] Failed to persist state:', err);
      });
    return this.writeChain;
  }

  verifyIngestToken(candidate: string | undefined): boolean {
    if (!candidate) return false;
    const a = Buffer.from(candidate.trim(), 'utf8');
    const b = Buffer.from(this.activeIngestToken, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  getSnapshot(): WorkspaceSnapshot {
    const poller: PollerState = {
      running: this.data.pollerRunning,
      intervalSeconds: this.data.pollIntervalSeconds,
      lastCycleIso: this.lastCycleIso,
      nextCycleIso: this.nextCycleIso,
      totalCycles: this.totalCycles,
      isPollingNow: this.isPollingNow,
    };

    return {
      completedStepIds: this.data.completedStepIds,
      nodes: this.data.nodes,
      signals: this.data.signals,
      dossiers: this.data.dossiers,
      alertChannels: this.data.alertChannels,
      dispatchLogs: this.data.dispatchLogs,
      watchKeywords: this.data.watchKeywords,
      scaleTier: this.data.scaleTier,
      domainFocus: this.data.domainFocus,
      digestHourLocal: this.data.digestHourLocal ?? DIGEST_HOUR_LOCAL,
      poller,
      ingestEndpointInfo: {
        tokenConfiguredViaEnv: this.tokenConfiguredViaEnv,
        activeToken: this.activeIngestToken,
        ingestPath: '/api/ingest',
      },
    };
  }

  private startScheduler(): void {
    if (this.pollerTimer) clearInterval(this.pollerTimer);
    const ms = Math.max(60, this.data.pollIntervalSeconds) * 1000;
    this.nextCycleIso = new Date(Date.now() + ms).toISOString();
    this.pollerTimer = setInterval(() => {
      this.nextCycleIso = new Date(Date.now() + ms).toISOString();
      void this.pollAllSensors();
    }, ms);
  }

  async setPollerConfig(running: boolean, intervalSeconds?: number): Promise<void> {
    this.data.pollerRunning = running;
    if (intervalSeconds && intervalSeconds >= 60 && intervalSeconds <= 3600) {
      this.data.pollIntervalSeconds = Math.round(intervalSeconds);
    }
    if (running) {
      this.startScheduler();
    } else {
      if (this.pollerTimer) {
        clearInterval(this.pollerTimer);
        this.pollerTimer = null;
      }
      this.nextCycleIso = null;
    }
    await this.persist();
    this.notify();
  }

  private matchDossier(text: string): { dossierId: string | null; matched: string[] } {
    const lower = text.toLowerCase();
    let bestDossierId: string | null = null;
    let bestHits: string[] = [];

    for (const dossier of this.data.dossiers) {
      const terms = [dossier.name, ...dossier.aliases].filter(
        (t) => t.trim().length >= 2
      );
      const hits: string[] = [];
      for (const term of terms) {
        const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${escaped}\\b`, 'i');
        if (regex.test(lower)) {
          hits.push(term);
        }
      }
      if (hits.length > bestHits.length) {
        bestHits = hits;
        bestDossierId = dossier.id;
      }
    }

    // Also capture global watch keyword hits
    for (const kw of this.data.watchKeywords) {
      if (!bestHits.includes(kw) && keywordRegex(kw).test(lower)) {
        bestHits.push(kw);
      }
    }

    return { dossierId: bestDossierId, matched: bestHits.slice(0, 5) };
  }

  /** First watch keyword present in already-lowercased text, or null. */
  private firstWatchKeywordHit(lowerText: string): string | null {
    for (const kw of this.data.watchKeywords) {
      if (kw.trim() && keywordRegex(kw).test(lowerText)) return kw;
    }
    return null;
  }

  /** True when the signal is an edge hit (radar, watch keyword, or dossier-alias match). */
  private isEdgeMatch(signal: SignalItem): boolean {
    return Boolean(signal.edgeMatch) || (signal.autoMatchedKeywords?.length ?? 0) > 0;
  }

  /** Per-node poll cadence gate: poll again only once pollMinutes have elapsed since the last attempt. */
  private hasReachedCadence(node: IntelligenceNode, nowMs: number): boolean {
    const lastIso = node.lastPolledIso ?? node.lastReportIso;
    if (!lastIso) return true;
    const lastMs = new Date(lastIso).getTime();
    if (Number.isNaN(lastMs)) return true;
    const cadenceMs = Math.max(1, node.pollMinutes ?? 30) * 60_000;
    return nowMs - lastMs >= cadenceMs;
  }

  private findCorroborationCandidate(
    title: string,
    sourceNodeId: string
  ): SignalItem | undefined {
    const incomingTokens = extractKeywords(title);
    if (incomingTokens.size < 3) return undefined;
    const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;

    for (const existing of this.data.signals) {
      if (existing.status === 'Disputed') continue;
      if (new Date(existing.createdAtIso).getTime() < cutoffMs) continue;
      if (
        existing.sourceNodeId === sourceNodeId ||
        existing.corroboratingNodeIds.includes(sourceNodeId)
      ) {
        continue;
      }
      const existingTokens = extractKeywords(existing.title);
      let overlap = 0;
      for (const tok of incomingTokens) {
        if (existingTokens.has(tok)) overlap++;
      }
      const ratio = overlap / Math.min(incomingTokens.size, existingTokens.size || 1);
      if (overlap >= 3 && ratio >= 0.45) {
        return existing;
      }
    }
    return undefined;
  }

  async ingestSignal(input: {
    title: string;
    summary: string;
    rawEvidence: string;
    sourceUrl?: string;
    externalId?: string;
    sourceNodeId: string;
    category?: SignalCategory;
    priority?: SignalPriority;
    credibility?: CredibilityScore;
    linkedDossierId?: string | null;
    region?: string;
    publishedAtIso?: string;
    persistImmediately?: boolean;
  }): Promise<{ created: boolean; corroborated: boolean; signal: SignalItem | null }> {
    const title = sanitizePlainText(input.title, 180);
    if (!title) return { created: false, corroborated: false, signal: null };

    const summary = sanitizePlainText(input.summary || title, 360);
    const rawEvidence = sanitizePlainText(input.rawEvidence || 'Direct ingestion', 400);
    const sourceUrl = sanitizeHttpUrl(input.sourceUrl);
    const contentHash = computeContentHash(title, input.externalId ?? sourceUrl);

    // 1. Exact SHA-256 Deduplication
    const duplicate = this.data.signals.find((s) => s.contentHash === contentHash);
    if (duplicate) {
      return { created: false, corroborated: false, signal: duplicate };
    }

    const node = this.data.nodes.find((n) => n.id === input.sourceNodeId);
    if (node && node.status === 'Quarantined') {
      return { created: false, corroborated: false, signal: null };
    }

    // 2. Cross-source auto-corroboration
    const existingMatch = this.findCorroborationCandidate(
      title,
      input.sourceNodeId
    );
    if (existingMatch) {
      existingMatch.corroboratingNodeIds.push(input.sourceNodeId);
      existingMatch.credibility = Math.max(
        1,
        existingMatch.credibility - 1
      ) as CredibilityScore;
      if (
        existingMatch.reliability === 'A' ||
        existingMatch.reliability === 'B' ||
        existingMatch.corroboratingNodeIds.length >= 2
      ) {
        existingMatch.status = 'Verified';
        existingMatch.credibility = 1;
      } else {
        existingMatch.status = 'Corroborating';
      }
      if (node) {
        node.verifiedCount += 1;
        node.itemsIngested += 1;
        node.lastReportIso = new Date().toISOString();
      }
      await this.maybeDispatchAlerts(existingMatch);
      if (input.persistImmediately) {
        await this.persist();
        this.notify();
      }
      return { created: false, corroborated: true, signal: existingMatch };
    }

    // 3. Entity/Dossier auto-matching & Watch Keyword escalation
    const combinedText = `${title} ${summary}`;
    const autoMatch = this.matchDossier(combinedText);
    const linkedDossierId =
      input.linkedDossierId !== undefined
        ? input.linkedDossierId
        : autoMatch.dossierId;

    const reliability: ReliabilityGrade = node?.reliability ?? 'C';
    const baseCredibility: CredibilityScore =
      input.credibility ??
      (reliability === 'A' ? 2 : reliability === 'B' ? 3 : 4);

      // Edge hits: a watch keyword or a radar sensor always elevates to High
      const edgeKeyword = node?.edgeRadar
        ? `radar:${node.codename.replace(/^Radar-/, '')}`
        : this.firstWatchKeywordHit(combinedText.toLowerCase());
      let priority: SignalPriority = input.priority ?? 'Routine';
      if (edgeKeyword && priority === 'Routine') {
        priority = 'High';
      }

    const status =
      reliability === 'A' && baseCredibility <= 2
        ? 'Verified'
        : reliability === 'B' && baseCredibility <= 2
        ? 'Corroborating'
        : 'Unverified';

    this.data.signalCounter += 1;
    const signal: SignalItem = {
      id: `SIG-${this.data.signalCounter}`,
      contentHash,
      title,
      summary,
      rawEvidence,
      sourceUrl,
      category: input.category ?? node?.defaultCategory ?? 'Deal',
      priority,
      status,
      sourceNodeId: node?.id ?? this.data.nodes[0].id,
      corroboratingNodeIds: [],
      reliability,
      credibility: status === 'Verified' ? 1 : baseCredibility,
      linkedDossierId,
      region: sanitizePlainText(input.region ?? node?.region ?? 'Global', 60),
      createdAtIso: input.publishedAtIso ?? new Date().toISOString(),
      autoMatchedKeywords: autoMatch.matched.length > 0 ? autoMatch.matched : undefined,
      edgeMatch: edgeKeyword ?? undefined,
    };

    this.data.signals.unshift(signal);
    if (this.data.signals.length > MAX_SIGNALS) {
      this.data.signals = this.data.signals.slice(0, MAX_SIGNALS);
    }

    if (node) {
      node.itemsIngested += 1;
      node.lastReportIso = new Date().toISOString();
      if (status === 'Verified') node.verifiedCount += 1;
    }

    await this.maybeDispatchAlerts(signal);
    if (input.persistImmediately) {
      await this.persist();
      this.notify();
    }
    return { created: true, corroborated: false, signal };
  }

  /** Status for GET /api/social/bridge/status (no secrets; base host only). */
  getBridgeStatus() {
    const config = getBridgeConfig();
    let baseHost: string | null = null;
    if (config.baseUrl) {
      try {
        baseHost = new URL(config.baseUrl).host;
      } catch {
        baseHost = null;
      }
    }
    return {
      configured: Boolean(config.baseUrl),
      baseHost,
      routes: config.routes.map((r) => ({
        platform: r.platform,
        slug: r.slug,
        codename: r.codename,
        path: r.path,
        nodeExists: this.data.nodes.some((n) => n.codename === r.codename),
      })),
      bridgeNodes: this.data.nodes
        .filter((n) => n.codename.startsWith('Bridge-'))
        .map((n) => ({
          id: n.id,
          codename: n.codename,
          health: n.health,
          itemsIngested: n.itemsIngested,
          lastError: n.lastError ?? null,
        })),
    };
  }

  private async ensureBridgeNode(route: BridgeRoute): Promise<IntelligenceNode> {
    const existing = this.data.nodes.find((n) => n.codename === route.codename);
    if (existing) return existing;
    // No feedUrl on purpose: the regular poller uses the SSRF-guarded fetch
    // (which blocks localhost bridges); only pollSocialBridge() fetches these.
    return this.addNode({
      codename: route.codename,
      kind: 'Automated Sensor',
      region: 'Always-On Bot',
      channel: `RSSHub bridge ${route.path}`,
      feedUrl: undefined,
      defaultCategory: route.category,
      reliability: 'C',
      verifiedCount: 0,
      falseCount: 0,
      status: 'Active',
      shiftStartUtc: 0,
      shiftEndUtc: 24,
      specialty: `${route.platform} via self-hosted RSSHub (${route.path}) — see FREE-STREAMING.md`,
      pollMinutes: route.pollMinutes,
      edgeRadar: false,
    });
  }

  async ensureBridgeNodes(): Promise<void> {
    const config = getBridgeConfig();
    if (!config.baseUrl) return;
    for (const route of config.routes) {
      await this.ensureBridgeNode(route);
    }
  }

  /** Poll every configured RSSHub bridge route once; returns per-route results. */
  async pollSocialBridge(): Promise<
    {
      platform: string;
      slug: string;
      path: string;
      ok: boolean;
      added: number;
      corroborated: number;
      error?: string;
    }[]
  > {
    const config = getBridgeConfig();
    if (!config.baseUrl) return [];
    const results: Awaited<ReturnType<HaoGridStore['pollSocialBridge']>> = [];

    for (const route of config.routes) {
      const node = await this.ensureBridgeNode(route);
      const url = `${config.baseUrl}${route.path}`;
      node.lastPolledIso = new Date().toISOString();
      try {
        const fetched = await bridgeFetchText(url);
        const items = parseFeedPayload(fetched.text, fetched.contentType, url, 10);
        let added = 0;
        let corroborated = 0;
        for (const item of [...items].reverse()) {
          const res = await this.ingestSignal({
            title: item.title,
            summary: item.summary,
            rawEvidence: item.rawEvidence,
            sourceUrl: item.link,
            externalId: item.externalId,
            sourceNodeId: node.id,
            category: route.category,
            priority: item.suggestedPriority,
            region: item.regionHint ?? 'Global',
            publishedAtIso: item.publishedAtIso,
          });
          if (res.created) added += 1;
          if (res.corroborated) corroborated += 1;
        }
        node.health = items.length > 0 ? 'Healthy' : 'Degraded';
        node.lastError = items.length > 0 ? null : 'Bridge returned no items';
        node.lastReportIso = new Date().toISOString();
        results.push({
          platform: route.platform,
          slug: route.slug,
          path: route.path,
          ok: true,
          added,
          corroborated,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Bridge fetch failed';
        node.health = node.lastError ? 'Failing' : 'Degraded';
        node.lastError = sanitizePlainText(msg, 180);
        results.push({
          platform: route.platform,
          slug: route.slug,
          path: route.path,
          ok: false,
          added: 0,
          corroborated: 0,
          error: node.lastError,
        });
      }
    }
    await this.persist();
    this.notify();
    return results;
  }

  async pollSingleNode(nodeId: string, persistNow = true): Promise<{
    ok: boolean;
    added: number;
    corroborated: number;
    error?: string;
  }> {
    const node = this.data.nodes.find((n) => n.id === nodeId);
    if (!node) return { ok: false, added: 0, corroborated: 0, error: 'Node not found.' };
    if (!node.feedUrl) {
      return { ok: false, added: 0, corroborated: 0, error: 'Node has no live feed URL configured.' };
    }
    if (node.status === 'Quarantined') {
      return { ok: false, added: 0, corroborated: 0, error: 'Node is quarantined.' };
    }

    const nowIso = new Date().toISOString();
    node.lastPolledIso = nowIso;

    try {
      const fetched = await safeFetchExternal(node.feedUrl);
      if (fetched.status < 200 || fetched.status >= 300) {
        throw new Error(`HTTP ${fetched.status}`);
      }
      const items = parseFeedPayload(
        fetched.text,
        fetched.contentType,
        fetched.finalUrl,
        node.edgeRadar ? 12 : 6
      );

      let added = 0;
      let corroborated = 0;

      // Process oldest-first so newest stay at the top
      for (const item of [...items].reverse()) {
        const res = await this.ingestSignal({
          title: item.title,
          summary: item.summary,
          rawEvidence: item.rawEvidence,
          sourceUrl: item.link,
          externalId: item.externalId,
          sourceNodeId: node.id,
          category: node.defaultCategory,
          priority: item.suggestedPriority,
          region: item.regionHint ?? node.region,
          publishedAtIso: item.publishedAtIso,
        });
        if (res.created) added++;
        if (res.corroborated) corroborated++;
      }

      node.health = 'Healthy';
      node.lastError = null;
      if (persistNow) {
        const autoActions = sweepAutoTriage(this.data.signals, this.data.nodes);
        if (autoActions.length > 0) {
          console.log(`[autotriage] ${autoActions.length} action(s): ${autoActions.slice(0, 5).join('; ')}`);
        }
        await this.persist();
      }
      this.notify();
      return { ok: true, added, corroborated };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Feed fetch failed';
      node.health = node.lastError ? 'Failing' : 'Degraded';
      node.lastError = sanitizePlainText(msg, 180);
      if (persistNow) await this.persist();
      this.notify();
      return { ok: false, added: 0, corroborated: 0, error: node.lastError };
    }
  }

  async pollAllSensors(): Promise<{
    polled: number;
    added: number;
    corroborated: number;
    errors: number;
  }> {
    if (this.isPollingNow) {
      return { polled: 0, added: 0, corroborated: 0, errors: 0 };
    }
    this.isPollingNow = true;
    this.notify();

    let polled = 0;
    let added = 0;
    let corroborated = 0;
    let errors = 0;

    try {
        const nowMs = Date.now();
        const targets = this.data.nodes.filter(
          (n) =>
            Boolean(n.feedUrl) &&
            n.status !== 'Quarantined' &&
            this.hasReachedCadence(n, nowMs)
        );

        // One state write per cycle instead of one per sensor
        const results = await mapWithConcurrency(targets, POLL_CONCURRENCY, (n) =>
          this.pollSingleNode(n.id, false)
        );

      for (const r of results) {
        polled++;
        added += r.added;
        corroborated += r.corroborated;
        if (!r.ok) errors++;
      }

      this.lastCycleIso = new Date().toISOString();
      this.totalCycles += 1;
      if (this.data.pollerRunning) {
        this.nextCycleIso = new Date(
          Date.now() + this.data.pollIntervalSeconds * 1000
        ).toISOString();
      }
      const autoActions = sweepAutoTriage(this.data.signals, this.data.nodes);
      if (autoActions.length > 0) {
        console.log(`[autotriage] ${autoActions.length} action(s): ${autoActions.slice(0, 5).join('; ')}`);
      }
      await this.persist();
    } finally {
      this.isPollingNow = false;
      this.notify();
    }

    // Daily briefing, once per local day once DIGEST_HOUR_LOCAL has passed
    await this.maybeSendDigest();

    return { polled, added, corroborated, errors };
  }

  private digestCodenameOf(id: string): string {
    return this.data.nodes.find((n) => n.id === id)?.codename ?? 'Unknown';
  }

  /** Signals eligible for today's briefing: last 24h, non-Disputed, priority-ranked, top 15. */
  private getDigestSignals(): SignalItem[] {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const RANK: Record<SignalPriority, number> = { Critical: 0, High: 1, Routine: 2 };
    return this.data.signals
      .filter(
        (s) =>
          s.status !== 'Disputed' &&
          new Date(s.createdAtIso).getTime() >= cutoff
      )
      .sort(
        (a, b) => RANK[a.priority] - RANK[b.priority] || a.credibility - b.credibility
      )
      .slice(0, 15);
  }

  /** Preview of today's briefing exactly as the poller would send it. */
  getDigestPreview() {
    const dateLabel = new Date().toISOString().slice(0, 10);
    const payload = buildDigestPayload(
      this.getDigestSignals(),
      dateLabel,
      (id) => this.digestCodenameOf(id),
      (s) => this.isEdgeMatch(s)
    );
    return {
      ...payload,
      hourLocal: this.data.digestHourLocal ?? DIGEST_HOUR_LOCAL,
      channels: this.data.alertChannels.filter(
        (c) => c.enabled && c.rule === 'daily_digest'
      ).length,
    };
  }

  async setDigestHour(hour: number): Promise<void> {
    if (!Number.isFinite(hour)) return;
    this.data.digestHourLocal = Math.min(23, Math.max(0, Math.round(hour)));
    await this.persist();
    this.notify();
  }

  /** Manual send: bypasses the hour + once-per-day gates. Returns channels attempted. */
  async sendDigestNow(): Promise<number> {
    return this.maybeSendDigest(true);
  }

  private async maybeSendDigest(force = false): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    if (!force) {
      if (this.data.lastDigestLocalDate === today) return 0;
      const hourNow = new Date().getHours();
      if (hourNow < (this.data.digestHourLocal ?? DIGEST_HOUR_LOCAL)) return 0;
    }
    this.data.lastDigestLocalDate = today;
    await this.persist();

    const digestChannels = this.data.alertChannels.filter(
      (c) => c.enabled && c.rule === 'daily_digest'
    );
    if (digestChannels.length === 0) return 0;

    const digestSignals = this.getDigestSignals();
    if (digestSignals.length === 0) return 0;

    const dateLabel = today;
    const codenameOf = (id: string): string => this.digestCodenameOf(id);
    const text = composeDigestText(
      digestSignals,
      codenameOf,
      (s) => this.isEdgeMatch(s),
      dateLabel
    );
    const html = composeDigestEmailHtml(
      digestSignals,
      codenameOf,
      (s) => this.isEdgeMatch(s),
      dateLabel
    );

    for (const ch of digestChannels) {
      try {
        await this.dispatchDigestToChannel(ch, text, html, dateLabel);
      } catch {
        // Digest is best-effort; never break the poll loop
      }
    }
    this.notify();
    return digestChannels.length;
  }

  private async dispatchDigestToChannel(
    channel: AlertChannel,
    text: string,
    html: string,
    dateLabel: string
  ): Promise<DispatchLog> {
    const timestampIso = new Date().toISOString();
    let ok = false;
    let detail = '';

    try {
      if (channel.format === 'email') {
        const result = await this.sendEmailViaResend(
          channel.webhookUrl,
          `[Hao Grid] Daily Briefing — ${dateLabel}`,
          html
        );
        ok = result.ok;
        detail = result.detail;
      } else {
        let body: string;
        if (channel.format === 'discord') {
          body = JSON.stringify({ content: text });
        } else if (channel.format === 'slack') {
          body = JSON.stringify({ text });
        } else if (channel.format === 'telegram') {
          body = JSON.stringify({ text, disable_web_page_preview: true });
        } else {
          body = JSON.stringify({
            source: 'hao-grid',
            digest: { date: dateLabel, text },
          });
        }
        const res = await safeFetchExternal(channel.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        ok = res.status >= 200 && res.status < 300;
        detail = ok ? `Delivered (HTTP ${res.status})` : `Rejected (HTTP ${res.status})`;
        if (channel.format === 'telegram') {
          const tOk = res.text.includes('"ok":true');
          ok = ok && tOk;
          if (!tOk) detail = `Telegram error: ${sanitizePlainText(res.text, 120)}`;
        }
      }
    } catch (err) {
      ok = false;
      detail = err instanceof Error ? err.message : 'Digest delivery failed';
    }

    channel.lastDispatchedIso = timestampIso;
    channel.lastStatus = detail;
    const log: DispatchLog = {
      id: `dsp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      channelName: channel.name,
      signalId: 'DIGEST',
      signalTitle: `Daily Briefing ${dateLabel}`,
      ok,
      detail,
      timestampIso,
    };
    this.data.dispatchLogs.unshift(log);
    if (this.data.dispatchLogs.length > MAX_DISPATCH_LOGS) {
      this.data.dispatchLogs = this.data.dispatchLogs.slice(0, MAX_DISPATCH_LOGS);
    }
    return log;
  }

  private matchesAlertRule(channel: AlertChannel, signal: SignalItem): boolean {
    if (!channel.enabled) return false;
    // Disputed material never leaves the vault, whatever the rule says
    if (signal.status === 'Disputed') return false;
    switch (channel.rule) {
      case 'critical_only':
        return signal.priority === 'Critical';
      case 'verified_high':
        return (
          signal.status === 'Verified' &&
          (signal.priority === 'Critical' || signal.priority === 'High')
        );
      case 'dossier_match':
        return Boolean(signal.linkedDossierId);
      case 'all_ingested':
        return true;
      case 'edge_matches':
        return this.isEdgeMatch(signal);
      default:
        return false;
    }
  }

  private buildWebhookBody(format: AlertFormat, signal: SignalItem): string {
    const sourceCodename =
      this.data.nodes.find((n) => n.id === signal.sourceNodeId)?.codename ??
      'Unknown';
    const text = composePostText(signal, sourceCodename, this.isEdgeMatch(signal));

    if (format === 'discord') {
      return JSON.stringify({ content: text });
    }
    if (format === 'slack') {
      return JSON.stringify({ text });
    }
    if (format === 'telegram') {
      return JSON.stringify({ text, disable_web_page_preview: true });
    }
    return JSON.stringify({
      source: 'hao-grid',
      signal,
      composedText: text,
      dispatchedAtIso: new Date().toISOString(),
    });
  }

  private async sendEmailViaResend(
    to: string,
    subject: string,
    html: string
  ): Promise<{ ok: boolean; detail: string }> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      return { ok: false, detail: 'RESEND_API_KEY not configured in .env' };
    }
    const from = process.env.RESEND_FROM?.trim() || 'Hao Grid <onboarding@resend.dev>';
    try {
      const res = await safeFetchExternal('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ from, to: [to], subject, html }),
      });
      const ok = res.status >= 200 && res.status < 300;
      return {
        ok,
        detail: ok
          ? `Delivered (HTTP ${res.status})`
          : `Rejected (HTTP ${res.status}): ${sanitizePlainText(res.text, 120)}`,
      };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : 'Email delivery failed',
      };
    }
  }

  async dispatchToChannel(
    channel: AlertChannel,
    signal: SignalItem
  ): Promise<DispatchLog> {
    const timestampIso = new Date().toISOString();
    let ok = false;
    let detail = '';

    try {
      if (channel.format === 'email') {
        const subject = `[Hao Grid] ${signal.category} · ${signal.priority} — ${signal.title}`;
        const result = await this.sendEmailViaResend(
          channel.webhookUrl,
          sanitizePlainText(subject, 120),
          composeDigestEmailHtml(
            [signal],
            (id) =>
              this.data.nodes.find((n) => n.id === id)?.codename ?? 'Unknown',
            (s) => this.isEdgeMatch(s),
            'Live Alert'
          )
        );
        ok = result.ok;
        detail = result.detail;
      } else {
        const body = this.buildWebhookBody(channel.format, signal);
        const res = await safeFetchExternal(channel.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        ok = res.status >= 200 && res.status < 300;
        detail = ok
          ? `Delivered (HTTP ${res.status})`
          : `Rejected (HTTP ${res.status})`;
        // Telegram answers HTTP 200 with {"ok":false,...} on bad chat ids
        if (channel.format === 'telegram') {
          const tOk = res.text.includes('"ok":true');
          ok = ok && tOk;
          if (!tOk) {
            detail = `Telegram error: ${sanitizePlainText(res.text, 120)}`;
          }
        }
      }
    } catch (err) {
      ok = false;
      detail = err instanceof Error ? err.message : 'Delivery failed';
    }

    channel.lastDispatchedIso = timestampIso;
    channel.lastStatus = detail;
    const log: DispatchLog = {
      id: `dsp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      channelName: channel.name,
      signalId: signal.id,
      signalTitle: signal.title,
      ok,
      detail,
      timestampIso,
    };
    this.data.dispatchLogs.unshift(log);
    if (this.data.dispatchLogs.length > MAX_DISPATCH_LOGS) {
      this.data.dispatchLogs = this.data.dispatchLogs.slice(0, MAX_DISPATCH_LOGS);
    }
    return log;
  }

  private async maybeDispatchAlerts(signal: SignalItem): Promise<void> {
    const matching = this.data.alertChannels.filter((c) =>
      this.matchesAlertRule(c, signal)
    );
    if (matching.length === 0) return;
    await Promise.all(matching.map((ch) => this.dispatchToChannel(ch, signal)));
  }

  // --- Mutations ---

  async corroborateSignal(signalId: string, nodeId: string): Promise<SignalItem | null> {
    const sig = this.data.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    if (!sig.corroboratingNodeIds.includes(nodeId) && sig.sourceNodeId !== nodeId) {
      sig.corroboratingNodeIds.push(nodeId);
      const nextCred = Math.max(1, sig.credibility - 1) as CredibilityScore;
      const shouldVerify =
        sig.reliability === 'A' ||
        sig.reliability === 'B' ||
        sig.corroboratingNodeIds.length >= 2;
      sig.credibility = shouldVerify ? 1 : nextCred;
      sig.status = shouldVerify ? 'Verified' : 'Corroborating';
      const node = this.data.nodes.find((n) => n.id === nodeId);
      if (node) node.verifiedCount += 1;
      await this.maybeDispatchAlerts(sig);
      await this.persist();
      this.notify();
    }
    return sig;
  }

  async verifySignal(signalId: string): Promise<SignalItem | null> {
    const sig = this.data.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    sig.status = 'Verified';
    sig.credibility = 1;
    sig.disputeNote = undefined;
    const node = this.data.nodes.find((n) => n.id === sig.sourceNodeId);
    if (node) node.verifiedCount += 1;
    await this.maybeDispatchAlerts(sig);
    await this.persist();
    this.notify();
    return sig;
  }

  async disputeSignal(signalId: string, note: string): Promise<SignalItem | null> {
    const sig = this.data.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    sig.status = 'Disputed';
    sig.credibility = 5;
    sig.disputeNote = sanitizePlainText(
      note || 'Contradicted during independent analyst cross-check.',
      280
    );
    const node = this.data.nodes.find((n) => n.id === sig.sourceNodeId);
    if (node) {
      node.falseCount += 1;
      const total = node.verifiedCount + node.falseCount;
      if (total >= 3 && node.falseCount / total > 0.35) {
        node.status = 'Probation';
      }
    }
    await this.persist();
    this.notify();
    return sig;
  }

  async linkSignalDossier(
    signalId: string,
    dossierId: string | null
  ): Promise<SignalItem | null> {
    const sig = this.data.signals.find((s) => s.id === signalId);
    if (!sig) return null;
    sig.linkedDossierId = dossierId;
    await this.persist();
    this.notify();
    return sig;
  }

  async addNode(
    payload: Omit<
      IntelligenceNode,
      'id' | 'lastReportIso' | 'health' | 'itemsIngested'
    >
  ): Promise<IntelligenceNode> {
    const cleanFeedUrl = payload.feedUrl?.trim()
      ? sanitizeHttpUrl(payload.feedUrl.trim())
      : undefined;

    const node: IntelligenceNode = {
      ...payload,
      id: `node-${Date.now()}`,
      codename: sanitizePlainText(payload.codename, 64),
      channel: sanitizePlainText(payload.channel, 90),
      specialty: sanitizePlainText(payload.specialty, 180),
      feedUrl: cleanFeedUrl,
      health: cleanFeedUrl ? 'Healthy' : 'Manual',
      itemsIngested: 0,
      lastReportIso: new Date().toISOString(),
      pollMinutes: payload.pollMinutes ?? (isRadarFeedUrl(cleanFeedUrl) ? 15 : 30),
      edgeRadar: payload.edgeRadar ?? isRadarFeedUrl(cleanFeedUrl),
    };
    this.data.nodes.unshift(node);
    await this.persist();
    this.notify();

    if (node.feedUrl) {
      void this.pollSingleNode(node.id);
    }
    return node;
  }

  async updateNode(
    nodeId: string,
    patch: { status?: NodeStatus; reliability?: ReliabilityGrade }
  ): Promise<IntelligenceNode | null> {
    const node = this.data.nodes.find((n) => n.id === nodeId);
    if (!node) return null;
    if (patch.status) node.status = patch.status;
    if (patch.reliability) node.reliability = patch.reliability;
    await this.persist();
    this.notify();
    return node;
  }

  async deleteNode(nodeId: string): Promise<boolean> {
    const idx = this.data.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) return false;
    this.data.nodes.splice(idx, 1);
    await this.persist();
    this.notify();
    return true;
  }

  async createDossier(
    payload: Omit<DossierEntity, 'id' | 'updatedAtIso' | 'relatedEntityIds'>
  ): Promise<DossierEntity> {
    const dossier: DossierEntity = {
      id: `dos-${Date.now()}`,
      name: sanitizePlainText(payload.name, 120),
      type: payload.type,
      region: sanitizePlainText(payload.region || 'Global', 60),
      summary: sanitizePlainText(payload.summary, 420),
      aliases: payload.aliases
        .map((a) => sanitizePlainText(a, 50))
        .filter(Boolean),
      relatedEntityIds: [],
      riskLevel: payload.riskLevel,
      updatedAtIso: new Date().toISOString(),
    };
    this.data.dossiers.unshift(dossier);

    // Retroactively auto-link unassigned signals matching the new dossier
    for (const sig of this.data.signals) {
      if (!sig.linkedDossierId) {
        const match = this.matchDossier(`${sig.title} ${sig.summary}`);
        if (match.dossierId === dossier.id) {
          sig.linkedDossierId = dossier.id;
        }
      }
    }

    await this.persist();
    this.notify();
    return dossier;
  }

  async updateWatchKeywords(keywords: string[]): Promise<void> {
    this.data.watchKeywords = keywords
      .map((k) => sanitizePlainText(k, 48))
      .filter(Boolean)
      .slice(0, 30);
    await this.persist();
    this.notify();
  }

  async addAlertChannel(payload: {
    name: string;
    format: AlertFormat;
    webhookUrl: string;
    rule: AlertRule;
  }): Promise<AlertChannel> {
    const channel: AlertChannel = {
      id: `alt-${Date.now()}`,
      name: sanitizePlainText(payload.name, 80),
      format: payload.format,
      webhookUrl: payload.webhookUrl.trim(),
      rule: payload.rule,
      enabled: true,
      lastDispatchedIso: null,
      lastStatus: 'Ready',
    };
    this.data.alertChannels.unshift(channel);
    await this.persist();
    this.notify();
    return channel;
  }

  async toggleAlertChannel(id: string): Promise<AlertChannel | null> {
    const ch = this.data.alertChannels.find((c) => c.id === id);
    if (!ch) return null;
    ch.enabled = !ch.enabled;
    await this.persist();
    this.notify();
    return ch;
  }

  async deleteAlertChannel(id: string): Promise<boolean> {
    const idx = this.data.alertChannels.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.data.alertChannels.splice(idx, 1);
    await this.persist();
    this.notify();
    return true;
  }

  async testAlertChannel(id: string): Promise<DispatchLog | null> {
    const ch = this.data.alertChannels.find((c) => c.id === id);
    if (!ch) return null;
    const sampleSignal: SignalItem = this.data.signals[0] ?? {
      id: 'SIG-TEST',
      contentHash: 'test',
      title: 'Hao Grid 24/7 Alert Channel Connectivity Test',
      summary: 'Outbound webhook verification succeeded from your live Hao Grid server.',
      rawEvidence: 'Operator test trigger',
      category: 'Money',
      priority: 'High',
      status: 'Verified',
      sourceNodeId: this.data.nodes[0]?.id ?? 'system',
      corroboratingNodeIds: [],
      reliability: 'A',
      credibility: 1,
      linkedDossierId: null,
      region: 'Global',
      createdAtIso: new Date().toISOString(),
    };
    const log = await this.dispatchToChannel(ch, sampleSignal);
    await this.persist();
    this.notify();
    return log;
  }

  async toggleRoadmapStep(stepId: string): Promise<void> {
    if (this.data.completedStepIds.includes(stepId)) {
      this.data.completedStepIds = this.data.completedStepIds.filter(
        (id) => id !== stepId
      );
    } else {
      this.data.completedStepIds.push(stepId);
    }
    await this.persist();
    this.notify();
  }

  async resetRoadmap(): Promise<void> {
    this.data.completedStepIds = [];
    await this.persist();
    this.notify();
  }

  async updatePlannerPrefs(patch: {
    scaleTier?: ScaleTier;
    domainFocus?: DomainFocus;
  }): Promise<void> {
    if (patch.scaleTier) this.data.scaleTier = patch.scaleTier;
    if (patch.domainFocus) this.data.domainFocus = patch.domainFocus;
    await this.persist();
    this.notify();
  }
}
