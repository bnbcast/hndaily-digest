import type {
  CredibilityScore,
  DomainFocus,
  ReliabilityGrade,
  RoadmapStep,
  ArchitectureLayer,
  ScaleTier,
  StackRecommendation,
} from '../types';

export const RELIABILITY_LABELS: Record<ReliabilityGrade, string> = {
  A: 'Trusted official primary source',
  B: 'Established secondary source, usually accurate',
  C: 'Unproven or mixed track record',
  D: 'Low confidence, verify before acting',
  E: 'Known to exaggerate or mislead',
  F: 'Unverifiable, treat as rumor only',
};

export const CREDIBILITY_LABELS: Record<CredibilityScore, string> = {
  1: 'Confirmed by multiple independent sources',
  2: 'Probable, single strong source',
  3: 'Plausible, needs corroboration',
  4: 'Uncertain, treat as a lead only',
  5: 'Doubtful, likely noise',
  6: 'Improbable, discard unless proven',
};

export const ARCHITECTURE_LAYERS: ArchitectureLayer[] = [
  {
    id: 'intake',
    stepNumber: '01',
    title: 'Dense Sensor Web (Intake)',
    haoParallel: 'Low-friction grassroots collection',
    shortDesc:
      'Always-on pull of deal, job, AI, security and industry feeds plus webhook tips from bots or humans.',
    mechanism:
      'The Hao Sect won by having eyes everywhere, not elite spies everywhere. Replicate that with a wide mesh of cheap public feeds: job boards, deal keyword drops, AI launch trackers, security advisories, and industry trade press. Each sensor runs on a fixed UTC poll cadence, fails loudly, and is graded on its hit rate.',
    realWorldStack: [
      {
        role: 'Deal & promo sensors',
        tools: 'Keyword watchlists, manual tip webhook, cashback newsletters',
        purpose: 'Catch student discounts, free credits and flash promos the moment they land',
      },
      {
        role: 'Job sensors',
        tools: 'WeWorkRemotely RSS, RemoteOK JSON API, HN jobs RSS',
        purpose: 'Fresh remote and high-salary openings without a paid aggregator',
      },
      {
        role: 'AI & tooling sensors',
        tools: 'Product Hunt feed, The Verge AI RSS, TechCrunch feed',
        purpose: 'Spot new free tiers, startup credits and model launches early',
      },
      {
        role: 'Security sensors',
        tools: 'The Hacker News, BleepingComputer RSS, CISA advisories when reachable',
        purpose: 'Bug bounty economies and vulnerabilities that create real, legal edges',
      },
      {
        role: 'Industry sensors',
        tools: 'Food Dive, Manufacturing Dive, Retail Dive, Supply Chain Dive',
        purpose: 'Cross-sector context for where money and disruption flow next',
      },
    ],
    keyRules: [
      'Every sensor must be a public, legal source — scraping behind logins is off the table.',
      'Grade every source A–F on day one and re-grade from real hit rates each month.',
      'A sensor that errors twice in a row degrades automatically; silent failures are forbidden.',
      'Prefer feeds you can poll every 5 minutes without bans over heavyweight scrapers.',
    ],
    failureMode:
      'Feed rot: sources redesign URLs, block user agents, or quietly stop publishing, and the network goes blind while looking alive.',
    mitigation:
      'Health states (Healthy / Degraded / Failing), visible last-polled timestamps, and per-sensor poll buttons for triage.',
  },
  {
    id: 'relay',
    stepNumber: '02',
    title: 'Relay & Normalization',
    haoParallel: 'Fast cross-checkpoint relay',
    shortDesc:
      'Every raw item is cleaned, hashed, classified and routed within seconds of arrival.',
    mechanism:
      'Intake is worthless without instant normalization. Each item is stripped of markup, deduplicated with SHA-256 content hashes, tagged with a category and priority, and matched against watch keywords and entity dossiers before it ever reaches a human.',
    realWorldStack: [
      {
        role: 'Parser',
        tools: 'Unified RSS/Atom/JSON parser with per-source adapters',
        purpose: 'Turns every sensor payload into one normalized Signal shape',
      },
      {
        role: 'Dedupe',
        tools: 'SHA-256 title+externalId content hashing',
        purpose: 'Guarantees the same story from two feeds becomes corroboration, not noise',
      },
      {
        role: 'Classification',
        tools: 'Category presets per sensor + watch keyword escalation',
        purpose: 'Routes each item to Deal, Job, Security, AI, Industry or Money lanes',
      },
      {
        role: 'Live transport',
        tools: 'Server-Sent Events stream to the operator console',
        purpose: 'The desk updates itself in real time without a page refresh',
      },
    ],
    keyRules: [
      'Dedupe on content hash first, never on URL alone.',
      'Two independent sensors matching one story escalate it, not duplicate it.',
      'Watch keyword hits auto-escalate Routine to High before any human sees it.',
      'Quarantined sources are hard-blocked at the relay, not just marked.',
    ],
    failureMode:
      'Normalization drift: one source changes field names and its items silently fall out of the pipeline.',
    mitigation:
      'Per-sensor adapters with fallback parsing, and item counters that expose any feed whose ingest count goes flat.',
  },
  {
    id: 'verification',
    stepNumber: '03',
    title: 'Triangulation & Trust Scoring',
    haoParallel: 'Multi-source verification before acting',
    shortDesc:
      'Signals earn Verified status only through cross-source corroboration and Admiralty-style grading.',
    mechanism:
      'The sect never acted on one report. Every claim carries a source reliability grade (A–F) and an information credibility score (1–6). corroboration from an independent sensor drops credibility toward Verified; disputes raise it and penalize the source.',
    realWorldStack: [
      {
        role: 'Grading',
        tools: 'Admiralty A–F source grades + 1–6 credibility scores',
        purpose: 'Makes trust computable instead of vibes',
      },
      {
        role: 'Corroboration',
        tools: 'Keyword-overlap matcher across the last 48h of signals',
        purpose: 'Independent sensors confirming one story auto-verify it',
      },
      {
        role: 'Accountability',
        tools: 'verifiedCount / falseCount per node with probation at >35% false',
        purpose: 'Bad sensors lose the right to auto-verify anything',
      },
      {
        role: 'Override',
        tools: 'Manual verify / dispute actions on the Signal Desk',
        purpose: 'The human operator stays the final authority',
      },
    ],
    keyRules: [
      'Never auto-publish a Disputed signal anywhere.',
      'Only grade-A sources, or two independent corroborations, may mark a signal Verified.',
      'Track every sensor hit rate; trust is earned in data, not in brand names.',
      'Security items from unofficial sources stay Unverified until a primary source confirms.',
    ],
    failureMode:
      'Echo chambers: five outlets rewriting one press release look like five independent confirmations.',
    mitigation:
      'Corroboration requires different source node IDs, and cross-posted wire stories dedupe by content hash before corroboration.',
  },
  {
    id: 'vault',
    stepNumber: '04',
    title: 'Entity Vault & Memory',
    haoParallel: 'Persistent archives of every target',
    shortDesc:
      'Dossiers on each money vein — deals, employers, AI vendors, bounty programs, industry sectors — linked to every signal.',
    mechanism:
      'Intelligence compounds. Each dossier holds aliases and watch terms; every incoming signal is auto-matched to the best-fit dossier so history accumulates per topic instead of vanishing in a feed scroll.',
    realWorldStack: [
      {
        role: 'Entity dossiers',
        tools: 'Alias-keyed topic cards with risk levels',
        purpose: 'One living record per money vein: student discounts, AI credits, bounty programs',
      },
      {
        role: 'Auto-linking',
        tools: 'Alias regex matching against title+summary',
        purpose: 'Files every signal the moment it arrives, no manual filing',
      },
      {
        role: 'Retro-linking',
        tools: 'Backfill pass when a new dossier is created',
        purpose: 'New dossiers instantly claim their orphaned history',
      },
      {
        role: 'Persistence',
        tools: 'Atomic JSON state writes to disk on every mutation',
        purpose: 'Survives restarts; nothing important lives only in memory',
      },
    ],
    keyRules: [
      'Dossier aliases must be specific enough to avoid false matches.',
      'Orphan signals are triaged daily, not left unfiled.',
      'Never store personal informant identity data in the operational vault.',
      'The vault is an intel file, not a CRM — keep it about facts.',
    ],
    failureMode:
      'Alias collisions: an overly broad term files irrelevant signals into a dossier and pollutes its history.',
    mitigation:
      'Word-boundary regex matching and a manual re-link control on every signal.',
  },
  {
    id: 'operations',
    stepNumber: '05',
    title: '24/7 Shift Operations & Publishing',
    haoParallel: 'Follow-the-sun watch rotations',
    shortDesc:
      'The poller never sleeps; alert channels publish automatically to Discord, Telegram and email.',
    mechanism:
      'A background scheduler polls every sensor on cadence, dispatches alerts when signals match channel rules, and ships a daily digest so the network briefs you even when you did not open the console. Dead-man logic exposes a stalled poller immediately.',
    realWorldStack: [
      {
        role: 'Scheduler',
        tools: 'Built-in interval poller (1–30m cadence) with cycle counters',
        purpose: 'Round-the-clock ingestion without human presence',
      },
      {
        role: 'Alert dispatch',
        tools: 'Discord webhooks, Telegram Bot API, Resend email',
        purpose: 'Template-composed posts land in your channels automatically',
      },
      {
        role: 'Daily digest',
        tools: 'digest rule channels + composed markdown/HTML briefing',
        purpose: 'One morning message with everything that mattered in 24h',
      },
      {
        role: 'Health probe',
        tools: 'GET /api/health endpoint for external dead-man switches',
        purpose: 'Detects a blind network before you need it',
      },
      {
        role: 'Hosting',
        tools: 'Local now; Cloudflare Worker cron + D1 free tier for true 24/7 (see FREE-STREAMING.md)',
        purpose: 'The poller is only as reliable as the box it runs on',
      },
    ],
    keyRules: [
      'Fully automatic posting means Disputed signals must never reach a channel.',
      'Cap every alert message to platform limits; never send walls of text.',
      'One digest per UTC day per channel, with a dedupe on the digest date.',
      'Keep an eye on the health probe — a poller that stopped is worse than one that never ran.',
    ],
    failureMode:
      'Posting a wrong or embarrassing item to public channels with no review step, or a silent poller stall going unnoticed for days.',
    mitigation:
      'Hard exclusion of Disputed signals, message length caps, digest date dedupe, and the /api/health probe for external uptime watchers.',
  },
];

export const ROADMAP_STEPS: RoadmapStep[] = [
  {
    id: 'phase-1-scope',
    phase: 'Phase 1 · Foundation',
    timeframe: 'Week 1',
    title: 'Define your edge domains and watch keywords',
    deliverable: 'Category + keyword config',
    details:
      'Pick the money lanes you actually care about (deals, jobs, AI credits, security bounties, industry sectors) and write the watch keywords that will escalate anything matching them.',
  },
  {
    id: 'phase-1-intake',
    phase: 'Phase 1 · Foundation',
    timeframe: 'Week 1',
    title: 'Stand up the sensor mesh',
    deliverable: '15+ live feed nodes',
    details:
      'Register job boards, AI trackers, security wires and industry feeds as graded sensors. Verify each with a manual poll before trusting it.',
  },
  {
    id: 'phase-2-normalize',
    phase: 'Phase 2 · Pipeline',
    timeframe: 'Week 2',
    title: 'Tune dedupe and corroboration thresholds',
    deliverable: 'Clean signal flow',
    details:
      'Watch the desk for a day: if duplicates appear, tighten hashing; if separate stories merge, loosen the overlap matcher. Calibrate until the queue is quiet and true.',
  },
  {
    id: 'phase-2-verify',
    phase: 'Phase 2 · Pipeline',
    timeframe: 'Week 2',
    title: 'Grade every source from real output',
    deliverable: 'Honest A–F grades',
    details:
      'Downgrade any sensor that produced noise, quarantine the worst, and promote the ones whose signals you actually acted on.',
  },
  {
    id: 'phase-3-dossiers',
    phase: 'Phase 3 · Memory',
    timeframe: 'Week 3',
    title: 'Build the dossier vault',
    deliverable: '6+ topic dossiers',
    details:
      'Create one dossier per money vein with precise aliases. Retro-linking will pull its history out of orphaned signals automatically.',
  },
  {
    id: 'phase-3-alerts',
    phase: 'Phase 3 · Memory',
    timeframe: 'Week 3',
    title: 'Wire Discord, Telegram and email channels',
    deliverable: '3 live outbound channels',
    details:
      'Add a Discord webhook for instant alerts, a Telegram channel for mobile, and an email digest for the morning briefing. Set rules: alerts for High+ signals, digest daily.',
  },
  {
    id: 'phase-4-digest',
    phase: 'Phase 4 · Publishing',
    timeframe: 'Week 4',
    title: 'Switch on the daily digest loop',
    deliverable: 'Automatic 24h briefing',
    details:
      'Enable daily_digest rule channels and let the poller ship one composed briefing per UTC day with the top verified signals.',
  },
  {
    id: 'phase-4-social',
    phase: 'Phase 4 · Publishing',
    timeframe: 'Week 4',
    title: 'Grow a social presence from the digest',
    deliverable: 'Regular public posts',
    details:
      'The digest text is written to be posted. Share the morning briefing on your chosen platforms; keep it to facts and sources, and never publish Disputed material.',
  },
  {
    id: 'phase-5-hardening',
    phase: 'Phase 5 · Operations',
    timeframe: 'Week 5',
    title: 'Harden the server',
    deliverable: 'Locked-down deployment',
    details:
      'Bind to localhost, set INGEST_WEBHOOK_TOKEN in the environment, keep platform keys in .env out of version control, and re-check the token lifecycle before any public hosting.',
  },
  {
    id: 'phase-5-ops',
    phase: 'Phase 5 · Operations',
    timeframe: 'Week 5',
    title: 'Move to true 24/7 hosting (free-first)',
    deliverable: 'Always-on host + dead-man switch',
    details:
      'Put the poller on a free Cloudflare Worker (5-min cron + D1) with the static frontend on Cloudflare Pages, point Healthchecks at the Worker ping, and stop depending on one PC staying awake. A $5 VPS remains an optional upgrade.',
  },
];

export interface ScaleTierMeta {
  label: string;
  budget: string;
  team: string;
  summary: string;
  uptime: string;
}

export const SCALE_TIER_META: Record<ScaleTier, ScaleTierMeta> = {
  solo: {
    label: 'Solo Operator',
    budget: '$0/mo',
    team: 'You, one machine',
    summary:
      'One PC or laptop running the poller. Enough to catch deals, jobs and AI credits for yourself. Accepts that the machine going down stops the clock.',
    uptime: '~99% · bounded by your hardware',
  },
  guild: {
    label: 'Guild Desk',
    budget: '$0/mo (free tier)',
    team: 'You + a few contributors',
    summary:
      'A free Cloudflare Worker (cron poller + D1) keeps ingestion alive 24/7 with zero hosting bill, with Discord/Telegram channels and a handful of webhook tipsters feeding the desk.',
    uptime: '99.9% · provider SLA',
  },
  command: {
    label: 'Command Network',
    budget: '$50+/mo',
    team: 'Operator desk + rotating watchers',
    summary:
      'Hosted instance, external uptime monitoring, multiple alert channels per category, and contributors on a follow-the-sun rotation for human tips.',
    uptime: '99.9% + dead-man alerts',
  },
};

export interface DomainFocusMeta {
  label: string;
  primarySignal: string;
  sources: string;
  complianceNote: string;
}

export const DOMAIN_FOCUS_META: Record<DomainFocus, DomainFocusMeta> = {
  market: {
    label: 'Money & Opportunity',
    primarySignal:
      'Flash deals, student discounts, startup credits, salary spikes and hiring windows.',
    sources: 'TechCrunch, CNBC, HN front page, job boards, Product Hunt',
    complianceNote:
      'Publish facts and links only — never share accounts, bypass paywalls, or resell one-time codes. Deals get shared, not abused.',
  },
  local: {
    label: 'Local & Lifestyle',
    primarySignal:
      'Regional promos, community programs, grants and events that pay or save locally.',
    sources: 'Keyword watchlists, manual tip webhook, regional newsletters',
    complianceNote:
      'Respect local consumer law and platform rules on regional promos; never post insider info from employers.',
  },
  supply: {
    label: 'Industry & Supply Chain',
    primarySignal:
      'F&B, manufacturing, retail and logistics disruption that signals where money moves next.',
    sources: 'Food Dive, Manufacturing Dive, Retail Dive, Supply Chain Dive',
    complianceNote:
      'Industry reporting is fair game; company-confidential data is not. Publish what is already public.',
  },
  osint: {
    label: 'Security & AI Edge',
    primarySignal:
      'Bug bounty programs, CVE disclosures, AI model launches and free-tier openings.',
    sources: 'The Hacker News, BleepingComputer, The Verge AI, Product Hunt',
    complianceNote:
      'Cover security as an economy: bounties, disclosures and defense. Never publish working exploit code or guidance for breaking systems or AI safety controls.',
  },
};

const BASE_STACK: StackRecommendation[] = [
  {
    layer: 'Intake',
    tool: 'Public RSS/JSON feeds, poller at 5m cadence',
    why: 'Legal, free, and fast enough for deals, jobs and AI credits',
    monthlyUsd: '$0',
  },
  {
    layer: 'Relay & Store',
    tool: 'Express + JSON state file (this app as-is)',
    why: 'Dedupe, grading and dossiers with zero database bill',
    monthlyUsd: '$0',
  },
  {
    layer: 'Verification',
    tool: 'Built-in Admiralty grading + corroboration matcher',
    why: 'Keeps noise out of your channels before it costs you time',
    monthlyUsd: '$0',
  },
  {
    layer: 'Writing',
    tool: 'Template composer (category emoji + structured text)',
    why: 'Deterministic, instant, and free at any volume',
    monthlyUsd: '$0',
  },
];

const TIER_HOST_STACK: Record<ScaleTier, StackRecommendation> = {
  solo: {
    layer: 'Hosting',
    tool: 'This PC, poller + /api/health probe',
    why: 'Free, works while the machine is on; upgrade when uptime matters',
    monthlyUsd: '$0',
  },
  guild: {
    layer: 'Hosting',
    tool: 'Cloudflare Worker cron + D1 + Pages static hosting',
    why: 'True 24/7 ingestion with no VPS bill; dead-man ping watches the cron',
    monthlyUsd: '$0',
  },
  command: {
    layer: 'Hosting',
    tool: 'VPS + external dead-man switch + multiple alert channels',
    why: 'Network-grade uptime with automatic stall alerts',
    monthlyUsd: '$25–50',
  },
};

const TIER_PUBLISH_STACK: Record<ScaleTier, StackRecommendation> = {
  solo: {
    layer: 'Publishing',
    tool: 'Discord webhook + personal Telegram channel',
    why: 'Free instant push to every device you own',
    monthlyUsd: '$0',
  },
  guild: {
    layer: 'Publishing',
    tool: 'Discord + Telegram + Resend email digest',
    why: 'Adds a daily email briefing and public-facing Telegram channel',
    monthlyUsd: '$0–5',
  },
  command: {
    layer: 'Publishing',
    tool: 'Multi-channel dispatch + branded digest pages',
    why: 'Scales the briefing into a genuine public presence',
    monthlyUsd: '$5–15',
  },
};

const DOMAIN_EXTRA_STACK: Record<DomainFocus, StackRecommendation> = {
  market: {
    layer: 'Opportunity radar',
    tool: 'Watch keywords + Field-Desk webhook for manual deal tips',
    why: 'Most real deals never have RSS — capture them by hand and bot',
    monthlyUsd: '$0',
  },
  local: {
    layer: 'Local radar',
    tool: 'Regional newsletters + manual tip intake',
    why: 'Local opportunities live in newsletters and community boards, not feeds',
    monthlyUsd: '$0',
  },
  supply: {
    layer: 'Sector radar',
    tool: 'Four Industry Dive feeds (F&B, manufacturing, retail, logistics)',
    why: 'Trade press is the earliest public marker of sector money flows',
    monthlyUsd: '$0',
  },
  osint: {
    layer: 'Security radar',
    tool: 'THN + BleepingComputer wires + bounty program watchlist',
    why: 'Bounty economies reward the fastest legitimate researchers',
    monthlyUsd: '$0',
  },
};

const RUNBOOKS: Record<ScaleTier, string[]> = {
  solo: [
    'Open the desk once a day; scan the High and Critical lanes first.',
    'Re-grade any source that produced three bad signals in a week.',
    'Keep watch keywords under 30 and specific — broad terms flood the queue.',
    'Back up data/hao-grid-state.json weekly; it is the whole memory of the network.',
  ],
  guild: [
    'Check /api/health after every provider restart; pin the poller to 5m.',
    'Rotate one contributor per region for manual Field-Desk tips.',
    'Review dispatch logs daily for channel failures and fix them same-day.',
    'Move state backups off-box; a $5 VPS dies more often than you think.',
  ],
  command: [
    'Run a weekly source review with hit-rate stats; cull bottom-decile sensors.',
    'Keep two independent alert channels per category so one outage never blinds you.',
    'External uptime monitor pings /api/health and alerts a channel you actually read.',
    'Quarterly OPSEC audit: token rotation, .env hygiene, and least-privilege keys.',
  ],
};

export function getStackRecommendations(
  tier: ScaleTier,
  domain: DomainFocus
): { items: StackRecommendation[]; runbook: string[] } {
  const items: StackRecommendation[] = [
    ...BASE_STACK,
    DOMAIN_EXTRA_STACK[domain],
    TIER_PUBLISH_STACK[tier],
    TIER_HOST_STACK[tier],
  ];
  return { items, runbook: RUNBOOKS[tier] };
}

export function buildBlueprintMarkdown(
  scaleTier: ScaleTier,
  domainFocus: DomainFocus,
  completedStepIds: string[],
  nodeCount: number,
  dossierCount: number
): string {
  const tier = SCALE_TIER_META[scaleTier];
  const domain = DOMAIN_FOCUS_META[domainFocus];
  const { items, runbook } = getStackRecommendations(scaleTier, domainFocus);

  const lines: string[] = [];
  lines.push('# Hao Grid — 24/7 Edge & Fortune Network Blueprint');
  lines.push('');
  lines.push(
    'A legal, always-on intelligence network for deals, jobs, AI credits, security bounties and industry signals — engineered on the Hao Sect model: dense collection, fast relay, verification before action.'
  );
  lines.push('');
  lines.push('## Current Build');
  lines.push(`- Scale tier: **${tier.label}** (${tier.budget})`);
  lines.push(`- Domain focus: **${domain.label}**`);
  lines.push(`- Sensors registered: **${nodeCount}**`);
  lines.push(`- Dossiers in vault: **${dossierCount}**`);
  lines.push(
    `- Roadmap progress: **${completedStepIds.length}/${ROADMAP_STEPS.length}**`
  );
  lines.push('');
  lines.push('## Five-Layer Pipeline');
  for (const layer of ARCHITECTURE_LAYERS) {
    lines.push(`### Layer ${layer.stepNumber} · ${layer.title}`);
    lines.push(`_${layer.shortDesc}_`);
    lines.push('');
    lines.push('| Component | Tools | Role |');
    lines.push('|---|---|---|');
    for (const s of layer.realWorldStack) {
      lines.push(`| ${s.role} | ${s.tools} | ${s.purpose} |`);
    }
    lines.push('');
    lines.push(`**Failure mode:** ${layer.failureMode}`);
    lines.push(`**Mitigation:** ${layer.mitigation}`);
    lines.push('');
  }
  lines.push('## Recommended Stack');
  lines.push('| Layer | Tools | Why | Est. $/mo |');
  lines.push('|---|---|---|---|');
  for (const r of items) {
    lines.push(`| ${r.layer} | ${r.tool} | ${r.why} | ${r.monthlyUsd} |`);
  }
  lines.push('');
  lines.push('## 24/7 Operational Runbook');
  runbook.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
  lines.push('');
  lines.push('## Roadmap Checklist');
  for (const step of ROADMAP_STEPS) {
    const done = completedStepIds.includes(step.id) ? 'x' : ' ';
    lines.push(`- [${done}] **${step.phase}** (${step.timeframe}) — ${step.title} → _${step.deliverable}_`);
  }
  lines.push('');
  lines.push('## Golden Rules');
  lines.push(
    '1. Public sources only; never break logins, paywalls, terms of service, or AI safety controls.'
  );
  lines.push(
    '2. Verify before publishing: Disputed signals never leave the vault.'
  );
  lines.push(
    '3. Monitor your sensors with health states and dead-man probes — silent failure is the #1 killer of 24/7 systems.'
  );
  return lines.join('\n');
}
